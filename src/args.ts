/**
 * 极小的参数解析。没用 commander 之类的库是为了保持零运行时依赖——
 * `npx github:SeeLume/cli` 每次冷启动都要下载整棵依赖树，少一个包就快一点，
 * 而 CLI 要解析的东西就这么多。
 */

export interface Parsed {
  /** 位置参数，按出现顺序 */
  positional: string[]
  /** `--key value` 与 `--flag`（值为 true） */
  options: Record<string, string | boolean>
  /** 可重复的 `--set k=v`，按出现顺序收集 */
  repeated: Record<string, string[]>
}

/** 允许重复出现、需要保留顺序的选项。其余重复出现时后者覆盖前者。 */
const REPEATABLE = new Set(['set', 'update', 'left', 'left-add', 'left-rm', 'right', 'ref'])

export function parseArgs(argv: string[]): Parsed {
  const positional: string[] = []
  const options: Record<string, string | boolean> = {}
  const repeated: Record<string, string[]> = {}

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (!arg.startsWith('-')) {
      positional.push(arg)
      continue
    }

    const raw = arg.startsWith('--') ? arg.slice(2) : arg.slice(1)
    // 支持 --key=value 与 --key value 两种写法：agent 两种都会写
    const eq = raw.indexOf('=')
    let key = eq >= 0 ? raw.slice(0, eq) : raw
    let value: string | boolean = eq >= 0 ? raw.slice(eq + 1) : true

    if (value === true) {
      const next = argv[i + 1]
      // 下一个不是选项就当成值。`--wait` 这种纯开关后面往往直接跟位置参数，
      // 所以只在下一项不以 - 开头、且当前 key 不在已知开关表里时才吃掉它
      if (next !== undefined && !next.startsWith('-') && !SWITCHES.has(key)) {
        value = next
        i++
      }
    }

    key = ALIASES[key] ?? key
    if (REPEATABLE.has(key)) {
      ;(repeated[key] ??= []).push(String(value))
    } else {
      options[key] = value
    }
  }

  return { positional, options, repeated }
}

/**
 * 纯开关，后面跟的东西不属于它。
 *
 * `wait` 刻意不在这里：`--wait 0`（立刻返回，不阻塞）是文档里写明的用法，
 * 归进开关会把 0 解析成 true，等于永远按默认时长阻塞。
 */
const SWITCHES = new Set(['run', 'json', 'help', 'version', 'open', 'force'])

const ALIASES: Record<string, string> = {
  t: 'type',
  s: 'set',
  u: 'update',
  f: 'file',
  n: 'name',
  p: 'project',
  w: 'workflow',
  m: 'model',
  o: 'output',
  h: 'help',
  v: 'version',
}

/** `k=v` 拆成键值对，值按 JSON 猜类型（数字/布尔/数组保持原类型，其余当字符串）。 */
export function parseKeyValues(pairs: string[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const pair of pairs ?? []) {
    const eq = pair.indexOf('=')
    if (eq < 0) continue
    const key = pair.slice(0, eq)
    const raw = pair.slice(eq + 1)
    out[key] = coerce(raw)
  }
  return out
}

/**
 * 把命令行上的字符串还原成合适的类型。
 * `count=2` 要变成数字 2 而不是字符串 "2"——后端的严格档会按 schema 校验类型，
 * 传字符串会被指名道姓地拒掉。
 */
function coerce(raw: string): unknown {
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (raw !== '' && !Number.isNaN(Number(raw))) return Number(raw)
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      return JSON.parse(raw)
    } catch {
      return raw
    }
  }
  return raw
}
