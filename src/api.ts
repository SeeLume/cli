import { baseUrl, readApiKey } from './config.js'
import { fail } from './output.js'

/**
 * 开放 API 客户端。用 Node 原生 fetch，不引 axios——零依赖是为了让
 * `npx github:SeeLume/cli` 冷启动快一点。
 */

interface ApiResponse<T> {
  success: boolean
  code: number
  message: string
  data: T
}

export async function request<T>(
  method: string,
  path: string,
  init: { body?: unknown; auth?: boolean; formData?: FormData } = {},
): Promise<T> {
  const { body, auth = true, formData } = init
  const headers: Record<string, string> = {}

  if (auth) {
    const key = readApiKey()
    if (!key) {
      fail('尚未登录', '执行 seelume login 完成授权，或设置环境变量 SEELUME_API_KEY')
    }
    headers.Authorization = `Bearer ${key}`
  }
  if (body !== undefined && !formData) {
    headers['Content-Type'] = 'application/json'
  }

  let res: Response
  try {
    res = await fetch(baseUrl() + path, {
      method,
      headers,
      body: formData ?? (body === undefined ? undefined : JSON.stringify(body)),
    })
  } catch (e) {
    return fail(`连不上 ${baseUrl()}：${(e as Error).message}`, '检查网络，或用 SEELUME_BASE_URL 指定服务地址')
  }

  const text = await res.text()
  let parsed: ApiResponse<T>
  try {
    parsed = JSON.parse(text) as ApiResponse<T>
  } catch {
    // 最常见的原因是 Nginx 没配 /openapi/ 的 location，请求落到了前端，返回一坨 HTML。
    // 直接把「JSON 解析失败」抛给用户完全指不到这个原因，所以在这里点破。
    return fail(
      `服务端返回的不是 JSON（HTTP ${res.status}）`,
      `请确认 ${baseUrl()} 是 SeeLume 的服务地址，且 /openapi/ 已正确反代`,
    )
  }

  if (!parsed.success) {
    return fail(parsed.message?.replaceAll("ssx login", "seelume login").replaceAll("ssx model list", "seelume model list") || `请求失败（${parsed.code}）`)
  }
  return parsed.data
}

/**
 * 失败不退出的变体，返回 null。
 *
 * {@link request} 遇到业务错误会直接 `process.exit(1)`——那是对的，命令失败就该
 * 用非零退出码告诉 agent。但有一种情况相反：`seelume logout` 里吊销服务端 key 失败了，
 * **本地凭据仍然必须删掉**，否则用户敲了登出、钥匙却还留在这台机器上。
 * 那种「尽力而为」的调用走这个。
 */
export async function requestSoft(method: string, path: string): Promise<boolean> {
  const key = readApiKey()
  if (!key) return false
  try {
    const res = await fetch(baseUrl() + path, {
      method,
      headers: { Authorization: `Bearer ${key}` },
    })
    if (!res.ok) return false
    // 只看 success 标志，不看 data：吊销这类接口成功时 data 本来就是 null，
    // 拿 data 判成败会把每一次成功都读成失败
    const parsed = JSON.parse(await res.text()) as ApiResponse<unknown>
    return parsed.success === true
  } catch {
    return false
  }
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, { body }),
  postPublic: <T>(path: string, body?: unknown) => request<T>('POST', path, { body, auth: false }),
  upload: <T>(path: string, formData: FormData) => request<T>('POST', path, { formData }),
}

// ---- 服务端返回的形状，只声明用得到的字段 ----

export interface Generation {
  id: number
  kind: string
  modelId?: number
  status: 'pending' | 'processing' | 'done' | 'failed' | 'canceled'
  progress?: number
  cost: number
  result?: { assets?: Array<{ url: string; assetId?: number }>; text?: string }
  error?: string
}

export interface WorkflowSummary {
  id: number
  title: string
  updatedAt?: string
}

export interface CanvasNode {
  id: string
  type: string
  position?: { x: number; y: number }
  data?: Record<string, unknown>
}

export interface Canvas {
  nodes: CanvasNode[]
  edges: Array<{ id: string; source: string; target: string }>
}
