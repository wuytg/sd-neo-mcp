// 工具名称联合类型与常量列表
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
