# Connecting DeepSeek Harness to OpenCode Zen Go (`opencode-go`)

**English** | [中文](./README.cn.md)

Wire [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)'s LLM provider to **OpenCode Zen Go** (opencode.ai's Go membership service), so the harness can use Zen Go models directly (DeepSeek V4 Flash / Pro, GLM, Qwen, Kimi, MiniMax, Grok, etc.).

> Note: `opencode-go` (Zen Go, subscription-based) and `opencode` (Zen, pay-as-you-go) are **two different services** with separate endpoints and billing. This guide covers Zen Go only.

## Prerequisites

- OpenCode **Zen Go** membership ([opencode.ai](https://opencode.ai))
- A valid `OPENCODE_API_KEY` (Zen and Zen Go share the same key)
- DeepSeek Harness installed

## Configuration

Edit `~/.dsh/settings.yaml`:

```yaml
llm-pi-ai:
  providers:
    opencode-go:
      apiKeyEnv: OPENCODE_API_KEY
      models:
        - id: deepseek-v4-flash
```

Put your key in `~/.dsh/.credentials.yaml` (or set the `OPENCODE_API_KEY` environment variable):

```yaml
OPENCODE_API_KEY: sk-your-key
```

Key points:

- **Do not set a provider-level `baseURL`.** The pi-ai catalog already carries the correct endpoint for every model (anthropic-protocol models use `https://opencode.ai/zen/go`, openai-protocol models use `https://opencode.ai/zen/go/v1`). A provider-level `baseURL` overrides every model's endpoint and is the #1 source of 404s.
- Model entries merge with the pi-ai catalog: `id` alone is enough; context window / max output tokens come from the catalog automatically. You may declare `contextWindow` / `maxTokens` explicitly, but **do not exceed the catalog values**.
- To use more models, add their ids to the `models` list (full list below).
- To make the harness use this provider by default, set `agent-default-model.provider` to `opencode-go`.

Restart the harness after changing settings (the running process caches the old config).

## Verification

### Recommended: self-check script (included, zero dependencies)

```bash
node verify.mjs                # static config check (no key needed)
node verify.mjs --live         # also send a real request (needs OPENCODE_API_KEY)
node verify.mjs --list-models  # list supported models
```

The static check validates: provider name, model ids against the catalog, accidental `baseURL` mistakes, capacity sanity, and prints the real request URL for every model. `--live` passing with HTTP 200 means the config works end to end.

### Manual: curl

```bash
curl -X POST https://opencode.ai/zen/go/v1/chat/completions \
  -H "Authorization: Bearer $OPENCODE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v4-flash","messages":[{"role":"user","content":"hi"}],"max_tokens":32}'
```

Expect `HTTP 200` with a `chat.completion` JSON response.

## Supported models

The authoritative list is `node verify.mjs --list-models`: it fetches the latest catalog at runtime from **pi-ai's official npm release** (falls back to an embedded snapshot with a warning when offline) — no manual maintenance.

Current catalog grouped by protocol (each protocol has its own endpoint):

| Protocol | Endpoint | Example models |
|---|---|---|
| `openai-completions` | `https://opencode.ai/zen/go/v1/chat/completions` | deepseek-v4-flash, deepseek-v4-pro, glm-5.2, kimi-k3, qwen3.6-plus, mimo-v2.5, ... |
| `anthropic-messages` | `https://opencode.ai/zen/go/v1/messages` | qwen3.7-plus, qwen3.8-max, minimax-m3 |
| `openai-responses` | `https://opencode.ai/zen/go/v1/responses` | grok-4.5, gpt-5.6-luna |

> Free models (`deepseek-v4-flash-free` and other `-free` suffixed ids) are **not supported on Zen Go** — they return `401 ModelError: not supported`. They are only available on Zen (`/zen/v1`).

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| 404, returns the opencode.ai HTML page | `baseURL` ends with `/chat/completions` and pi-ai appends it again, or the URL is simply wrong | Remove the provider-level `baseURL`; let the catalog endpoint win |
| 401 `Insufficient balance` | Using `opencode` (Zen pay-as-you-go) instead of `opencode-go` | Rename the provider key to `opencode-go`; or top up at opencode.ai |
| 401 `ModelError: not supported` | Model id not part of Zen Go (e.g. `-free` models) | Use a catalog model; see `node verify.mjs --list-models` |
| 401 invalid key | Key missing from credentials / environment | Check `~/.dsh/.credentials.yaml` and `OPENCODE_API_KEY` |
| Model returns 404 | Typo in the model id | Compare with `--list-models` output |

## Related links

- [OpenCode Zen docs](https://opencode.ai/docs/zen)
- [pi-ai (model catalog source)](https://github.com/earendil-works/pi-ai)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
