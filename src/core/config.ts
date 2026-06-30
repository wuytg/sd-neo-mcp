// 环境变量解析与配置加载
import { z } from 'zod';
import path from 'node:path';

const ConfigSchema = z.object({
  SD_WEBUI_URL: z.string().url().default('http://127.0.0.1:7860'),
  SD_AUTH_USER: z.string().optional(),
  SD_AUTH_PASS: z.string().optional(),
  SD_OUTPUT_DIR: z.string().default('./output'),
  SD_GEN_TIMEOUT: z.coerce.number().int().positive().default(600000),
  SD_ASYNC_POLL_INTERVAL: z.coerce.number().int().positive().default(1500),
  SD_REQUEST_TIMEOUT: z.coerce.number().int().positive().default(300000),
  SD_DEFAULT_SAMPLER: z.string().optional(),
  SD_DEFAULT_STEPS: z.coerce.number().int().positive().optional(),
  SD_DEFAULT_CFG: z.coerce.number().positive().optional(),
});

export type NeoConfig = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  override name = 'ConfigError' as const;
  constructor(issues: z.ZodIssue[]) {
    const lines = issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    super(`Config validation failed:\n${lines.join('\n')}`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NeoConfig {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(result.error.issues);
  }
  return result.data;
}

export function resolveOutputDir(cfg: NeoConfig): string {
  return path.resolve(cfg.SD_OUTPUT_DIR);
}
