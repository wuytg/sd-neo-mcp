// 8 个工具 dispatch 的单元测试
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';

import { NeoClient, SdApiError } from '../src/core/client.js';
import type { NeoConfig } from '../src/core/config.js';

vi.mock('../src/core/transport.js', () => ({
  runGeneration: vi.fn(),
  initTransport: vi.fn().mockResolvedValue({ mode: 'async' }),
}));

import { runGeneration } from '../src/core/transport.js';
import { dispatch } from '../src/core/tools.js';
import type { ToolContext, ToolError, GenerateResult, ModelsResult, SwitchModelResult, ProgressResult, TagResult, UpscaleResult } from '../src/core/tools.js';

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
    outputDir: '/tmp/sd-neo-test-output',
    config: cfg,
    ...overrides,
  };
}

const mockRunGeneration = vi.mocked(runGeneration);

beforeEach(() => {
  vi.restoreAllMocks();
  mockRunGeneration.mockReset();
});

describe('generate_image', () => {
  it('happy path: 返回 GenerateResult 含 paths + task_id', async () => {
    mockRunGeneration.mockResolvedValue({
      mode: 'async',
      task_id: 't1',
      status: 'done',
      paths: ['/out/sd_1.png'],
      info: 'info1',
    });

    const ctx = makeCtx();
    const result = await dispatch('generate_image', { prompt: 'a cat' }, ctx) as GenerateResult;

    expect(result.paths).toEqual(['/out/sd_1.png']);
    expect(result.task_id).toBe('t1');
    expect(result.mode).toBe('async');
  });

  it('with config defaults: SD_DEFAULT_STEPS=30, SD_DEFAULT_CFG=7', async () => {
    mockRunGeneration.mockResolvedValue({ mode: 'sync', paths: [], info: '' });

    const cfg = makeConfig({ SD_DEFAULT_STEPS: 30, SD_DEFAULT_CFG: 7 });
    const ctx = makeCtx({ config: cfg });
    await dispatch('generate_image', { prompt: 'test' }, ctx);

    const payload = mockRunGeneration.mock.calls[0]![1] as Record<string, unknown>;
    expect(payload.steps).toBe(30);
    expect(payload.cfg_scale).toBe(7);
  });

  it('args override defaults: steps=20 覆盖 config 默认', async () => {
    mockRunGeneration.mockResolvedValue({ mode: 'sync', paths: [], info: '' });

    const cfg = makeConfig({ SD_DEFAULT_STEPS: 30, SD_DEFAULT_CFG: 7 });
    const ctx = makeCtx({ config: cfg });
    await dispatch('generate_image', { prompt: 'test', steps: 20 }, ctx);

    const payload = mockRunGeneration.mock.calls[0]![1] as Record<string, unknown>;
    expect(payload.steps).toBe(20);
    expect(payload.cfg_scale).toBe(7);
  });

  it('subfolder sanitize: 合法拼接 /batch/1', async () => {
    mockRunGeneration.mockResolvedValue({ mode: 'sync', paths: [], info: '' });

    const ctx = makeCtx({ outputDir: '/out' });
    await dispatch('generate_image', { prompt: 'test', subfolder: 'batch/1' }, ctx);

    const opts = mockRunGeneration.mock.calls[0]![2] as { outputDir: string };
    expect(opts.outputDir).toBe(path.join('/out', 'batch/1'));
  });

  it('subfolder sanitize: 非法段返回 ToolError', async () => {
    const ctx = makeCtx();
    const result = await dispatch('generate_image', { prompt: 'test', subfolder: 'BAD' }, ctx) as ToolError;

    expect(result.error).toBe('invalid_subfolder');
  });

  it('subfolder sanitize: 图片扩展名结尾返回 ToolError', async () => {
    mockRunGeneration.mockResolvedValue({ mode: 'sync', paths: [], info: '' });
    const ctx = makeCtx();
    const result = await dispatch('generate_image', { prompt: 'test', subfolder: 'a.png' }, ctx) as ToolError;
    expect(result.error).toBe('invalid_subfolder');
  });
});

describe('image_to_image', () => {
  it('happy path: init_images 为 b64 数组', async () => {
    mockRunGeneration.mockResolvedValue({ mode: 'sync', paths: ['/out/img.png'], info: 'info' });
    const encodeSpy = vi.spyOn(NeoClient, 'encodeFile').mockResolvedValue('b64data');

    const ctx = makeCtx();
    const result = await dispatch('image_to_image', {
      input_images: ['/img1.png'],
      prompt: 'a dog',
    }, ctx) as GenerateResult;

    expect(encodeSpy).toHaveBeenCalledWith('/img1.png');
    expect(result.paths).toEqual(['/out/img.png']);
    const payload = mockRunGeneration.mock.calls[0]![1] as Record<string, unknown>;
    expect(payload.init_images).toEqual(['b64data']);

    encodeSpy.mockRestore();
  });

  it('file not found: 返回 ToolError', async () => {
    const encodeSpy = vi.spyOn(NeoClient, 'encodeFile').mockRejectedValue(new Error('ENOENT'));

    const ctx = makeCtx();
    const result = await dispatch('image_to_image', {
      input_images: ['/missing.png'],
      prompt: 'test',
    }, ctx) as ToolError;

    expect(result.error).toBe('file_not_found');
    encodeSpy.mockRestore();
  });
});

describe('list_models', () => {
  it('标记 is_active 正确', async () => {
    const stub = createStubClient({
      listModels: vi.fn().mockResolvedValue([
        { title: 'model_a.safetensors', model_name: 'model_a' },
        { title: 'model_b.safetensors', model_name: 'model_b' },
      ]),
      getOptions: vi.fn().mockResolvedValue({ sd_model_checkpoint: 'model_a.safetensors' }),
    });

    const ctx = makeCtx({ client: stub as unknown as NeoClient });
    const result = await dispatch('list_models', {}, ctx) as ModelsResult;

    expect(result.models).toHaveLength(2);
    expect(result.models[0]!.is_active).toBe(true);
    expect(result.models[1]!.is_active).toBe(false);
  });
});

describe('switch_model', () => {
  it('success: setOptions resolve → success=true', async () => {
    const stub = createStubClient({
      setOptions: vi.fn().mockResolvedValue(undefined),
      unloadCheckpoint: vi.fn().mockResolvedValue(undefined),
    });

    const ctx = makeCtx({ client: stub as unknown as NeoClient });
    const result = await dispatch('switch_model', { model_name: 'new_model' }, ctx) as SwitchModelResult;

    expect(result.success).toBe(true);
    expect(result.model_name).toBe('new_model');
  });

  it('failure: setOptions 抛 SdApiError → success=false', async () => {
    const stub = createStubClient({
      setOptions: vi.fn().mockRejectedValue(new SdApiError(500, '/options', null)),
    });

    const ctx = makeCtx({ client: stub as unknown as NeoClient });
    const result = await dispatch('switch_model', { model_name: 'bad_model' }, ctx) as SwitchModelResult;

    expect(result.success).toBe(false);
    expect(result.model_name).toBe('bad_model');
  });
});

describe('get_progress', () => {
  it('with task_id: 返回 status + queue_position', async () => {
    const stub = createStubClient({
      asTaskPosition: vi.fn().mockResolvedValue({
        success: true,
        data: { status: 'running', position: 2 },
      }),
    });

    const ctx = makeCtx({ client: stub as unknown as NeoClient });
    const result = await dispatch('get_progress', { task_id: 't1' }, ctx) as ProgressResult;

    expect(result.status).toBe('running');
    expect(result.queue_position).toBe(2);
    expect(result.task_id).toBe('t1');
  });

  it('without task_id: 返回 progress', async () => {
    const stub = createStubClient({
      getProgress: vi.fn().mockResolvedValue({ progress: 0.5, eta_relative: 10 }),
    });

    const ctx = makeCtx({ client: stub as unknown as NeoClient });
    const result = await dispatch('get_progress', {}, ctx) as ProgressResult;

    expect(result.progress).toBe(0.5);
    expect(result.eta_relative).toBe(10);
  });
});

describe('interrogate_image', () => {
  it('返回 tags 降序排列', async () => {
    const encodeSpy = vi.spyOn(NeoClient, 'encodeFile').mockResolvedValue('b64img');
    const stub = createStubClient({
      interrogateTagger: vi.fn().mockResolvedValue({
        caption: { '1girl': 0.95, 'solo': 0.8 },
      }),
    });

    const ctx = makeCtx({ client: stub as unknown as NeoClient });
    const result = await dispatch('interrogate_image', { image: '/img.png' }, ctx) as TagResult;

    expect(result.tags).toHaveLength(2);
    expect(result.tags[0]!.name).toBe('1girl');
    expect(result.tags[0]!.score).toBe(0.95);
    expect(result.tags[1]!.name).toBe('solo');
    expect(result.tags[1]!.score).toBe(0.8);

    encodeSpy.mockRestore();
  });
});

describe('upscale_images', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-neo-ups-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('happy path: 写盘后返回 paths', async () => {
    const encodeSpy = vi.spyOn(NeoClient, 'encodeFile').mockResolvedValue('b64img');
    const decodeSpy = vi.spyOn(NeoClient, 'decodeToFile').mockResolvedValue(undefined);
    const stub = createStubClient({
      extraBatchImages: vi.fn().mockResolvedValue({
        images: ['b64result'],
        html_info: '',
      }),
    });

    const ctx = makeCtx({ client: stub as unknown as NeoClient, outputDir: tmpDir });
    const result = await dispatch('upscale_images', { images: ['/img.png'] }, ctx);

    if ('error' in result) {
      expect.unreachable(`Got ToolError: ${result.error} - ${result.message}`);
    }
    const upscaleResult = result as UpscaleResult;
    expect(upscaleResult.paths).toHaveLength(1);
    expect(upscaleResult.paths[0]).toContain('upscaled_');
    expect(decodeSpy).toHaveBeenCalled();

    encodeSpy.mockRestore();
    decodeSpy.mockRestore();
  });
});
