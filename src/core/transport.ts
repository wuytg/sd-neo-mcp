// 传输层占位，后续阶段实现异步轮询与 WebSocket
import type { NeoClient } from './client.js';

export type TransportMode = 'async' | 'sync';

export async function initTransport(_client: NeoClient): Promise<{ mode: TransportMode }> {
  return { mode: 'sync' };
}
