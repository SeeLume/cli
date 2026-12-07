import { execFile } from 'node:child_process'
import { api, requestSoft } from '../api.js'
import { baseUrl, clearApiKey, credentialsPath, readApiKey, writeApiKey } from '../config.js'
import { emit, fail, log } from '../output.js'
import type { Parsed } from '../args.js'

interface DeviceCode {
  deviceCode: string
  userCode: string
  verificationUri: string
  expiresIn: number
  interval: number
}

interface DeviceToken {
  status: 'pending' | 'slow_down' | 'approved' | 'expired'
  apiKey: string | null
}

interface Balance {
  remainingQuota: number
  unlimitedActive: boolean
}

/**
 * 设备码登录。
 *
 * 为什么不是「浏览器登录后回调 localhost」：agent 经常跑在 SSH 会话、Docker、CI 里，
 * 既没有浏览器也没有可绑的回环端口。设备码把两端解耦，这边只需要能发 HTTP 出去。
 */
export async function login(parsed: Parsed): Promise<void> {
  const code = await api.postPublic<DeviceCode>('/openapi/device/code', {
    clientName: clientName(),
  })

  const url = `${code.verificationUri}?code=${encodeURIComponent(code.userCode)}`
  log(`请在浏览器打开：${url}`)
  log(`验证码：${code.userCode}`)
  if (parsed.options.open !== false) {
    openBrowser(url)
  }
  log('等待网页确认授权…')

  const deadline = Date.now() + code.expiresIn * 1000
  let interval = Math.max(code.interval, 1) * 1000
  while (Date.now() < deadline) {
    await sleep(interval)
    const res = await api.postPublic<DeviceToken>('/openapi/device/token', { deviceCode: code.deviceCode })
    if (res.status === 'approved' && res.apiKey) {
      writeApiKey(res.apiKey)
      const balance = await api.get<Balance>('/openapi/balance')
      log(`已登录，凭据写入 ${credentialsPath()}`)
      emit({ loggedIn: true, remainingQuota: balance.remainingQuota })
      return
    }
    if (res.status === 'expired') {
      fail('验证码已过期', '重新执行 seelume login')
    }
    // slow_down 说明轮太快了，退一步再问
    if (res.status === 'slow_down') interval += 1000
  }
  fail('等待授权超时', '重新执行 seelume login')
}

/**
 * 登出 = 吊销服务端那把 key + 删本地凭据。
 *
 * **顺序不能反，而且服务端失败也要继续删本地。** 用户敲 logout 想要的首先是
 * 「这台机器上别留着我的钥匙」——网络不通就把文件留在那儿，等于没登出。
 */
export async function logout(): Promise<void> {
  const had = readApiKey() !== null
  if (!had) {
    log('本来就没有登录')
    emit({ loggedOut: true, revoked: false })
    return
  }

  // 这里必须用 requestSoft：普通的 request 遇到业务错误会 process.exit，
  // 那样本地凭据就删不掉了——而删本地恰恰是登出最要紧的那一半
  const revoked = await requestSoft('DELETE', '/openapi/key')
  clearApiKey()
  log(revoked ? '已登出，这台设备的授权已吊销，本地凭据已删除' : '本地凭据已删除；服务端吊销没成功，可以去个人中心的「开发者」里补一次')
  emit({ loggedOut: true, revoked })
}

export async function whoami(): Promise<void> {
  const balance = await api.get<Balance>('/openapi/balance')
  log(`服务地址：${baseUrl()}`)
  if (balance.unlimitedActive) {
    // 买了无限模式的人一定会问这件事，先说在前面
    log('注意：命令行创作按积分计费，不使用无限模式额度')
  }
  emit(balance)
}

function clientName(): string {
  // 让用户在「已授权设备」列表里认得出是哪台机器、哪个 agent
  const agent = process.env.CLAUDE_CODE ? 'Claude Code' : process.env.TERM_PROGRAM || 'CLI'
  return `${agent} on ${process.env.HOSTNAME || process.env.HOST || 'unknown'}`
}

function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  // 打不开浏览器不算失败：上面已经把链接打出来了，用户自己复制也行
  execFile(cmd, [url], () => {})
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
