# 来源清单 · 每种图库怎么读、要什么权限、要做多少

> **状态（2026-12-30）** [#756 多数据源](multiple-photo-sources.md)的调研附件，只有调研，没有改代码。范围是「添加来源、解析、单向同步到 AfterFrame」，不含修图预览和回写。工作量是估计，没有排期。

## 结论

- **现在真正能用的只有 Lightroom Classic 和 Capture One Catalog。** 两者都有读取代码，Lightroom 在两个真实目录上验证过，Capture One 只有合成数据的测试。
- **最大的缺口不在某个来源，而在离线照片。** 文件此刻读不到的照片不建任何记录。一个 166,957 张的真实目录，外接盘没接时只有 3,389 张能加进来。这一条不解决，加再多来源也只能看到接着硬盘的那部分。
- **加一个读本地数据库的来源本身不贵。** 现有两个读取器分别是 78 行和 109 行。贵的是样本、测试，以及不走文件的来源（Apple 照片要系统授权，Immich 要走网络）。
- **建议顺序**：离线条目 → Capture One 真实目录验证 → darktable 和 RapidRAW（便宜）→ Apple 照片（贵，但用户多）→ Immich。Lightroom 云端版和 DxO 先不做。

## 一览

「整理信息」指星级、旗标或收藏、关键词、相册。工作量按一个人估，含合成样本和测试，不含修图预览。

| 来源 | 现状 | 怎么读 | 需要的权限 | 能拿到什么 | 平台 | 工作量 |
| --- | --- | --- | --- | --- | --- | --- |
| 文件夹、移动硬盘、NAS | 已有 | 直接扫描，旁边的 `IMG.xmp` 和 `IMG.CR2.xmp` 已经会读 | 用户选中文件夹 | 文件、内嵌和旁车里的星级与关键词 | Mac、Windows | 无 |
| Lightroom Classic | 已有，真实目录验证过 | 复制一份 `.lrcat`（SQLite）只读打开 | 用户选中目录文件。Lightroom 开着时读不了 | 原片路径、虚拟副本、星级、旗标、色标、层级关键词、普通合集 | Mac、Windows | 无，剩离线条目 |
| Capture One Catalog | 已有，只有合成测试 | 复制包内的 `.cocatalogdb`（SQLite）只读打开 | 用户选中 `.cocatalog` | 原片（引用或包内托管）、变体、星级、色标、关键词、相册 | Mac、Windows | 约 1 天，用真实目录验证 |
| Capture One Session | 没有 | `.cosessiondb` 加每个照片文件夹下 `CaptureOne/Settings*/` 里的 `.cos` 旁车 | 用户选中 Session 文件夹 | 待验证：收藏夹、相册、星级 | Mac、Windows | 2 到 3 天 |
| darktable | 没有 | `library.db`（SQLite），或只读它写的 XMP 旁车 | 读用户配置目录，不用额外授权 | 胶卷（文件夹）、星级、色标、标签、编号副本 | Mac、Windows、Linux | 2 到 3 天 |
| RapidRAW | 没有 | 照片旁边的 `IMG.jpg.rrdata`（JSON） | 跟文件夹一样 | 星级，调整参数不用 | Mac、Windows | 半天到 1 天 |
| Apple 照片 | 没有 | 系统的 PhotoKit 接口，经一个 Swift 小程序 | 系统弹窗授权访问照片图库 | 照片和原件数据、收藏、相册和文件夹、关键词和说明（待验证）、修过的成片 | 只有 Mac | 1.5 到 2 周 |
| Immich | 没有，有草稿 #421 | 服务器的 HTTP 接口 | 服务器地址加登录或 API Key | 照片、相册、收藏、标签、服务器生成的预览 | 全平台 | 2 周以上 |
| DxO PhotoLab | 没有 | 自己的数据库加 `.dop` 旁车 | 读用户资料目录 | 虚拟副本、关键词在数据库里。星级 5 版起走 XMP，现在已经能读到 | Mac、Windows，两边格式不同 | 3 到 4 天，建议先不做 |
| Lightroom（云端版） | 没有 | 本地 `.lrlibrary` 是没有文档的文档库，官方接口要 Adobe 审批 | Adobe 合作方资格 | 接口能给相册和成片，成片要额外申请 | 全平台 | 先不做 |
| Phocus | 不适用 | 没有图库数据库 | 无 | 按文件夹读原片和导出的成片 | Mac、Windows | 无 |

Luminar Neo、ON1、digiKam 这次没有调研。

## 所有来源共用的三件事

### 1　离线照片要有条目

[同步计划](../services/sidecar/src/media_workspace/external/sync.py)里，照片文件读不到或者格式不支持时只计入「离线」并跳过，不留记录。在临时图库里对两个真实 Lightroom 目录跑同步预览（不导入）的结果：

| 目录 | 照片 | 可添加 | 离线跳过 | 解析耗时 |
| --- | ---: | ---: | ---: | ---: |
| 主目录，1.9 GB | 166,957 | 3,389 | 163,568 | 约 10 秒 |
| 第二个目录，53 MB | 4,674 | 0 | 4,674 | 0.3 秒 |

当时没有挂任何外接盘，主目录约 13 万张在 NAS 上。离线照片搜不到，星级和关键词也不会进来。

建议给离线照片建「只有整理信息、暂时没有画面」的条目，硬盘接上后自动补全。这要回答三个问题：照片的身份在没有文件时怎么定（[总纲](photo-workflow-rfc.md)第 5 节提到现在部分 ID 的生成用到路径，没文件时怎么算要先查清）、网格里没有画面的格子怎么显示、十几万条空条目对搜索和统计的影响。**这是多数据源的前置工作，估计 1 到 2 周，需要单独出设计。**

### 2　来源开着的时候读不了

[快照](../services/sidecar/src/media_workspace/external/snapshot.py)发现 `.lrcat.lock` 等标记就返回「忙」。也就是 Lightroom Classic 开着时不能同步。这样做是对的，复制一个正在写的数据库可能得到坏的副本。但它意味着「自动刷新」只能在对方软件关掉之后做，文档和界面都要说清楚。darktable 运行时同样持有数据库锁。

### 3　每个读取器声明自己能给什么

不同来源给得出的东西差别很大：Apple 照片没有星级只有收藏，RapidRAW 只有星级，Immich 没有本机文件路径。建议读取器各自声明能力（版本、相册、关键词、原片是否在本机），界面按声明显示，缺的那一项不显示，不报错。

## 逐个来源

### Lightroom Classic（已有）

- **怎么读**：[lightroom.py](../services/sidecar/src/media_workspace/external/lightroom.py) 读 `AgLibraryFile`、`Adobe_images`、`AgLibraryKeyword`、`AgLibraryCollection` 几张表。智能合集不读。
- **真实目录上的结果**：两个目录都解析成功，没有报错，所有照片都有路径和稳定 ID。这两个目录里没有虚拟副本，合集只有 1 个，所以版本和相册在真实数据上还没验证到，只有[合成测试](../tests/test_catalog_sources.py)覆盖（23 项通过）。
- **没验证的**：真正的导入和二次同步没有在真实照片上跑过。Windows 上的真实目录没试过。

### Capture One

- **Catalog（已有）**：[capture_one.py](../services/sidecar/src/media_workspace/external/capture_one.py) 读 `ZIMAGE`、`ZVARIANT`、`ZVARIANTMETADATA`、`ZVARIANTINCOLLECTION`。包内托管的原片要用户同意后复制出来。本机没装 Capture One，也没有真实目录，需要装试用版建一个来验证。
- **Session（没有）**：Session 不把设置放进数据库，而是放在每个照片文件夹下的 `CaptureOne` 子目录：`Settings*` 里是 `.cos` 旁车，`Cache/Proxies` 里是 `.cop` 预览，`Cache/Thumbnails` 里是 `.cot` 缩略图。`.cosessiondb` 记收藏夹和相册。它的表结构和 Catalog 是否相同没有验证。星级在数据库还是 `.cos` 里也要用真实 Session 确认。
- 职业摄影师用 Session 的很多，值得排在 Catalog 验证之后。

### darktable

- **怎么读**：配置目录里的 `library.db`，Mac 在 `~/.config/darktable`，Windows 在 `%LOCALAPPDATA%\darktable`。`images` 表通过 `film_id` 连到 `film_rolls`（文件夹）。星级、色标、标签各在哪一列没有对着真实数据库核对，要装一份 darktable 建样本。
- **更便宜的路**：darktable 默认给每张照片写 `IMG.CR2.xmp`，这个 AfterFrame 已经会读。编号副本 `IMG_01.CR2.xmp` 现在不读。只补这一条不到 1 天，不需要「添加来源」这一步。
- **建议**：先补编号副本的旁车，再看有没有人需要读 `library.db`。

### RapidRAW

- 本机发现的：RapidRAW 在照片旁边写 `IMG.jpg.rrdata`，是 JSON，含 `rating` 和 `adjustments`。
- 只读星级的话当成又一种旁车处理即可。调整参数不读。

### Apple 照片

- **不能直接读图库文件。** 本机实测，列 `Photos Library.photoslibrary` 的内容返回「Operation not permitted」。直接读里面的数据库需要用户在系统设置里给「完全磁盘访问」，而且表结构没有文档、随系统版本变化。不建议走这条路。
- **正路是 PhotoKit。** 写一个 Swift 小程序（仓库里已有几个同类的），系统会弹一次授权窗口。应用要在 `Info.plist` 里写明用途，签名时带照片图库的权限声明。
- **和现有模型不合的地方**：PhotoKit 不给文件路径，只给数据。所以 Apple 照片的原件不能「原地引用」，要么复制出来（像 Capture One 的托管原片），要么只留预览。开了 iCloud「优化存储」的照片，原件不在本机，取的时候要联网下载。
- **能拿到的**：收藏、相册和文件夹、拍摄信息。关键词和说明在较新的系统接口里有，具体从哪个版本起没有核对。Apple 照片没有星级。修过的照片可以直接拿到成片，这是它比 Lightroom 省事的地方。
- **只有 Mac。** Windows 上的 iCloud 照片是另一回事，不在范围内。

### Immich

- 沿用 [#450](https://github.com/YIWANG3/AfterFrame/issues/450) 和草稿 [#421](https://github.com/YIWANG3/AfterFrame/pull/421)。那次试验用的是 v3.4.2，结论里和这里有关的两条：增量同步的接口只认登录会话，不认 API Key；取大预览时可能被重定向去下载原件，要拦住。
- 它是唯一走网络的来源，照片没有本机路径，预览和原件都要下载。离线、会话过期、权限撤销都要处理。
- 本机没有 Immich 服务器，v4 上没有重跑过。

### DxO PhotoLab（建议先不做）

- 数据库在用户资料目录，Windows 是 `%AppData%\DxO\DxO PhotoLab <版本>\Database\PhotoLab.db`，Mac 在 `~/Library` 下，文件名不同。每个大版本一个库。
- `.dop` 旁车贴着原文件名，Windows 和 Mac 的格式互不兼容。
- 星级从 5 版起走 XMP，AfterFrame 现在就能读到。关键词只在数据库里。
- 这些来自 DxO 的支持文章和论坛帖子，没有官方的格式文档。收益小，版本风险大。

### Lightroom（云端版，建议先不做）

- 本机的 `Lightroom Library.lrlibrary` 里是 `Managed Catalog.mcat`，只读打开能看到 `docs`、`revs`、`labels`、`localDocs` 几张表，是一个文档库，没有公开文档。原件可能只在云端。
- 官方的 Lightroom Services 接口用 Adobe 账号登录（OAuth），要申请合作方接入。生成成片的接口要另外向 Adobe 申请。
- 走本地文件不稳，走接口要过审批。等有用户明确要再看。

### Phocus

- Phocus 没有图库数据库，按文件夹工作。本机的 `Phocus Captures` 是空的，应用支持目录里只有预设和一个预览缓存文件。
- 调整存在哪里，公开资料说法不一：Hasselblad 的发行说明说存旁车，论坛里有人说写在 FFF 文件里。没有用一张修过的照片核对。
- 对 AfterFrame 来说它不是一种「来源」：原片按文件夹读，修好的图按导出的成片读。

## 这次怎么查的

- 在本机用 `tests.test_catalog_sources`（23 项通过）和两个真实 Lightroom Classic 目录验证了解析与同步预览。真实目录只读了私有副本，跑在临时图库里，没有导入文件。
- 本机查看了 Lightroom 云端版、Apple 照片、Phocus、RapidRAW 留下的文件结构。
- Capture One Session、darktable、DxO、Lightroom 接口的信息来自各家的官方文档、支持文章和论坛，没有在真实数据上核对，文中已逐条标出。
- 资料：[Capture One 的缓存与设置文件夹](https://support.captureone.com/hc/en-us/articles/360002862137)、[darktable 配置目录](https://docs.darktable.org/usermanual/5.8/en/preferences-settings/config-directory/)、[Apple PhotoKit](https://developer.apple.com/documentation/photos)、[Lightroom 接口的成片说明](https://developer.adobe.com/lightroom/lightroom-api-docs/getting-started/read-generate-renditions)、[DxO 平台兼容说明](https://support.dxo.com/hc/en-us/articles/18006755147677-Compatibility-information-between-Windows-and-macOS-version-of-DxO-PhotoLab)。
