# SeeLume CLI

让 AI Agent 直接在 SeeLume 的画布上创作：建节点、连线、生成图片和视频，产物自动落回画布。

需要 Node.js 18+ 和 Git。通过 GitHub 安装：

```bash
npx github:SeeLume/cli login
```

不用先安装——`npx` 直接跑。要常驻就 `npm i -g github:SeeLume/cli`，命令名是 `seelume`。

## 五分钟跑通

```bash
seelume login                                  # 浏览器授权这台设备
seelume workflow create "短剧第一集"             # 建画布，自动绑定到当前目录

seelume node create "剧本" -t textNode \
    --prompt "写一段赛博朋克短剧的开场" \
    --model "DeepSeek V3" --run            # 建完立刻生成，阻塞到出结果

seelume node create "主视觉" -t imageNode \
    --left 剧本 --model "MJ8.2" --run      # --left 接上游，剧本的输出成为它的提示词

seelume node list                              # 每个节点的状态、模型、产物 URL、入边
```

最后一步之后，画布链接就在输出里，用户在网页上打开能继续编辑。

## 给 Agent 的几条硬约定

- **结果走 stdout（JSON），进度和提示走 stderr。** 可以放心 `seelume node list | jq`。
- **选模型用 `--model "名字"`，不要手填 `imageModelId` 这类数字 id。** 名字按节点类型解析成 id 并在输出里回显 `model: {id, name}`；手填的数字填错不报错，只会让画布上跑的是另一个模型。
- **`status` / `result` / `assetId` 这类字段由生成结果回写，不要自己设**，服务端会拒。拼 `--set` 之前先跑 `seelume schema` 看有哪些字段可以设。本地图片要在画布上变成能连线的图片节点，用 `seelume upload` 拿到 assetId 后 `seelume node create 参考图 --asset <assetId>`。
- **生成默认阻塞到出结果**（最长 55 秒）。不要自己写 while 循环轮询——每轮一次都是一次模型调用，token 是用户在付。要立刻返回就 `--wait 0`。
- **节点可以用名字指代**，重名时才需要用 id。
- **命令行创作按积分计费，不使用无限模式额度。**
- **想让产物在网页素材库里看得到，要显式存**：`seelume asset save 主视觉 --category scene`。分类是 `character` / `scene` / `item`（默认）/ `voice`，**素材库不收视频**。

## 命令

跑 `seelume --help` 看全部。常用的：

| 命令 | 作用 |
| --- | --- |
| `seelume login` / `logout` / `whoami` | 授权、登出（连带吊销服务端授权）、看余额 |
| `seelume workflow create/list/use/show` | 画布 |
| `seelume node create/list/update/run/delete` | 节点（`list` 带产物 URL、生效模型、入边） |
| `seelume node connect/disconnect`、`update --left` | 连线（`--left` 是「入边就是这些」，重跑幂等） |
| `seelume generate <kind> --model <名> --prompt <描述>` | 不走画布的一次性生成 |
| `seelume model list` / `seelume model search <词>` | 可用模型，带 id 与计价 |
| `seelume schema` | 节点字段契约 |
| `seelume upload <文件>` / `seelume download <url>` | 素材进出（默认只拿 assetId 和 URL，不进素材库） |
| `seelume node create <名字> --asset <assetId>` | 把上传的图落成图片节点，能连给下游 |
| `seelume asset save <节点名\|url>` / `asset list` | 存进素材库、看库里有什么 |
| `seelume space list` | 素材空间，不指定就落默认个人空间 |

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `SEELUME_API_KEY` | 直接给凭据。CI 与容器里没法交互登录，用它代替 `seelume login` |
| `SEELUME_BASE_URL` | 服务地址，默认 `https://seelume.soulspacex.com` |
| `SEELUME_CONFIG_DIR` | 凭据目录，默认 `~/.seelume` |

## 本地状态

- `~/.seelume/credentials`（0600）——凭据，跟人走。
- `<项目>/.seelume/workflow.json`——画布绑定，跟目录走，会像 git 那样逐级向上找。

## 谁能用

订阅卡、会员、无限模式用户。成员（子）账号不支持。会员过期后凭据即失效，续费后同一把凭据自动恢复，不用重新授权。

同一客户端重新授权会替换该客户端的旧凭据；不同客户端互不影响，一个账号最多保留 5 把有效凭据。

## 从旧版切换

SeeLume 使用独立的 `seelume` 命令、`SEELUME_*` 环境变量和 `.seelume` 目录。原 SoulSpacex 的 `ssx`、凭据与画布绑定不会自动迁入；请运行 `seelume login` 授权，并用 `seelume workflow use <画布id>` 绑定 SeeLume 的画布。
