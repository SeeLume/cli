import { api, type Canvas, type WorkflowSummary } from '../api.js'
import { baseUrl, clearBinding, readBinding, writeBinding } from '../config.js'
import { emit, fail, log } from '../output.js'
import type { Parsed } from '../args.js'

interface Page<T> {
  items: T[]
  total: number
}

export async function workflow(parsed: Parsed): Promise<void> {
  const sub = parsed.positional[1] ?? 'show'
  switch (sub) {
    case 'list':
      return list()
    case 'create':
      return create(parsed)
    case 'use':
      return use(parsed)
    case 'unuse':
      return unuse()
    case 'show':
      return show(parsed)
    default:
      fail(`未知的子命令 ${sub}`, '可用：list / create / use / unuse / show')
  }
}

async function list(): Promise<void> {
  const page = await api.get<Page<WorkflowSummary>>('/openapi/workflows?limit=50')
  emit(page.items.map((w) => ({ id: w.id, title: w.title, updatedAt: w.updatedAt })))
}

async function create(parsed: Parsed): Promise<void> {
  const title = parsed.positional[2] ?? String(parsed.options.title ?? '')
  const created = await api.post<WorkflowSummary>('/openapi/workflows', { title: title || undefined })
  // 新建即绑定：agent 建完画布下一句多半就是建节点，让它不用再传一次 id
  const file = writeBinding({ workflowId: created.id, title: created.title })
  log(`已创建并绑定到当前目录（${file}）`)
  emit({ id: created.id, title: created.title, url: canvasUrl(created.id) })
}

function use(parsed: Parsed): void {
  const raw = parsed.positional[2]
  const id = Number(raw)
  if (!raw || Number.isNaN(id)) {
    fail('需要画布 id', '用法：seelume workflow use <画布id>，画布列表见 seelume workflow list')
  }
  const file = writeBinding({ workflowId: id })
  log(`已绑定画布 ${id}（${file}）`)
  emit({ workflowId: id, url: canvasUrl(id) })
}

function unuse(): void {
  const removed = clearBinding()
  log(removed ? '已解除当前目录的画布绑定' : '当前目录本来就没有绑定')
  emit({ unbound: removed })
}

async function show(parsed: Parsed): Promise<void> {
  const id = resolveWorkflowId(parsed)
  const canvas = await api.get<Canvas>(`/openapi/workflows/${id}`)
  emit({
    workflowId: id,
    url: canvasUrl(id),
    nodes: canvas.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      name: (n.data?.title as string) ?? undefined,
      status: n.data?.status ?? 'idle',
      result: n.data?.result,
    })),
    edges: canvas.edges,
  })
}

/** 命令行显式给的 > 当前目录绑定的。两者都没有就报错并指路。 */
export function resolveWorkflowId(parsed: Parsed): number {
  const explicit = parsed.options.workflow ?? parsed.options.project
  if (explicit && explicit !== true) {
    const id = Number(explicit)
    if (!Number.isNaN(id)) return id
  }
  const bound = readBinding()
  if (bound) return bound.workflowId
  return fail('没有指定画布', '先 seelume workflow use <画布id> 绑定，或加 --workflow <画布id>')
}

export function canvasUrl(id: number): string {
  return `${baseUrl()}/editor/${id}`
}
