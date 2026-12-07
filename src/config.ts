import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

/**
 * 两份本地状态，作用域刻意不同：
 *
 * - **凭据**在 `~/.seelume/credentials`，跟人走，一台机器一份。
 * - **画布绑定**在当前目录的 `.seelume/workflow.json`，跟项目走。
 *   agent 在一个项目目录里连续操作时不用反复传画布 id——这是抄 liblib 的做法，
 *   也是 git 的做法。
 */

const CONFIG_DIR = process.env.SEELUME_CONFIG_DIR ?? join(homedir(), '.seelume')
const CREDENTIALS_FILE = join(CONFIG_DIR, 'credentials')
const PROJECT_DIR = '.seelume'
const PROJECT_FILE = 'workflow.json'

export const DEFAULT_BASE_URL = 'https://seelume.soulspacex.com'

export function baseUrl(): string {
  return (process.env.SEELUME_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
}

// ---- 凭据 ----

export function readApiKey(): string | null {
  // 环境变量优先：CI 和容器里没法交互登录，直接注入 key 是唯一可行的路
  const fromEnv = process.env.SEELUME_API_KEY
  if (fromEnv && fromEnv.trim()) return fromEnv.trim()
  if (!existsSync(CREDENTIALS_FILE)) return null
  const content = readFileSync(CREDENTIALS_FILE, 'utf8').trim()
  return content || null
}

export function writeApiKey(key: string): void {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
  // 0600：这把 key 能花用户的积分，不该让同机器的其他用户读到
  writeFileSync(CREDENTIALS_FILE, key + '\n', { mode: 0o600 })
}

export function clearApiKey(): void {
  if (existsSync(CREDENTIALS_FILE)) rmSync(CREDENTIALS_FILE)
}

export function credentialsPath(): string {
  return CREDENTIALS_FILE
}

// ---- 画布绑定 ----

export interface ProjectBinding {
  workflowId: number
  title?: string
}

/** 从当前目录逐级向上找，与 git 找 .git 的方式一致——在子目录里也能用。 */
export function readBinding(from = process.cwd()): ProjectBinding | null {
  let dir = resolve(from)
  for (;;) {
    const file = join(dir, PROJECT_DIR, PROJECT_FILE)
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as ProjectBinding
      } catch {
        return null
      }
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

export function writeBinding(binding: ProjectBinding, at = process.cwd()): string {
  const dir = join(at, PROJECT_DIR)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, PROJECT_FILE)
  writeFileSync(file, JSON.stringify(binding, null, 2) + '\n')
  return file
}

export function clearBinding(at = process.cwd()): boolean {
  const file = join(at, PROJECT_DIR, PROJECT_FILE)
  if (!existsSync(file)) return false
  rmSync(file)
  return true
}
