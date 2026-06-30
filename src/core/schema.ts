// 8 个 MCP 工具的 zod 输入 schema 与 JSON Schema 定义
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

import type { ToolName } from './tools.js';

const GenerateImageSchema = z.object({
  prompt: z.string().describe('正向提示词'),
  negative_prompt: z.string().optional().describe('负向提示词'),
  steps: z.number().int().min(1).max(150).optional().describe('采样步数'),
  cfg_scale: z.number().min(1).max(30).optional().describe('CFG 引导系数'),
  sampler_name: z.string().optional().describe('采样器名称，如 Euler、DPM++ 2M 等'),
  scheduler: z.string().optional().describe('调度器名称，如 Simple、Karras 等'),
  seed: z.number().int().optional().describe('随机种子，-1 为随机'),
  width: z.number().int().min(512).max(2048).optional().describe('图像宽度'),
  height: z.number().int().min(512).max(2048).optional().describe('图像高度'),
  batch_size: z.number().int().min(1).max(4).optional().describe('批大小'),
  restore_faces: z.boolean().optional().describe('人脸修复'),
  tiling: z.boolean().optional().describe('可平铺图像'),
  wait: z.boolean().optional().default(true).describe('是否等待生成完成；false 时立即返回 task_id'),
  subfolder: z.string().optional().describe('输出子目录名，如 "batch1"'),
});

const ImageToImageSchema = z.object({
  input_images: z.array(z.string()).min(1).describe('输入图片路径列表（本地文件路径）'),
  prompt: z.string().describe('正向提示词'),
  negative_prompt: z.string().optional().describe('负向提示词'),
  denoising_strength: z.number().min(0).max(1).optional().describe('去噪强度 0-1'),
  steps: z.number().int().min(1).max(150).optional().describe('采样步数'),
  cfg_scale: z.number().min(1).max(30).optional().describe('CFG 引导系数'),
  sampler_name: z.string().optional(),
  scheduler: z.string().optional(),
  seed: z.number().int().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  wait: z.boolean().optional().default(true).describe('是否等待生成完成'),
});

const ListModelsSchema = z.object({});

const SwitchModelSchema = z.object({
  model_name: z.string().describe('要切换的模型名称（checkpoint title），可用 list_models 查看'),
});

const ListLorasSchema = z.object({});

const GetProgressSchema = z.object({
  task_id: z.string().optional().describe('异步任务的 ID，不提供时查当前同步生成进度'),
});

const UpscaleImagesSchema = z.object({
  images: z.array(z.string()).min(1).describe('待放大的图片本地路径列表'),
  resize_mode: z.union([z.literal(0), z.literal(1)]).optional().describe('0=倍率模式，1=指定尺寸'),
  upscaling_resize: z.number().positive().optional().describe('放大倍率（resize_mode=0 时）'),
  upscaling_resize_w: z.number().int().positive().optional().describe('目标宽度（resize_mode=1 时）'),
  upscaling_resize_h: z.number().int().positive().optional().describe('目标高度（resize_mode=1 时）'),
  upscaler_1: z.string().optional().describe('主放大模型名'),
  upscaler_2: z.string().optional().describe('副放大模型名'),
});

const InterrogateImageSchema = z.object({
  image: z.string().describe('待反推的图片本地路径'),
  model: z.string().optional().describe('tagger 模型名，如 wd14-convnextv2-v2'),
  threshold: z.number().min(0).max(1).optional().describe('标签置信度阈值'),
});

export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: 'generate_image',
    description:
      '文生图。通过 SD WebUI Forge NEO 生成图片。默认使用异步队列模式（需 agent-scheduler 扩展）；若扩展不可用则回退到同步模式。完成后返回本地文件路径。设置 wait=false 可立即返回 task_id，后续用 get_progress 查询。',
    inputSchema: zodToJsonSchema(GenerateImageSchema),
  },
  {
    name: 'image_to_image',
    description:
      '图生图。基于输入图片和提示词生成新图片。支持局部重绘（需提供 mask）和整体风格转换。denoising_strength 控制变化幅度：0 保留原图，1 完全重绘。',
    inputSchema: zodToJsonSchema(ImageToImageSchema),
  },
  {
    name: 'list_models',
    description: '列出当前可用的 checkpoint 模型，并标记当前正在使用的模型。',
    inputSchema: zodToJsonSchema(ListModelsSchema),
  },
  {
    name: 'switch_model',
    description: '切换当前使用的 checkpoint 模型。参数 model_name 须为 list_models 返回的 title 值。切换后自动卸载旧模型释放显存。',
    inputSchema: zodToJsonSchema(SwitchModelSchema),
  },
  {
    name: 'list_loras',
    description: '列出当前可用的 LoRA 模型。',
    inputSchema: zodToJsonSchema(ListLorasSchema),
  },
  {
    name: 'get_progress',
    description:
      '查询生成进度。不带 task_id 时返回当前同步任务进度；带 task_id 时返回该异步任务的队列位置和状态。',
    inputSchema: zodToJsonSchema(GetProgressSchema),
  },
  {
    name: 'upscale_images',
    description:
      '放大图片。支持倍率模式和指定尺寸模式。需选择放大模型（upscaler_1），如 ESRGAN_4x、R-ESRGAN 4x+ 等。',
    inputSchema: zodToJsonSchema(UpscaleImagesSchema),
  },
  {
    name: 'interrogate_image',
    description:
      '图片反推标签。使用 WD14 Tagger 等模型识别图片内容并返回标签与置信度。需安装 sd-webui-wd14-tagger 扩展。',
    inputSchema: zodToJsonSchema(InterrogateImageSchema),
  },
] as const;
