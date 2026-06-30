// 烟雾测试：探测 NEO 实例并打印模式与样例数据
import { loadConfig } from '../src/core/config.js';
import { NeoClient } from '../src/core/client.js';
import { initTransport } from '../src/core/transport.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const client = new NeoClient(cfg);

  const { mode } = await initTransport(client);
  process.stderr.write(`[smoke] transport mode: ${mode}\n`);

  if (mode === 'async') {
    const queue = await client.asQueueStatus();
    process.stderr.write(`[smoke] queue: current_task_id=${queue.current_task_id ?? 'none'}, pending=${queue.total_pending_tasks}\n`);
    const shown = queue.pending_tasks.slice(0, 3);
    for (const t of shown) {
      process.stderr.write(`[smoke]   pending task: id=${t.id} position=${t.position ?? '?'} status=${t.status}\n`);
    }
  } else {
    const models = await client.listModels();
    process.stderr.write(`[smoke] models: ${models.length} total\n`);
    const shown = models.slice(0, 3);
    for (const m of shown) {
      process.stderr.write(`[smoke]   ${m.title}\n`);
    }
  }

  const progress = await client.getProgress();
  process.stderr.write(`[smoke] progress: ${(progress.progress * 100).toFixed(1)}%\n`);
}

main().catch((e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  process.stderr.write(`\n[smoke] 连接失败: ${msg}\n`);
  process.stderr.write(`[smoke] 请确认 NEO 已以 --api 启动，且 agent-scheduler 扩展已启用。\n`);
  process.exit(1);
});
