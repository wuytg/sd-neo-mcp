// MCP server handler 单元测试
import { describe, it, expect, vi, beforeEach } from 'vitest';
import path from 'node:path';

import { NeoClient, SdApiError } from '../src/core/client.js';
import type { NeoConfig } from '../src/core/config.js';
import { TOOL_DEFINITIONS } from '../src/core/schema.js';
import type { ToolContext } from '../src/core/tools.js';

vi.mock('../src/core/transport.js', () => ({
  runGeneration: vi.fn(),
  initTransport: vi.fn().mockResolvedValue({ mode: 'async' }),
}));

import { handleListTools, handleCallTool, makeToolContext } from '../src/mcp/server.js';

function makeConfig(overrides?: Partial<NeoConfig>): NeoConfig {
  return {
    SD_WEBUI_URL: 'http://127.0.0.1:7860',
    SD_OUTPUT_DIR: './output',
    SD_GEN_TIMEOUT: 600000,
    SD_ASYNC_POLL_INTERVAL: 1500,
    SD_REQUEST_TIMEOUT: 300000,
    ...overrides,
  } as NeoConfig;
}

interface StubClient {
  cfg: NeoConfig;
  listModels: ReturnType<typeof vi.fn>;
  getOptions: ReturnType<typeof vi.fn>;
  setOptions: ReturnType<typeof vi.fn>;
  unloadCheckpoint: ReturnType<typeof vi.fn>;
  listLoras: ReturnType<typeof vi.fn>;
  getProgress: ReturnType<typeof vi.fn>;
  asTaskPosition: ReturnType<typeof vi.fn>;
  extraBatchImages: ReturnType<typeof vi.fn>;
  interrogateTagger: ReturnType<typeof vi.fn>;
}

function createStubClient(overrides: Partial<StubClient> = {}): StubClient {
  return {
    cfg: makeConfig(),
    listModels: vi.fn(),
    getOptions: vi.fn(),
    setOptions: vi.fn(),
    unloadCheckpoint: vi.fn(),
    listLoras: vi.fn(),
    getProgress: vi.fn(),
    asTaskPosition: vi.fn(),
    extraBatchImages: vi.fn(),
    interrogateTagger: vi.fn(),
    ...overrides,
  };
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  const cfg = makeConfig();
  return {
    client: createStubClient() as unknown as NeoClient,
    outputDir: path.resolve('./output'),
    config: cfg,
    ...overrides,
  };
}

describe('handleListTools', () => {
  it('返回 8 个工具，name 集合与 TOOL_DEFINITIONS 一致', async () => {
    const result = await handleListTools();
    expect(result.tools).toHaveLength(8);
    const names = result.tools.map((t) => t.name);
    const expectedNames = TOOL_DEFINITIONS.map((t) => t.name);
    expect(names.sort()).toEqual(expectedNames.sort());
  });
});

describe('handleCallTool', () => {
  let ctx: ToolContext;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('list_models happy path: 返回 content 含 is_active，isError 未设', async () => {
    const stub = createStubClient({
      listModels: vi.fn().mockResolvedValue([
        { title: 'model_a.safetensors', model_name: 'model_a' },
      ]),
      getOptions: vi.fn().mockResolvedValue({ sd_model_checkpoint: 'model_a.safetensors' }),
    });
    ctx = makeCtx({ client: stub as unknown as NeoClient });

    const result = await handleCallTool({ name: 'list_models', arguments: {} }, ctx);
    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.models[0].is_active).toBe(true);
  });

  it('switch_model success: isError=false，text 含 success:true', async () => {
    const stub = createStubClient({
      setOptions: vi.fn().mockResolvedValue(undefined),
      unloadCheckpoint: vi.fn().mockResolvedValue(undefined),
    });
    ctx = makeCtx({ client: stub as unknown as NeoClient });

    const result = await handleCallTool({ name: 'switch_model', arguments: { model_name: 'new_model' } }, ctx);
    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.success).toBe(true);
  });

  it('switch_model failure: dispatch 返回 {success:false} 非 ToolError → isError=false', async () => {
    const stub = createStubClient({
      setOptions: vi.fn().mockRejectedValue(new SdApiError(500, '/options', null)),
    });
    ctx = makeCtx({ client: stub as unknown as NeoClient });

    const result = await handleCallTool({ name: 'switch_model', arguments: { model_name: 'bad_model' } }, ctx);
    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.success).toBe(false);
  });

  it('generate_image happy path: text 含 paths，isError=false', async () => {
    const { runGeneration } = await import('../src/core/transport.js');
    vi.mocked(runGeneration).mockResolvedValue({
      mode: 'sync',
      paths: ['/out/sd_1.png'],
      info: 'info',
    });

    ctx = makeCtx();
    const result = await handleCallTool({ name: 'generate_image', arguments: { prompt: 'cat' } }, ctx);
    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.paths).toEqual(['/out/sd_1.png']);
  });

  it('未知工具名: isError=true，text 含 unknown_tool', async () => {
    ctx = makeCtx();
    const result = await handleCallTool({ name: 'foobar', arguments: {} }, ctx);
    expect(result.isError).toBe(true);
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.error).toBe('unknown_tool');
  });

  it('image_to_image file not found: isError=true，text 含 file_not_found', async () => {
    const encodeSpy = vi.spyOn(NeoClient, 'encodeFile').mockRejectedValue(new Error('ENOENT'));

    ctx = makeCtx();
    const result = await handleCallTool({ name: 'image_to_image', arguments: { input_images: ['/nonexistent.png'], prompt: 'x' } }, ctx);
    expect(result.isError).toBe(true);
    const parsed = JSON.parse(result.content[0]!.text);
    expect(parsed.error).toBe('file_not_found');

    encodeSpy.mockRestore();
  });

  it('makeToolContext 返回正确结构: outputDir 为绝对路径', () => {
    const cfg = makeConfig({ SD_OUTPUT_DIR: './output' });
    const client = new NeoClient(cfg);
    const ctx = makeToolContext(cfg, client);

    expect(ctx.client).toBe(client);
    expect(ctx.config).toBe(cfg);
    expect(path.isAbsolute(ctx.outputDir)).toBe(true);
    expect(ctx.outputDir).toBe(path.resolve('./output'));
  });
});
