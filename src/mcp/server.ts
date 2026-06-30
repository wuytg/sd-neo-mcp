// MCP stdio 服务器入口
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TransportMode } from '../core/transport.js';
import { loadConfig } from '../core/config.js';

export async function main(): Promise<void> {
  const cfg = loadConfig();
  const mode: TransportMode = 'sync';

  const server = new Server(
    { name: 'sd-neo', version: '0.0.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));

  server.setRequestHandler(CallToolRequestSchema, () => ({
    content: [{ type: 'text' as const, text: 'not implemented' }],
  }));

  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.stderr.write(`[sd-neo] MCP server ready (mode=${mode}, url=${cfg.SD_WEBUI_URL})\n`);

  const shutdown = async (): Promise<void> => {
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const __filename = fileURLToPath(import.meta.url);
const __main = path.resolve(process.argv[1] ?? '');
if (path.resolve(__filename) === __main) {
  void main().catch((err: unknown) => {
    process.stderr.write(`${String(err)}\n`);
    process.exit(1);
  });
}
