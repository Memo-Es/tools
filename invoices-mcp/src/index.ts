#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { close } from './browser.js'
import { registerTools } from './server.js'

const server = new McpServer({ name: 'invoices', version: '0.1.0' })
registerTools(server)

const transport = new StdioServerTransport()
await server.connect(transport)

async function shutdown() {
  await close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
