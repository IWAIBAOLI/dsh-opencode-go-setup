# DeepSeek Harness 接入 OpenCode Zen Go（opencode-go）

把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 LLM provider 接到 **OpenCode Zen Go**（opencode.ai 的 Go 会员服务），让 harness 直接使用 Zen Go 目录里的模型（DeepSeek V4 Flash / Pro、GLM、Qwen、MiniMax 等）。

本指南记录可用的配置、验证方法，以及踩过的坑（`opencode` vs `opencode-go`、baseURL 双拼 404、余额报错）。

## 结论先行

- 有 OpenCode **Go 会员**时，provider 必须注册为 **`opencode-go`**，而不是 `opencode`。
- `opencode`（OpenCode Zen）是按量付费服务，端点是 `https://opencode.ai/zen/v1`；Go 会员走 `https://opencode.ai/zen/go/v1`。同一个 `OPENCODE_API_KEY` 两者都能鉴权，但余额/会员互不相通。
- **不要**在 provider 配置里写 `baseURL`——pi-ai 内置目录已为每个模型带好正确端点，写错反而会覆盖掉它们（详见「踩坑」）。

## 配置

编辑 `~/.dsh/settings.yaml`：

```yaml
llm-pi-ai:
  providers:
    opencode-go:
      apiKeyEnv: OPENCODE_API_KEY
      models:
        - id: deepseek-v4-flash
          name: DeepSeek V4 Flash
          contextWindow: 1000000
          maxTokens: 384000
```

然后把 API key 写进 `~/.dsh/.credentials.yaml`（或对应环境的 `OPENCODE_API_KEY` 环境变量）：

```yaml
OPENCODE_API_KEY: sk-你的key
```

说明：

- `apiKeyEnv: OPENCODE_API_KEY` 是 pi-ai 对 `opencode-go` 的默认鉴权变量名，与 Zen 共用同一个 key。
- 列出的模型会与 pi-ai 内置目录**合并**：只写 `id` 也能用（上下文/最大输出自动取目录值），上面把容量写出来只是显式化。
- 想用更多模型，把目录里 `opencode-go` 的模型 id（如 `deepseek-v4-pro`、`glm-5.2`、`qwen3.7-plus`）加进 `models` 列表即可。
- 想让整个 harness 默认走这个 provider，把 `agent-default-model` 的 `provider` 改成 `opencode-go`。

改完**重启 harness**（运行中的进程会缓存旧配置）。

## 验证

不依赖 harness，直接用 curl 验证 key 和端点：

```bash
curl -X POST https://opencode.ai/zen/go/v1/chat/completions \
  -H "Authorization: Bearer $OPENCODE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v4-flash","messages":[{"role":"user","content":"hi"}],"max_tokens":32}'
```

期望：`HTTP 200`，返回 `chat.completion` JSON。`deepseek-v4-flash` 与 `deepseek-v4-pro` 在 Go 端点均已实测可用。

## 快速自检（verify.mjs）

仓库自带一个**零依赖**的校验脚本，读取 `~/.dsh/settings.yaml` 里的 `opencode-go` 配置，自动检查最常见的坑（provider 名写错、模型 id 不在目录、误设 baseURL 导致 404），并算出每个模型的真实请求 URL：

```bash
node verify.mjs                # 静态校验（无需 key）
node verify.mjs --live         # 额外发一个真实请求（需要 OPENCODE_API_KEY 环境变量）
node verify.mjs --list-models  # 打印内嵌的 opencode-go 模型目录（16 个）
node verify.mjs --config PATH  # 校验指定的 settings 文件
node verify.mjs --strict       # 把警告也当作失败（退出码 1）
```

示例输出：

```
校验 /Users/you/.dsh/settings.yaml

模型:
  ✓ deepseek-v4-flash    openai-completions   https://opencode.ai/zen/go/v1/chat/completions

静态校验通过。
```

说明：脚本内嵌的模型目录来自 pi-ai 的 `opencode-go`，pi-ai 升级导致模型增删时，需要同步更新脚本里的 `CATALOG` 表（`node verify.mjs --list-models` 可随时查看当前内嵌目录）。

## 踩坑记录

### 1. provider 注册名用错服务（最隐蔽）

`opencode` 和 `opencode-go` 是 pi-ai 里**两个不同的 provider**，分别对应 Zen 与 Zen Go。用错名字时表现是「key 有效但请求 401」：

```json
{"type":"error","error":{"type":"CreditsError","message":"Insufficient balance. ..."}}
```

- 看到 `Insufficient balance` 且你**有 Go 会员** → 先检查 provider 是不是写成了 `opencode`。
- 正确的 Go 端点：`https://opencode.ai/zen/go/v1/chat/completions`（OpenAI 兼容协议）。

### 2. baseURL 多写 `/chat/completions` 导致 404

pi-ai 的 OpenAI 客户端会在 `baseUrl` 末尾**自动追加** `/chat/completions`。如果在配置里写了

```yaml
baseURL: https://opencode.ai/zen/go/v1/chat/completions   # ❌ 错
```

实际请求会变成 `.../chat/completions/chat/completions`，返回 404（opencode.ai 的官网 HTML 页面）。

正确做法：**不写 `baseURL`**，让目录自带端点生效；即使要写，也只写 `https://opencode.ai/zen/go/v1`（且注意这会覆盖同路由下 anthropic 协议模型的 `/zen/go` 端点，一般不要写）。

### 3. 免费模型在 Zen，不在 Go

免费模型（`deepseek-v4-flash-free`、`laguna-s-2.1-free` 等）挂在 `opencode`（Zen）目录下，Go 目录没有。两者请求地址不同，别混用。

## 常见错误对照

| 现象 | 原因 | 处理 |
|---|---|---|
| 404 + 官网 HTML | baseURL 带了 `/chat/completions` 被二次拼接，或地址写错 | 去掉 baseURL，用目录自带端点 |
| 401 `Insufficient balance`（有 Go 会员） | provider 名用了 `opencode`（Zen 按量服务） | 改成 `opencode-go` |
| 401 `Insufficient balance`（无会员） | Zen 账户没余额 | 去 [opencode.ai](https://opencode.ai) 充值，或改用 `-free` 模型 |
| 401 invalid key | key 没写进 credentials / 环境变量 | 检查 `~/.dsh/.credentials.yaml` 或 `OPENCODE_API_KEY` |
| 模型 404 | 模型 id 不属于该 provider 目录 | 用 `opencode-go` 目录里的模型 id |

## 相关链接

- [OpenCode Zen 文档](https://opencode.ai/docs/zen)
- [pi-ai providers（opencode-go 目录来源）](https://github.com/earendil-works/pi-ai)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
