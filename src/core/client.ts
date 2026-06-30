// SD WebUI Forge NEO API 客户端，封装所有 /sdapi/v1 与 agent-scheduler 端点
import fs from 'node:fs/promises';
import path from 'node:path';

import type { NeoConfig } from './config.js';

export class SdApiError extends Error {
  override name = 'SdApiError' as const;
  constructor(
    public readonly status: number,
    public readonly path: string,
    public readonly body: unknown,
    message?: string,
  ) {
    super(message ?? `SD API error ${status} on ${path}`);
  }
}

export class TransportError extends Error {
  override name = 'TransportError' as const;
  constructor(message: string) {
    super(message);
  }
}

export interface Txt2ImgPayload {
  prompt?: string;
  negative_prompt?: string;
  styles?: string[];
  seed?: number;
  subseed?: number;
  subseed_strength?: number;
  seed_resize_from_h?: number;
  seed_resize_from_w?: number;
  sampler_name?: string;
  scheduler?: string;
  batch_size?: number;
  n_iter?: number;
  steps?: number;
  cfg_scale?: number;
  distilled_cfg_scale?: number;
  width?: number;
  height?: number;
  restore_faces?: boolean;
  tiling?: boolean;
  do_not_save_samples?: boolean;
  do_not_save_grid?: boolean;
  eta?: number;
  denoising_strength?: number;
  s_min_uncond?: number;
  s_churn?: number;
  s_tmax?: number;
  s_tmin?: number;
  s_noise?: number;
  override_settings?: Record<string, unknown>;
  override_settings_restore_afterwards?: boolean;
  refiner_checkpoint?: string;
  refiner_switch_at?: number;
  disable_extra_networks?: boolean;
  firstpass_image?: string;
  comments?: Record<string, unknown>;
  enable_hr?: boolean;
  firstphase_width?: number;
  firstphase_height?: number;
  hr_scale?: number;
  hr_upscaler?: string;
  hr_second_pass_steps?: number;
  hr_resize_x?: number;
  hr_resize_y?: number;
  hr_checkpoint_name?: string;
  hr_additional_modules?: unknown[];
  hr_sampler_name?: string;
  hr_scheduler?: string;
  hr_prompt?: string;
  hr_negative_prompt?: string;
  hr_cfg?: number;
  hr_distilled_cfg?: number;
  sampler_index?: string;
  script_name?: string;
  script_args?: unknown[];
  send_images?: boolean;
  save_images?: boolean;
  alwayson_scripts?: Record<string, unknown>;
  force_task_id?: string;
  infotext?: string;
}

export interface Img2ImgPayload extends Txt2ImgPayload {
  init_images?: string[];
  mask?: string;
  include_init_images?: boolean;
  resize_mode?: number;
  image_cfg_scale?: number;
  mask_blur?: number;
  mask_round?: boolean;
  inpainting_fill?: number;
  inpaint_full_res?: boolean;
  inpaint_full_res_padding?: number;
  inpainting_mask_invert?: number;
  initial_noise_multiplier?: number;
  latent_mask?: string;
}

export interface AsTxt2ImgPayload extends Txt2ImgPayload {
  checkpoint?: string;
  vae?: string;
  callback_url?: string;
}

export interface AsImg2ImgPayload extends Img2ImgPayload {
  checkpoint?: string;
  vae?: string;
  callback_url?: string;
}

export interface Txt2ImgResult {
  images: string[];
  parameters: Record<string, unknown>;
  info: string;
}

export interface Img2ImgResult {
  images: string[];
  parameters: Record<string, unknown>;
  info: string;
}

export interface ExtrasBatchPayload {
  resize_mode?: number;
  show_extras_results?: boolean;
  gfpgan_visibility?: number;
  codeformer_visibility?: number;
  codeformer_weight?: number;
  upscaling_resize?: number;
  upscaling_resize_w?: number;
  upscaling_resize_h?: number;
  upscaling_crop?: boolean;
  upscaler_1?: string;
  upscaler_2?: string;
  extras_upscaler_2_visibility?: number;
  upscale_first?: boolean;
  imageList: Array<{ data: string; name: string }>;
}

export interface ExtrasBatchResult {
  images: string[];
  html_info: string;
}

export interface TaskModel {
  id: string;
  api_task_id?: string;
  api_task_callback?: string;
  name?: string;
  type: string;
  status: string;
  params: Record<string, unknown>;
  priority?: number;
  position?: number;
  result?: string;
  bookmarked?: boolean;
  created_at?: number;
  updated_at?: number;
}

export class NeoClient {
  constructor(readonly cfg: NeoConfig) {}

  private async request<T>(urlPath: string, init?: RequestInit): Promise<T> {
    const url = this.cfg.SD_WEBUI_URL + urlPath;
    const headers: Record<string, string> = {
      ...(init?.headers as Record<string, string> | undefined),
    };

    if (
      this.cfg.SD_AUTH_USER &&
      this.cfg.SD_AUTH_PASS &&
      this.cfg.SD_AUTH_USER !== '' &&
      this.cfg.SD_AUTH_PASS !== ''
    ) {
      headers['Authorization'] =
        'Basic ' + Buffer.from(`${this.cfg.SD_AUTH_USER}:${this.cfg.SD_AUTH_PASS}`).toString('base64');
    }

    const signals: AbortSignal[] = [AbortSignal.timeout(this.cfg.SD_REQUEST_TIMEOUT)];
    if (init?.signal) {
      signals.push(init.signal);
    }
    const combinedSignal: AbortSignal = 'any' in AbortSignal
      ? AbortSignal.any(signals)
      : signals[0]!;

    let response: Response;
    try {
      response = await fetch(url, { ...init, headers, signal: combinedSignal });
    } catch (err: unknown) {
      if (err instanceof TypeError) {
        throw new SdApiError(0, urlPath, null, 'network error');
      }
      throw err;
    }

    if (!response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = await response.text().catch(() => null);
      }
      throw new SdApiError(response.status, urlPath, body);
    }

    return response.json() as Promise<T>;
  }

  async getOptions(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/sdapi/v1/options');
  }

  async setOptions(partial: Record<string, unknown>): Promise<void> {
    await this.request('/sdapi/v1/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
  }

  async listModels(): Promise<Array<{ title: string; model_name: string; hash?: string; sha256?: string }>> {
    return this.request<Array<{ title: string; model_name: string; hash?: string; sha256?: string }>>(
      '/sdapi/v1/sd-models',
    );
  }

  async listSamplers(): Promise<Array<{ name: string; aliases: string[]; options: Record<string, unknown> }>> {
    return this.request<Array<{ name: string; aliases: string[]; options: Record<string, unknown> }>>(
      '/sdapi/v1/samplers',
    );
  }

  async listSchedulers(): Promise<Array<{ name: string; label?: string; aliases?: string[] }>> {
    return this.request<Array<{ name: string; label?: string; aliases?: string[] }>>(
      '/sdapi/v1/schedulers',
    );
  }

  async listUpscalers(): Promise<Array<{ name: string; model_name?: string }>> {
    return this.request<Array<{ name: string; model_name?: string }>>('/sdapi/v1/upscalers');
  }

  async listLoras(): Promise<Array<{ name: string; alias?: string }>> {
    return this.request<Array<{ name: string; alias?: string }>>('/sdapi/v1/loras');
  }

  async refreshLoras(): Promise<void> {
    await this.request('/sdapi/v1/refresh-loras', { method: 'POST' });
  }

  async refreshCheckpoints(): Promise<void> {
    await this.request('/sdapi/v1/refresh-checkpoints', { method: 'POST' });
  }

  async getProgress(): Promise<{
    progress: number;
    eta_relative?: number;
    state: Record<string, unknown>;
    current_image?: string;
    textinfo?: string;
  }> {
    return this.request<{
      progress: number;
      eta_relative?: number;
      state: Record<string, unknown>;
      current_image?: string;
      textinfo?: string;
    }>('/sdapi/v1/progress');
  }

  async getMemory(): Promise<{
    ram: { free: number; used: number; total: number };
    cuda?: { free: number; used: number; total: number };
  }> {
    return this.request<{
      ram: { free: number; used: number; total: number };
      cuda?: { free: number; used: number; total: number };
    }>('/sdapi/v1/memory');
  }

  async unloadCheckpoint(): Promise<void> {
    await this.request('/sdapi/v1/unload-checkpoint', { method: 'POST' });
  }

  async getCmdFlags(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/sdapi/v1/cmd-flags');
  }

  async listExtensions(): Promise<Array<{ name?: string; enabled: boolean }>> {
    return this.request<Array<{ name?: string; enabled: boolean }>>('/sdapi/v1/extensions');
  }

  async txt2img(p: Txt2ImgPayload, init?: RequestInit): Promise<Txt2ImgResult> {
    return this.request<Txt2ImgResult>('/sdapi/v1/txt2img', {
      ...init,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }

  async img2img(p: Img2ImgPayload, init?: RequestInit): Promise<Img2ImgResult> {
    return this.request<Img2ImgResult>('/sdapi/v1/img2img', {
      ...init,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }

  async extraBatchImages(p: ExtrasBatchPayload): Promise<ExtrasBatchResult> {
    return this.request<ExtrasBatchResult>('/sdapi/v1/extra-batch-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }

  async pngInfo(p: { image: string }): Promise<{ info: string; items: Record<string, string> }> {
    return this.request<{ info: string; items: Record<string, string> }>('/sdapi/v1/png-info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }

  async interrogateTagger(p: {
    image: string;
    model?: string;
    threshold?: number;
  }): Promise<{ caption: Record<string, number> }> {
    return this.request<{ caption: Record<string, number> }>('/tagger/v1/interrogate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }

  async asQueueStatus(
    limit?: number,
    offset?: number,
  ): Promise<{
    current_task_id?: string;
    pending_tasks: Array<{ id: string; position?: number; status: string }>;
    total_pending_tasks: number;
    paused: boolean;
  }> {
    const params = new URLSearchParams();
    if (limit !== undefined) params.set('limit', String(limit));
    if (offset !== undefined) params.set('offset', String(offset));
    const qs = params.toString();
    return this.request<{
      current_task_id?: string;
      pending_tasks: Array<{ id: string; position?: number; status: string }>;
      total_pending_tasks: number;
      paused: boolean;
    }>(`/agent-scheduler/v1/queue${qs ? '?' + qs : ''}`);
  }

  async asEnqueueTxt2img(p: AsTxt2ImgPayload): Promise<{ task_id: string }> {
    return this.request<{ task_id: string }>('/agent-scheduler/v1/queue/txt2img', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }

  async asEnqueueImg2img(p: AsImg2ImgPayload): Promise<{ task_id: string }> {
    return this.request<{ task_id: string }>('/agent-scheduler/v1/queue/img2img', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    });
  }

  async asTask(id: string): Promise<{ success: boolean; message?: string; data?: TaskModel }> {
    return this.request<{ success: boolean; message?: string; data?: TaskModel }>(
      `/agent-scheduler/v1/task/${encodeURIComponent(id)}`,
    );
  }

  async asTaskPosition(
    id: string,
  ): Promise<{ success: boolean; message?: string; data?: { status: string; position?: number | null } }> {
    return this.request<{ success: boolean; message?: string; data?: { status: string; position?: number | null } }>(
      `/agent-scheduler/v1/task/${encodeURIComponent(id)}/position`,
    );
  }

  async asTaskResults(
    id: string,
    opts?: { zip?: boolean },
  ): Promise<Array<{ image: string; infotext: string }> | Buffer> {
    const params = new URLSearchParams();
    if (opts?.zip) params.set('zip', 'true');
    const qs = params.toString();
    const url = this.cfg.SD_WEBUI_URL + `/agent-scheduler/v1/task/${encodeURIComponent(id)}/results${qs ? '?' + qs : ''}`;

    const headers: Record<string, string> = {};
    if (
      this.cfg.SD_AUTH_USER &&
      this.cfg.SD_AUTH_PASS &&
      this.cfg.SD_AUTH_USER !== '' &&
      this.cfg.SD_AUTH_PASS !== ''
    ) {
      headers['Authorization'] =
        'Basic ' + Buffer.from(`${this.cfg.SD_AUTH_USER}:${this.cfg.SD_AUTH_PASS}`).toString('base64');
    }

    const signals: AbortSignal[] = [AbortSignal.timeout(this.cfg.SD_REQUEST_TIMEOUT)];
    const combinedSignal: AbortSignal = 'any' in AbortSignal
      ? AbortSignal.any(signals)
      : signals[0]!;

    let response: Response;
    try {
      response = await fetch(url, { headers, signal: combinedSignal });
    } catch (err: unknown) {
      if (err instanceof TypeError) {
        throw new SdApiError(0, url, null, 'network error');
      }
      throw err;
    }

    if (!response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = await response.text().catch(() => null);
      }
      throw new SdApiError(response.status, url, body);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/zip') || contentType.includes('application/octet-stream')) {
      const arrayBuf = await response.arrayBuffer();
      return Buffer.from(arrayBuf);
    }

    const json = (await response.json()) as {
      success: boolean;
      message?: string;
      data?: Array<{ image: string; infotext: string }>;
    };
    if (!json.success || !json.data) {
      throw new TransportError(json.message ?? 'Task results not available');
    }
    return json.data;
  }

  static async encodeFile(filePath: string): Promise<string> {
    const buf = await fs.readFile(filePath);
    return buf.toString('base64');
  }

  static async decodeToFile(b64: string, dest: string): Promise<void> {
    const cleaned = b64.replace(/^data:[^;]+;base64,/, '');
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, Buffer.from(cleaned, 'base64'));
  }
}
