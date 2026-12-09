/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  // Chromium is a native binary that has to sit on disk when the function
  // runs, so it stays out of the bundle and is copied in beside the route
  // that launches it.
  serverExternalPackages: ['@sparticuz/chromium', 'puppeteer-core'],
  outputFileTracingIncludes: {
    '/mcp': ['./node_modules/@sparticuz/chromium/bin/**/*'],
  },
}
