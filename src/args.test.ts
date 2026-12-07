import { describe, expect, it } from 'vitest'
import { parseArgs, parseKeyValues } from './args.js'

describe('参数解析', () => {
  it('位置参数按顺序收集', () => {
    expect(parseArgs(['node', 'create', '剧本']).positional).toEqual(['node', 'create', '剧本'])
  })

  it('--key value 与 --key=value 都支持', () => {
    // agent 两种写法都会用，只认一种会让它反复试错
    expect(parseArgs(['--type', 'imageNode']).options.type).toBe('imageNode')
    expect(parseArgs(['--type=imageNode']).options.type).toBe('imageNode')
  })

  it('短选项映射到全名', () => {
    expect(parseArgs(['-t', 'textNode']).options.type).toBe('textNode')
    expect(parseArgs(['-o', 'out.png']).options.output).toBe('out.png')
  })

  it('--set 可重复且保留顺序', () => {
    const parsed = parseArgs(['--set', 'count=2', '--set', 'aspectRatio=16:9'])
    expect(parsed.repeated.set).toEqual(['count=2', 'aspectRatio=16:9'])
  })

  it('--left 可重复，用来接多个上游', () => {
    expect(parseArgs(['--left', '剧本', '--left', '参考图']).repeated.left).toEqual(['剧本', '参考图'])
  })

  /** --run 后面往往直接跟位置参数，不能把它当成 --run 的值吃掉 */
  it('纯开关不吞掉后面的位置参数', () => {
    const parsed = parseArgs(['node', 'run', '主视觉', '--run'])
    expect(parsed.options.run).toBe(true)
    expect(parsed.positional).toEqual(['node', 'run', '主视觉'])
  })

  it('--wait 0 能取到 0 而不是被当成开关', () => {
    expect(parseArgs(['--wait', '0']).options.wait).toBe('0')
  })
})

describe('键值对取值', () => {
  /** 后端严格档按 schema 校验类型，count 传字符串会被指名道姓地拒掉 */
  it('数字还原成数字', () => {
    expect(parseKeyValues(['count=2'])).toEqual({ count: 2 })
  })

  it('布尔还原成布尔', () => {
    expect(parseKeyValues(['audioInstrumental=true'])).toEqual({ audioInstrumental: true })
  })

  it('比例这种带冒号的仍是字符串', () => {
    expect(parseKeyValues(['aspectRatio=16:9'])).toEqual({ aspectRatio: '16:9' })
  })

  it('JSON 数组能传进去', () => {
    expect(parseKeyValues(['refImages=["https://a/x.png"]'])).toEqual({ refImages: ['https://a/x.png'] })
  })

  it('值里带等号只按第一个等号拆', () => {
    expect(parseKeyValues(['prompt=a=b'])).toEqual({ prompt: 'a=b' })
  })

  it('没有等号的直接忽略', () => {
    expect(parseKeyValues(['bogus'])).toEqual({})
  })
})
