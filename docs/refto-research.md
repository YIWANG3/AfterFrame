# 竞品调研：Refto

> **状态（2026-12-01）**：调研完成，四条已拍板（第 5 节）；装上 App 实测过 agent 接入（第 6 节），借鉴的四条做进了 MCP 一键接入（#420）。按内容找要加强，具体做法另开计划。12-02 上手实测后，界面打磨、模型接入和其他可学的整理成了 `improvement-plan.md`。

资料来源：refto.one 的首页、和 Eagle 的对比页（/app/compare/eagle）、文档（/app/docs，重点是 local-ai-and-search 和 for-agents）、更新日志（/app/changelog），以及作者的厂牌站 actnow.dev，都是 2026-12-01 看的；第 6 节是同一天装上 0.1.0-beta.17 后的只读实测。价格和功能以对方网站为准，会变。

## 1. 它是什么

Refto for Mac 是 Eagle 那一类的本地参考素材库：图片、视频、音频、PDF、网页放进一个库，主打「按内容找」，AI 全在本机跑。只支持 Apple silicon + macOS 15 及以上，Windows 版内测中。

- **作者**：hehehai（hehehai.cn），厂牌 ActNow（actnow.dev），旗下 7 个本地 AI 的 Mac app（邮件 Inboxly、取色 Pik、会议纪要 Dicta、配音 AudioSmith、语音输入 VoxtMini / Auralink，加上 Refto）。几个 app 共用下载好的模型（设置里写「Shared across ActNow」）。
- **refto.one 原本是网站设计灵感库**（现在的 Explore 页，按分类、风格、区块收网站截图），App 是后加的。
- **技术栈**：Go。更新日志里有 zero-CGO Win32、pure-Go 3D 解析、ActNow 自己 fork 的 app 框架（v0.10.0-actnow.6）。Windows 上的本地推理是 `refto-engine.exe`（llama.cpp + WinRT OCR）。
- **迭代速度**：0.1.0-beta.4（11-04）到 beta.17（12-01），一个月 14 个 beta。beta.4 一个版本 32 项新增、81 项修复。「Windows M3 Batch D」这类条目一看就是 agent 按计划分批做的。
- **定价**：每台 Mac 试用 15 天，不要卡。买断：2 台 $12.99、3 台 $16.99（首发价，1.0 起 $18.99 / $24.99），含更新、不订阅，14 天无理由退款。Stripe 收款，支持支付宝、微信支付。对照 Eagle：$34.95 两台设备。
- **用户**：设计师、做产品的、研究者，收集参考图的人。

## 2. 功能

| 环节 | 做法 |
|---|---|
| 收集 | 浏览器扩展（Chrome / Edge / Arc / Brave / Safari；适配 X、Pinterest、小红书、Dribbble、Behance、GitHub、YouTube、B 站等，X 的书签和点赞可同步）；⌥⇧A 区域截图并记下来源页；**刘海货架**（鼠标停在刘海上：截区域 / 窗口 / 全屏、录屏、录语音、拖文件进来）；监听文件夹；剪贴板粘贴 |
| 查找 | 模型分三档：基础包约 1.3 GB（Apple Vision + 多模态 embedding），搜索包再加约 0.7 GB（本地语音转写，建议 16 GB 内存以上），视觉包再加约 1.7 GB（本地 VLM，可选）。文字描述搜（视觉向量 + OCR + 转写 + 标题 + 标签 + 备注合起来）、拖图进搜索框以图搜图、⇧⌘S 相似、按颜色筛、OCR、音视频转写和章节（按 T 看文字稿，点一行跳到对应时间）、AI 建议标签进审核队列（J/K 切换、Y 接受） |
| 内置工具 | 压缩、转格式（JPEG / WebP / HEIC / AVIF）、缩放、裁剪旋转、拼图、抠图、AI 超分（2× / 4×）、AI 消除、复制图中文字、去 EXIF 和位置、视频压缩 / 剪辑 / 转 GIF / 抽音频 / 存帧 / 做实况照片；结果存成新版本或新条目，不覆盖原文件 |
| 组织 | 多库（`.reflib`）、嵌套文件夹、文件夹加锁、智能文件夹、标签、⌘J 跳转（认拼音）、空格快速查看、Figma 式无限画布 moodboard |
| 迁移 | **导入 Eagle 库**（`.library` 和 `.eaglepack`；同一块盘上用 APFS 克隆不多占空间，也可以原地链接；文件夹、智能文件夹、标签、评分、备注、链接、评论都带过来；之后可以增量同步 Eagle 那边的改动）；`.refpack` 导入导出 |
| 同步与备份 | 多设备同步（局域网、共享文件夹 / NAS、WebDAV、S3，端到端加密）；每天一次校验过的 APFS 写时复制数据库备份 |
| 扩展 | JS/TS 和 Go 两种插件、官方插件商店；不装设计软件也能预览 30 种设计源文件和 iWork 文件；3D 模型、360 全景（`.insp`、GPano） |
| Agent | 见第 4 节 |

## 3. 跟 AfterFrame 比

**用户群基本不重叠。** Refto 是设计师收集别人的图，AfterFrame 是摄影师管自己拍的照片。AfterFrame 有、Refto 没提的：RAW+JPG 配对、按相机 / 镜头 / 焦段 / 光圈筛选和统计、人物和宠物识别、地图和地点、编辑器和 LUT、边框和 EXIF 水印、机模、切图、按清单找图、Windows 安装包、macOS 12 和 Intel 包。

**重叠的部分**：本地图库、颜色筛选、相似图、智能合集、拼图、内嵌 MCP。

**它强、我们空着的：**

| 项 | Refto | AfterFrame 现状 |
|---|---|---|
| 文字描述找图 | 多模态 embedding，主卖点 | 只有关键词，靠 AI 标注写进去的标签和描述；`local-models-plan.md` E（语义搜索）没开工；`agent-native-mcp.md` 当时定的是「不上 embedding」 |
| OCR | Apple Vision，截图、海报、扫描版 PDF 都能搜 | 只有 AI 标注（走用户配的云端模型）顺带读出的图中文字（`detected_text`，能搜，没标注的图就没有）；本地 OCR（`local-models-plan.md` C）没开工 |
| 音视频转写 | 本地语音转写 + 章节 | 没有 |
| 收集入口 | 浏览器扩展、刘海货架、截图 | 拖文件夹、监听文件夹 |
| 从 Eagle 迁移 | 一键导入 + 增量同步 | 没有 |
| 多设备同步 | 有 | 没有 |
| 对比页、llms.txt | 和 Eagle / mymind / PureRef / Refero 各一页；`/llms.txt`、`/llms-full.txt`、每篇文档都有 Markdown 版 | 没有 |

## 4. Agent 接入：值得借鉴的地方

Refto 的 MCP 和 AfterFrame 的定位很像（内嵌在 App 里，App 开着才能用），细节上有几处做得更完整：

1. **设置页一键接入**：Settings → Agent → Connect AI Apps 里给 Claude Code、ChatGPT / Codex、WorkBuddy、Cursor 各一份现成配置；后三个可以点 Add 直接写进客户端的配置文件；同一页还能把打包好的 Refto skill（`SKILL.md`）装进支持的客户端。AfterFrame 现在只有复制片段（`McpConnectionGroup.jsx`）。
2. **权限分三档开关**：只读（默认）→ 允许改库 → 允许跑工具（压缩、抠图、超分之类），**没有任何删除接口**。agent 第一次写库时主窗口弹「允许一次 / 总是允许 / 拒绝」；设置页列出每个 agent 和它最近的调用，可以撤销。文档坦白说本机任何程序都能读到本地 API 的 token，这些开关防的是 agent 手滑，不是安全沙盒。
3. **两种接法**：stdio（`Refto.app/Contents/MacOS/Refto mcp`，推荐）和本地 HTTP（要 bearer token）。只绑 127.0.0.1，校验 Host / Origin 防 DNS 重绑定，抓取链接时挡内网地址。
4. **`refto` CLI**：同一个可执行文件，和 MCP 共用返回格式和权限开关；管道输出自动 JSON；`--library` 断言当前打开的是哪个库，CLI 不会偷偷切库；退出码有约定（0 成功、1 工具或条目错误、2 用法错误、3 权限被关或用户拒绝、4 App 没开或连不上）；没有删除命令。
5. **资源调度**：用户滚动、拖拽、截图、录屏时，后台 GPU 和索引任务自动暂停，闲下来再继续；用电池时 AI 分析会先停下来问。

## 5. 拍板（2026-12-01）

1. **按内容找要加强。** 这是 Refto 的主卖点；如果它往摄影用户扩，这块最先被拿来比。`local-models-plan.md` 的 C（OCR）和 E（语义搜索）往前提，「不上 embedding」的旧决定要重新看。先做哪个、模型怎么选、怎么分发，另开计划写。
2. **收集入口不做。** 摄影师的照片不从浏览器来，浏览器扩展、刘海货架、截图都不跟。
3. **Eagle 导入暂时不做。**
4. **MCP 一键接入做。** 设置页对 Claude Code、Codex、Cursor 一键写入配置，同时装一份 AfterFrame 的 `SKILL.md`；分支 `feat/mcp-client-setup`。

第 4 节里的 2、3、4、5 条只记下来，没有拍板。

## 6. 装上后实测（2026-12-01，0.1.0-beta.17）

只读：看了它写进本机的文件、安装包、CLI 的帮助，用 `Refto mcp` 握手列了工具。当时 MCP 开着、只读。

**安装包**：119 MB。主程序是 Go 1.27 编译的单个可执行文件（59 MB）。主界面由 MyGo（它 fork 的 Go 桌面框架）在 Metal 上自己画，只有浏览器扩展和反馈窗口用 WKWebView（12-02 核实，起初误记成整个界面都是 WKWebView）；本地模型跑在 `Resources/engine/refto-engine`（Swift + MLX，33 MB），另带 ffmpeg / ffprobe / oxipng、录屏帮手和一个 Safari 扩展。`LSUIElement`：默认不进 Dock，常驻菜单栏。同一个可执行文件也是 CLI（`search / get / add / tag / run / call / status / install / mcp`，管道输出默认 JSON，`--library` 断言当前库，退出码 3 = 设置没允许、4 = 连不上）。

**它往客户端写了什么**：

| 客户端 | MCP | Skill |
|---|---|---|
| Claude Code | `~/.claude.json` 用户级 `refto`：stdio，`Refto.app/Contents/MacOS/Refto mcp`。形状和 `claude mcp add --scope user refto -- …` 写出来的一样；它的程序里只有给用户复制的这条命令，没有自己找 `claude` 的痕迹。**它不直接改 `~/.claude.json`**，Add 按钮只给 Codex、WorkBuddy、Cursor | `~/.claude/skills/refto/` |
| Codex | 本机没加（Add 写 `~/.codex/config.toml`） | `~/.codex/skills/refto/`，和 Claude Code 那份一样 |
| Cursor | 本机没加（Add 写 `~/.cursor/mcp.json`） | 不装 |

- **改文件前在旁边留备份**（设置页文案：a backup goes beside the file first），只动自己那一项，已经有了就不写，认不出的写法留给用户手改。
- **skill 有归属标记**：文件夹里一个 `.refto-skill`，内容是一串 sha256。更新日志说：App 更新后启动时，把旧版 Refto 装的 skill 换成新版（旧文件先存进 Refto 的数据文件夹）；用户改过的不动，设置里显示为旧版、手动更新。
- skill 是中文的（约 10 KB），跟着界面语言。内容：权限和第一次写入的确认流程（`user_declined` 别重试、`not_confirmed` 请用户看窗口）、按场景选工具的对照表、「少看图（很费 token）」、存视频、读长内容、给用户看图的办法、`refto://` 链接、没有 MCP 时用 CLI。

**MCP**：

- 工具清单跟着权限变：只读时 15 个，写工具和跑工具类的要在它设置里打开才出现。
- 每个工具都带 MCP 标注（`readOnlyHint`、`openWorldHint`、`title`）。AfterFrame 的 40 个工具都没有。
- 3 个 prompt（`organize_folder`、`make_moodboard`、`review_board`）；最近的素材列成 `refto://item/…` 资源。
- 握手说明约 2600 字，两条值得记：让 agent 别用屏幕或浏览器操控去点 Refto 的窗口（确认框、设置、工具页），要用户动手的就告诉用户；看图很费 token，先按名字、标签、明暗判断，要看就一次拼成一张带编号的图。

**#420 借鉴的四条**（2026-12-01 用户拍板「四条都改」）：

1. Claude Code 不再由 AfterFrame 直接写 `~/.claude.json`：找得到 `claude` 就替用户执行 `claude mcp add / remove --scope user`，找不到就复制命令给用户。Refto 是只给复制。
2. 改 Codex、Cursor 的配置前，在旁边留 `<文件>.afterframe-backup`。
3. skill 文件夹里写 `.afterframe-skill`（装的那份的 sha256）；打包版启动时把没人动过的旧版换成新版，用户改过的不自动换，替换或移除前先存一份到 App 数据文件夹。
4. SKILL.md 补两条：别操控 AfterFrame 的窗口；看图前先用搜索结果判断，`view_assets` 一次多看几张。

没做、可以单独做的：给 40 个工具加 MCP 标注（只读、会删除等）。
