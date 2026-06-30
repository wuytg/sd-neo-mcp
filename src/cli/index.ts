#!/usr/bin/env node
// CLI 入口，8 个子命令完整实现
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Command, CommanderError } from 'commander';

import { NeoClient } from '../core/client.js';
import type { TransportMode } from '../core/transport.js';
import { initTransport } from '../core/transport.js';
import { loadConfig, resolveOutputDir } from '../core/config.js';
import type { NeoConfig } from '../core/config.js';
import { dispatch } from '../core/tools.js';
import type { ToolName, ToolContext, ToolError, ToolResult } from '../core/tools.js';

export interface CliFlags {
  url?: string;
  user?: string;
  pass?: string;
  out?: string;
  pretty?: boolean;
  json?: boolean;
}

export function buildConfig(flags: CliFlags): NeoConfig {
  const base = loadConfig();
  const override: Partial<NeoConfig> = {};
  if (flags.url !== undefined) override.SD_WEBUI_URL = flags.url;
  if (flags.user !== undefined) override.SD_AUTH_USER = flags.user;
  if (flags.pass !== undefined) override.SD_AUTH_PASS = flags.pass;
  if (flags.out !== undefined) override.SD_OUTPUT_DIR = flags.out;
  return { ...base, ...override } as NeoConfig;
}

async function buildContext(flags: CliFlags): Promise<{ ctx: ToolContext; mode: TransportMode }> {
  const cfg = buildConfig(flags);
  const client = new NeoClient(cfg);
  let mode: TransportMode = 'sync';
  try {
    mode = (await initTransport(client)).mode;
  } catch {
    // NEO 未启动时静默回退 sync
  }
  const ctx: ToolContext = { client, outputDir: resolveOutputDir(cfg), config: cfg };
  return { ctx, mode };
}

function outputResult(
  result: ToolResult | ToolError,
  outputMode: 'json' | 'pretty' | 'paths',
  toolName: ToolName,
): { stdout: string; stderr: string; exitCode: number } {
  if ('error' in result) {
    const err = result as ToolError;
    if (outputMode === 'pretty') {
      return { stdout: '', stderr: `${err.error}: ${err.message}\n`, exitCode: 1 };
    }
    return { stdout: '', stderr: JSON.stringify(result, null, 2) + '\n', exitCode: 1 };
  }

  if (outputMode === 'paths') {
    const gen = result as { paths?: string[]; task_id?: string };
    if (gen.paths && gen.paths.length > 0) {
      return { stdout: gen.paths.join('\n') + '\n', stderr: '', exitCode: 0 };
    }
    return { stdout: (gen.task_id ?? '') + '\n', stderr: '', exitCode: 0 };
  }

  if (outputMode === 'pretty') {
    return { stdout: formatPretty(result, toolName) + '\n', stderr: '', exitCode: 0 };
  }

  return { stdout: JSON.stringify(result, null, 2) + '\n', stderr: '', exitCode: 0 };
}

function formatPretty(result: ToolResult, toolName: ToolName): string {
  switch (toolName) {
    case 'generate_image':
    case 'image_to_image': {
      const r = result as { paths?: string[]; task_id?: string };
      if (r.paths && r.paths.length > 0) {
        return `生成完成: ${r.paths[0]}${r.paths.length > 1 ? ` (${r.paths.length} 张)` : ''}`;
      }
      if (r.task_id) {
        return `任务已提交: task_id=${r.task_id}，用 sdneo progress --task ${r.task_id} 查询`;
      }
      return JSON.stringify(result);
    }
    case 'list_models': {
      const r = result as { models: Array<{ title: string; is_active: boolean }> };
      const lines = r.models.map((m) => m.is_active ? `  * ${m.title} (active)` : `    ${m.title}`);
      return `模型列表:\n${lines.join('\n')}`;
    }
    case 'switch_model': {
      const r = result as { model_name: string; success: boolean };
      return r.success ? `模型已切换: ${r.model_name}` : `切换失败: ${r.model_name}`;
    }
    case 'list_loras': {
      const r = result as { loras: Array<{ name: string }> };
      return r.loras.map((l) => l.name).join('\n');
    }
    case 'get_progress': {
      const r = result as { progress: number; eta_relative?: number; task_id?: string; status?: string; queue_position?: number };
      if (r.task_id) {
        const pos = r.queue_position !== undefined ? ` (队列位置: ${r.queue_position})` : '';
        return `任务 ${r.task_id}: ${r.status ?? 'unknown'}${pos}`;
      }
      const eta = r.eta_relative !== undefined ? ` (ETA: ${Math.round(r.eta_relative)}s)` : '';
      return `进度: ${(r.progress * 100).toFixed(1)}%${eta}`;
    }
    case 'upscale_images': {
      const r = result as { paths: string[] };
      return r.paths.join('\n');
    }
    case 'interrogate_image': {
      const r = result as { tags: Array<{ name: string; score: number }> };
      return r.tags.map((t) => `${t.name}: ${t.score.toFixed(2)}`).join('\n');
    }
    default:
      return JSON.stringify(result);
  }
}

function extractGlobalOpts(cmd: Command): CliFlags {
  const opts = cmd.optsWithGlobals();
  const flags: CliFlags = {};
  if (opts.url !== undefined) flags.url = opts.url as string;
  if (opts.user !== undefined) flags.user = opts.user as string;
  if (opts.pass !== undefined) flags.pass = opts.pass as string;
  if (opts.out !== undefined) flags.out = opts.out as string;
  if (opts.pretty === true) flags.pretty = true;
  if (opts.json === true) flags.json = true;
  return flags;
}

function buildGenArgs(prompt: string, opts: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = { prompt };
  if (opts.negative !== undefined) args.negative_prompt = opts.negative;
  if (opts.width !== undefined) args.width = Number(opts.width);
  if (opts.height !== undefined) args.height = Number(opts.height);
  if (opts.steps !== undefined) args.steps = Number(opts.steps);
  if (opts.cfg !== undefined) args.cfg_scale = Number(opts.cfg);
  if (opts.sampler !== undefined) args.sampler_name = opts.sampler;
  if (opts.scheduler !== undefined) args.scheduler = opts.scheduler;
  if (opts.seed !== undefined) args.seed = Number(opts.seed);
  if (opts.batchSize !== undefined) args.batch_size = Number(opts.batchSize);
  if (opts.restoreFaces === true) args.restore_faces = true;
  if (opts.tiling === true) args.tiling = true;
  if (opts.subfolder !== undefined) args.subfolder = opts.subfolder;
  args.wait = opts.wait !== false;
  return args;
}

function buildImg2ImgArgs(prompt: string, opts: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = { prompt };
  if (opts.input !== undefined) args.input_images = opts.input;
  if (opts.denoise !== undefined) args.denoising_strength = Number(opts.denoise);
  if (opts.negative !== undefined) args.negative_prompt = opts.negative;
  if (opts.steps !== undefined) args.steps = Number(opts.steps);
  if (opts.cfg !== undefined) args.cfg_scale = Number(opts.cfg);
  if (opts.sampler !== undefined) args.sampler_name = opts.sampler;
  if (opts.scheduler !== undefined) args.scheduler = opts.scheduler;
  if (opts.seed !== undefined) args.seed = Number(opts.seed);
  args.wait = opts.wait !== false;
  return args;
}

function buildUpscaleArgs(images: string[], opts: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = { images };
  if (opts.multiplier !== undefined) {
    args.upscaling_resize = Number(opts.multiplier);
    args.resize_mode = 0;
  } else if (opts.width !== undefined || opts.height !== undefined) {
    args.resize_mode = 1;
    if (opts.width !== undefined) args.upscaling_resize_w = Number(opts.width);
    if (opts.height !== undefined) args.upscaling_resize_h = Number(opts.height);
  }
  if (opts.upscaler !== undefined) args.upscaler_1 = opts.upscaler;
  if (opts.upscaler2 !== undefined) args.upscaler_2 = opts.upscaler2;
  return args;
}

async function handleStatus(flags: CliFlags): Promise<{ exitCode: number }> {
  const cfg = buildConfig(flags);
  const client = new NeoClient(cfg);
  let mode: TransportMode = 'sync';
  try {
    mode = (await initTransport(client)).mode;
  } catch {
    // 静默回退
  }
  try {
    const [models, options, loras, progress] = await Promise.all([
      client.listModels(),
      client.getOptions(),
      client.listLoras(),
      client.getProgress(),
    ]);
    const activeModel = options['sd_model_checkpoint'] as string | undefined;
    const result = {
      url: cfg.SD_WEBUI_URL,
      mode,
      active_model: activeModel ?? null,
      model_count: models.length,
      lora_count: loras.length,
      progress: progress.progress,
    };
    if (flags.pretty) {
      const lines = [
        'SD WebUI NEO 状态:',
        `  URL: ${cfg.SD_WEBUI_URL}`,
        `  模式: ${mode}${mode === 'async' ? ' (agent-scheduler)' : ''}`,
        `  当前模型: ${activeModel ?? '未知'}`,
        `  可用模型: ${models.length} 个`,
        `  可用 LoRA: ${loras.length} 个`,
        `  当前进度: ${(progress.progress * 100).toFixed(1)}%`,
      ];
      process.stdout.write(lines.join('\n') + '\n');
    } else {
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    }
    return { exitCode: 0 };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    process.stderr.write(`连接失败: ${msg}\n请确认 NEO 已以 --api 启动\n`);
    return { exitCode: 1 };
  }
}

export async function runCli(argv: string[]): Promise<{ exitCode: number }> {
  const program = new Command()
    .name('sdneo')
    .description('SD WebUI Forge NEO MCP/CLI')
    .version('0.0.0')
    .exitOverride()
    .option('--url <url>', 'SD WebUI URL')
    .option('--user <user>', 'Auth user')
    .option('--pass <pass>', 'Auth password')
    .option('--out <dir>', 'Output directory')
    .option('--pretty', 'Pretty output')
    .option('--json', 'JSON output');

  program
    .command('gen <prompt>')
    .option('-n, --negative <text>', '负向提示词')
    .option('-W, --width <num>', '图像宽度')
    .option('-H, --height <num>', '图像高度')
    .option('--steps <num>', '采样步数')
    .option('--cfg <num>', 'CFG 引导系数')
    .option('--sampler <name>', '采样器名称')
    .option('--scheduler <name>', '调度器名称')
    .option('--seed <num>', '随机种子')
    .option('--batch-size <num>', '批大小')
    .option('--restore-faces', '人脸修复')
    .option('--tiling', '可平铺')
    .option('--subfolder <name>', '输出子目录')
    .option('--no-wait', '不等待生成完成')
    .action(async (prompt: string, opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const args = buildGenArgs(prompt, opts);
      const result = await dispatch('generate_image', args, ctx);
      const om: 'json' | 'pretty' | 'paths' = flags.pretty ? 'pretty' : flags.json ? 'json' : 'paths';
      const out = outputResult(result, om, 'generate_image');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });

  program
    .command('img2img <prompt>')
    .option('-i, --input <paths...>', '输入图片路径')
    .option('--denoise <num>', '去噪强度')
    .option('-n, --negative <text>', '负向提示词')
    .option('--steps <num>', '采样步数')
    .option('--cfg <num>', 'CFG 系数')
    .option('--sampler <name>', '采样器')
    .option('--scheduler <name>', '调度器')
    .option('--seed <num>', '种子')
    .option('--no-wait', '不等待')
    .action(async (prompt: string, opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const args = buildImg2ImgArgs(prompt, opts);
      const result = await dispatch('image_to_image', args, ctx);
      const om: 'json' | 'pretty' | 'paths' = flags.pretty ? 'pretty' : flags.json ? 'json' : 'paths';
      const out = outputResult(result, om, 'image_to_image');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });

  const modelsCmd = program.command('models').description('模型管理');
  modelsCmd
    .command('list')
    .description('列出可用模型')
    .option('--active', '仅显示活跃模型')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const result = await dispatch('list_models', {}, ctx);
      let finalResult: ToolResult | ToolError = result;
      if (!('error' in result) && opts.active === true) {
        const mr = result as { models: Array<{ title: string; model_name: string; is_active: boolean }> };
        finalResult = { ...mr, models: mr.models.filter((m) => m.is_active) };
      }
      const om = flags.pretty ? 'pretty' : 'json';
      const out = outputResult(finalResult, om, 'list_models');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });
  modelsCmd
    .command('switch <name>')
    .description('切换模型')
    .action(async (name: string, _opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const result = await dispatch('switch_model', { model_name: name }, ctx);
      const om = flags.pretty ? 'pretty' : 'json';
      const out = outputResult(result, om, 'switch_model');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });
  modelsCmd
    .action(async (_opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const result = await dispatch('list_models', {}, ctx);
      const om = flags.pretty ? 'pretty' : 'json';
      const out = outputResult(result, om, 'list_models');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });

  program
    .command('loras')
    .description('列出可用 LoRA')
    .action(async (_opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const result = await dispatch('list_loras', {}, ctx);
      const om = flags.pretty ? 'pretty' : 'json';
      const out = outputResult(result, om, 'list_loras');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });

  program
    .command('progress')
    .description('查询生成进度')
    .option('--task <id>', '异步任务 ID')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const args: Record<string, unknown> = {};
      if (opts.task !== undefined) args.task_id = opts.task;
      const result = await dispatch('get_progress', args, ctx);
      const om = flags.pretty ? 'pretty' : 'json';
      const out = outputResult(result, om, 'get_progress');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });

  program
    .command('upscale <images...>')
    .description('放大图片')
    .option('-m, --multiplier <num>', '放大倍率')
    .option('-W, --width <num>', '目标宽度')
    .option('-H, --height <num>', '目标高度')
    .option('--upscaler <name>', '主放大模型')
    .option('--upscaler2 <name>', '副放大模型')
    .action(async (images: string[], opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const args = buildUpscaleArgs(images, opts);
      const result = await dispatch('upscale_images', args, ctx);
      const om: 'json' | 'pretty' | 'paths' = flags.pretty ? 'pretty' : flags.json ? 'json' : 'paths';
      const out = outputResult(result, om, 'upscale_images');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });

  program
    .command('tag <image>')
    .description('图片反推标签')
    .option('--model <name>', 'tagger 模型名')
    .option('--threshold <num>', '标签置信度阈值')
    .action(async (image: string, opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const { ctx } = await buildContext(flags);
      const args: Record<string, unknown> = { image };
      if (opts.model !== undefined) args.model = opts.model;
      if (opts.threshold !== undefined) args.threshold = Number(opts.threshold);
      const result = await dispatch('interrogate_image', args, ctx);
      const om = flags.pretty ? 'pretty' : 'json';
      const out = outputResult(result, om, 'interrogate_image');
      if (out.stdout) process.stdout.write(out.stdout);
      if (out.stderr) process.stderr.write(out.stderr);
      if (out.exitCode !== 0) throw new CommanderError(out.exitCode, 'tool_error', out.stderr);
    });

  program
    .command('status')
    .description('查看 NEO 状态')
    .action(async (_opts: Record<string, unknown>, cmd: Command) => {
      const flags = extractGlobalOpts(cmd);
      const result = await handleStatus(flags);
      if (result.exitCode !== 0) throw new CommanderError(result.exitCode, 'status_error', 'status failed');
    });

  try {
    await program.parseAsync(argv, { from: 'user' });
    return { exitCode: 0 };
  } catch (e: unknown) {
    if (e instanceof CommanderError) {
      return { exitCode: e.exitCode ?? 1 };
    }
    process.stderr.write(`\n错误: ${e instanceof Error ? e.message : String(e)}\n`);
    return { exitCode: 1 };
  }
}

const __filename = fileURLToPath(import.meta.url);
const __main = path.resolve(process.argv[1] ?? '');
if (path.resolve(__filename) === __main) {
  runCli(process.argv.slice(2)).then((r) => process.exit(r.exitCode)).catch(() => process.exit(1));
}
