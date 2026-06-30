// transport 层单元测试：mock client 验证 initTransport 与 runGeneration 行为
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { initTransport, runGeneration } from '../src/core/transport.js';
import { NeoClient, SdApiError } from '../src/core/client.js';
import type { Txt2ImgPayload } from '../src/core/client.js';
import type { NeoConfig } from '../src/core/config.js';

function makeConfig(overrides?: Partial<NeoConfig>): NeoConfig {
  return {
    SD_WEBUI_URL: 'http://127.0.0.1:7860',
    SD_OUTPUT_DIR: './output',
    SD_GEN_TIMEOUT: 500,
    SD_ASYNC_POLL_INTERVAL: 50,
    SD_REQUEST_TIMEOUT: 300000,
    ...overrides,
  } as NeoConfig;
}

interface StubClient {
  cfg: NeoConfig;
  asQueueStatus: ReturnType<typeof vi.fn>;
  asEnqueueTxt2img: ReturnType<typeof vi.fn>;
  asEnqueueImg2img: ReturnType<typeof vi.fn>;
  asTaskPosition: ReturnType<typeof vi.fn>;
  asTaskResults: ReturnType<typeof vi.fn>;
  asTask: ReturnType<typeof vi.fn>;
  txt2img: ReturnType<typeof vi.fn>;
  img2img: ReturnType<typeof vi.fn>;
}

function createStubClient(overrides: Partial<StubClient> = {}): StubClient {
  const cfg = makeConfig();
  return {
    cfg,
    asQueueStatus: vi.fn(),
    asEnqueueTxt2img: vi.fn(),
    asEnqueueImg2img: vi.fn(),
    asTaskPosition: vi.fn(),
    asTaskResults: vi.fn(),
    asTask: vi.fn(),
    txt2img: vi.fn(),
    img2img: vi.fn(),
    ...overrides,
  };
}

describe('initTransport', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  it('asQueueStatus resolve → async', async () => {
    const client = createStubClient({
      asQueueStatus: vi.fn().mockResolvedValue({ current_task_id: null, pending_tasks: [], total_pending_tasks: 0, paused: false }),
    });
    const result = await initTransport(client as unknown as NeoClient);
    expect(result.mode).toBe('async');
  });

  it('asQueueStatus reject SdApiError(404) → sync', async () => {
    const client = createStubClient({
      asQueueStatus: vi.fn().mockRejectedValue(new SdApiError(404, '/agent-scheduler/v1/queue', null)),
    });
    const result = await initTransport(client as unknown as NeoClient);
    expect(result.mode).toBe('sync');
  });

  it('asQueueStatus reject 其它错误 → sync + stderr 警告', async () => {
    const client = createStubClient({
      asQueueStatus: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    });
    const result = await initTransport(client as unknown as NeoClient);
    expect(result.mode).toBe('sync');
    expect(process.stderr.write).toHaveBeenCalledWith(
      expect.stringContaining('agent-scheduler probe failed'),
    );
  });
});

describe('runGeneration', () => {
  let tmpDir: string;

  beforeEach(async () => {
    vi.restoreAllMocks();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sd-neo-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('async wait=true: enqueue → poll(done at 3rd) → results(2 张) → paths 长 2', async () => {
    let pollCount = 0;
    const client = createStubClient({
      asQueueStatus: vi.fn().mockResolvedValue({ current_task_id: null, pending_tasks: [], total_pending_tasks: 0, paused: false }),
      asEnqueueTxt2img: vi.fn().mockResolvedValue({ task_id: 'task-1' }),
      asTaskPosition: vi.fn().mockImplementation(() => {
        pollCount++;
        if (pollCount < 3) {
          return Promise.resolve({ success: true, data: { status: 'pending', position: pollCount } });
        }
        return Promise.resolve({ success: true, data: { status: 'done', position: null } });
      }),
      asTaskResults: vi.fn().mockResolvedValue([
        { image: 'aGVsbG8=', infotext: 'info1' },
        { image: 'd29ybGQ=', infotext: 'info2' },
      ]),
    });

    const result = await runGeneration(client as unknown as NeoClient, { prompt: 'test' } as Txt2ImgPayload, {
      isImg2img: false,
      wait: true,
      outputDir: tmpDir,
      pollInterval: 10,
      genTimeoutMs: 5000,
    });

    expect(result.mode).toBe('async');
    expect(result.task_id).toBe('task-1');
    expect(result.status).toBe('done');
    expect(result.paths).toHaveLength(2);
    for (const p of result.paths) {
      const exists = await fs.access(p).then(() => true, () => false);
      expect(exists).toBe(true);
    }
  });

  it('async wait=false: 立即返回 status pending paths 空', async () => {
    const client = createStubClient({
      asQueueStatus: vi.fn().mockResolvedValue({ current_task_id: null, pending_tasks: [], total_pending_tasks: 0, paused: false }),
      asEnqueueTxt2img: vi.fn().mockResolvedValue({ task_id: 'task-2' }),
    });

    const result = await runGeneration(client as unknown as NeoClient, { prompt: 'test' } as Txt2ImgPayload, {
      isImg2img: false,
      wait: false,
      outputDir: tmpDir,
      pollInterval: 10,
      genTimeoutMs: 5000,
    });

    expect(result.mode).toBe('async');
    expect(result.status).toBe('pending');
    expect(result.paths).toHaveLength(0);
  });

  it('async 超时: 一直 pending → status timeout', async () => {
    const client = createStubClient({
      asQueueStatus: vi.fn().mockResolvedValue({ current_task_id: null, pending_tasks: [], total_pending_tasks: 0, paused: false }),
      asEnqueueTxt2img: vi.fn().mockResolvedValue({ task_id: 'task-3' }),
      asTaskPosition: vi.fn().mockResolvedValue({ success: true, data: { status: 'pending', position: 1 } }),
    });

    const result = await runGeneration(client as unknown as NeoClient, { prompt: 'test' } as Txt2ImgPayload, {
      isImg2img: false,
      wait: true,
      outputDir: tmpDir,
      pollInterval: 10,
      genTimeoutMs: 80,
    });

    expect(result.mode).toBe('async');
    expect(result.status).toBe('timeout');
  });

  it('sync: txt2img resolve 1 张 → 写盘 → paths 长 1', async () => {
    const client = createStubClient({
      asQueueStatus: vi.fn().mockRejectedValue(new SdApiError(404, '/agent-scheduler/v1/queue', null)),
      txt2img: vi.fn().mockResolvedValue({
        images: ['aGVsbG8='],
        parameters: {},
        info: 'sync-info',
      }),
    });

    const result = await runGeneration(client as unknown as NeoClient, { prompt: 'test' } as Txt2ImgPayload, {
      isImg2img: false,
      wait: true,
      outputDir: tmpDir,
      genTimeoutMs: 5000,
    });

    expect(result.mode).toBe('sync');
    expect(result.paths).toHaveLength(1);
    expect(result.info).toBe('sync-info');
  });

  it('sync 超时: txt2img 抛 AbortError → 返回 timeout 不抛', async () => {
    const client = createStubClient({
      asQueueStatus: vi.fn().mockRejectedValue(new SdApiError(404, '/agent-scheduler/v1/queue', null)),
      txt2img: vi.fn().mockImplementation(() => {
        throw new DOMException('The operation was aborted', 'AbortError');
      }),
    });

    const result = await runGeneration(client as unknown as NeoClient, { prompt: 'test' } as Txt2ImgPayload, {
      isImg2img: false,
      wait: true,
      outputDir: tmpDir,
      genTimeoutMs: 5000,
    });

    expect(result.mode).toBe('sync');
    expect(result.status).toBe('timeout');
    expect(result.paths).toHaveLength(0);
  });
});
