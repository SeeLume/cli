import { createWriteStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { api, type Generation } from '../api.js'
import { emit, fail, log } from '../output.js'
import { parseKeyValues, type Parsed } from '../args.js'
import { uploadToLibrary } from './asset.js'

export interface Model {
  id: number
  name: string
  type: string
  pricing?: Record<string, unknown>
}

interface SchemaResponse {
  version: number
  nodeTypes: Record<string, { label: string; input: Record<string, unknown>; runtime: Record<string, unknown> }>
}

export async function model(parsed: Parsed): Promise<void> {
  // 类型只认 --type。位置参数留给关键词：`seelume model search nano` 里的 nano 是要搜的词，
  // 不是模型类型——把它当成 type 会让后端过滤出空列表，而 agent 看到空列表会以为没有可用模型
  const type = parsed.options.type
  const models = await listModels(type && type !== true ? String(type) : undefined)
  const keyword = parsed.positional[1] === 'search' ? parsed.positional[2] : undefined
  const filtered = keyword ? matchName(models, String(keyword)) : models
  // id 必须吐出来：节点上选模型写的是 imageModelId 这类数字字段，只给名字的话
  // agent 只能盲填一个数字，最后画布上是哪个模型谁也不知道
  emit(filtered.map((m) => ({ id: m.id, name: m.name, type: m.type, pricing: m.pricing })))
}

export async function listModels(type?: string): Promise<Model[]> {
  const query = type ? `?type=${encodeURIComponent(type)}` : ''
  return api.get<Model[]>(`/openapi/models${query}`)
}

function matchName(models: Model[], keyword: string): Model[] {
  const k = keyword.toLowerCase()
  return models.filter((m) => m.name.toLowerCase().includes(k))
}

/**
 * 把用户写的模型名解析成 id。
 *
 * 先精确匹配（忽略大小写），没有再退到子串匹配——agent 常把「MJ8.2」写成「mj8.2」或
 * 「Midjourney 8.2」，一次都对不上就得多来一轮 `seelume model list`，那一轮是用户在付 token。
 * 子串命中多个时列出全部候选让它挑，不替它选：选错了要花钱重跑。
 */
export function resolveModelName(models: Model[], name: string): Model {
  const exact = models.filter((m) => m.name.toLowerCase() === name.toLowerCase())
  if (exact.length === 1) return exact[0]!
  const fuzzy = matchName(models, name)
  if (fuzzy.length === 1) return fuzzy[0]!
  if (fuzzy.length > 1) {
    return fail(
      `「${name}」匹配到 ${fuzzy.length} 个模型`,
      `写全名：${fuzzy.map((m) => m.name).join(' / ')}`,
    )
  }
  return fail(`没有叫「${name}」的模型`, '可用模型见 seelume model list')
}

/** 节点契约。agent 拼参数之前该先看这个，而不是猜字段名。 */
export async function schema(): Promise<void> {
  emit(await api.get<SchemaResponse>('/openapi/schema'))
}

export async function balance(): Promise<void> {
  emit(await api.get<Record<string, unknown>>('/openapi/balance'))
}

/** 不走画布的单步生成。适合「就要一张图」这种一次性需求。 */
export async function generate(parsed: Parsed): Promise<void> {
  const kind = parsed.positional[1]
  if (!kind) {
    fail('要指定生成类型', '用法：seelume generate text2img --model "模型名" --prompt "描述"')
  }
  const modelName = parsed.options.model
  if (!modelName || modelName === true) {
    fail('要指定模型', '可用模型见 seelume model list')
  }
  const prompt = parsed.options.prompt
  const params = parseKeyValues(parsed.repeated.set)

  log('已提交，等待生成…')
  const g = await api.post<Generation>('/openapi/generations', {
    kind,
    model: String(modelName),
    prompt: prompt === true ? undefined : prompt,
    params,
  })

  const terminal = await poll(g)
  const url = terminal.result?.assets?.[0]?.url
  if (terminal.status === 'done') {
    log(`完成，扣了 ${terminal.cost} 积分`)
    // 出图就顺手存到本地：agent 拿到本地路径才能接着做别的事，
    // 只给一个 URL 它还得自己再写一段下载代码
    if (url && parsed.options.output !== false) {
      const file = await download(url, parsed.options.output === true ? undefined : String(parsed.options.output ?? ''))
      emit({ generationId: terminal.id, status: terminal.status, cost: terminal.cost, url, file })
      return
    }
  } else if (terminal.status === 'failed') {
    log(`失败：${terminal.error ?? '未知原因'}`)
  }
  emit({
    generationId: terminal.id,
    status: terminal.status,
    cost: terminal.cost,
    result: url ?? terminal.result?.text,
  })
}

export async function upload(parsed: Parsed): Promise<void> {
  const path = parsed.options.file !== true && parsed.options.file ? String(parsed.options.file) : parsed.positional[1]
  if (!path) {
    fail('要指定文件', '用法：seelume upload ./ref.png')
  }
  // 默认只把文件放上 OSS 拿个 URL 给画布用；--library 才落成素材库里看得到的条目
  if (parsed.options.library) {
    return uploadToLibrary(parsed, path)
  }
  const abs = resolve(path)
  const bytes = await readFile(abs).catch(() => fail(`读不到文件 ${abs}`))
  const form = new FormData()
  // Blob 不带 type 的话 multipart 的 Content-Type 就是 application/octet-stream，
  // 服务端按 MIME 判类型，会直接拒掉——本地按扩展名推一个出来
  form.append('file', new Blob([bytes], { type: mimeOf(abs) }), basename(abs))
  const asset = await api.upload<{ id: number; url: string }>('/openapi/assets/upload', form)
  emit({ assetId: asset.id, url: asset.url })
}

export async function downloadCommand(parsed: Parsed): Promise<void> {
  const url = parsed.positional[1]
  if (!url) {
    fail('要指定要下载的 URL', '用法：seelume download <url> [-o 文件名]')
  }
  const out = parsed.options.output
  const file = await download(url, out === true || !out ? undefined : String(out))
  emit({ file })
}

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
}

function mimeOf(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  return MIME[ext] ?? 'application/octet-stream'
}

async function download(url: string, out?: string): Promise<string> {
  const name = out || basename(new URL(url).pathname) || 'output'
  const target = resolve(name)
  const res = await fetch(url)
  if (!res.ok || !res.body) {
    return fail(`下载失败（HTTP ${res.status}）：${url}`)
  }
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(target))
  log(`已保存到 ${target}`)
  return target
}

/** 轮到终态。间隔 3 秒，与后端的实际出图节奏匹配，太密只是白发请求。 */
async function poll(g: Generation): Promise<Generation> {
  let current = g
  const deadline = Date.now() + 10 * 60 * 1000
  while (Date.now() < deadline) {
    if (current.status === 'done' || current.status === 'failed' || current.status === 'canceled') {
      return current
    }
    await new Promise((r) => setTimeout(r, 3000))
    current = await api.get<Generation>(`/openapi/generations/${g.id}`)
  }
  log('等了 10 分钟还没结束，任务仍在后台跑')
  return current
}
