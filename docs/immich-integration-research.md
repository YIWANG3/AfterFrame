# 以 Immich 为源、AfterFrame 做管理前端：调研

> **状态（2026-12-01）**：只调研，未开工。用户的诉求是：照片放在自己的 Immich 服务器上，AfterFrame 当它的桌面管理前端（浏览、筛选、打分、打标签、整理相册和人物、用我们的编辑和出图工具）。Immich 一侧的事实来自它 `main` 分支的 OpenAPI 规范（`info.version` 3.4.0-rc.0，最新正式版 3.4.2，2026-11-18）、官方文档和服务端源码；阶段 0 已在本机 Docker 起的 Immich v3.4.2 上实测（第 8 节），第 2 节里标了「实测」的都是跑出来的。第 7 节有 4 项待拍板。

## 结论

**能做，但它不是一个"接入"功能，是给 AfterFrame 加第二种图库来源**，工作量按阶段算，第一阶段（只读浏览）就要动目录库模型。

- **阶段 0 实测通过**：登录会话能走同步流（API key 不行，已证实），2 万张照片首次全量同步 2.4–2.7 秒、24 MB（压缩后 2.6 MB），增量一次 37 毫秒；写回的每一类操作都在下一次同步里出现。没过的只有一项：两张 Insta360 的 DNG Immich 解不出来，普通相机 RAW 还没验。
- **Immich 给得起前端需要的东西**：官方手机 App 用的增量同步 `POST /sync/stream` 是 Stable，能拉到照片、EXIF（含星级、描述、GPS）、相册、相册成员、堆叠、人物、人脸、OCR、键值元数据和删除事件；缩略图 / 预览 / 原图都有 Stable 接口；写回星级、描述、标签、相册、人物也都有 Stable 接口。
- **最大的改动在我们这边**：AfterFrame 的每张照片都假设本机有文件（`assets.canonical_path`、`fingerprint` 都是 `NOT NULL`；预览、AI 标注、重绘、导出、灯箱原图都直接读路径）。要做前端，得先把"拿像素"抽成一层：本地文件或 Immich 下载二选一。
- **建议**：一个目录库绑定一个 Immich 账号（"Immich 目录库"），不和本地照片混在一个目录库里；Immich 是唯一真相，AfterFrame 的修改先写 Immich 再更新本地。先做只读浏览，再做写回，再让编辑和出图工具能用在 Immich 照片上。

## 1. Immich 现在是什么样

| 方面 | 现状 | 对我们的影响 |
| --- | --- | --- |
| 版本 | v2.0 稳定版 2025-10-01；**v3.0 2026-07-01**；之后约一月一个小版本 | 按 v3 做 |
| API 兼容 | 破坏性变更只放在大版本，服务端只认同一大版本的客户端。v3 删了 `deviceAssetId`、`/assets/exists`、旧的 `/sync/*`。`main` 上已有 63 处"v4 移除"标记 | 每个大版本都要跟一次；连接时先 `GET /server/version`，不认识的大版本明确拒绝 |
| 接口分级 | 每个接口带 `x-immich-state` | 只用 Stable。`/timeline/*` 是 Internal；`/assets/{id}/edits`（v3 的非破坏编辑）是 Beta |
| 许可证 | 仓库和 `@immich/sdk` 都是 AGPL-3.0 | AfterFrame 是 MIT，不引 SDK，自己用 `fetch` 写客户端 |
| 大文件上传 | 一次 multipart POST，没有分片 / 续传 | 大视频上传会被反向代理拦（413 / 502），要报清楚 |

## 2. 前端要用到的 Immich 能力

### 2.1 登录

- 增量同步**不接受 API key**（实测：403 `Sync endpoints cannot be used with API keys`；检查点记在登录会话上）。所以前端要像官方 App 一样登录：`POST /auth/login`（邮箱 + 密码）拿会话 token，token 存钥匙串（`safeStorage`），不存密码。实测：登录拿到的 token 能正常走同步流。
- **一个目录库只用一个会话，不要反复登录**：同步进度记在会话上，每登录一次就是新会话，下一次同步会把全部照片重发一遍（实测里换会话后的第一次同步就是全量）。
- 只开了 OAuth 的服务器：`/oauth/authorize` 支持 PKCE，但回调地址要在用户的身份提供方那里登记，桌面 App 得用本机回环地址或自定义协议。第一版可以只支持密码登录，OAuth 列为已知限制。
- `POST /sessions` 只能从已有会话派生子会话（给投屏用），不能拿 API key 换会话。

### 2.2 拉数据

`POST /sync/stream`（JSON lines）+ `POST /sync/ack`。能订阅的类型：

| 类型 | 给我们什么 |
| --- | --- |
| `AssetsV2` | 照片 / 视频本身：文件名、SHA-1、尺寸、时间、收藏、可见性（归档 / 隐藏）、堆叠、实况视频、`deletedAt` |
| `AssetExifsV1` | 相机、镜头、曝光、GPS、城市国家、**星级**、**描述** |
| `AlbumsV2`、`AlbumToAssetsV1` | 相册和相册里的照片 |
| `StacksV1` | 堆叠（对应我们的 RAW + JPG 和版本族） |
| `PeopleV1`、`AssetFacesV3` | 人物和人脸框 |
| `AssetOcrV1` | OCR 文字（可以直接进我们的全文搜索） |
| `AssetMetadataV1` | 每张照片的键值存储（我们可以把自己的数据放这里，见 4.3） |
| `AssetEditsV1` | Immich 自己的非破坏编辑（Beta） |
| `PartnerAssetsV2` 等 | 伴侣共享给你的照片 |

**没有标签。** 同步流里没有 Tag 类型。实测：打标签、取消标签、删掉整个标签都**不改**照片的 `updatedAt`，但 Immich 会重写这张照片的 XMP 边车（`digiKam:TagsList`）并重新提取元数据，于是这张照片会以 `AssetExifV1`（随后还有 `AssetV2`）在同步流里再出现一次。做法：同步流里出现过的照片，再用 `GET /assets/{id}` 取它的标签；`GET /tags` 取标签树。这是边车写回的副作用，不是接口承诺，升级时要回归。

没有推送：同步靠我们主动拉（启动、窗口回到前台、定时）。同一张照片可能被重发多次，本地一律按 upsert 处理。

### 2.3 拿像素

| 用途 | 接口 | 尺寸 |
| --- | --- | --- |
| 网格缩略图 | `GET /assets/{id}/thumbnail?size=thumbnail` | 实测：短边 250 px 的 WebP，约 4–8 KB |
| 灯箱、AI 分析 | `?size=preview` | 实测：短边 1440 px 的 JPEG，约 90 KB |
| 灯箱放大 | `?size=fullsize` | 实测：JPEG 原图直接返回原文件；HEIC 返回转好的 JPEG |
| 编辑、导出 | `GET /assets/{id}/original` | 原文件 |
| 视频 | `GET /assets/{id}/video/playback` | 服务端转码后的版本 |
| 加载前的占位 | 同步流里的 `thumbhash` | 几十字节，本地解码成模糊图 |

这些请求都要带 token（实测：只有 `asset.view` 权限的 API key 也能取缩略图，但取不了照片详情），响应头是 `private, max-age=86400`。Immich 解不出来的格式（实测：Insta360 的 DNG）这几个尺寸都是 404，要回落到下载原文件、用我们自己的管线出图。渲染层的 `<img>` 带不了请求头，所以要走主进程：现有的本机图片服务（`electron/media/httpServer.js`）加一条转发，顺手缓存到 `.afcatalog` 里。

### 2.4 写回

| 操作 | 接口 |
| --- | --- |
| 星级、收藏、描述、拍摄时间、GPS、归档 | `PUT /assets`（批量） |
| 标签 | `PUT /tags`（`组/标签` 分层写法会自动建父级）、`PUT /tags/assets`、`DELETE /tags/{id}/assets` |
| 相册 | `POST /albums`、`PUT /albums/{id}/assets`、`DELETE /albums/{id}/assets` |
| 人物 | `PUT /people/{id}`（改名、隐藏）、`POST /people/{id}/merge`、`PUT /faces/{id}`（改归属） |
| 删除 | `DELETE /assets`（进 Immich 回收站）、`POST /trash/restore` |
| 新照片（编辑和出图的结果） | `POST /assets` 上传，再 `POST /stacks` 和原图堆在一起 |
| 我们自己的数据 | `PUT /assets/{id}/metadata` |

注意：Immich 的星级默认在网页端是关着的（用户设置里打开才显示），但接口一直能写。

## 3. AfterFrame 这边要动什么

### 3.1 照片不一定有本机文件

- 目录库：`assets.canonical_path`、`fingerprint` 都是 `NOT NULL`，`asset_files` 一行一个本机路径。Immich 照片需要一个来源标记和 Immich 的 asset id；`canonical_path` 可以写成 `immich://<服务器>/<id>` 这类占位，指纹用 Immich 的 SHA-1。要动 schema（加列或加一张映射表），按 CONTRIBUTING 的"Easy to break"走迁移和备份。
- sidecar 里直接拿路径读文件的地方（按引用数）：`preview_service.py`（33）、`cli.py`（20）、`db/browse.py`（19）、`reverse_lookup.py`（18）、`db/assets.py`（15）、`source_readiness.py`（13）、`annotation.py`（12）、`ai_repaint.py`（12）、`db/detail.py`（11）、`derived.py`（6）等。核心改法是加一个"给我这张照片 N 像素长边的图 / 原文件"的入口，本地照片读盘，Immich 照片走缓存或下载，其余代码只调这个入口。

### 3.2 功能对照

| AfterFrame | Immich 目录库里怎么办 |
| --- | --- |
| 网格、筛选、facet（相机、镜头、时间、地点、星级） | 用同步下来的 EXIF 建本地索引，照常用 |
| 星级、收藏、描述 | 写回 Immich |
| 标签 + 标签组 + 别名 | 标签写回成 `组/标签`；别名和组的置顶、颜色等只存在本地 |
| 手动合集（可嵌套） | 对 Immich 相册。Immich 相册不能嵌套：嵌套关系只存在本地，或者第一版只允许一层 |
| 智能合集 | 只存在本地（就是保存的筛选） |
| 文件夹（磁盘只读镜像） | 对 Immich 的文件夹视图（按 `originalPath`，`/view/folder` 是 Stable），只读 |
| 人物 | **用 Immich 的人脸识别**，不再跑我们的；改名、合并、改归属写回 |
| 宠物 | Immich 没有，可以在预览图上跑我们的，结果只存本地或放进键值存储 |
| AI 标注、色彩分析、相似照片 | 在 `preview` 尺寸上跑；标签写回 Immich，其余结果存本地或键值存储 |
| 全文搜索 | 本地索引 + Immich 的 OCR；语义搜索可以直接调 Immich 的 `POST /search/smart`（CLIP） |
| 地图 | 用同步下来的 GPS 和城市国家；我们的 AI 推断位置要不要写回待拍板 |
| RAW + JPG 配对 | 对 Immich 堆叠（Immich 不会自动配对，immich-go 之类的上传工具会建堆叠） |
| 版本族（裁剪、贴字、重绘） | 结果上传成新照片，和原图堆叠 |
| 编辑器、边框、拼图、导出 | 先下载原图到缓存再照常处理；产物上传回 Immich（或者只导出到本地，用户选） |
| 导入、监听目录、缺失原图、重新链接、删除时移到废纸篓 | Immich 目录库里不出现 |
| 删除 | 进 Immich 回收站 |
| MCP | 照常工作，底下换成 Immich 来源 |

### 3.3 可选的快通道：能直接读到原文件时

如果 Mac 挂载了 Immich 的存储（外部图库目录或上传目录，SMB / NFS），可以按 `originalPath` 的前缀换算到本机路径，直接读文件，省掉下载。这只是性能优化，不改模型：读不到就回落到下载。

## 4. 设计要点

### 4.1 一个目录库对一个 Immich 账号

新建目录库时选"本地文件夹"或"Immich 服务器"。Immich 目录库里只有 Immich 的照片，Immich 是唯一真相。不建议第一版就允许混放：两种来源的删除、导入、去重、文件夹语义都不一样，混在一起每个功能都要分两种情况。

### 4.2 写回顺序

先调 Immich，成功了再写本地；失败就提示并保持原样。下一次同步拉到的数据覆盖本地。离线时只读，不排队写（排队写要处理冲突，第一版不做）。

### 4.3 我们自己的数据放哪

AI 描述、色彩、宠物、标签组设置这些 Immich 没有的东西：

- 放本地目录库：简单，但换台电脑就没了。
- 放 Immich 每张照片的键值存储（`PUT /assets/{id}/metadata`，同步流会带回来）：换电脑、多台机器都在，只有 AfterFrame 认得。

建议每张照片的结果放键值存储，全局设置（标签组、置顶）放本地目录库。

### 4.4 规模

Immich 用户的图库常见几万到二十万张。同步流首次全量拉没问题；缩略图按需拉、本地缓存；AI 分析是长任务，进 JobDock。

## 5. 分期

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| 0 实测 | Docker 起一台 Immich v3（关掉机器学习，只要 server + Postgres + Redis），导入样片，用脚本跑登录、同步流、缩略图、写回 | 第 6 节的问题都有答案 |
| 1 只读浏览 | 新建 Immich 目录库、登录、同步、缩略图转发和缓存、网格、灯箱、筛选、相册、人物、地图 | 能像本地目录库一样浏览和筛选 Immich 的照片 |
| 2 写回 | 星级、收藏、描述、标签、相册、人物改名合并、删除 | 在 AfterFrame 改的，Immich 网页端立刻看得到 |
| 3 工具 | "拿像素"入口接通编辑器、边框、拼图、导出、AI 标注、重绘；产物上传 + 堆叠 | 出图工具在 Immich 照片上能用 |
| 4 快通道 | 挂载路径映射、直接读原文件 | 局域网下打开原图不再下载 |

阶段 1 是最大的一块：目录库 schema、sidecar 的读图入口、主进程的认证和转发都在这里。

## 6. 还没确认的

阶段 0 已经回答了原来列在这里的前四项（第 8 节）。剩下的：

- **普通相机 RAW**（CR3 / ARW / NEF / RAF）在 Immich 里能不能出缩略图、`fullsize` 返回什么。仓库里只有两张 Insta360 的 DNG，Immich 解不出来；需要几张真机 RAW 再验。
- 只开 OAuth 的服务器怎么登录。
- 会话多久过期、过期后怎么提示重新登录。
- 视频（`/video/playback`）和实况照片没测。
- 远程（公网 / Tailscale）下的速度没测，本机数字只代表服务器端的开销。

## 7. 待拍板

1. 做不做。做的话按第 5 节分期，先做阶段 0 实测。
2. 一个目录库只对一个 Immich 账号、不和本地照片混放（第 4.1 节的建议）。
3. Immich 目录库里人物用 Immich 的识别，不跑我们的。
4. 编辑和出图的产物默认上传回 Immich 并堆叠，还是只存本地。

## 8. 阶段 0 实测结果（2026-12-01）

环境：本机 Docker 起 Immich v3.4.2（server + Postgres + Valkey，关掉机器学习），一个测试管理员账号。样片是仓库里的 15 张内置样片、2 张 Insta360 DNG、1 张 HEIC；规模测试另传了 2 万张不同内容的小 JPEG。脚本在 [scripts/immich-spike/](../scripts/immich-spike/README.md)，只用 `fetch`，没用 SDK；补测真机 RAW 时 `node setup.mjs ../.. <RAW 文件…>` 再 `node probe.mjs <文件名…>`。

| 测了什么 | 结果 |
| --- | --- |
| 上传 + 去重 | 带 `x-immich-checksum` 上传，同一文件再传返回 `duplicate` |
| API key 走同步流 | 403，`Sync endpoints cannot be used with API keys` |
| 登录 token 走同步流 | 可以。首次 18 张：`AssetV2` 18、`AssetExifV1` 18，39 毫秒；ack 之后再拉只有一条 `SyncCompleteV1` |
| 同步内容 | `AssetV2` 有文件名、SHA-1（base64）、尺寸、时间、收藏、可见性、堆叠、`thumbhash`；`AssetExifV1` 有相机、镜头、曝光、GPS、城市国家、星级、描述，够我们建 facet |
| 取图尺寸 | 见 2.3 节；DNG 三个尺寸都 404（`dcrawload: Unsupported file format`），原文件能下 |
| 星级 + 描述 | 下一次同步出现 1 条 `AssetExifV1`，值正确 |
| 收藏 | 1 条 `AssetV2` |
| 标签 | `PUT /tags` 的 `天气/晴` 自动建了父级 `天气`；打标签不改 `updatedAt`，但这张照片会在同步流里重发（2.2 节）；Immich 往上传目录写了 `IMG.jpg.xmp`（`digiKam:TagsList`） |
| 相册 | 建相册：`AlbumV2` + `AlbumToAssetV1`；加照片：`AlbumToAssetV1`；移出：`AlbumToAssetDeleteV1` |
| 键值存储 | `PUT /assets/{id}/metadata` 存的 JSON 原样出现在 `AssetMetadataV1` |
| 堆叠 | `POST /stacks` 第一张是主图；同步出 `StackV1` + 两张照片的 `AssetV2` |
| 人物和人脸 | 建人物：`PersonV1`；`POST /faces` 手动加框：`AssetFaceV3`（`sourceType: manual`）；改名：`PersonV1` |
| 删除 / 恢复 | 进回收站：`AssetV2` 带 `deletedAt`；恢复：`AssetV2` 的 `deletedAt` 变回空 |
| 上传成品并堆叠 | 新照片的 `AssetV2` + `AssetExifV1` + `StackV1` 都同步到了 |
| 2 万张上传 | 并发 6，62 秒，0 失败（暂停了缩略图队列） |
| 2 万张首次全量同步 | 40,049 行、24.4 MB，2.4–2.7 秒，Node 进程内存多 40–100 MB；brotli / gzip 压缩后传输 2.6 MB |
| 增量同步（无变化） | ack + 再拉一次：37 毫秒 |
| 不用同步流，翻页拉 | `POST /search/metadata` 每页 1000，2 万张 1.5 秒（拉不到删除，只能当备用） |

按这个推，20 万张的首次同步在服务器端大约半分钟、几百 MB 未压缩数据。实现时要边收边解析、边写 SQLite，不要像实测脚本那样整包读进内存。

## 来源

- 版本与升级策略：<https://github.com/immich-app/immich/releases>、<https://docs.immich.app/install/upgrading>、<https://immich.app/blog/v3-migration>
- OpenAPI 规范：仓库 `open-api/immich-openapi-specs.json`；参考文档 <https://api.immich.app>
- 同步：<https://immich.app/blog/sync-v2>、`server/src/services/sync.service.ts`
- 外部图库与 XMP：<https://docs.immich.app/features/libraries>、<https://docs.immich.app/features/xmp-sidecars>
- 先例（都是上传或单向推元数据，没有找到做成完整前端的）：<https://github.com/bmachek/lrc-immich-plugin>、<https://github.com/midzelis/mi.Immich.Publisher>、<https://haavardnk.github.io/lrimmich/alternatives.html>、<https://github.com/simulot/immich-go>
