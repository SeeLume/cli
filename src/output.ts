/**
 * 输出分流：**stdout 只放业务 JSON，进度与提示一律走 stderr**。
 *
 * Agent 会把 stdout 直接喂给下一条命令或自己解析，混进一行「正在生成…」就会让它解析失败。
 * 这条约定和 liblib 的 CLI 一致，是被实践验证过的。
 */

/** 业务结果。唯一往 stdout 写东西的地方。 */
export function emit(data: unknown): void {
  process.stdout.write(JSON.stringify(data, null, 2) + '\n')
}

/** 进度、状态、提示。人和 agent 都会看，但不会被当成结果解析。 */
export function log(message: string): void {
  process.stderr.write(message + '\n')
}

/**
 * 失败。message 会被 agent 原样转述给用户，所以要写清楚下一步做什么，
 * 而不是只说「出错了」。
 */
export function fail(message: string, hint?: string): never {
  process.stderr.write(`错误：${message}\n`)
  if (hint) process.stderr.write(`${hint}\n`)
  process.exit(1)
}
