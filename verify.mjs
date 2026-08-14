#!/usr/bin/env node
/**
 * verify.mjs — DeepSeek Harness → OpenCode Zen Go 配置自检工具
 *
 * 校验 ~/.dsh/settings.yaml 里 llm-pi-ai.providers.opencode-go 的配置：
 *   - provider 名是否正确（opencode vs opencode-go 是最常见的坑）
 *   - 模型 id 是否存在于 opencode-go 目录
 *   - 是否误设了 provider 级 baseURL（会覆盖每个模型自己的端点）
 *   - 按 pi-ai 的拼接规则算出每个模型的真实请求 URL
 *
 * 用法：
 *   node verify.mjs                  # 静态校验（无需 key）
 *   node verify.mjs --config PATH    # 指定 settings 文件
 *   node verify.mjs --live           # 额外发一个真实请求（需要 OPENCODE_API_KEY 环境变量）
 *   node verify.mjs --list-models    # 打印 opencode-go 模型目录（优先官方发布）
 *   node verify.mjs --strict         # 把警告也当作失败（退出码 1）
 *
 * 模型目录优先从 pi-ai 的官方 npm 发布拉取（unpkg），失败时回退内嵌快照并告警。
 */

import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// ---------------------------------------------------------------------------
// 内嵌快照（仅作离线回退；优先使用运行时拉取的官方目录）
// 来源：pi-ai providers/data/opencode-go.json
// ---------------------------------------------------------------------------
const SNAPSHOT = {
  'minimax-m3': { api: 'anthropic-messages', baseUrl: 'https://opencode.ai/zen/go', contextWindow: 1000000, maxTokens: 131072 },
  'qwen3.7-max': { api: 'anthropic-messages', baseUrl: 'https://opencode.ai/zen/go', contextWindow: 1000000, maxTokens: 65536 },
  'qwen3.7-plus': { api: 'anthropic-messages', baseUrl: 'https://opencode.ai/zen/go', contextWindow: 1000000, maxTokens: 65536 },
  'deepseek-v4-flash': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 1000000, maxTokens: 384000 },
  'deepseek-v4-pro': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 1000000, maxTokens: 384000 },
  'glm-5.1': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 202752, maxTokens: 32768 },
  'glm-5.2': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 1000000, maxTokens: 131072 },
  hy3: { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 256000, maxTokens: 64000 },
  'kimi-k2.6': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 262144, maxTokens: 65536 },
  'kimi-k2.7-code': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 262144, maxTokens: 262144 },
  'kimi-k3': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 1048576, maxTokens: 131072 },
  'mimo-v2.5': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 1000000, maxTokens: 128000 },
  'mimo-v2.5-pro': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 1048576, maxTokens: 128000 },
  'minimax-m2.7': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 204800, maxTokens: 131072 },
  'qwen3.6-plus': { api: 'openai-completions', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 1000000, maxTokens: 65536 },
  'grok-4.5': { api: 'openai-responses', baseUrl: 'https://opencode.ai/zen/go/v1', contextWindow: 500000, maxTokens: 500000 },
}

// pi-ai 客户端在 model.baseUrl 之后追加的路径
const API_PATH = {
  'openai-completions': '/chat/completions',
  'anthropic-messages': '/v1/messages',
  'openai-responses': '/responses',
}

// ---------------------------------------------------------------------------
// 模型目录加载：优先官方发布，失败回退内嵌快照
// ---------------------------------------------------------------------------
const CATALOG_URL = 'https://unpkg.com/@earendil-works/pi-ai/dist/providers/data/opencode-go.json'

let CATALOG = SNAPSHOT
let CATALOG_SOURCE = '内嵌快照（离线回退，可能过期）'

async function loadCatalog() {
  try {
    const res = await fetch(CATALOG_URL, { signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    const catalog = {}
    for (const [api, models] of Object.entries(data)) {
      for (const [id, m] of Object.entries(models)) {
        catalog[id] = { api, baseUrl: m.baseUrl, contextWindow: m.contextWindow, maxTokens: m.maxTokens }
      }
    }
    if (Object.keys(catalog).length === 0) throw new Error('empty catalog')
    CATALOG = catalog
    CATALOG_SOURCE = '官方 pi-ai 发布 (unpkg)'
  } catch (err) {
    CATALOG_SOURCE = `内嵌快照（官方目录拉取失败: ${err.message}）`
  }
}

// ---------------------------------------------------------------------------
// settings.yaml 的极简 YAML 子集解析（只覆盖本工具需要的结构）
// ---------------------------------------------------------------------------
function unquote(value) {
  if (value.length >= 2 && ((value[0] === '"' && value.at(-1) === '"') || (value[0] === "'" && value.at(-1) === "'"))) {
    return value.slice(1, -1)
  }
  return value
}

/** YAML 标量：去引号；整数形式的字符串按 YAML 语义转成 number。 */
function scalar(value) {
  const s = unquote(value)
  return /^-?\d+$/.test(s) ? Number(s) : s
}

/** 解析一个「同级缩进」的映射块（收集所有兄弟键），返回 { value, next }。 */
function parseBlock(items, idx, indent) {
  const obj = {}
  let i = idx
  while (i < items.length && items[i].indent === indent && !items[i].text.startsWith('- ')) {
    const kv = items[i].text.match(/^([^:]+):(?: (.*))?$/)
    if (!kv) {
      i++
      continue
    }
    const key = kv[1]
    const inline = kv[2]
    if (inline !== undefined) {
      obj[key] = scalar(inline)
      i++
      continue
    }
    const next = items[i + 1]
    if (next && next.indent > indent) {
      if (next.indent === indent + 2 && next.text.startsWith('- ')) {
        obj[key] = parseList(items, i + 1, next.indent)
        // parseList 消费到列表结束；从它结束的位置继续找同级兄弟
        let j = i + 1
        while (j < items.length && items[j].indent === next.indent && items[j].text.startsWith('- ')) {
          j = parseListItem(items, j, next.indent).next
        }
        i = j
      } else {
        const child = parseBlock(items, i + 1, next.indent)
        obj[key] = child.value
        i = child.next
      }
    } else {
      obj[key] = null
      i++
    }
  }
  return { value: obj, next: i }
}

/** 解析一个列表项（`- key: value` 及其更深层的兄弟键），返回 { value, next }。 */
function parseListItem(items, idx, indent) {
  const inner = items[idx].text.slice(2)
  const ikv = inner.match(/^([^:]+):(?: (.*))?$/)
  if (!ikv) return { value: inner, next: idx + 1 }
  const item = { [ikv[1]]: ikv[2] !== undefined ? scalar(ikv[2]) : null }
  if (items[idx + 1] && items[idx + 1].indent > indent) {
    const child = parseBlock(items, idx + 1, items[idx + 1].indent)
    Object.assign(item, child.value)
    return { value: item, next: child.next }
  }
  return { value: item, next: idx + 1 }
}

/** 解析一个列表（连续的 `- ` 项）。 */
function parseList(items, idx, indent) {
  const list = []
  let i = idx
  while (i < items.length && items[i].indent === indent && items[i].text.startsWith('- ')) {
    const { value, next } = parseListItem(items, i, indent)
    list.push(value)
    i = next
  }
  return list
}

function parseSettings(text) {
  const items = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!line.trim() || line.trim().startsWith('#')) continue
    items.push({ indent: line.match(/^ */)[0].length, text: line.trim() })
  }
  if (items.length === 0) return {}
  return parseBlock(items, 0, items[0].indent).value
}

// ---------------------------------------------------------------------------
// 校验逻辑
// ---------------------------------------------------------------------------
const issues = { error: [], warn: [] }

function fail(message) {
  issues.error.push(message)
}

function warn(message) {
  issues.warn.push(message)
}

function expectedUrl(model) {
  const path = API_PATH[model.api] ?? ''
  return `${model.baseUrl.replace(/\/+$/, '')}${path}`
}

function checkProvider(providers) {
  const names = Object.keys(providers)
  if (!names.includes('opencode-go')) {
    if (names.includes('opencode')) {
      fail('provider 名是 "opencode"，这是 OpenCode Zen（按量付费）不是 Zen Go。'
        + '有 Go 会员请把键名改成 "opencode-go"，否则请求会走 /zen/v1 并报 Insufficient balance。')
    } else {
      fail(`没有找到 "opencode-go" provider。当前 providers: ${names.join(', ') || '(空)'}`)
    }
    return null
  }
  return providers['opencode-go']
}

function checkModels(block) {
  const models = block.models ?? []
  if (models.length === 0) {
    warn('models 为空：将按 pi-ai 目录提供全部 opencode-go 模型（16 个）。如果想限定，请列出模型 id。')
  }
  const seen = new Set()
  for (const entry of models) {
    const id = entry.id
    if (!id || typeof id !== 'string') {
      fail('models 列表里有一个没有 id 的条目')
      continue
    }
    if (seen.has(id)) {
      fail(`模型 "${id}" 在 models 里重复列出`)
      continue
    }
    seen.add(id)
    const catalog = CATALOG[id]
    if (!catalog) {
      const fuzzy = Object.keys(CATALOG).filter(m => m.includes(id) || id.includes(m))
      fail(`模型 "${id}" 不在 opencode-go 目录里。`
        + (fuzzy.length ? `你是不是想写 ${fuzzy.join(' / ')}？` : `可用模型：${Object.keys(CATALOG).join(', ')}`))
      continue
    }
    for (const field of ['contextWindow', 'maxTokens']) {
      const value = entry[field]
      if (value !== undefined && (!Number.isInteger(value) || value <= 0)) {
        fail(`模型 "${id}" 的 ${field} 必须是正整数，当前是 ${JSON.stringify(value)}`)
      }
    }
    if (entry.maxTokens !== undefined && entry.maxTokens > catalog.maxTokens) {
      warn(`模型 "${id}" 的 maxTokens (${entry.maxTokens}) 超过目录能力 (${catalog.maxTokens})，请求可能被服务端拒绝`)
    }
    console.log(`  ✓ ${id.padEnd(20)} ${catalog.api.padEnd(20)} ${expectedUrl(catalog)}`)
  }
}

function checkBaseUrl(block) {
  if (block.baseURL === undefined) return
  const bad = /\/chat\/completions$/.test(block.baseURL)
  const doubled = bad ? `${block.baseURL.replace(/\/+$/, '')}/chat/completions` : null
  const message = `配置里设了 baseURL: ${block.baseURL}。`
    + ' provider 级 baseURL 会覆盖目录里每个模型自己的端点，且 anthropic 协议模型走 /zen/go、'
    + ' openai 协议走 /zen/go/v1，两者不同——建议直接删除这一行，让目录自带端点生效。'
  if (bad) {
    fail(`${message} 另外该地址已含 /chat/completions，pi-ai 会再追加一次，实际请求将变成 ${doubled}（404）。`)
  } else {
    warn(message)
  }
}

function checkApiKeyEnv(block) {
  if (block.apiKeyEnv !== undefined && block.apiKeyEnv !== 'OPENCODE_API_KEY') {
    warn(`apiKeyEnv 是 ${block.apiKeyEnv}，但 pi-ai 的 opencode-go 默认读 OPENCODE_API_KEY；`
      + '如果 key 没写进那个变量，请求会 401。')
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)

await loadCatalog()

if (flag('--list-models')) {
  console.log(`opencode-go 模型目录（来源: ${CATALOG_SOURCE}）:\n`)
  console.log('  model'.padEnd(22) + 'api'.padEnd(22) + 'contextWindow'.padEnd(14) + 'maxTokens'.padEnd(11) + 'expected URL')
  for (const [id, m] of Object.entries(CATALOG)) {
    console.log(`  ${id.padEnd(20)} ${m.api.padEnd(20)} ${String(m.contextWindow).padEnd(12)} ${String(m.maxTokens).padEnd(9)} ${expectedUrl(m)}`)
  }
  process.exit(0)
}

const configPath = flag('--config')
  ? args[args.indexOf('--config') + 1]
  : process.env.DSH_SETTINGS || join(homedir(), '.dsh', 'settings.yaml')

if (!existsSync(configPath)) {
  console.error(`✗ 找不到 settings 文件: ${configPath}`)
  console.error('  用 --config PATH 指定，或设置 DSH_SETTINGS 环境变量')
  process.exit(1)
}

console.log(`校验 ${configPath}（模型目录: ${CATALOG_SOURCE}）\n`)
let settings
try {
  settings = parseSettings(readFileSync(configPath, 'utf8'))
} catch (err) {
  console.error(`✗ settings 解析失败: ${err.message}`)
  process.exit(1)
}

const llmPiAi = settings['llm-pi-ai'] ?? {}
const providers = llmPiAi.providers ?? {}

if (flag('--debug-parse')) {
  console.log('解析结果 llm-pi-ai:', JSON.stringify(llmPiAi, null, 2))
  process.exit(0)
}

const block = checkProvider(providers)

if (block) {
  checkBaseUrl(block)
  checkApiKeyEnv(block)
  console.log('模型:')
  checkModels(block)
}

console.log('')
if (issues.error.length > 0) {
  console.error(`✗ ${issues.error.length} 个错误:`)
  for (const e of issues.error) console.error(`  - ${e}`)
}
if (issues.warn.length > 0) {
  console.log(`⚠ ${issues.warn.length} 个警告:`)
  for (const w of issues.warn) console.log(`  - ${w}`)
}

const strict = flag('--strict')
if (issues.error.length > 0 || (strict && issues.warn.length > 0)) {
  process.exit(1)
}

// --live: 真实请求验证（只对 openai-completions 协议模型有意义）
if (flag('--live')) {
  if (!block || block.models.length === 0) {
    console.error('✗ --live 需要配置里显式列出模型（至少一个 openai-completions 模型）')
    process.exit(1)
  }
  const apiKey = process.env.OPENCODE_API_KEY
  if (!apiKey) {
    console.error('✗ --live 需要 OPENCODE_API_KEY 环境变量（或先写入 ~/.dsh/.credentials.yaml）')
    process.exit(1)
  }
  const targets = block.models
    .map(entry => ({ entry, catalog: CATALOG[entry.id] }))
    .filter(x => x.catalog?.api === 'openai-completions')
  if (targets.length === 0) {
    console.error('✗ --live 目前只支持 openai-completions 协议模型（deepseek-v4-flash / deepseek-v4-pro / glm / kimi / qwen 等）')
    process.exit(1)
  }
  for (const { entry, catalog } of targets) {
    const url = expectedUrl(catalog)
    console.log(`\n请求 ${url} (model=${entry.id}) ...`)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: entry.id, messages: [{ role: 'user', content: 'ping' }], max_tokens: 8 }),
        signal: AbortSignal.timeout(60000),
      })
      const body = await res.text()
      if (res.ok) {
        console.log(`  ✓ HTTP ${res.status} — 配置可用`)
      } else {
        console.log(`  ✗ HTTP ${res.status} — ${body.slice(0, 300)}`)
      }
    } catch (err) {
      console.log(`  ✗ 请求失败: ${err.message}`)
    }
  }
}

console.log('\n静态校验通过。')
