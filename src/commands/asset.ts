import { readFile } from 'node:fs/promises'
import { basename, resolve as resolvePath } from 'node:path'
import { api } from '../api.js'
import { emit, fail } from '../output.js'
import type { Parsed } from '../args.js'
import { find } from './node.js'
import { resolveWorkflowId } from './workflow.js'

interface LibraryItem {
  id: number
  spaceId: number
  category: string
  type: string
  url: string
  name?: string
}

interface Page<T> {
  items: T[]
  total: number
}

/** 节点跑完后回写的产物形状，见后端 CanvasResultWriter。 */
interface NodeAsset {
  url?: string
  assetId?: number
}

export async function asset(parsed: Parsed): Promise<void> {
  const sub = parsed.positional[1] ?? 'list'
  switch (sub) {
    case 'list':
      return listItems(parsed)
    case 'save':
      return save(parsed)
    default:
      return fail(`未知的子命令 ${sub}`, '可用：list / save')
  }
}

export async function space(parsed: Parsed): Promise<void> {
  const sub = parsed.positional[1] ?? 'list'
  if (sub !== 'list') {
    return fail(`未知的子命令 ${sub}`, '可用：list')
  }
  emit(await api.get<unknown[]>('/openapi/library/spaces'))
}

async function listItems(parsed: Parsed): Promise<void> {
  const query = new URLSearchParams()
  const spaceId = str(parsed.options.space)
  const category = str(parsed.options.category)
  const keyword = str(parsed.options.keyword) ?? parsed.positional[2]
  if (spaceId) query.set('spaceId', spaceId)
  if (category) query.set('category', category)
  if (keyword) query.set('keyword', keyword)
  if (str(parsed.options.limit)) query.set('limit', str(parsed.options.limit)!)

  const page = await api.get<Page<LibraryItem>>(`/openapi/library?${query}`)
  emit({
    total: page.total,
    items: page.items.map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      type: i.type,
      url: i.url,
    })),
  })
}

/**
 * 存进素材库。参数既接节点名也接裸 URL——agent 手里通常是刚跑完的节点名，
 * 让它先去翻 URL 再传回来是多一轮往返，而每一轮都是用户在付 token。
 */
async function save(parsed: Parsed): Promise<void> {
  const ref = parsed.positional[2]
  if (!ref) {
    return fail('要指定节点名或 URL', '用法：seelume asset save 主视觉 --category scene')
  }

  let url: string
  let sourceAssetId: number | undefined
  let name = str(parsed.options.name)

  if (/^https?:\/\//i.test(ref)) {
    url = ref
  } else {
    const node = await find(resolveWorkflowId(parsed), ref)
    const data = (node.data ?? {}) as Record<string, unknown>
    const found = artifactOf(data)
    if (found.url === null) {
      return found.reason === 'pending'
        ? fail(`节点「${ref}」还没有产物（当前 ${String(data.status ?? 'idle')}）`, `先跑 seelume node run ${ref}`)
        : fail(`节点「${ref}」的产物不是图片或音频`, '素材库只收图片与音频，文本节点存不进去')
    }
    url = found.url
    sourceAssetId = found.sourceAssetId
    name = name ?? str(data.title)
  }

  const item = await api.post<LibraryItem>('/openapi/library/from-url', {
    url,
    category: str(parsed.options.category),
    name,
    description: str(parsed.options.description),
    spaceId: numeric(str(parsed.options.space)),
    sourceAssetId,
  })
  emit({ assetId: item.id, spaceId: item.spaceId, category: item.category, url: item.url })
}

/**
 * 从节点 data 里取可入库的产物。
 *
 * 优先 assets[0]：它带 assetId，能让服务端继承源素材的尺寸和 mime。退回 result 时只有 URL，
 * 入库后宽高是空的——素材库列表按宽高排版，缺了会塌。
 *
 * 取不到时区分两种原因：还没跑（让用户去 run）与产物压根不是媒体（文本节点，重试多少次都一样）。
 * 合成一句「存不了」会让 agent 反复重跑那个节点。
 */
export function artifactOf(data: Record<string, unknown>):
  { url: string; sourceAssetId?: number } | { url: null; reason: 'pending' | 'not-media' } {
  const assets = Array.isArray(data.assets) ? (data.assets as NodeAsset[]) : []
  const first = assets[0]
  if (first?.url) {
    return { url: first.url, sourceAssetId: first.assetId ?? numeric(data.assetId) }
  }
  if (typeof data.result === 'string' && /^https?:\/\//i.test(data.result)) {
    return { url: data.result, sourceAssetId: numeric(data.assetId) }
  }
  return { url: null, reason: data.status === 'completed' ? 'not-media' : 'pending' }
}

/** 供 `seelume upload --library` 用：直接把本地文件传成素材库条目。 */
export async function uploadToLibrary(parsed: Parsed, path: string): Promise<void> {
  const abs = resolvePath(path)
  const bytes = await readFile(abs).catch(() => fail(`读不到文件 ${abs}`))
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: mimeOf(abs) }), basename(abs))
  const category = str(parsed.options.category)
  const spaceId = str(parsed.options.space)
  const name = str(parsed.options.name)
  const query = new URLSearchParams()
  if (category) query.set('category', category)
  if (spaceId) query.set('spaceId', spaceId)
  if (name) query.set('name', name)

  const item = await api.upload<LibraryItem>(`/openapi/library/upload?${query}`, form)
  emit({ assetId: item.id, spaceId: item.spaceId, category: item.category, url: item.url })
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined
}

function numeric(v: unknown): number | undefined {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

// 与 misc.ts 的 upload 同源：Blob 不带 type 时 multipart 会退成 application/octet-stream，
// 服务端按 MIME 判类型会直接拒
function mimeOf(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
  }
  return map[ext] ?? 'application/octet-stream'
}
