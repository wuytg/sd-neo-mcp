// MCP stdio 服务器入口，注册 8 个工具并接线 dispatch
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NeoClient, SdApiError } from '../core/client.js';
import type { TransportMode } from '../core/transport.js';
import { initTransport } from '../core/transport.js';
import { loadConfig, resolveOutputDir } from '../core/config.js';
import type { NeoConfig } from '../core/config.js';
import { TOOL_DEFINITIONS } from '../core/schema.js';
import type { ToolName } from '../core/tools.js';
import { TOOL_NAMES, dispatch } from '../core/tools.js';
import type { ToolContext, ToolError } from '../core/tools.js';

export function makeToolContext(cfg: NeoConfig, client: NeoClient): ToolContext {
  return { client, outputDir: resolveOutputDir(cfg), config: cfg };
}

export async function handleListTools(): Promise<{ tools: readonly typeof TOOL_DEFINITIONS[number][] }> {
  return { tools: TOOL_DEFINITIONS };
}

export async function handleCallTool(
  params: { name: string; arguments?: Record<string, unknown> },
  ctx: ToolContext,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  const name = params.name;
  const args = params.arguments ?? {};

  if (!TOOL_NAMES.includes(name as ToolName)) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'unknown_tool', message: `未知工具: ${name}`, hint: `可用工具: ${TOOL_NAMES.join(', ')}` }, null, 2) }],
      isError: true,
    };
  }

  try {
    const result = await dispatch(name as ToolName, args, ctx);

    if ('error' in result) {
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: true,
      };
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  } catch (err: unknown) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'internal_error', message: err instanceof Error ? err.message : String(err) }, null, 2) }],
      isError: true,
    };
  }
}

export async function main(): Promise<void> {
  const cfg = loadConfig();
  const client = new NeoClient(cfg);

  let mode: TransportMode = 'sync';
  try {
    const transportResult = await initTransport(client);
    mode = transportResult.mode;
  } catch (e: unknown) {
    process.stderr.write(
      `[sd-neo] 无法连接 NEO (url=${cfg.SD_WEBUI_URL})，MCP 服务器仍将启动但工具调用会失败\n`,
    );
  }

  const ctx = makeToolContext(cfg, client);

  const server = new Server(
    { name: 'sd-neo', version: '0.0.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => handleListTools());

  server.setRequestHandler(CallToolRequestSchema, (request) => {
    const params = request.params as { name: string; arguments?: Record<string, unknown> };
    return handleCallTool(params, ctx);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.stderr.write(`[sd-neo] MCP server ready (mode=${mode}, url=${cfg.SD_WEBUI_URL}, output=${ctx.outputDir})\n`);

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
