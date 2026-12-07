import { randomUUID } from 'node:crypto'
import { api, type Canvas, type CanvasNode, type Generation } from '../api.js'
import { emit, fail, log } from '../output.js'
import { parseKeyValues, type Parsed } from '../args.js'
import { canvasUrl, resolveWorkflowId } from './workflow.js'
import { listModels, resolveModelName } from './misc.js'

const RUNNABLE = new Set(['textNode', 'imageNode', 'storyVideo'])

/**
 * 模型类型 → 节点上存它的字段名。
 *
 * 选模型写的是数字 id，而 agent 手里只有名字。没有这张表就得让它自己判断
 * 「MJ8.2 是图片模型所以该写 imageModelId」——判断错了节点会静默存下一个
 * 没生效的字段，用户打开画布看到的还是默认模型。
 */
const MODEL_FIELD: Record<string, string> = {
  llm: 'llmModelId',
  image: 'imageModelId',
  video: 'videoModelId',
  audio: 'audioModelId',
}

/** 节点类型 → 它该用哪类模型。用来在提交前拦下「把视频模型设给图片节点」这种错配。 */
const NODE_MODEL_TYPE: Record<string, string> = {
  textNode: 'llm',
  imageNode: 'image',
  storyVideo: 'video',
  audioNode: 'audio',
}

export async function node(parsed: Parsed): Promise<void> {
  const sub = parsed.positional[1] ?? 'list'
  switch (sub) {
    case 'list':
      return list(parsed)
    case 'create':
      return create(parsed)
    case 'update':
      return update(parsed)
    case 'run':
      return run(parsed)
    case 'delete':
      return remove(parsed)
    case 'connect':
      return connect(parsed)
    case 'disconnect':
      return disconnect(parsed)
    default:
      fail(`未知的子命令 ${sub}`, '可用：list / create / update / run / delete / connect / disconnect')
  }
}

/**
 * 画布现状。**每个节点带上产物 URL、生效的模型、入边节点名**——
 * 只回一个 `hasResult: true` 的话，agent 既看不到画布上有哪些图（没法 download 下来看，
 * 也就没法判断哪张是参考图），也不知道现有连线长什么样，只能盲连。
 */
async function list(parsed: Parsed): Promise<void> {
  const id = resolveWorkflowId(parsed)
  const canvas = await api.get<Canvas>(`/openapi/workflows/${id}`)
  const nameOf = new Map(canvas.nodes.map((n) => [n.id, (n.data?.title as string) ?? n.id]))
  emit(
    canvas.nodes.map((n) => {
      const data = (n.data ?? {}) as Record<string, unknown>
      const out = outputOf(data)
      return {
        id: n.id,
        type: n.type,
        name: data.title ?? undefined,
        status: data.status ?? 'idle',
        modelId: modelIdOf(n.type, data),
        modelName: data.modelName ?? undefined,
        resultKind: data.resultKind ?? undefined,
        url: out.url,
        text: out.text,
        inputs: canvas.edges
          .filter((e) => e.target === n.id)
          .map((e) => nameOf.get(e.source) ?? e.source),
      }
    }),
  )
}

/** 节点产物：媒体给 URL，文本给正文。URL 是 agent 能 `seelume download` 下来实际看一眼的东西。 */
export function outputOf(data: Record<string, unknown>): { url?: string; text?: string } {
  const assets = Array.isArray(data.assets) ? (data.assets as Array<{ url?: string }>) : []
  const first = assets[0]?.url
  if (first) return { url: first }
  if (typeof data.result === 'string') {
    return /^https?:\/\//i.test(data.result) ? { url: data.result } : { text: data.result }
  }
  return {}
}

/** 节点上实际生效的模型 id。字段名随节点类型变，逐个试比让调用方判断类型省事。 */
export function modelIdOf(nodeType: string, data: Record<string, unknown>): number | undefined {
  const field = MODEL_FIELD[NODE_MODEL_TYPE[nodeType] ?? '']
  const value = field ? data[field] : undefined
  return typeof value === 'number' ? value : undefined
}

/**
 * 把 `--model "MJ8.2"` 解析成节点上的模型字段，写进 data。
 *
 * @return 解析到的模型，供调用方回显——agent 设完模型必须能确认生效的是哪个，
 *   只回一句 `updated: ['imageModelId']` 它无从判断自己填的 id 对不对。
 */
async function applyModel(
  nodeType: string,
  data: Record<string, unknown>,
  parsed: Parsed,
): Promise<{ id: number; name: string; field: string } | undefined> {
  const raw = parsed.options.model
  if (!raw || raw === true) return undefined

  const want = NODE_MODEL_TYPE[nodeType]
  const models = await listModels(want)
  const hit = resolveModelName(models, String(raw))
  const field = MODEL_FIELD[hit.type]
  if (!field) {
    fail(`模型「${hit.name}」的类型 ${hit.type} 没有对应的节点字段`, '用 --set 手动指定字段')
  }
  if (want && hit.type !== want) {
    fail(`${nodeType} 要 ${want} 类模型，「${hit.name}」是 ${hit.type}`, `可选见 seelume model list --type ${want}`)
  }
  data[field] = hit.id
  return { id: hit.id, name: hit.name, field }
}

async function create(parsed: Parsed): Promise<void> {
  const workflowId = resolveWorkflowId(parsed)
  const assetId = assetIdOf(parsed)
  // 挂本地图的节点只能是图片节点，省掉一个必填参数
  const type = String(parsed.options.type ?? (assetId ? 'imageNode' : ''))
  if (!type) {
    fail('建节点要指定类型', '用法：seelume node create <名字> -t imageNode，类型清单见 seelume schema')
  }
  // 服务端也会拒，但那时节点已经建出来了，画布上会留一个空节点
  if (assetId && type !== 'imageNode') {
    fail(`--asset 只能挂到 imageNode，收到 ${type}`, '去掉 -t 或写 -t imageNode')
  }

  const name = parsed.positional[2]
  const data = parseKeyValues(parsed.repeated.set)
  Object.assign(data, parseKeyValues(parsed.repeated.update))
  if (name) data.title = name
  if (parsed.options.prompt && parsed.options.prompt !== true) data.prompt = parsed.options.prompt
  const picked = await applyModel(type, data, parsed)

  const nodeId = randomUUID()
  await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, {
    action: 'create',
    creates: [{ id: nodeId, type, position: position(parsed), data }],
  })
  if (assetId) await attachAsset(workflowId, nodeId, assetId)

  // 连上游：--left 可以给多个，值是上游节点的名字或 id
  const lefts = parsed.repeated.left ?? []
  if (lefts.length) {
    const canvas = await api.get<Canvas>(`/openapi/workflows/${workflowId}`)
    // 去重：同一个上游写两次 --left 不该连出两条线
    const sources = new Set(lefts.map((ref) => locate(canvas.nodes, ref).id))
    for (const source of sources) {
      await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, {
        action: 'createEdge',
        edge: { id: randomUUID(), source, target: nodeId },
      })
    }
    log(`已连接 ${sources.size} 个上游`)
  }

  if (parsed.options.run) {
    return runNode(workflowId, nodeId, waitSeconds(parsed))
  }
  emit({ id: nodeId, type, name, model: picked, assetId, workflowId, url: canvasUrl(workflowId) })
}

async function update(parsed: Parsed): Promise<void> {
  const workflowId = resolveWorkflowId(parsed)
  const target = await find(workflowId, parsed.positional[2])
  const data = parseKeyValues(parsed.repeated.set)
  Object.assign(data, parseKeyValues(parsed.repeated.update))
  if (parsed.options.prompt && parsed.options.prompt !== true) data.prompt = parsed.options.prompt
  if (parsed.options.name && parsed.options.name !== true) data.title = parsed.options.name
  const picked = await applyModel(target.type, data, parsed)
  const assetId = assetIdOf(parsed)

  const edgeChanges = await applyEdges(workflowId, target.id, parsed)

  if (!Object.keys(data).length && !edgeChanges && !assetId) {
    fail('没有要改的字段', '用法：seelume node update <节点> --set prompt="新的提示词"，或 --left 改连线，或 --asset 换图')
  }
  if (Object.keys(data).length) {
    await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, {
      action: 'update',
      id: target.id,
      data,
    })
  }
  if (assetId) await attachAsset(workflowId, target.id, assetId)

  if (parsed.options.run) {
    return runNode(workflowId, target.id, waitSeconds(parsed))
  }
  emit({ id: target.id, updated: Object.keys(data), model: picked, assetId })
}

/** `--asset <id>`：`seelume upload` 回的 assetId。 */
function assetIdOf(parsed: Parsed): number | undefined {
  const raw = parsed.options.asset
  if (raw === undefined) return undefined
  const id = Number(raw)
  if (raw === true || !Number.isInteger(id) || id <= 0) {
    fail('--asset 要跟素材 id', '先 seelume upload ./ref.png 拿到 assetId，再 --asset <assetId>')
  }
  return id
}

/**
 * 把素材挂成节点的产物，等同网页端在图片节点上点「本地上传」——节点变成已出图，能往下游连。
 * 产物字段（result / assets）不能经 --set 写，服务端会拒，只能走这个端点，由服务端校验素材归属后代写。
 */
async function attachAsset(workflowId: number, nodeId: string, assetId: number): Promise<void> {
  await api.post(`/openapi/workflows/${workflowId}/nodes/${nodeId}:attachAsset`, { assetId })
}

/**
 * 改入边。三种模式，一次只能用一种：
 *
 * - `--left A --left B`：**确保**入边正好是 A 和 B——缺的补上、多的剪掉。
 *   agent 描述目标状态比描述增量容易，重跑同一条命令也不会叠出重复的边。
 * - `--left-add X`：只加
 * - `--left-rm X`：只删
 *
 * @return 是否动过连线
 */
async function applyEdges(workflowId: number, nodeId: string, parsed: Parsed): Promise<boolean> {
  const ensure = parsed.repeated.left
  const add = parsed.repeated['left-add']
  const remove = parsed.repeated['left-rm']
  if (!ensure && !add && !remove) return false
  if (ensure && (add || remove)) {
    fail('--left 与 --left-add / --left-rm 不能一起用', '--left 是「入边就是这些」，另两个是增量，选一种')
  }

  const canvas = await api.get<Canvas>(`/openapi/workflows/${workflowId}`)
  const incoming = canvas.edges.filter((e) => e.target === nodeId)
  const idOf = (ref: string) => locate(canvas.nodes, ref).id

  const toAdd: string[] = []
  const toRemove: string[] = []

  if (ensure) {
    const want = new Set(ensure.map(idOf))
    for (const source of want) {
      if (!incoming.some((e) => e.source === source)) toAdd.push(source)
    }
    for (const edge of incoming) {
      if (!want.has(edge.source)) toRemove.push(edge.id)
    }
  }
  for (const ref of add ?? []) {
    const source = idOf(ref)
    if (!incoming.some((e) => e.source === source)) toAdd.push(source)
  }
  for (const ref of remove ?? []) {
    const source = idOf(ref)
    for (const edge of incoming) {
      if (edge.source === source) toRemove.push(edge.id)
    }
  }

  for (const source of toAdd) {
    await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, {
      action: 'createEdge',
      edge: { id: randomUUID(), source, target: nodeId },
    })
  }
  if (toRemove.length) {
    await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, { action: 'deleteEdge', ids: toRemove })
  }
  if (toAdd.length || toRemove.length) {
    log(`连线：+${toAdd.length} -${toRemove.length}`)
  }
  return true
}

/** 断开两个节点之间的连线。agent 手里只有节点名，不知道边的 id。 */
async function disconnect(parsed: Parsed): Promise<void> {
  const workflowId = resolveWorkflowId(parsed)
  const canvas = await api.get<Canvas>(`/openapi/workflows/${workflowId}`)
  const source = locate(canvas.nodes, parsed.positional[2])
  const target = locate(canvas.nodes, parsed.positional[3])
  const hit = canvas.edges.filter((e) => e.source === source.id && e.target === target.id)
  if (!hit.length) {
    fail(`「${parsed.positional[2]}」和「${parsed.positional[3]}」之间没有连线`, '现有连线见 seelume workflow show')
  }
  await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, {
    action: 'deleteEdge',
    ids: hit.map((e) => e.id),
  })
  emit({ disconnected: [source.id, target.id], removed: hit.length })
}

async function run(parsed: Parsed): Promise<void> {
  const workflowId = resolveWorkflowId(parsed)
  const target = await find(workflowId, parsed.positional[2])
  if (!RUNNABLE.has(target.type)) {
    fail(`${target.type} 不支持直接触发生成`, `目前支持：${[...RUNNABLE].join(' / ')}`)
  }
  await runNode(workflowId, target.id, waitSeconds(parsed))
}

async function remove(parsed: Parsed): Promise<void> {
  const workflowId = resolveWorkflowId(parsed)
  const target = await find(workflowId, parsed.positional[2])
  await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, { action: 'delete', ids: [target.id] })
  emit({ deleted: target.id })
}

async function connect(parsed: Parsed): Promise<void> {
  const workflowId = resolveWorkflowId(parsed)
  const canvas = await api.get<Canvas>(`/openapi/workflows/${workflowId}`)
  const source = locate(canvas.nodes, parsed.positional[2])
  const target = locate(canvas.nodes, parsed.positional[3])
  // 幂等：服务端的 createEdge 是直接 add，不去重。agent 重试很常见，
  // 不挡一下的话同一对节点之间会叠出好几条线
  const existing = canvas.edges.find((e) => e.source === source.id && e.target === target.id)
  if (existing) {
    emit({ connected: [source.id, target.id], created: false })
    return
  }
  await api.post(`/openapi/workflows/${workflowId}/nodes:batch`, {
    action: 'createEdge',
    edge: { id: randomUUID(), source: source.id, target: target.id },
  })
  emit({ connected: [source.id, target.id], created: true })
}

/**
 * 触发生成。默认阻塞等终态——agent 每轮询一次都是一次模型调用，token 是用户在付，
 * 让它自己写 while 循环等于让它一直烧钱。要立刻返回就传 --wait 0。
 */
async function runNode(workflowId: number, nodeId: string, wait: number): Promise<void> {
  log(wait > 0 ? `已提交，最多等 ${wait} 秒…` : '已提交')
  const g = await api.post<Generation>(
    `/openapi/workflows/${workflowId}/nodes/${nodeId}:run?waitSeconds=${wait}`,
  )
  const url = g.result?.assets?.[0]?.url
  const text = g.result?.text
  if (g.status === 'done') {
    log(`完成，扣了 ${g.cost} 积分`)
  } else if (g.status === 'failed') {
    log(`失败：${g.error ?? '未知原因'}`)
  } else {
    log(`还在生成中，稍后用 seelume node list 看状态，或去画布看：${canvasUrl(workflowId)}`)
  }
  emit({
    generationId: g.id,
    status: g.status,
    cost: g.cost,
    modelId: g.modelId,
    result: url ?? text,
    nodeId,
    url: canvasUrl(workflowId),
  })
}

/** 支持按名字或 id 定位。agent 记名字比记 uuid 容易，这一点对它的可用性影响很大。 */
export async function find(workflowId: number, ref: string | undefined): Promise<CanvasNode> {
  const canvas = await api.get<Canvas>(`/openapi/workflows/${workflowId}`)
  return locate(canvas.nodes, ref)
}

function locate(nodes: CanvasNode[], ref: string | undefined): CanvasNode {
  if (!ref) {
    fail('要指定节点', '用节点名或 id，列表见 seelume node list')
  }
  const byId = nodes.find((n) => n.id === ref)
  if (byId) return byId
  const byName = nodes.filter((n) => n.data?.title === ref)
  if (byName.length === 1) return byName[0]!
  if (byName.length > 1) {
    fail(`有 ${byName.length} 个节点都叫「${ref}」`, `用 id 指定：${byName.map((n) => n.id).join(' / ')}`)
  }
  return fail(`找不到节点「${ref}」`, '列表见 seelume node list')
}

function position(parsed: Parsed): { x: number; y: number } {
  return {
    x: Number(parsed.options.x ?? 0) || 0,
    y: Number(parsed.options.y ?? 0) || 0,
  }
}

function waitSeconds(parsed: Parsed): number {
  const raw = parsed.options.wait
  if (raw === undefined) return 55
  if (raw === true) return 55
  const n = Number(raw)
  return Number.isNaN(n) ? 55 : Math.max(0, Math.min(n, 55))
}
