# DeepSeek Harness 接入 OpenCode Zen Go（opencode-go）

**中文** | [English](./README.en.md)

把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 LLM provider 接到 **OpenCode Zen Go**（opencode.ai 的 Go 会员服务），让 harness 直接使用 Zen Go 的模型（DeepSeek V4 Flash / Pro、GLM、Qwen、Kimi、MiniMax、Grok 等）。

> 注意：`opencode-go`（Zen Go，会员订阅）与 `opencode`（Zen，按量付费）是**两个不同的服务**，端点和计费互不相通。本指南只针对 Zen Go。

## 前置条件

- OpenCode **Zen Go** 会员（[opencode.ai](https://opencode.ai)）
- 有效的 `OPENCODE_API_KEY`（Zen 与 Zen Go 共用同一个 key）
- 已安装 DeepSeek Harness

## 配置

编辑 `~/.dsh/settings.yaml`：

```yaml
llm-pi-ai:
  providers:
    opencode-go:
      apiKeyEnv: OPENCODE_API_KEY
      models:
        - id: deepseek-v4-flash
```

把 key 写入 `~/.dsh/.credentials.yaml`（或设置环境变量 `OPENCODE_API_KEY`）：

```yaml
OPENCODE_API_KEY: sk-你的key
```

要点：

- **不要设置 provider 级 `baseURL`**。pi-ai 内置目录已为每个模型带好正确端点（anthropic 协议模型走 `https://opencode.ai/zen/go`，openai 协议走 `https://opencode.ai/zen/go/v1`），provider 级 `baseURL` 会覆盖所有模型的端点，是 404 的头号来源。
- 模型条目会与 pi-ai 目录合并：只写 `id` 即可，上下文/最大输出自动取目录值。想显式声明容量可补 `contextWindow` / `maxTokens`，但**不要超过目录值**。
- 想用更多模型，把 id 加进 `models` 列表即可（完整清单见下文）。
- 想让整个 harness 默认走该 provider，把 `agent-default-model.provider` 改为 `opencode-go`。

改完重启 harness（运行中的进程会缓存旧配置）。

## 验证

### 推荐：自检脚本（仓库自带，零依赖）

```bash
node verify.mjs                # 静态校验配置（无需 key）
node verify.mjs --live         # 额外发一个真实请求（需 OPENCODE_API_KEY）
node verify.mjs --list-models  # 查看支持的模型清单
```

静态校验会检查：provider 名是否正确、模型 id 是否在目录里、是否误设 `baseURL`、容量是否合法，并算出每个模型的真实请求 URL。`--live` 实测通过（HTTP 200）即代表配置可用。

### 手动：curl

```bash
curl -X POST https://opencode.ai/zen/go/v1/chat/completions \
  -H "Authorization: Bearer $OPENCODE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v4-flash","messages":[{"role":"user","content":"hi"}],"max_tokens":32}'
```

期望 `HTTP 200`，返回 `chat.completion` JSON。

## 支持的模型

完整清单以 `node verify.mjs --list-models` 输出为准：该命令运行时从 **pi-ai 的官方 npm 发布**拉取最新目录（网络不可用时回退内嵌快照并告警），不需要手工维护。

当前目录按协议分组（各协议走不同端点）：

| 协议 | 端点 | 模型示例 |
|---|---|---|
| `openai-completions` | `https://opencode.ai/zen/go/v1/chat/completions` | deepseek-v4-flash、deepseek-v4-pro、glm-5.2、kimi-k3、qwen3.6-plus、mimo-v2.5 等 |
| `anthropic-messages` | `https://opencode.ai/zen/go/v1/messages` | qwen3.7-plus、qwen3.8-max、minimax-m3 |
| `openai-responses` | `https://opencode.ai/zen/go/v1/responses` | grok-4.5、gpt-5.6-luna |

> 免费模型（`deepseek-v4-flash-free` 等 `-free` 后缀）**不支持 Zen Go**，请求返回 `401 ModelError: not supported`；它们只在 Zen（`/zen/v1`）可用。

## 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 404，返回官网 HTML | `baseURL` 带 `/chat/completions` 被 pi-ai 二次拼接，或地址写错 | 删除 provider 级 `baseURL`，让目录端点生效 |
| 401 `Insufficient balance` | 用了 `opencode`（Zen 按量）而非 `opencode-go` | provider 键名改为 `opencode-go`；或去 opencode.ai 充值 |
| 401 `ModelError: not supported` | 模型 id 不属于 Zen Go（如 `-free` 模型） | 换成目录内模型，见 `node verify.mjs --list-models` |
| 401 invalid key | key 未写入 credentials / 环境变量 | 检查 `~/.dsh/.credentials.yaml` 与 `OPENCODE_API_KEY` |
| 模型返回 404 | 模型 id 拼写错误 | 对照 `--list-models` 输出 |

## 相关链接

- [OpenCode Zen 文档](https://opencode.ai/docs/zen)
- [pi-ai（模型目录来源）](https://github.com/earendil-works/pi-ai)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
