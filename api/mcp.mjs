// The colour wheel as an MCP server, at tools.memoesparza.com/api/mcp.
//
// It is stateless and needs no sign in, because a palette is not private: every
// request builds its own server, answers and forgets. The maths is
// color-wheel/color-core.js, the same file the page loads, so a palette here is
// the palette the wheel shows. Names come from api.color.pizza the way the
// page asks for them, and fall back to a name made from the hue when that is
// slow or down.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import Core from '../color-wheel/color-core.js'

const WHEEL = 'https://tools.memoesparza.com/color-wheel/'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
}

// One line a request in the function's logs, so a client that cannot connect
// shows what it sent and what it was told.
function note(req, extra = {}) {
  console.log(JSON.stringify({
    mcp: req.method,
    ua: req.headers.get('user-agent'),
    accept: req.headers.get('accept'),
    origin: req.headers.get('origin'),
    ...extra,
  }))
}

const INSTRUCTIONS = `Color wheel builds palettes the way the color wheel tool at ${WHEEL} does. Give make_palette a base colour and a harmony and it returns named colours with their values and contrast. color_scale returns a 50 to 950 scale (or shades, tints and tones) for one colour, check_contrast gives the WCAG ratio for a pair, describe_color gives one colour in every format, and export_palette returns the palette as CSS, SCSS, JSON, a Tailwind config, SVG or a hex array. Every palette result carries a link that opens the wheel on that palette, so give it to the person as it is.`

const Hex = z.string().describe('A colour as hex, with or without the #, three or six digits, like "eab308".')
const Scheme = z.enum(Core.SCHEME_ORDER)
const paletteShape = {
  base: Hex.describe('The base colour, as hex. The harmony is built around it.'),
  scheme: Scheme.optional().describe('The harmony. Defaults to Pentadic, which is what the wheel opens with.'),
  fifth_color: z.boolean().optional().describe('Tetradic only: add a fifth colour in the widest gap in hue.'),
  variants: z.boolean().optional().describe('Also give each colour a soft and a vivid variant.'),
  names: z.array(z.string().max(40)).max(6).optional().describe('Names to use instead of the generated ones, in the order of the colours.'),
}

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] })
const fail = (err) => ({ content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true })

function parse(hex, label = 'colour') {
  const rgb = Core.hexToRgb(hex)
  if (!rgb) throw new Error(`"${hex}" is not a hex ${label}. Use three or six digits, like eab308.`)
  return rgb
}
const lower = (rgb) => Core.rgbToHex(...rgb).toLowerCase()
const round = (n, d) => Number(n.toFixed(d))
const ratioOf = (a, b) => round(Core.contrast(a, b), 2)

// The names the page would show: Name That Color through api.color.pizza, each
// name once per palette, else a name made from the hue.
async function namesFor(cols, given) {
  const out = cols.map((c) => Core.hueName(Core.rgbToHsv(...c.rgb)[0]))
  try {
    const need = [...new Set(cols.map((c) => c.hex.slice(1).toLowerCase()))]
    const res = await fetch('https://api.color.pizza/v1/?list=ntc&noduplicates=true&values=' + need.join(','), { signal: AbortSignal.timeout(2500) })
    if (res.ok) {
      const data = await res.json()
      const byHex = {}
      for (const c of data.colors || []) if (c.requestedHex) byHex[c.requestedHex.toLowerCase().replace('#', '')] = c.name
      cols.forEach((c, i) => { const n = byHex[c.hex.slice(1).toLowerCase()]; if (n) out[i] = n })
    }
  } catch { /* slow or blocked: keep the hue names */ }
  return out.map((n, i) => (given && given[i] && given[i].trim()) || n)
}

async function buildPalette({ base, scheme = 'Pentadic', fifth_color, variants, names }) {
  const rgb = parse(base, 'base colour')
  const [h, s, v] = Core.rgbToHsv(...rgb)
  const st = { h, s, v, scheme, extra: scheme === Core.EXTRA_SCHEME && fifth_color ? Core.gapMidpoint(scheme) : null }
  const cols = Core.schemeColors(st)
  const named = (await namesFor(cols, names)).map((name, i) => ({ ...cols[i], name }))
  const state = { ...st, variants: !!variants, names: named.map((c) => c.name) }
  return { st, state, named }
}

function describe(rgb) {
  const [h, s, l] = Core.rgbToHsl(...rgb)
  const [L, C, oh] = Core.rgbToOklch(...rgb)
  const white = [255, 255, 255], black = [10, 10, 10]
  return {
    hex: lower(rgb),
    rgb: Core.fmt(rgb, 'rgb'),
    hsl: Core.fmt(rgb, 'hsl'),
    hsv: Core.fmt(rgb, 'hsv'),
    oklch: `oklch(${round(L, 3)} ${round(C, 3)} ${Math.round(oh)})`,
    relative_luminance: round(Core.relLum(rgb), 4),
    on_white: { ratio: ratioOf(rgb, white), wcag: Core.wcagTag(Core.contrast(rgb, white)) },
    on_black: { ratio: ratioOf(rgb, black), wcag: Core.wcagTag(Core.contrast(rgb, black)) },
  }
}

export function buildServer() {
  const server = new McpServer({ name: 'color-wheel', title: 'Color wheel', version: '1.0.0' }, { instructions: INSTRUCTIONS })
  const readOnly = { readOnlyHint: true, openWorldHint: true }

  server.registerTool('make_palette', {
    title: 'Make a palette',
    description: 'Builds a palette from a base colour and a harmony (analogous, complementary, split complementary, double split complementary, triadic, rectangle, tetradic, square or pentadic). Returns each colour named, with its values, its position on the wheel, its Tailwind stop and its contrast on white and black, plus a link that opens the color wheel on this palette.',
    inputSchema: paletteShape,
    annotations: readOnly,
  }, async (input) => {
    try {
      const { state, named } = await buildPalette(input)
      return text({
        scheme: state.scheme,
        colors: named.map((c) => {
          const sv = Core.softVivid(c.rgb)
          return {
            name: c.name,
            ...describe(c.rgb),
            hue_offset: Math.round(c.off),
            tailwind_stop: Core.TW_STOPS[Core.nearestStopByL(Core.rgbToOklch(...c.rgb)[0])],
            ...(state.variants ? { soft: lower(sv.soft), vivid: lower(sv.vivid) } : {}),
          }
        }),
        open_in_wheel: `${WHEEL}?${Core.encodeState(state)}`,
      })
    } catch (err) { return fail(err) }
  })

  server.registerTool('color_scale', {
    title: 'Make a scale',
    description: 'A scale for one colour. The default is a Tailwind style 50 to 950 scale worked out in OKLCH, with the colour sitting at the stop nearest its lightness (a bright colour lands at 400, not 500) unless you pass anchor_stop. Each stop says whether white or black text reads better on it. shades, tints and tones give an even ramp of the chosen length instead.',
    inputSchema: {
      color: Hex,
      type: z.enum(['tailwind', 'shades', 'tints', 'tones']).optional().describe('Defaults to tailwind.'),
      anchor_stop: z.union([z.literal(50), z.literal(100), z.literal(200), z.literal(300), z.literal(400), z.literal(500), z.literal(600), z.literal(700), z.literal(800), z.literal(900), z.literal(950)]).optional().describe('Tailwind only: put the colour at this stop instead of the nearest one.'),
      steps: z.number().int().min(3).max(15).optional().describe('Shades, tints and tones only. Defaults to 7.'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ color, type = 'tailwind', anchor_stop, steps = 7 }) => {
    try {
      const rgb = parse(color)
      if (type === 'tailwind') {
        const anchor = anchor_stop != null ? Core.TW_STOPS.indexOf(anchor_stop) : null
        const scale = Core.tailwindScale(rgb, anchor)
        const at = anchor != null ? anchor : Core.nearestStopByL(Core.rgbToOklch(...rgb)[0])
        return text({
          type: 'tailwind',
          anchor_stop: Core.TW_STOPS[at],
          stops: scale.map((c, i) => {
            const white = Core.contrast(c, [255, 255, 255]), black = Core.contrast(c, [10, 10, 10])
            const best = white >= black ? { text: 'white', ratio: white } : { text: 'black', ratio: black }
            return { stop: Core.TW_STOPS[i], hex: lower(c), oklch: Core.fmt(c, 'oklch'), best_text: best.text, ratio: round(best.ratio, 2), wcag: Core.wcagTag(best.ratio) }
          }),
        })
      }
      const [h, s, v] = Core.rgbToHsv(...rgb)
      const cols = Core.scaleColors(type[0].toUpperCase() + type.slice(1), steps, { h, s, v })
      return text({ type, colors: cols.map((c) => lower(c)) })
    } catch (err) { return fail(err) }
  })

  server.registerTool('check_contrast', {
    title: 'Check contrast',
    description: 'The WCAG contrast ratio between two colours and whether the pair passes AA and AAA for normal and large text.',
    inputSchema: { foreground: Hex.describe('The text colour.'), background: Hex.describe('The colour behind it.') },
    annotations: { readOnlyHint: true },
  }, async ({ foreground, background }) => {
    try {
      const f = parse(foreground, 'foreground colour'), b = parse(background, 'background colour')
      const r = Core.contrast(f, b)
      return text({
        foreground: lower(f), background: lower(b), ratio: round(r, 2),
        rating: Core.wcagTag(r),
        normal_text: { AA: r >= 4.5, AAA: r >= 7 },
        large_text: { AA: r >= 3, AAA: r >= 4.5 },
      })
    } catch (err) { return fail(err) }
  })

  server.registerTool('describe_color', {
    title: 'Describe a colour',
    description: 'One colour in hex, RGB, HSL, HSV and OKLCH, with its name, its relative luminance, its contrast on white and black and the Tailwind stop it would sit at.',
    inputSchema: { color: Hex },
    annotations: readOnly,
  }, async ({ color }) => {
    try {
      const rgb = parse(color)
      const [name] = await namesFor([{ rgb, hex: Core.rgbToHex(...rgb) }])
      const [h, s, v] = Core.rgbToHsv(...rgb)
      return text({
        name, ...describe(rgb),
        tailwind_stop: Core.TW_STOPS[Core.nearestStopByL(Core.rgbToOklch(...rgb)[0])],
        open_in_wheel: `${WHEEL}?${Core.encodeState({ h, s, v, scheme: 'Pentadic', names: [name] })}`,
      })
    } catch (err) { return fail(err) }
  })

  server.registerTool('export_palette', {
    title: 'Export a palette',
    description: 'Builds a palette like make_palette and returns it as code: CSS custom properties, SCSS variables, JSON, a Tailwind colors block with a full 50 to 950 scale per colour, an SVG of swatches or a hex array. The names become the keys. The link opens the color wheel on the same palette, where the board and the wheel can be downloaded as images.',
    inputSchema: { ...paletteShape, format: z.enum(['css', 'scss', 'json', 'tailwind', 'svg', 'array']).describe('What to export.') },
    annotations: readOnly,
  }, async ({ format, ...input }) => {
    try {
      const { state, named } = await buildPalette(input)
      const tab = Core.TEXT_FORMATS.find((t) => t.toLowerCase() === format)
      const code = Core.exportText(tab, named, { scheme: state.scheme, variants: state.variants, anchors: {} })
      return text(`${code}\n\nOpen in the wheel: ${WHEEL}?${Core.encodeState(state)}`)
    } catch (err) { return fail(err) }
  })

  return server
}

export async function POST(req) {
  // The transport answers 406 unless the client accepts both JSON and an event
  // stream. This server only ever answers with JSON, so a client that asks for
  // one or neither is not turned away, which a connector check may do.
  const body = await req.text()
  let rpc = 'unparsed'
  try { rpc = JSON.parse(body).method || 'response' } catch { /* logged as unparsed */ }
  const headers = new Headers(req.headers)
  headers.set('accept', 'application/json, text/event-stream')
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await buildServer().connect(transport)
  const response = await transport.handleRequest(new Request(req.url, { method: 'POST', headers, body }))
  note(req, { rpc, status: response.status })
  const out = new Headers(response.headers)
  for (const [k, v] of Object.entries(CORS)) out.set(k, v)
  return new Response(response.body, { status: response.status, headers: out })
}

// A stateless server has no stream to open and no session to end. 405 is how
// the spec says "not offered here", and clients carry on with POST alone.
const notAllowed = (req) => { note(req, { status: 405 }); return new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS', ...CORS } }) }
export const GET = notAllowed
export const DELETE = notAllowed
export const OPTIONS = (req) => { note(req, { status: 204 }); return new Response(null, { status: 204, headers: CORS }) }
