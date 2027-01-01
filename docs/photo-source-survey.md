# 来源清单 · 每种图库怎么读、要什么权限、要做多少

> **状态（2026-12-30）** [#756 多数据源](multiple-photo-sources.md)的调研附件，只有调研和验证，没有改代码。范围是「添加来源、解析、单向同步到 AfterFrame」，不含修图预览和回写。工作量是估计，没有排期。

## 结论

- **现在真正能用的只有 Lightroom Classic 和 Capture One Catalog。** Lightroom 在真实目录上跑通了导入和二次同步。Capture One 只有合成数据的测试。
- **最大的缺口不在某个来源，而在离线照片。** 文件此刻读不到的照片不建任何记录。一个 166,957 张的真实目录，外接盘没接时只有 3,389 张能加进来。这一条不解决，加再多来源也只能看到接着硬盘的那部分。
- **darktable、Immich、Apple 照片都读得出来，这次用真软件验证了读法。** 三者的难度差别很大：darktable 是读一个本地数据库，Immich 要走网络和登录，Apple 照片在开了 iCloud 优化存储的电脑上不联网几乎拿不到画面。
- **顺序**：离线条目 → Capture One 真实目录验证 → darktable 和 RapidRAW 的旁车（便宜）→ Apple 照片。Immich 先不做（2026-12-30 定），Lightroom 云端版和 DxO 也先不做。

## 一览

「整理信息」指星级、旗标或收藏、关键词、相册。工作量按一个人估，含合成样本和测试，不含修图预览。

| 来源 | 读取代码 | 这次验证到哪 | 怎么读 | 需要的权限 | 平台 | 工作量 |
| --- | --- | --- | --- | --- | --- | --- |
| 文件夹、移动硬盘、NAS | 有 | 已有功能 | 直接扫描，旁边的 XMP 旁车会读 | 用户选中文件夹 | Mac、Windows | 无 |
| Lightroom Classic | 有 | **真实目录跑通**导入和二次同步 | 复制一份 `.lrcat` 只读打开 | 用户选中目录。Lightroom 开着时读不了 | Mac、Windows | 无，剩离线条目 |
| Capture One Catalog | 有 | 只有合成测试，本机没有软件 | 复制包内的 `.cocatalogdb` 只读打开 | 用户选中 `.cocatalog` | Mac、Windows | 约 1 天，用真实目录验证 |
| Capture One Session | 没有 | 没验证，只查了官方资料 | `.cosessiondb` 加各文件夹下的 `.cos` 旁车 | 用户选中 Session 文件夹 | Mac、Windows | 2 到 3 天 |
| darktable | 没有 | **真软件建库验证了表结构** | `library.db` 和 `data.db`，或它写的 XMP 旁车 | 读用户配置目录。darktable 开着时有锁 | Mac、Windows、Linux | 2 到 3 天 |
| RapidRAW | 没有 | 本机 29 个真实旁车加源码核对 | 照片旁边的 `IMG.jpg.rrdata`（JSON） | 跟文件夹一样 | Mac、Windows、Linux | 1 天，要兼容新旧两种写法 |
| Immich | 没有，有草稿 #421 | **本机 v4.0.1 服务器验证了读取** | 服务器的 HTTP 接口 | 服务器地址加 API Key 或登录 | 全平台 | 2 周以上，先不做 |
| Apple 照片 | 没有 | **真实图库验证了授权和读取** | 系统的 PhotoKit 接口，经一个 Swift 小程序 | 系统弹窗授权访问照片图库 | 只有 Mac | 1.5 到 2 周 |
| DxO PhotoLab | 没有 | 没验证，只查了公开资料 | 自己的数据库加 `.dop` 旁车 | 读用户资料目录 | Mac、Windows，两边格式不同 | 3 到 4 天，建议先不做 |
| Lightroom（云端版） | 没有 | 本机的库是空的，只看到表结构 | 本地 `.lrlibrary` 是没有文档的文档库，官方接口要 Adobe 审批 | Adobe 合作方资格 | 全平台 | 先不做 |
| Phocus | 不适用 | 没验证，下载要登录 Hasselblad 账号 | 没有图库数据库 | 无 | Mac、Windows | 无 |

Luminar Neo、ON1、digiKam 这次没有调研。

## 所有来源共用的三件事

### 1　离线照片要有条目

[同步计划](../services/sidecar/src/media_workspace/external/sync.py)里，照片文件读不到或者格式不支持时只计入「离线」并跳过，不留记录。当时没有挂任何外接盘，主目录约 13 万张在 NAS 上，结果见下一节。离线照片搜不到，星级和关键词也不会进来。

建议给离线照片建「只有整理信息、暂时没有画面」的条目，硬盘接上后自动补全。这要回答三个问题：照片的身份在没有文件时怎么定（[总纲](photo-workflow-rfc.md)第 5 节提到现在部分 ID 的生成用到路径，没文件时怎么算要先查清）、网格里没有画面的格子怎么显示、十几万条空条目对搜索和统计的影响。**这是多数据源的前置工作，设计见[离线条目与界面](photo-sources-offline-and-ui.md)，估计 3 到 3.5 周。**

### 2　来源开着的时候读不了

[快照](../services/sidecar/src/media_workspace/external/snapshot.py)发现 `.lrcat.lock` 等标记就返回「忙」。也就是 Lightroom Classic 开着时不能同步。这样做是对的，复制一个正在写的数据库可能得到坏的副本。但它意味着「自动刷新」只能在对方软件关掉之后做，文档和界面都要说清楚。

darktable 同样如此。实测它运行时在配置目录里留 `library.db.lock` 和 `data.db.lock`，里面是进程号。进程被强行结束后锁文件会留下，所以不能只看文件在不在，要看里面的进程还活着没有。

### 3　每个读取器声明自己能给什么

不同来源给得出的东西差别很大：Apple 照片没有星级只有收藏，Immich 的原件路径是服务器上的路径，RapidRAW 没有相册。建议读取器各自声明能力（版本、相册、关键词、原片是否在本机），界面按声明显示，缺的那一项不显示，不报错。

## 逐个来源

### Lightroom Classic（已有，真实目录跑通）

[lightroom.py](../services/sidecar/src/media_workspace/external/lightroom.py) 读 `AgLibraryFile`、`Adobe_images`、`AgLibraryKeyword`、`AgLibraryCollection` 几张表。智能合集不读。

在临时图库里对一个真实目录（1.9 GB）走了完整流程，原片只读，没有生成高清预览：

| 步骤 | 耗时 | 新增 | 已有 | 离线跳过 | 冲突 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 预览 | 12 秒 | 3,389 | 0 | 163,568 | 0 |
| 导入 | 306 秒 | 3,389 | 0 | 163,568 | 0 |
| 再预览 | 14 秒 | 0 | 3,389 | 163,568 | 0 |
| 再导入 | 11 秒 | 0 | 3,389 | 163,568 | 0 |

- 第二遍没有重复导入，没有冲突。9 个导入任务全部成功。
- 导入后有星级的照片 1,249 张，Lightroom 里这批照片有星级的是 1,243 张。多出的 6 张没有逐张查。现有逻辑会在 Lightroom 没评级时保留文件自带的星级，这可能是原因。
- 另一个目录（53 MB，4,674 张）解析 0.3 秒，全部离线，一张也加不进来。
- **没验证到的**：这两个目录里没有虚拟副本，普通合集是空的，关键词只有少量且都在离线照片上。所以版本、相册、关键词在真实数据上没有跑到，只有[合成测试](../tests/test_catalog_sources.py)覆盖（23 项通过）。Windows 上的真实目录没试过。界面上的流程（e2e `223-catalog-sources`）这次没跑。

### Capture One

- **Catalog（已有）**：[capture_one.py](../services/sidecar/src/media_workspace/external/capture_one.py) 读 `ZIMAGE`、`ZVARIANT`、`ZVARIANTMETADATA`、`ZVARIANTINCOLLECTION`。包内托管的原片要用户同意后复制出来。本机没装 Capture One，也没有真实目录。试用版要注册账号，需要有人装好并建一个测试目录。
- **Session（没有）**：按官方支持文章，Session 把设置放在每个照片文件夹下的 `CaptureOne` 子目录：`Settings*` 里是 `.cos` 旁车，`Cache/Proxies` 里是 `.cop` 预览，`Cache/Thumbnails` 里是 `.cot` 缩略图。`.cosessiondb` 记收藏夹和相册。它的表结构和 Catalog 是否相同、星级在数据库还是 `.cos` 里，都没有验证。
- 职业摄影师用 Session 的很多，值得排在 Catalog 验证之后。

### darktable（真软件验证了读法）

用 darktable 5.8.0 在临时配置目录里建了一个测试图库：导入 4 张公开样片，用它的脚本接口打星、加色标、加层级标签、建一个副本，然后只读打开数据库。

| 信息 | 存在哪 | 实测 |
| --- | --- | --- |
| 文件夹和文件名 | `library.db` 的 `film_rolls.folder` 和 `images.filename` | 对得上 |
| 星级 | `images.flags` 的低 3 位 | 1 到 5 星对得上 |
| 排除 | `images.flags` 的第 4 位（值 8） | 设为排除后该位为 1 |
| 色标 | `color_labels(imgid, color)` | 红是 0，绿是 2 |
| 副本 | `images.version` 加 `group_id` | 副本的 `version` 是 1，和原图同一个 `group_id` |
| 标签 | `library.db` 的 `tagged_images` 连到 **`data.db`** 的 `tags` | 层级用竖线分隔，如 `place\|japan`。还有自动加的 `darktable\|format\|jpg`，要过滤 |

- 配置目录在 Mac 是 `~/.config/darktable`，Windows 是 `%LOCALAPPDATA%\darktable`（位置来自官方手册，没有在 Windows 上核对）。
- **旁车这条便宜的路也验证了**：darktable 给每张照片写 `IMG.jpg.xmp`，现有代码能读出其中的星级（1、2、4 星都对）。排除在旁车里写成 `xmp:Rating="-1"`，现有代码读成「没有星级」，排除状态丢了。副本写成 `IMG_01.jpg.xmp`，带 `xmpMM:DerivedFrom`，现有代码不读。
- **建议**：先补旁车的两个缺口（排除、编号副本），不到 1 天。读数据库能多拿到色标和标签，等有人要再做。

### RapidRAW

- 本机有 29 个真实旁车（26 个 JPG、3 个 3FR 旁边），是 2026 年 6 月装过这个软件时留下的。文件名是 `IMG.jpg.rrdata`，内容是 JSON，顶层有 `version`、`rating`、`adjustments`、`tags`、`exif`。这 29 个的星级都是 0。
- **新旧写法不一样。** 对照 1.7.5 的[源码](https://github.com/CyberTimon/RapidRAW/blob/main/src-tauri/src/metadata/sidecar.rs)，现在整理信息放在 `meta` 里：`rating`、`flag`、`label`、`keywords`、`title`、`caption`。源码里还有清理旧位置星级的代码。虚拟副本各有自己的旁车。
- 没有用装好的软件打一次星再读回来，新写法只核对了源码。
- 当成又一种旁车处理即可，两种写法都要认。调整参数不读。

### Immich（先不做，本机服务器验证了读取）

用官方的 Docker 配置在本机起了 v4.0.1，上传 4 张公开样片，设了收藏、星级、说明，建了一个相册。

| 操作 | 用 API Key | 结果 |
| --- | --- | --- |
| 读单张照片 | 可以 | 文件名、收藏、星级、说明、尺寸、校验值都有。`originalPath` 是服务器里的路径，不是本机路径 |
| 列照片（`search/metadata`） | 可以 | 分页返回 |
| 列相册 | 可以 | 相册名和张数对得上 |
| 小图（`thumbnail`） | 可以 | WebP，约 63 KB |
| 预览（`preview`） | 可以 | JPEG，2160 × 1440，约 1.1 MB |
| 最大档（`fullsize`） | 返回 302 重定向 | 没有跟过去，转向哪里没有查 |
| 原件 | 可以 | 字节数和上传的文件一致 |
| 增量同步（`sync/stream`） | **403**，提示不能用 API Key | 用登录会话可以，返回逐行 JSON |

- 这和 [#450](https://github.com/YIWANG3/AfterFrame/issues/450) 在 v3.4.2 上的两条结论一致：增量同步只认登录会话；取大图时可能被转去下载原件，要拦住。
- 同步接口的类型名在 v4 里换了一批（`AssetsV2`、`AlbumsV3` 等），旧名字直接报 400。跟版本要有准备。
- **它其实不难读，难在做得可靠。** 只用 API Key 就能做一个够用的版本：分页列照片、列相册、取预览，原件按需下载。代价是没有增量，每次全量对比。#450 在 2 万张上量过一次全量同步约 2.5 秒，所以全量对比在这个规模不是问题。两周以上的估计花在别处：登录和过期、断网时的缓存、预览存多少、服务器升级后接口变名。
- 没验证的：外部图库（照片留在原目录）、会话过期、权限撤销、大量照片时的速度。测试服务器和数据已经删除。

### Apple 照片（真实图库验证了授权和读取）

- **不能直接读图库文件。** 列 `Photos Library.photoslibrary` 的内容被系统拒绝（Operation not permitted）。
- **走 PhotoKit 要是一个独立的应用。** 命令行程序直接调用时，系统不弹窗就判为拒绝。包成带用途说明的应用包再启动，系统才弹授权窗口。重新签名后系统当成新程序，要再授权一次。AfterFrame 正式接入时，授权要挂在 AfterFrame 自己的签名身份上。
- **授权后读到的**（一个真实图库）：

| 项目 | 结果 |
| --- | --- |
| 照片和视频 | 89,658 项，其中照片 78,549、视频 11,109 |
| 收藏 | 370 |
| 用户相册 | 136 个，文件夹 1 个 |
| 最新 500 项里修过的 | 56 项，带调整数据和成片 |
| 文件路径 | 公开接口不给，只给数据 |

- **开了 iCloud 优化存储时，不联网几乎拿不到画面。** 对最新 40 张照片，关掉联网后：2000 像素的画面 0 张可用，原件数据 0 张可用。也就是这台电脑上只有小缩略图，大图和原件都要从 iCloud 下载。没有测联网下载的速度。
- **和现有模型不合的地方**：没有文件路径，原件不能「原地引用」，要么复制出来（像 Capture One 的托管原片），要么只留预览。近 9 万项如果都要下载，时间和空间都是问题。
- **没验证的**：关键词和说明（较新的系统接口里有，这次没试）、相册的层级、实况照片和连拍怎么表示。Apple 照片没有星级。
- **按需取原图是可以的。** PhotoKit 取图时允许联网，系统就会从 iCloud 下载这一张，并回报进度。所以可以平时只显示缩略图，用户打开大图或点「下载原图」时再取。这是接口文档写明的行为，这次没有实测下载，速度和失败情况不清楚。
- **只有 Mac。**
- 因为优化存储这一条，它排在旁车之后。

### DxO PhotoLab（没验证，建议先不做）

- 以下来自 DxO 的支持文章和论坛帖子，没有官方的格式文档，也没有装软件核对。
- 数据库在用户资料目录，Windows 是 `%AppData%\DxO\DxO PhotoLab <版本>\Database\PhotoLab.db`，Mac 在 `~/Library` 下，文件名不同。每个大版本一个库。
- `.dop` 旁车贴着原文件名，Windows 和 Mac 的格式互不兼容。
- 星级从 5 版起走 XMP，AfterFrame 现在就能读到。关键词只在数据库里。
- 收益小，版本风险大。

### Lightroom（云端版，建议先不做）

- 本机的 `Lightroom Library.lrlibrary` 里是 `Managed Catalog.mcat`，只读打开能看到 `docs`、`revs`、`labels`、`localDocs` 几张表，是一个带修订历史的文档库。这个库是空的（只有 1 条记录），所以照片、相册怎么存没有看到。没有公开文档。
- 官方的 Lightroom Services 接口用 Adobe 账号登录（OAuth），要申请合作方接入。生成成片的接口要另外向 Adobe 申请。
- 走本地文件不稳，走接口要过审批。等有用户明确要再看。

### Phocus（没验证）

- 本机没有装 Phocus，只留着应用支持目录，里面是预设、布局和一个预览缓存文件，**没有图库数据库**。
- 调整存在哪里没有验证：官方下载页要登录 Hasselblad 账号才能下载。公开资料说法不一，Hasselblad 的发行说明说存旁车，论坛里有人说写在 FFF 文件里。
- 对 AfterFrame 来说它不是一种「来源」：原片按文件夹读，修好的图按导出的成片读。

## 这次怎么查的

- **Lightroom Classic**：`tests.test_catalog_sources` 23 项通过。两个真实目录只读了私有副本，在临时图库里跑预览、导入、再预览、再导入。
- **darktable**：从官方发布页下载 5.8.0，只读挂载运行，用临时的配置目录和 4 张仓库里的公开样片，没有装进系统。
- **Immich**：官方 Docker 配置，v4.0.1，测试账号和 4 张公开样片，用完删除了容器和数据卷。
- **Apple 照片**：一个只读的 Swift 小程序，只统计数量和是否可用，没有导出任何照片。
- **RapidRAW**：本机已有的旁车加 1.7.5 源码。
- 所有临时图库、下载的安装包和测试服务器都已删除。
- 其余来源的资料：[Capture One 的缓存与设置文件夹](https://support.captureone.com/hc/en-us/articles/360002862137)、[darktable 配置目录](https://docs.darktable.org/usermanual/5.8/en/preferences-settings/config-directory/)、[Apple PhotoKit](https://developer.apple.com/documentation/photos)、[Lightroom 接口的成片说明](https://developer.adobe.com/lightroom/lightroom-api-docs/getting-started/read-generate-renditions)、[DxO 平台兼容说明](https://support.dxo.com/hc/en-us/articles/18006755147677-Compatibility-information-between-Windows-and-macOS-version-of-DxO-PhotoLab)。
