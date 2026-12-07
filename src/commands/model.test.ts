import { describe, expect, it, vi } from 'vitest'
import { resolveModelName, type Model } from './misc.js'
import { modelIdOf, outputOf } from './node.js'

const MODELS: Model[] = [
  { id: 4, name: 'MJ8.2', type: 'image' },
  { id: 9, name: 'MJ8.2 Turbo', type: 'image' },
  { id: 12, name: 'Seedance 2.5', type: 'video' },
]

/**
 * 名字到 id 的映射是整条链路里最容易静默出错的一环：填错 id 不会报错，
 * 只会让画布上跑的是另一个模型，而 agent 以为自己选对了。
 */
describe('模型名解析', () => {
  it('精确匹配优先于子串——MJ8.2 不该被 MJ8.2 Turbo 拖成歧义', () => {
    expect(resolveModelName(MODELS, 'MJ8.2').id).toBe(4)
  })

  it('忽略大小写', () => {
    expect(resolveModelName(MODELS, 'mj8.2').id).toBe(4)
  })

  it('唯一子串命中也算数', () => {
    expect(resolveModelName(MODELS, 'Seedance').id).toBe(12)
  })

  it('子串命中多个时报错并列出候选，不替 agent 选', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit')
    }) as never)
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    expect(() => resolveModelName(MODELS, 'MJ')).toThrow('exit')
    expect(err.mock.calls.flat().join()).toContain('MJ8.2 Turbo')
    exit.mockRestore()
    err.mockRestore()
  })
})

describe('节点产物与模型回读', () => {
  it('媒体产物给 URL，agent 据此 download 下来看图', () => {
    expect(outputOf({ assets: [{ url: 'https://oss/a.png' }] })).toEqual({ url: 'https://oss/a.png' })
  })

  it('assets 为空时退回 result', () => {
    expect(outputOf({ result: 'https://oss/b.png' })).toEqual({ url: 'https://oss/b.png' })
  })

  it('文本节点的 result 不是 URL，走 text', () => {
    expect(outputOf({ result: '一段剧本' })).toEqual({ text: '一段剧本' })
  })

  it('没跑过的节点两个都不给', () => {
    expect(outputOf({ status: 'idle' })).toEqual({})
  })

  it('模型 id 按节点类型读对应字段', () => {
    expect(modelIdOf('imageNode', { imageModelId: 4, videoModelId: 12 })).toBe(4)
    expect(modelIdOf('storyVideo', { videoModelId: 12 })).toBe(12)
    expect(modelIdOf('textNode', { llmModelId: 3 })).toBe(3)
    expect(modelIdOf('imageNode', {})).toBeUndefined()
  })
})
