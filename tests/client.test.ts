// NeoClient 单元测试：mock fetch 验证 URL 拼接、认证头、错误处理
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NeoClient, SdApiError } from '../src/core/client.js';
import type { NeoConfig } from '../src/core/config.js';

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

function createJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('NeoClient', () => {
  let client: NeoClient;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(global, 'fetch');
  });

  it('listModels() 拼接正确 URL 且无认证头', async () => {
    const cfg = makeConfig();
    client = new NeoClient(cfg);
    const fakeModels = [{ title: 'model_a', model_name: 'a' }];
    fetchSpy.mockResolvedValueOnce(createJsonResponse(fakeModels));

    const result = await client.listModels();
    expect(result).toEqual(fakeModels);
    expect(fetchSpy).toHaveBeenCalledOnce();
    const call = fetchSpy.mock.calls[0]!;
    const url = call[0] as string;
    const init = call[1] as RequestInit;
    expect(url).toBe('http://127.0.0.1:7860/sdapi/v1/sd-models');
    const headers = init?.headers as Record<string, string>;
    expect(headers['Authorization']).toBeUndefined();
  });

  it('带 SD_AUTH_USER/PASS 时 fetch 含 Authorization Basic 头', async () => {
    const cfg = makeConfig({ SD_AUTH_USER: 'admin', SD_AUTH_PASS: 'secret' });
    client = new NeoClient(cfg);
    fetchSpy.mockResolvedValueOnce(createJsonResponse([]));

    await client.listModels();
    const call = fetchSpy.mock.calls[0]!;
    const init = call[1] as RequestInit;
    const headers = init?.headers as Record<string, string>;
    expect(headers['Authorization']).toMatch(/^Basic /);
    const decoded = Buffer.from(headers['Authorization'].slice(6), 'base64').toString();
    expect(decoded).toBe('admin:secret');
  });

  it('非 2xx 抛 SdApiError 含 status/path', async () => {
    const cfg = makeConfig();
    client = new NeoClient(cfg);
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    try {
      await client.listModels();
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(SdApiError);
      const err = e as SdApiError;
      expect(err.status).toBe(404);
      expect(err.path).toContain('/sdapi/v1/sd-models');
    }
  });

  it('网络错误（fetch reject TypeError）抛 SdApiError status=0', async () => {
    const cfg = makeConfig();
    client = new NeoClient(cfg);
    fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'));

    try {
      await client.listModels();
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(SdApiError);
      const err = e as SdApiError;
      expect(err.status).toBe(0);
      expect(err.message).toContain('network error');
    }
  });

  it('txt2img() 发送 POST 到 /sdapi/v1/txt2img', async () => {
    const cfg = makeConfig();
    client = new NeoClient(cfg);
    const fakeResult = { images: ['base64data'], parameters: {}, info: 'info' };
    fetchSpy.mockResolvedValueOnce(createJsonResponse(fakeResult));

    const result = await client.txt2img({ prompt: 'test', steps: 20 });
    expect(result.images).toEqual(['base64data']);
    const call = fetchSpy.mock.calls[0]!;
    const url = call[0] as string;
    const init = call[1] as RequestInit;
    expect(url).toBe('http://127.0.0.1:7860/sdapi/v1/txt2img');
    expect(init?.method).toBe('POST');
  });

  it('asQueueStatus() 拼接查询参数', async () => {
    const cfg = makeConfig();
    client = new NeoClient(cfg);
    fetchSpy.mockResolvedValueOnce(
      createJsonResponse({ current_task_id: null, pending_tasks: [], total_pending_tasks: 0, paused: false }),
    );

    await client.asQueueStatus(10, 5);
    const call = fetchSpy.mock.calls[0]!;
    const url = call[0] as string;
    expect(url).toContain('limit=10');
    expect(url).toContain('offset=5');
  });

  it('txt2img(p, { signal }) 时 fetch 收到的 init.signal 包含传入的 signal', async () => {
    const cfg = makeConfig();
    client = new NeoClient(cfg);
    const fakeResult = { images: [], parameters: {}, info: '' };
    fetchSpy.mockResolvedValueOnce(createJsonResponse(fakeResult));

    const ctrl = new AbortController();
    await client.txt2img({ prompt: 'test' }, { signal: ctrl.signal });
    const call = fetchSpy.mock.calls[0]!;
    const init = call[1] as RequestInit;
    const receivedSignal = init?.signal as AbortSignal;
    expect(receivedSignal).toBeDefined();
    expect(receivedSignal.aborted).toBe(false);
    ctrl.abort();
    expect(receivedSignal.aborted).toBe(true);
  });
});
