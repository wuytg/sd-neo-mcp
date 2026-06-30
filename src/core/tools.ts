// 8 个工具的分发逻辑，纯对象返回，不依赖 MCP/CLI
import path from 'node:path';
import fs from 'node:fs/promises';

import { NeoClient, SdApiError, TransportError } from './client.js';
import type { Txt2ImgPayload, Img2ImgPayload, ExtrasBatchPayload } from './client.js';
import type { TransportMode, GenerationResult } from './transport.js';
import { runGeneration } from './transport.js';
import type { NeoConfig } from './config.js';

export type ToolName =
  | 'generate_image'
  | 'image_to_image'
  | 'list_models'
  | 'switch_model'
  | 'list_loras'
  | 'get_progress'
  | 'upscale_images'
  | 'interrogate_image';

export const TOOL_NAMES: readonly ToolName[] = [
  'generate_image',
  'image_to_image',
  'list_models',
  'switch_model',
  'list_loras',
  'get_progress',
  'upscale_images',
  'interrogate_image',
] as const;

export interface ToolContext {
  client: NeoClient;
  outputDir: string;
  config: NeoConfig;
}

export interface ToolError {
  error: string;
  message: string;
  hint?: string;
}

export interface GenerateResult {
  task_id?: string;
  status?: string;
  paths: string[];
  info?: string | string[];
  params?: Record<string, unknown>;
  mode?: TransportMode;
}

export interface ModelsResult {
  models: Array<{ title: string; model_name: string; is_active: boolean }>;
}

export interface SwitchModelResult {
  model_name: string;
  success: boolean;
}

export interface LorasResult {
  loras: Array<{ name: string; alias?: string }>;
}

export interface ProgressResult {
  progress: number;
  eta_relative?: number;
  task_id?: string;
  queue_position?: number;
  status?: string;
}

export interface UpscaleResult {
  paths: string[];
}

export interface TagResult {
  tags: Array<{ name: string; score: number }>;
}

export type ToolResult =
  | GenerateResult
  | ModelsResult
  | SwitchModelResult
  | LorasResult
  | ProgressResult
  | UpscaleResult
  | TagResult;

function makeApiError(err: SdApiError): ToolError {
  return {
    error: 'sd_api_error',
    message: err.message,
    hint: `HTTP ${err.status}，请确认 NEO 已以 --api 启动`,
  };
}

function makeTransportError(err: TransportError): ToolError {
  return { error: 'transport_error', message: err.message };
}

function makeFileError(filePath: string): ToolError {
  return {
    error: 'file_not_found',
    message: `文件不存在或无法读取: ${filePath}`,
    hint: '请检查路径是否正确',
  };
}

function sanitizeSubfolder(input: string): string {
  const segments = input.split('/').filter(Boolean);
  for (const seg of segments) {
    if (!/^[a-z0-9-]+$/.test(seg)) {
      throw new Error(`subfolder 段 "${seg}" 仅允许小写字母、数字、连字符`);
    }
  }
  if (/\.(png|jpg|jpeg|webp|avif|heif|jxl)$/i.test(input)) {
    throw new Error('subfolder 不能以图片扩展名结尾');
  }
  return segments.join('/');
}

async function handleGenerateImage(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<GenerateResult | ToolError> {
  const wait = (args.wait as boolean | undefined) ?? true;
  const subfolder = args.subfolder as string | undefined;

  let outputDir = ctx.outputDir;
  if (subfolder !== undefined) {
    try {
      const safe = sanitizeSubfolder(subfolder);
      outputDir = path.join(ctx.outputDir, safe);
    } catch (e: unknown) {
      return { error: 'invalid_subfolder', message: e instanceof Error ? e.message : String(e) };
    }
  }

  const payload: Txt2ImgPayload = {
    prompt: args.prompt as string,
  };

  if (args.negative_prompt !== undefined) payload.negative_prompt = args.negative_prompt as string;
  if (args.sampler_name !== undefined) {
    payload.sampler_name = args.sampler_name as string;
  } else if (ctx.config.SD_DEFAULT_SAMPLER !== undefined) {
    payload.sampler_name = ctx.config.SD_DEFAULT_SAMPLER;
  }
  if (args.steps !== undefined) {
    payload.steps = args.steps as number;
  } else if (ctx.config.SD_DEFAULT_STEPS !== undefined) {
    payload.steps = ctx.config.SD_DEFAULT_STEPS;
  }
  if (args.cfg_scale !== undefined) {
    payload.cfg_scale = args.cfg_scale as number;
  } else if (ctx.config.SD_DEFAULT_CFG !== undefined) {
    payload.cfg_scale = ctx.config.SD_DEFAULT_CFG;
  }

  const directFields: ReadonlyArray<keyof Txt2ImgPayload> = [
    'scheduler', 'seed', 'width', 'height', 'batch_size',
    'restore_faces', 'tiling',
  ];
  for (const key of directFields) {
    if (args[key] !== undefined) {
      (payload as Record<string, unknown>)[key] = args[key];
    }
  }

  try {
    const gen = await runGeneration(ctx.client, payload, {
      isImg2img: false,
      wait,
      outputDir,
      pollInterval: ctx.config.SD_ASYNC_POLL_INTERVAL,
      genTimeoutMs: ctx.config.SD_GEN_TIMEOUT,
    });
    return mapGenerationResult(gen);
  } catch (e: unknown) {
    return catchToolError(e);
  }
}

async function handleImageToImage(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<GenerateResult | ToolError> {
  const wait = (args.wait as boolean | undefined) ?? true;
  const inputPaths = args.input_images as string[];

  const base64Images: string[] = [];
  for (const p of inputPaths) {
    try {
      const b64 = await NeoClient.encodeFile(p);
      base64Images.push(b64);
    } catch {
      return makeFileError(p);
    }
  }

  const payload: Img2ImgPayload = {
    prompt: args.prompt as string,
    init_images: base64Images,
  };

  if (args.negative_prompt !== undefined) payload.negative_prompt = args.negative_prompt as string;
  if (args.denoising_strength !== undefined) payload.denoising_strength = args.denoising_strength as number;
  if (args.sampler_name !== undefined) {
    payload.sampler_name = args.sampler_name as string;
  } else if (ctx.config.SD_DEFAULT_SAMPLER !== undefined) {
    payload.sampler_name = ctx.config.SD_DEFAULT_SAMPLER;
  }
  if (args.steps !== undefined) {
    payload.steps = args.steps as number;
  } else if (ctx.config.SD_DEFAULT_STEPS !== undefined) {
    payload.steps = ctx.config.SD_DEFAULT_STEPS;
  }
  if (args.cfg_scale !== undefined) {
    payload.cfg_scale = args.cfg_scale as number;
  } else if (ctx.config.SD_DEFAULT_CFG !== undefined) {
    payload.cfg_scale = ctx.config.SD_DEFAULT_CFG;
  }

  const directFields: ReadonlyArray<keyof Img2ImgPayload> = [
    'scheduler', 'seed', 'width', 'height',
  ];
  for (const key of directFields) {
    if (args[key] !== undefined) {
      (payload as Record<string, unknown>)[key] = args[key];
    }
  }

  try {
    const gen = await runGeneration(ctx.client, payload, {
      isImg2img: true,
      wait,
      outputDir: ctx.outputDir,
      pollInterval: ctx.config.SD_ASYNC_POLL_INTERVAL,
      genTimeoutMs: ctx.config.SD_GEN_TIMEOUT,
    });
    return mapGenerationResult(gen);
  } catch (e: unknown) {
    return catchToolError(e);
  }
}

async function handleListModels(
  _args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ModelsResult | ToolError> {
  try {
    const [models, options] = await Promise.all([
      ctx.client.listModels(),
      ctx.client.getOptions(),
    ]);
    const activeModel = options['sd_model_checkpoint'] as string | undefined;
    return {
      models: models.map((m) => ({
        title: m.title,
        model_name: m.model_name,
        is_active: m.title === activeModel || m.model_name === activeModel,
      })),
    };
  } catch (e: unknown) {
    return catchToolError(e);
  }
}

async function handleSwitchModel(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<SwitchModelResult> {
  const modelName = args.model_name as string;
  try {
    await ctx.client.setOptions({ sd_model_checkpoint: modelName });
    void ctx.client.unloadCheckpoint().catch(() => {});
    return { model_name: modelName, success: true };
  } catch {
    return { model_name: modelName, success: false };
  }
}

async function handleListLoras(
  _args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<LorasResult | ToolError> {
  try {
    const loras = await ctx.client.listLoras();
    return {
      loras: loras.map((l) => {
        const item: { name: string; alias?: string } = { name: l.name };
        if (l.alias !== undefined) item.alias = l.alias;
        return item;
      }),
    };
  } catch (e: unknown) {
    return catchToolError(e);
  }
}

async function handleGetProgress(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ProgressResult | ToolError> {
  try {
    const taskId = args.task_id as string | undefined;
    if (taskId !== undefined) {
      const pos = await ctx.client.asTaskPosition(taskId);
      if (pos.success && pos.data) {
        const result: ProgressResult = {
          progress: 0,
          task_id: taskId,
          status: pos.data.status,
        };
        if (pos.data.position != null) result.queue_position = pos.data.position;
        return result;
      }
      return { progress: 0, task_id: taskId, status: 'unknown' };
    }
    const prog = await ctx.client.getProgress();
    const result: ProgressResult = { progress: prog.progress };
    if (prog.eta_relative !== undefined) result.eta_relative = prog.eta_relative;
    return result;
  } catch (e: unknown) {
    return catchToolError(e);
  }
}

async function handleUpscaleImages(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<UpscaleResult | ToolError> {
  const imagePaths = args.images as string[];
  const base64Images: string[] = [];
  for (const p of imagePaths) {
    try {
      const b64 = await NeoClient.encodeFile(p);
      base64Images.push(b64);
    } catch {
      return makeFileError(p);
    }
  }

  const payload: ExtrasBatchPayload = {
    imageList: base64Images.map((b64, i) => ({
      data: b64,
      name: path.basename(imagePaths[i] ?? `image_${i}`),
    })),
  };

  if (args.resize_mode !== undefined) payload.resize_mode = args.resize_mode as number;
  if (args.upscaling_resize !== undefined) payload.upscaling_resize = args.upscaling_resize as number;
  if (args.upscaling_resize_w !== undefined) payload.upscaling_resize_w = args.upscaling_resize_w as number;
  if (args.upscaling_resize_h !== undefined) payload.upscaling_resize_h = args.upscaling_resize_h as number;
  if (args.upscaler_1 !== undefined) payload.upscaler_1 = args.upscaler_1 as string;
  if (args.upscaler_2 !== undefined) payload.upscaler_2 = args.upscaler_2 as string;

  try {
    const result = await ctx.client.extraBatchImages(payload);
    await fs.mkdir(ctx.outputDir, { recursive: true });
    const ts = Date.now();
    const paths: string[] = [];
    for (let i = 0; i < result.images.length; i++) {
      const img = result.images[i];
      if (img === undefined) continue;
      const filename = `upscaled_${ts}_${i}.png`;
      const dest = path.join(ctx.outputDir, filename);
      await NeoClient.decodeToFile(img, dest);
      paths.push(dest);
    }
    return { paths };
  } catch (e: unknown) {
    return catchToolError(e);
  }
}

async function handleInterrogateImage(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<TagResult | ToolError> {
  const imagePath = args.image as string;
  let b64: string;
  try {
    b64 = await NeoClient.encodeFile(imagePath);
  } catch {
    return makeFileError(imagePath);
  }

  try {
    const req: { image: string; model?: string; threshold?: number } = { image: b64 };
    if (args.model !== undefined) req.model = args.model as string;
    if (args.threshold !== undefined) req.threshold = args.threshold as number;
    const result = await ctx.client.interrogateTagger(req);
    const tags = Object.entries(result.caption)
      .map(([name, score]) => ({ name, score }))
      .sort((a, b) => b.score - a.score);
    return { tags };
  } catch (e: unknown) {
    return catchToolError(e);
  }
}

function mapGenerationResult(gen: GenerationResult): GenerateResult {
  const result: GenerateResult = {
    paths: gen.paths,
    mode: gen.mode,
  };
  if (gen.task_id !== undefined) result.task_id = gen.task_id;
  if (gen.status !== undefined) result.status = gen.status;
  if (gen.info !== undefined) result.info = gen.info;
  if (gen.params !== undefined) result.params = gen.params;
  return result;
}

function catchToolError(e: unknown): ToolError {
  if (e instanceof SdApiError) return makeApiError(e);
  if (e instanceof TransportError) return makeTransportError(e);
  return { error: 'unknown_error', message: e instanceof Error ? e.message : String(e) };
}

export async function dispatch(
  name: ToolName,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult | ToolError> {
  switch (name) {
    case 'generate_image':
      return handleGenerateImage(args, ctx);
    case 'image_to_image':
      return handleImageToImage(args, ctx);
    case 'list_models':
      return handleListModels(args, ctx);
    case 'switch_model':
      return handleSwitchModel(args, ctx);
    case 'list_loras':
      return handleListLoras(args, ctx);
    case 'get_progress':
      return handleGetProgress(args, ctx);
    case 'upscale_images':
      return handleUpscaleImages(args, ctx);
    case 'interrogate_image':
      return handleInterrogateImage(args, ctx);
    default: {
      const _exhaustive: never = name;
      void _exhaustive;
      return { error: 'unknown_tool', message: `未知工具: ${name}` };
    }
  }
}
