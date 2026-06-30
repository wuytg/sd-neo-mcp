// 传输层：自动探测 async/sync 模式，封装生成轮询与写盘逻辑
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Txt2ImgPayload, Img2ImgPayload } from './client.js';
import { NeoClient, SdApiError, TransportError } from './client.js';

export type TransportMode = 'async' | 'sync';

export type GenerationResult = {
  mode: TransportMode;
  task_id?: string;
  status?: 'pending' | 'running' | 'done' | 'failed' | 'interrupted' | 'timeout';
  paths: string[];
  info?: string | string[];
  params?: Record<string, unknown>;
};

export async function initTransport(client: NeoClient): Promise<{ mode: TransportMode }> {
  try {
    await client.asQueueStatus(0, 0);
    return { mode: 'async' };
  } catch (e: unknown) {
    if (e instanceof SdApiError && e.status === 404) {
      return { mode: 'sync' };
    }
    process.stderr.write(
      `[sd-neo] agent-scheduler probe failed (${e instanceof Error ? e.message : String(e)}), falling back to sync mode\n`,
    );
    return { mode: 'sync' };
  }
}

export async function runGeneration(
  client: NeoClient,
  p: Txt2ImgPayload | Img2ImgPayload,
  opts: {
    isImg2img?: boolean;
    wait?: boolean;
    outputDir: string;
    pollInterval?: number;
    genTimeoutMs?: number;
  },
): Promise<GenerationResult> {
  const isImg2img = opts.isImg2img ?? false;
  const wait = opts.wait ?? true;
  const pollInterval = opts.pollInterval ?? client.cfg.SD_ASYNC_POLL_INTERVAL;
  const genTimeoutMs = opts.genTimeoutMs ?? client.cfg.SD_GEN_TIMEOUT;

  const mode = (await initTransport(client)).mode;

  if (mode === 'async') {
    return runAsyncGeneration(client, p, { isImg2img, wait, outputDir: opts.outputDir, pollInterval, genTimeoutMs });
  }
  return runSyncGeneration(client, p, { isImg2img, outputDir: opts.outputDir, genTimeoutMs });
}

async function runAsyncGeneration(
  client: NeoClient,
  p: Txt2ImgPayload | Img2ImgPayload,
  opts: {
    isImg2img: boolean;
    wait: boolean;
    outputDir: string;
    pollInterval: number;
    genTimeoutMs: number;
  },
): Promise<GenerationResult> {
  const enqueueResult = opts.isImg2img
    ? await client.asEnqueueImg2img(p as Img2ImgPayload)
    : await client.asEnqueueTxt2img(p as Txt2ImgPayload);

  const task_id = enqueueResult.task_id;

  if (!opts.wait) {
    return { mode: 'async', task_id, status: 'pending', paths: [] };
  }

  const start = Date.now();
  let lastStatus = 'pending';

  while (Date.now() - start < opts.genTimeoutMs) {
    const posResult = await client.asTaskPosition(task_id);
    if (!posResult.success || !posResult.data) {
      await sleep(opts.pollInterval);
      continue;
    }

    lastStatus = posResult.data.status;

    if (lastStatus === 'done') {
      const results = await client.asTaskResults(task_id);
      if (!Array.isArray(results)) {
        throw new TransportError('Unexpected zip result for non-zip request');
      }
      const paths = await writeImagesToDir(results.map((r) => r.image), opts.outputDir);
      const info = results.map((r) => r.infotext);
      const result: GenerationResult = {
        mode: 'async',
        task_id,
        status: 'done',
        paths,
      };
      if (info.length === 1 && info[0] !== undefined) {
        result.info = info[0];
      } else if (info.length > 1) {
        result.info = info;
      }
      return result;
    }

    if (lastStatus === 'failed' || lastStatus === 'interrupted') {
      return { mode: 'async', task_id, status: lastStatus, paths: [] };
    }

    await sleep(opts.pollInterval);
  }

  return { mode: 'async', task_id, status: 'timeout', paths: [] };
}

async function runSyncGeneration(
  client: NeoClient,
  p: Txt2ImgPayload | Img2ImgPayload,
  opts: {
    isImg2img: boolean;
    outputDir: string;
    genTimeoutMs: number;
  },
): Promise<GenerationResult> {
  try {
    const signal = AbortSignal.timeout(opts.genTimeoutMs);
    const result = opts.isImg2img
      ? await client.img2img({ ...(p as Img2ImgPayload), ...{ signal } } as unknown as Img2ImgPayload)
      : await client.txt2img({ ...(p as Txt2ImgPayload), ...{ signal } } as unknown as Txt2ImgPayload);

    const images = result.images ?? [];
    const paths = await writeImagesToDir(images, opts.outputDir);
    return {
      mode: 'sync',
      paths,
      info: result.info,
      params: result.parameters,
    };
  } catch (e: unknown) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      return { mode: 'sync', status: 'timeout', paths: [] };
    }
    if (e instanceof Error && e.name === 'AbortError') {
      return { mode: 'sync', status: 'timeout', paths: [] };
    }
    throw e;
  }
}

async function writeImagesToDir(base64Images: string[], outputDir: string): Promise<string[]> {
  await fs.mkdir(outputDir, { recursive: true });
  const ts = Date.now();
  const paths: string[] = [];
  for (let i = 0; i < base64Images.length; i++) {
    const b64 = base64Images[i];
    if (b64 === undefined) continue;
    const filename = `sd_${ts}_${i}.png`;
    const dest = path.join(outputDir, filename);
    await NeoClient.decodeToFile(b64, dest);
    paths.push(dest);
  }
  return paths;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
