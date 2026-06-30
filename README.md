# sd-neo-mcp

SD WebUI Forge NEO 的 MCP 服务器与 CLI 工具，同时作为 opencode 的 stdio MCP 服务器与命令行工具 `sdneo`，连接运行中的 SD WebUI Forge NEO 实例。

## 阶段 0 能力

- MCP 空工具列表（可被 opencode 加载，但尚无业务功能）
- CLI 帮助与 8 个占位子命令
- 环境变量配置解析

## 前置条件

- SD WebUI Forge NEO 必须以 `--api` 启动
- Node.js >= 18.17

## 安装

```bash
cd sd-neo-mcp
npm install
npm run build
```

## opencode 接入

在 `opencode.json` 的 `mcp` 块中添加（参考 `opencode.example.json`）：

```json
{
  "mcp": {
    "sd-neo": {
      "type": "local",
      "command": ["node", "E:/download/sd-neo-mcp/dist/mcp/server.js"],
      "environment": {
        "SD_WEBUI_URL": "http://127.0.0.1:7860",
        "SD_AUTH_USER": "",
        "SD_AUTH_PASS": "",
        "SD_OUTPUT_DIR": "E:/download/sd-neo-mcp/output"
      }
    }
  }
}
```

重启 opencode 生效。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `SD_WEBUI_URL` | `http://127.0.0.1:7860` | SD WebUI API 地址 |
| `SD_AUTH_USER` | - | HTTP Basic Auth 用户名 |
| `SD_AUTH_PASS` | - | HTTP Basic Auth 密码 |
| `SD_OUTPUT_DIR` | `./output` | 图片输出目录 |
| `SD_GEN_TIMEOUT` | `600000` | 生成超时（毫秒） |
| `SD_ASYNC_POLL_INTERVAL` | `1500` | 异步轮询间隔（毫秒） |
| `SD_REQUEST_TIMEOUT` | `300000` | 请求超时（毫秒） |
| `SD_DEFAULT_SAMPLER` | - | 默认采样器 |
| `SD_DEFAULT_STEPS` | - | 默认步数 |
| `SD_DEFAULT_CFG` | - | 默认 CFG 值 |

## 构建验证

```bash
npm run typecheck
npm run build
node dist/cli/index.js --help
```

## 已知限制

- 所有业务功能尚未实现（generate_image / image_to_image / list_models / switch_model / list_loras / get_progress / upscale_images / interrogate_image）
- MCP 工具列表为空
- CLI 子命令仅打印 TODO

## License

MIT
