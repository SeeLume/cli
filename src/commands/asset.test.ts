import { describe, expect, it } from 'vitest'
import { parseArgs } from '../args.js'
import { artifactOf } from './asset.js'

/**
 * 入库前从节点里取产物。取错了不会报错，只会往素材库里塞一条打不开的记录，
 * 用户要等到在网页上点开才发现——所以每个分支都得钉住。
 */
describe('节点产物解析', () => {
  it('优先用 assets[0]，带上 assetId 供服务端继承尺寸', () => {
    const found = artifactOf({
      status: 'completed',
      assets: [{ url: 'https://oss/a.png', assetId: 42 }],
      result: 'https://oss/ignored.png',
    })
    expect(found).toEqual({ url: 'https://oss/a.png', sourceAssetId: 42 })
  })

  it('没有 assets 时退回 result，assetId 从 data 上取', () => {
    const found = artifactOf({ status: 'completed', result: 'https://oss/b.png', assetId: 7 })
    expect(found).toEqual({ url: 'https://oss/b.png', sourceAssetId: 7 })
  })

  it('assets 里缺 assetId 时回落到 data.assetId', () => {
    const found = artifactOf({ assets: [{ url: 'https://oss/c.png' }], assetId: 9 })
    expect(found).toEqual({ url: 'https://oss/c.png', sourceAssetId: 9 })
  })

  /** 还没跑和跑不出来是两回事：前者让用户去 run，后者重试多少次都一样 */
  it('没产物且未完成 → pending', () => {
    expect(artifactOf({ status: 'generating' })).toEqual({ url: null, reason: 'pending' })
    expect(artifactOf({})).toEqual({ url: null, reason: 'pending' })
  })

  it('文本节点已完成但 result 不是链接 → not-media', () => {
    const found = artifactOf({ status: 'completed', result: '这是一段剧本正文' })
    expect(found).toEqual({ url: null, reason: 'not-media' })
  })

  it('assetId 为 0 或非数字时不往上传，避免服务端按 0 去查源素材', () => {
    const found = artifactOf({ assets: [{ url: 'https://oss/d.png' }], assetId: 0 })
    expect(found).toEqual({ url: 'https://oss/d.png', sourceAssetId: undefined })
  })
})

describe('素材库命令参数', () => {
  it('save 的目标走位置参数，分类走 --category', () => {
    const parsed = parseArgs(['asset', 'save', '主视觉', '--category', 'scene'])
    expect(parsed.positional).toEqual(['asset', 'save', '主视觉'])
    expect(parsed.options.category).toBe('scene')
  })

  it('save 也接裸 URL', () => {
    const parsed = parseArgs(['asset', 'save', 'https://oss/x.png'])
    expect(parsed.positional[2]).toBe('https://oss/x.png')
  })

  /** --library 是开关，不带值——带值会被当成文件名 */
  it('upload --library 是布尔开关', () => {
    const parsed = parseArgs(['upload', './ref.png', '--library'])
    expect(parsed.options.library).toBe(true)
    expect(parsed.positional[1]).toBe('./ref.png')
  })

  it('list 的关键词可以走位置参数', () => {
    const parsed = parseArgs(['asset', 'list', '赛博'])
    expect(parsed.positional[2]).toBe('赛博')
  })
})
