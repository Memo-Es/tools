// The colour wheel's maths, with no page in it: conversions, harmonies,
// Tailwind style scales, WCAG contrast and the text exports. index.html loads
// it as a plain script and the MCP server (../api/mcp.mjs) requires it, so a
// palette comes out the same in both. There is no build step, which is why it
// is a classic script and not a module.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.ColorCore = factory()
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict'

  // ─── Color math ──────────────────────────────────────────────
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
  const mod360 = (h) => ((h % 360) + 360) % 360

  function hsvToRgb(h, s, v) { // h 0-360, s/v 0-1 -> r/g/b 0-255
    h = mod360(h); s = clamp(s, 0, 1); v = clamp(v, 0, 1)
    const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c
    let r = 0, g = 0, b = 0
    if (h < 60) { r = c; g = x } else if (h < 120) { r = x; g = c }
    else if (h < 180) { g = c; b = x } else if (h < 240) { g = x; b = c }
    else if (h < 300) { r = x; b = c } else { r = c; b = x }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
    let h = 0
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6
      else if (mx === g) h = (b - r) / d + 2
      else h = (r - g) / d + 4
      h *= 60; if (h < 0) h += 360
    }
    return [h, mx ? d / mx : 0, mx]
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
    let h = 0, s = 0
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1))
      if (mx === r) h = ((g - b) / d) % 6
      else if (mx === g) h = (b - r) / d + 2
      else h = (r - g) / d + 4
      h *= 60; if (h < 0) h += 360
    }
    return [h, s, l]
  }
  function hslToRgb(h, s, l) {
    h = mod360(h)
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2
    let r = 0, g = 0, b = 0
    if (h < 60) { r = c; g = x } else if (h < 120) { r = x; g = c }
    else if (h < 180) { g = c; b = x } else if (h < 240) { g = x; b = c }
    else if (h < 300) { r = x; b = c } else { r = c; b = x }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
  }
  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase()
  }
  function hexToRgb(hex) {
    hex = String(hex).replace('#', '').trim()
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
  }
  // OKLCH
  const _sl = (c) => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  function rgbToOklch(r, g, b) {
    r = _sl(r / 255); g = _sl(g / 255); b = _sl(b / 255)
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    let h = Math.atan2(B, A) * 180 / Math.PI; if (h < 0) h += 360
    return [L, Math.hypot(A, B), h]
  }
  const _ls = (c) => c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  // OKLCH -> sRGB, gamut-mapped: if the requested chroma is out of sRGB, reduce
  // chroma (keeping L and hue) until it fits - avoids hue-shift on clipping.
  function oklchToRgb(L, C, h) {
    const hr = h * Math.PI / 180, ca = Math.cos(hr), cb = Math.sin(hr)
    function lin(cc) {
      const a = cc * ca, b = cc * cb
      const l_ = L + 0.3963377774 * a + 0.2158037573 * b, m_ = L - 0.1055613458 * a - 0.0638541728 * b, s_ = L - 0.0894841775 * a - 1.2914855480 * b
      const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_
      return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
    }
    const ok = (rgb) => rgb.every((c) => c >= -0.001 && c <= 1.001)
    let rgb = lin(C)
    if (!ok(rgb)) { let lo = 0, hi = C; for (let k = 0; k < 18; k++) { const mid = (lo + hi) / 2; if (ok(lin(mid))) lo = mid; else hi = mid } rgb = lin(lo) }
    return rgb.map((c) => Math.round(clamp(_ls(clamp(c, 0, 1)), 0, 1) * 255))
  }

  function fmt(rgb, mode) {
    const [r, g, b] = rgb
    if (mode === 'rgb') return `rgb(${r}, ${g}, ${b})`
    if (mode === 'hsl') { const [h, s, l] = rgbToHsl(r, g, b); return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)` }
    if (mode === 'hsv') { const [h, s, v] = rgbToHsv(r, g, b); return `hsv(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(v * 100)}%)` }
    if (mode === 'oklch') { const [L, C, h] = rgbToOklch(r, g, b); return `oklch(${L.toFixed(2)} ${C.toFixed(2)} ${Math.round(h)})` }
    return rgbToHex(r, g, b)
  }

  // ─── Harmony schemes (hue offsets from base) ─────────────────
  const SCHEMES = {
    'Analogous': [0, 30, 60],
    'Complementary': [0, 180],
    'Split Complementary': [0, 150, 210],
    'Double Split Complementary': [0, 30, 330, 150, 210],
    'Triadic': [0, 120, 240],
    'Rectangle': [0, 60, 180, 240],
    'Tetradic': [0, 90, 180, 270],
    'Square': [0, 90, 180, 270],
    'Pentadic': [0, 72, 144, 216, 288],
  }
  const SCHEME_ORDER = ['Analogous', 'Complementary', 'Double Split Complementary', 'Rectangle', 'Split Complementary', 'Tetradic', 'Triadic', 'Square', 'Pentadic']

  // Default swatch names derived from hue, the offline fallback for the real names.
  const HUE_NAMES = [[0, 'Red'], [15, 'Scarlet'], [30, 'Orange'], [45, 'Amber'], [60, 'Yellow'], [75, 'Lime'], [95, 'Green'], [140, 'Emerald'], [165, 'Teal'], [185, 'Cyan'], [200, 'Sky'], [220, 'Blue'], [245, 'Indigo'], [265, 'Violet'], [285, 'Purple'], [310, 'Magenta'], [330, 'Pink'], [348, 'Rose'], [360, 'Red']]
  function hueName(h) { h = mod360(h); let best = 'Color'; for (const [deg, n] of HUE_NAMES) { if (h >= deg) best = n; else break } return best }

  // Soft = pale tint, Vivid = saturated punch: derivatives of a main hue.
  function softVivid(rgb) {
    const [h] = rgbToHsv(...rgb)
    return { soft: hsvToRgb(h, 0.16, 1.0), vivid: hsvToRgb(h, 0.92, 0.94) }
  }

  // The 5th colour option is only offered on Tetradic.
  const EXTRA_SCHEME = 'Tetradic'
  // Default the 5th colour into the largest hue gap, for the smoothest 5 stop gradient.
  function gapMidpoint(scheme) {
    const offs = SCHEMES[scheme].slice().sort((a, b) => a - b)
    let best = 0, bestGap = -1
    for (let i = 0; i < offs.length; i++) {
      const a = offs[i], b = (i + 1 < offs.length) ? offs[i + 1] : offs[0] + 360
      if (b - a > bestGap) { bestGap = b - a; best = mod360((a + b) / 2) }
    }
    return best
  }
  function extraEnabled(st) { return st.scheme === EXTRA_SCHEME && st.extra !== null && st.extra !== undefined }
  function currentOffsets(st) {
    const offs = SCHEMES[st.scheme].slice()
    if (extraEnabled(st)) offs.push(st.extra)
    return offs
  }
  // st is { h, s, v, scheme, extra }: the base in HSV, a scheme name and an
  // optional hue offset for the fifth colour.
  function schemeColors(st) {
    const offs = currentOffsets(st)
    return offs.map((off, i) => {
      const rgb = hsvToRgb(st.h + off, st.s, st.v)
      return { off, rgb, hex: rgbToHex(...rgb), isExtra: extraEnabled(st) && i === offs.length - 1 }
    })
  }

  // ─── Scales (shades / tints / tones / tailwind ...) ──────────
  function mix(rgb, target, t) { return rgb.map((c, i) => Math.round(c + (target[i] - c) * t)) }

  // ─── Tailwind 50–950 scale (OKLCH, data-driven) ────────────
  // Lightness + chroma curves averaged from six real Tailwind v3 palettes,
  // in OKLCH. The picked colour is anchored at the stop nearest its perceptual
  // lightness (a bright colour lands at 400, not 500 - matching uicolors); the
  // L curve is rescaled to pass through it, chroma follows the Tailwind bell
  // (vivid mids, calmer ends) scaled to the input, hue stays constant, and
  // out-of-gamut chroma is mapped down rather than clipped.
  const TW_STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
  const TW_OKL = [0.978, 0.949, 0.904, 0.839, 0.766, 0.689, 0.598, 0.514, 0.446, 0.395, 0.282]
  const TW_CW = [0.104, 0.242, 0.454, 0.708, 0.912, 1.0, 0.981, 0.887, 0.747, 0.623, 0.432]
  function nearestStopByL(L0) { let ai = 0, bd = 1e9; TW_OKL.forEach((tl, i) => { const d = Math.abs(tl - L0); if (d < bd) { bd = d; ai = i } }); return ai }
  function tailwindScale(rgb, forcedAi) {
    const [L0, C0, h0] = rgbToOklch(...rgb)
    const ai = (forcedAi != null) ? forcedAi : nearestStopByL(L0)
    const Lmax = TW_OKL[0], Lmin = TW_OKL[TW_OKL.length - 1]
    return TW_OKL.map((tl, i) => {
      if (i === ai) return rgb.slice() // exact picked colour at its stop
      let L
      if (i < ai) { const t = (Lmax - tl) / (Lmax - TW_OKL[ai]); L = Lmax + (L0 - Lmax) * t }
      else { const t = (TW_OKL[ai] - tl) / (TW_OKL[ai] - Lmin); L = L0 + (Lmin - L0) * t }
      const C = C0 * (TW_CW[i] / TW_CW[ai])
      return oklchToRgb(L, C, h0)
    })
  }
  // A scale type of the scale bar: Shades, Tints, Tones, Tailwind or a scheme name.
  const SCALE_TYPES = ['Tailwind', 'Shades', 'Tints', 'Tones', 'Analogous', 'Complementary', 'Split Complementary', 'Triadic', 'Tetradic', 'Square']
  function scaleColors(type, n, st) {
    const rgb = hsvToRgb(st.h, st.s, st.v)
    const out = []
    if (type === 'Shades') { for (let i = 0; i < n; i++) out.push(mix(rgb, [0, 0, 0], i / (n - 1) * 0.92)) }
    else if (type === 'Tints') { for (let i = 0; i < n; i++) out.push(mix(rgb, [255, 255, 255], i / (n - 1) * 0.92)) }
    else if (type === 'Tones') { const g = mix(rgb, [128, 128, 128], 1); for (let i = 0; i < n; i++) out.push(mix(rgb, g, i / (n - 1) * 0.9)) }
    else if (type === 'Tailwind') { out.push(...tailwindScale(rgb)) }
    else if (SCHEMES[type]) { out.push(...SCHEMES[type].map((o) => hsvToRgb(st.h + o, st.s, st.v))) }
    return out
  }

  // ─── WCAG contrast ───────────────────────────────────────────
  function relLum(rgb) { const [r, g, b] = rgb.map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  function contrast(a, b) { const l1 = relLum(a), l2 = relLum(b); const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05) }
  function wcagTag(r) { return r >= 7 ? 'AAA' : r >= 4.5 ? 'AA' : r >= 3 ? 'AA Lg' : '—' }

  // ─── Text exports ────────────────────────────────────────────
  const slug = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'color'
  // cols are schemeColors() entries with a name added. Each name is used once
  // per palette, so a repeat gets -2, -3 and so on.
  function nameColors(cols) {
    const seen = {}
    return cols.map((c) => {
      const base = slug(c.name)
      seen[base] = (seen[base] || 0) + 1
      return { ...c, slug: base, key: seen[base] > 1 ? base + '-' + seen[base] : base, sv: softVivid(c.rgb) }
    })
  }
  const TEXT_FORMATS = ['CSS', 'SCSS', 'JSON', 'Tailwind', 'SVG', 'Array']
  // opts: { scheme, variants, anchors } where anchors maps a colour's index to a stop index.
  function exportText(tab, cols, opts) {
    const o = opts || {}
    const named = nameColors(cols)
    const hex = (rgb) => rgbToHex(...rgb).toLowerCase()
    if (tab === 'CSS') {
      const out = []; named.forEach((c) => { out.push(`  --${c.key}: ${c.hex.toLowerCase()};`); if (o.variants) { out.push(`  --${c.key}-soft: ${hex(c.sv.soft)};`); out.push(`  --${c.key}-vivid: ${hex(c.sv.vivid)};`) } })
      return ':root {\n' + out.join('\n') + '\n}'
    }
    if (tab === 'SCSS') {
      const out = []; named.forEach((c) => { out.push(`$${c.key}: ${c.hex.toLowerCase()};`); if (o.variants) { out.push(`$${c.key}-soft: ${hex(c.sv.soft)};`); out.push(`$${c.key}-vivid: ${hex(c.sv.vivid)};`) } })
      return out.join('\n')
    }
    if (tab === 'JSON') {
      return JSON.stringify({ scheme: o.scheme, colors: named.map((c) => ({
        name: c.name, key: c.key, hex: c.hex.toLowerCase(),
        ...(o.variants ? { soft: hex(c.sv.soft), vivid: hex(c.sv.vivid) } : {}),
      })) }, null, 2)
    }
    if (tab === 'Tailwind') {
      // Full 50–950 scale per named colour, ready for theme.extend.colors.
      const out = ['colors: {']
      named.forEach((c, i) => {
        const scale = tailwindScale(c.rgb, (o.anchors && o.anchors[i] != null) ? o.anchors[i] : null)
        out.push(`  '${c.key}': {`)
        TW_STOPS.forEach((stop, si) => { out.push(`    '${stop}': '${hex(scale[si])}',`) })
        out.push('  },')
      })
      out.push('}')
      return out.join('\n')
    }
    if (tab === 'Array') {
      const all = []; named.forEach((c) => { all.push(c.hex.toLowerCase()); if (o.variants) { all.push(hex(c.sv.soft)); all.push(hex(c.sv.vivid)) } })
      return '[' + all.map((h) => `"${h}"`).join(', ') + ']'
    }
    if (tab === 'SVG') {
      const w = 120
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * named.length}" height="140" viewBox="0 0 ${w * named.length} 140">\n` +
        named.map((c, i) => `  <rect x="${i * w}" y="0" width="${w}" height="140" fill="${c.hex.toLowerCase()}"/>`).join('\n') + '\n</svg>'
    }
    return ''
  }

  // ─── A palette in an address ─────────────────────────────────
  // ?base=eab308&scheme=Pentadic&variants=1&extra=135&names=Gold|Emerald
  // Only the base, the harmony, the fifth colour, the variants switch and the
  // names are carried; a link opens the wheel on that palette and nothing else.
  function encodeState(st) {
    const q = new URLSearchParams()
    q.set('base', rgbToHex(...hsvToRgb(st.h, st.s, st.v)).slice(1).toLowerCase())
    q.set('scheme', st.scheme)
    if (st.variants) q.set('variants', '1')
    if (st.scheme === EXTRA_SCHEME && st.extra !== null && st.extra !== undefined) q.set('extra', String(Math.round(mod360(st.extra))))
    const names = (st.names || []).map((n) => String(n || '').replace(/\|/g, ' ').trim())
    if (names.some(Boolean)) q.set('names', names.join('|'))
    return q.toString()
  }
  // Returns null when the address carries no palette, else the parts it names.
  // Anything that does not check out is left out rather than guessed at.
  function decodeState(search) {
    const q = new URLSearchParams(search)
    const rgb = q.has('base') ? hexToRgb(q.get('base')) : null
    if (!rgb) return null
    const [h, s, v] = rgbToHsv(...rgb)
    const out = { h, s, v }
    const scheme = q.get('scheme')
    if (scheme && Object.prototype.hasOwnProperty.call(SCHEMES, scheme)) out.scheme = scheme
    if (q.get('variants') === '1') out.variants = true
    const extra = q.has('extra') ? Number(q.get('extra')) : NaN
    if (Number.isFinite(extra) && (out.scheme || '') === EXTRA_SCHEME) out.extra = mod360(extra)
    if (q.has('names')) {
      const names = {}
      q.get('names').split('|').forEach((n, i) => { n = n.trim().slice(0, 40); if (n) names[i] = n })
      out.names = names
    }
    return out
  }

  return {
    clamp, mod360, hsvToRgb, rgbToHsv, rgbToHsl, hslToRgb, rgbToHex, hexToRgb, rgbToOklch, oklchToRgb, fmt,
    SCHEMES, SCHEME_ORDER, HUE_NAMES, hueName, softVivid, EXTRA_SCHEME, gapMidpoint, extraEnabled, currentOffsets, schemeColors,
    mix, TW_STOPS, TW_OKL, TW_CW, nearestStopByL, tailwindScale, SCALE_TYPES, scaleColors,
    relLum, contrast, wcagTag, slug, nameColors, TEXT_FORMATS, exportText, encodeState, decodeState,
  }
})
