import { describe, expect, it } from 'vitest'
import { parseArgs } from '../args.js'

/**
 * 连线的三种模式在参数层就要能分开。混用会让 agent 拿到一个「部分生效」的结果，
 * 那比直接报错难查得多。
 */
describe('连线参数', () => {
  it('--left 可重复，是「入边就是这些」', () => {
    const parsed = parseArgs(['node', 'update', '汇总', '--left', 'A', '--left', 'B'])
    expect(parsed.repeated.left).toEqual(['A', 'B'])
    expect(parsed.repeated['left-add']).toBeUndefined()
  })

  it('--left-add 与 --left 分开收集', () => {
    const parsed = parseArgs(['--left-add', 'A', '--left-add', 'B'])
    expect(parsed.repeated['left-add']).toEqual(['A', 'B'])
    expect(parsed.repeated.left).toBeUndefined()
  })

  it('--left-rm 独立收集', () => {
    expect(parseArgs(['--left-rm', 'X']).repeated['left-rm']).toEqual(['X'])
  })

  /** 混用要能被识别出来才谈得上拒绝 */
  it('混用时三组都拿得到，供上层判冲突', () => {
    const parsed = parseArgs(['--left', 'A', '--left-add', 'B'])
    expect(parsed.repeated.left).toEqual(['A'])
    expect(parsed.repeated['left-add']).toEqual(['B'])
  })

  it('disconnect 的两个节点走位置参数', () => {
    const parsed = parseArgs(['node', 'disconnect', '剧本', '主视觉'])
    expect(parsed.positional).toEqual(['node', 'disconnect', '剧本', '主视觉'])
  })
})
