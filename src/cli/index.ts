#!/usr/bin/env node
// CLI 入口，子命令占位
import { Command } from 'commander';
import { loadConfig, resolveOutputDir } from '../core/config.js';

const program = new Command()
  .name('sdneo')
  .description('SD WebUI Forge NEO MCP/CLI')
  .version('0.0.0')
  .option('--url <url>', 'SD WebUI URL')
  .option('--user <user>', 'Auth user')
  .option('--pass <pass>', 'Auth password')
  .option('--out <dir>', 'Output directory')
  .option('--json', 'JSON output')
  .option('--pretty', 'Pretty output');

function todoAction(label: string): () => void {
  return () => {
    const cfg = loadConfig();
    process.stderr.write(`[TODO] 阶段 2 实现: ${label} (url=${cfg.SD_WEBUI_URL})\n`);
  };
}

program.command('status').action(todoAction('status'));
program.command('gen').action(todoAction('gen'));
program.command('img2img').action(todoAction('img2img'));
program.command('models').action(todoAction('models'));
program.command('loras').action(todoAction('loras'));
program.command('progress').action(todoAction('progress'));
program.command('upscale').action(todoAction('upscale'));
program.command('tag').action(todoAction('tag'));

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
