#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseArgs } from './args.js'
import { fail, log } from './output.js'
import { login, logout, whoami } from './commands/login.js'
import { workflow } from './commands/workflow.js'
import { node } from './commands/node.js'
import { balance, downloadCommand, generate, model, schema, upload } from './commands/misc.js'
import { asset, space } from './commands/asset.js'

// 从 package.json 读，而不是写死：写死的那份在 0.3.0、0.4.0 两次发版都忘了改，一直报 0.2.1。
// dist/index.js 与 src/index.ts 往上一级都是包根，npm 包里总会带上 package.json
const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

/**
 * 这段 help 的第一读者是 AI Agent，不是人。
 *
 * Agent 遇到不会用的命令会自己跑 `--help`，然后照着上面写的拼参数——所以这里的措辞
 * 直接决定它用得对不对。示例要能照抄，约束要写死（哪些字段不能自己设、上游怎么接），
 * 别指望它去猜。
 */
const HELP = `seelume — SeeLume 命令行工具

在画布上创作：文本、图片、视频节点互相连线，上游的产物自动成为下游的输入。

用法
  seelume <命令> [子命令] [参数]

开始
  seelume login                     浏览器授权这台设备（需要订阅卡 / 会员 / 无限模式）
  seelume whoami                    看当前身份与积分余额
  seelume logout                    吊销这台设备的授权并删除本地凭据

画布
  seelume workflow create "短剧第一集"   新建画布并绑定到当前目录
  seelume workflow list                 我的画布
  seelume workflow use <画布id>         把当前目录绑到某张画布
  seelume workflow show                 看当前画布的节点与连线

节点
  seelume node create "剧本" -t textNode --prompt "写一段赛博朋克开场" --run
  seelume node create "主视觉" -t imageNode --left 剧本 --set count=1 --run
  seelume node list                     列出节点（名字、状态、有没有产物）
  seelume node update 剧本 --set prompt="改后的提示词" --run
  seelume node run 主视觉               触发生成，默认阻塞到出结果
  seelume node connect 剧本 主视觉      连一条线（上游 → 下游），重复连不会叠出多条
  seelume node disconnect 剧本 主视觉   断开
  seelume node update 主视觉 --left 剧本 --left 参考图
                                    改入边：结果就是这两个，缺的补、多的剪
  seelume node update 主视觉 --left-add 配乐   只加
  seelume node update 主视觉 --left-rm 参考图  只删
  seelume node delete 主视觉

  节点类型：textNode（文本）imageNode（图片）storyVideo（视频）
           audioNode / agentNode / director3dNode 可以建，但暂不支持 run
  -t 指定类型，--set 写生成参数（模型、比例、时长…），--left 接上游，--run 建完立刻生成
  节点可以用名字指代，重名时才需要用 id

不走画布的一次性生成
  seelume generate text2img --model "模型名" --prompt "一只赛博朋克的猫"
  seelume model list                    可用模型（带计价）
  seelume model search nano             按名字搜

素材
  seelume upload ./ref.png              上传本地图，拿到 assetId 和 URL（不进素材库）
  seelume node create 参考图 --asset <assetId>
                                    把上传的图落成图片节点，能连给下游当图片资产
  seelume download <url> -o out.png     下载产物到本地

素材库（用户在网页上看得到的那个库，只收图片与音频）
  seelume asset save 主视觉              把跑完的节点产物存进素材库，也接裸 URL
  seelume asset save 主视觉 --category scene --name 赛博街道
  seelume asset list --category scene   看库里已有什么，省得重复生成
  seelume upload ./ref.png --library    本地文件直接入库
  seelume space list                    素材空间列表，不指定就落默认个人空间
  分类：character 人物 / scene 场景 / item 道具（默认）/ voice 音频

其他
  seelume schema                        节点字段契约。拼 --set 之前先看这个，别猜字段名
  seelume balance                       积分余额

约定
  · 结果走 stdout（JSON），进度和提示走 stderr——可以放心 seelume ... | jq
  · status / result / assetId 这类字段由生成结果回写，不要自己设，会被拒；本地图落节点用 --asset
  · 命令行创作按积分计费，不使用无限模式额度
  · 生成默认阻塞到出结果（最长 55 秒），--wait 0 可以立刻返回

环境变量
  SEELUME_API_KEY        直接给凭据，CI 与容器里用它代替 seelume login
  SEELUME_BASE_URL       服务地址，默认 https://seelume.soulspacex.com
`

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2))
  const command = parsed.positional[0]

  if (parsed.options.version) {
    log(VERSION)
    return
  }
  if (!command || parsed.options.help) {
    process.stderr.write(HELP)
    return
  }

  switch (command) {
    case 'login':
      return login(parsed)
    case 'logout':
      return logout()
    case 'whoami':
    case 'account':
      return whoami()
    case 'workflow':
    case 'canvas':
      return workflow(parsed)
    case 'node':
      return node(parsed)
    case 'model':
      return model(parsed)
    case 'schema':
      return schema()
    case 'balance':
      return balance()
    case 'generate':
      return generate(parsed)
    case 'asset':
      return asset(parsed)
    case 'space':
      return space(parsed)
    case 'upload':
      return upload(parsed)
    case 'download':
      return downloadCommand(parsed)
    case 'help':
      process.stderr.write(HELP)
      return
    default:
      fail(`未知命令 ${command}`, '可用命令见 seelume --help')
  }
}

main().catch((e: unknown) => {
  fail(e instanceof Error ? e.message : String(e))
})
