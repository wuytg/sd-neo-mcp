// 测试 setup：全局 stub fetch
import { vi } from 'vitest';

export function createJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function mockFetchOnce(data: unknown, status = 200): void {
  vi.spyOn(global, 'fetch').mockResolvedValueOnce(createJsonResponse(data, status));
}
