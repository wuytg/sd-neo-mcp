// CLI 子命令单元测试
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { NeoClient, SdApiError } from '../src/core/client.js';
import type { NeoConfig } from '../src/core/config.js';

vi.mock('../src/core/transport.js', () => ({
  runGeneration: vi.fn(),
  initTransport: vi.fn().mockResolvedValue({ mode: 'async' }),
}));

const mockDispatch = vi.fn();
vi.mock('../src/core/tools.js', () => ({
  dispatch: (...args: unknown[]) => mockDispatch(...args),
  TOOL_NAMES: [
    'generate_image', 'image_to_image', 'list_models', 'switch_model',
    'list_loras', 'get_progress', 'upscale_images', 'interrogate_image',
  ],
}));

import { runCli, buildConfig } from '../src/mcp/../cli/index.js';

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

let stdoutOut: string;
let stderrOut: string;

beforeEach(() => {
  vi.restoreAllMocks();
  mockDispatch.mockReset();
  stdoutOut = '';
  stderrOut = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((data: string | Uint8Array) => {
    stdoutOut += String(data);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((data: string | Uint8Array) => {
    stderrOut += String(data);
    return true;
  });
});

describe('gen', () => {
  it('happy path: stdout 含路径，exitCode=0', async () => {
    mockDispatch.mockResolvedValue({ paths: ['/out/a.png'], mode: 'sync' });
    const result = await runCli(['gen', 'cat']);
    expect(result.exitCode).toBe(0);
    expect(stdoutOut).toContain('/out/a.png');
  });

  it('--json: stdout 含完整 JSON', async () => {
    mockDispatch.mockResolvedValue({ paths: ['/out/a.png'], task_id: 't1', mode: 'sync' });
    const result = await runCli(['gen', 'cat', '--json']);
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(stdoutOut.trim());
    expect(parsed.paths).toEqual(['/out/a.png']);
  });

  it('--no-wait: stdout 含 task_id', async () => {
    mockDispatch.mockResolvedValue({ task_id: 't1', status: 'pending', paths: [], mode: 'async' });
    const result = await runCli(['gen', 'cat', '--no-wait']);
    expect(result.exitCode).toBe(0);
    expect(stdoutOut.trim()).toBe('t1');
  });

  it('参数映射: --steps 20 --cfg 7 -W 1024', async () => {
    mockDispatch.mockResolvedValue({ paths: [], mode: 'sync' });
    await runCli(['gen', 'cat', '--steps', '20', '--cfg', '7', '-W', '1024']);
    expect(mockDispatch).toHaveBeenCalled();
    const args = mockDispatch.mock.calls[0]![1] as Record<string, unknown>;
    expect(args.prompt).toBe('cat');
    expect(args.steps).toBe(20);
    expect(args.cfg_scale).toBe(7);
    expect(args.width).toBe(1024);
  });

  it('ToolError: stderr 含 error，exitCode=1', async () => {
    mockDispatch.mockResolvedValue({ error: 'sd_api_error', message: 'network error' });
    const result = await runCli(['gen', 'cat']);
    expect(result.exitCode).toBe(1);
    expect(stderrOut).toContain('sd_api_error');
  });
});

describe('models', () => {
  it('list: stdout 含 models 数组', async () => {
    mockDispatch.mockResolvedValue({
      models: [{ title: 'a.safetensors', model_name: 'a', is_active: true }],
    });
    const result = await runCli(['models', 'list']);
    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(stdoutOut.trim());
    expect(parsed.models).toHaveLength(1);
  });

  it('switch success: exitCode=0', async () => {
    mockDispatch.mockResolvedValue({ model_name: 'a', success: true });
    const result = await runCli(['models', 'switch', 'a']);
    expect(result.exitCode).toBe(0);
    expect(stdoutOut).toContain('true');
  });

  it('switch failure: exitCode=0（业务失败非工具错误）', async () => {
    mockDispatch.mockResolvedValue({ model_name: 'a', success: false });
    const result = await runCli(['models', 'switch', 'a']);
    expect(result.exitCode).toBe(0);
    expect(stdoutOut).toContain('false');
  });
});

describe('status', () => {
  it('输出含 url/mode/active_model/lora_count', async () => {
    vi.spyOn(NeoClient.prototype, 'listModels').mockResolvedValue([
      { title: 'a.safetensors', model_name: 'a' },
    ]);
    vi.spyOn(NeoClient.prototype, 'getOptions').mockResolvedValue({ sd_model_checkpoint: 'a.safetensors' });
    vi.spyOn(NeoClient.prototype, 'listLoras').mockResolvedValue([
      { name: 'lora1' },
    ]);
    vi.spyOn(NeoClient.prototype, 'getProgress').mockResolvedValue({ progress: 0.5 });

    const result = await runCli(['status']);
    expect(result.exitCode).toBe(0);
    expect(stdoutOut).toContain('http://127.0.0.1:7860');
    expect(stdoutOut).toContain('a.safetensors');
    expect(stdoutOut).toContain('1');
  });
});

describe('未知命令', () => {
  it('exitCode 非 0', async () => {
    const result = await runCli(['foobar']);
    expect(result.exitCode).not.toBe(0);
  });
});

describe('buildConfig', () => {
  it('--url 覆盖 SD_WEBUI_URL', () => {
    const cfg = buildConfig({ url: 'http://other:7860' });
    expect(cfg.SD_WEBUI_URL).toBe('http://other:7860');
  });

  it('无覆盖时保留默认值', () => {
    const cfg = buildConfig({});
    expect(cfg.SD_WEBUI_URL).toBe('http://127.0.0.1:7860');
  });
});
