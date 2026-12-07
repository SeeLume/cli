import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * logout 的两条测试都在钉同一件事：**登出最要紧的一半是删掉本地那把钥匙**，
 * 服务端吊销成不成功都不能影响它。两个坑都是实现时真踩过的。
 */

let dir: string
let emitted: unknown[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'seelume-logout-'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'credentials'), 'seelume-live-testkey0000000000000000000000\n')
  process.env.SEELUME_CONFIG_DIR = dir
  process.env.SEELUME_BASE_URL = 'http://localhost:9999'
  delete process.env.SEELUME_API_KEY
  emitted = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    emitted.push(JSON.parse(String(chunk)))
    return true
  })
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  vi.resetModules()
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  delete process.env.SEELUME_CONFIG_DIR
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('seelume logout', () => {
  /**
   * 吊销接口成功时 data 是 null。早先的实现拿 data 判成败，把每一次成功都读成了失败，
   * 用户永远看到「服务端吊销没成功」。
   */
  it('服务端返回 data 为 null 时仍算吊销成功', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, code: 0, message: 'ok', data: null }))),
    )
    const { logout } = await import('./login.js')

    await logout()

    expect(emitted[0]).toMatchObject({ loggedOut: true, revoked: true })
    expect(existsSync(join(dir, 'credentials'))).toBe(false)
  })

  /**
   * 网络不通时，早先的实现会走进 request 的 process.exit，本地凭据根本删不掉——
   * 用户敲了登出，钥匙却还留在这台机器上。
   */
  it('服务端调不通也要删掉本地凭据', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED')
      }),
    )
    const { logout } = await import('./login.js')

    await logout()

    expect(emitted[0]).toMatchObject({ loggedOut: true, revoked: false })
    expect(existsSync(join(dir, 'credentials'))).toBe(false)
  })

  it('本来就没登录时不去调服务端', async () => {
    rmSync(join(dir, 'credentials'))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { logout } = await import('./login.js')

    await logout()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(emitted[0]).toMatchObject({ loggedOut: true, revoked: false })
  })
})
