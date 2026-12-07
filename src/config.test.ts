import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { baseUrl, readApiKey, readBinding, writeBinding } from './config.js'
import { canvasUrl } from './commands/workflow.js'

let dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'seelume-test-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

describe('画布绑定', () => {
  it('写入后能读回来', () => {
    const dir = tempDir()
    writeBinding({ workflowId: 42, title: '短剧第一集' }, dir)
    expect(readBinding(dir)?.workflowId).toBe(42)
  })

  /** 与 git 找 .git 的方式一致：在子目录里跑命令也该认得当前项目 */
  it('从子目录逐级向上找', () => {
    const dir = tempDir()
    writeBinding({ workflowId: 7 }, dir)
    const nested = join(dir, 'a', 'b', 'c')
    mkdirSync(nested, { recursive: true })

    expect(readBinding(nested)?.workflowId).toBe(7)
  })

  it('没有绑定时返回 null，不抛异常', () => {
    expect(readBinding(tempDir())).toBeNull()
  })

  /** 绑定文件被手工改坏时不该让整个命令崩掉 */
  it('内容损坏时当作没绑定', () => {
    const dir = tempDir()
    mkdirSync(join(dir, '.seelume'), { recursive: true })
    writeFileSync(join(dir, '.seelume', 'workflow.json'), '{ 坏掉的 json')

    expect(readBinding(dir)).toBeNull()
  })
})

describe('SeeLume 服务与凭据隔离', () => {
  it('默认请求和画布链接均指向 SeeLume，不沿用旧站配置', () => {
    vi.stubEnv('SEELUME_BASE_URL', undefined)
    vi.stubEnv('SOULSPACEX_BASE_URL', 'https://soulspacex.com')
    expect(baseUrl()).toBe('https://seelume.soulspacex.com')
    expect(canvasUrl(42)).toBe('https://seelume.soulspacex.com/editor/42')
  })

  it('覆盖服务地址时，画布链接跟随同一个地址', () => {
    vi.stubEnv('SEELUME_BASE_URL', 'http://localhost:3000///')
    expect(baseUrl()).toBe('http://localhost:3000')
    expect(canvasUrl(42)).toBe('http://localhost:3000/editor/42')
  })

  it('使用 SeeLume 环境凭据，不取旧站环境凭据', () => {
    vi.stubEnv('SEELUME_API_KEY', '  seelume-test-key  ')
    vi.stubEnv('SOULSPACEX_API_KEY', 'old-site-key')
    expect(readApiKey()).toBe('seelume-test-key')
  })
})
