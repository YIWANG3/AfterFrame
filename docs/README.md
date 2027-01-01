# docs/ 索引

这个目录混放了两类文档：**描述现状的权威文档**（改了代码要同步改它）和**功能计划**（写在动手之前，落地后就成了历史）。
文件不搬动——README、memory 和代码注释里都有直链——用这份索引说明每一篇的角色。新加计划文档时，
请在文件顶部维护一行 `> **状态（日期）**：…`，并把它加进下面对应的表。

## 现状权威（读它来理解系统；改代码要同步）

| 文档 | 说明 |
|---|---|
| [developer-setup.md](developer-setup.md) | 开发环境、命令、质量门（lint / 单测 / E2E / Python ruff+mypy） |
| [../apps/desktop/features/README.md](../apps/desktop/features/README.md) | feature module 的目录形状和约定（清单、`electron/`、`renderer/`、测试和 lint 怎么找到它们）；已迁：LUT（#257）、AI 重绘（#258）、贴纸提取（#259）；清单 v2 的字段表在文末；每个功能自己的 i18n namespace |
| [agent-native-mcp.md](agent-native-mcp.md) | 内嵌 MCP server 设计与 41 个 tool 的现状（顶部状态行持续更新） |
| [web-scope.md](web-scope.md) | 在线体验支持的操作、手机布局、照片和密钥的存储范围、功能取舍与验证 |
| [settings-scope.md](settings-scope.md) | 哪些设置属于 app、哪些属于 catalog |
| [auto-update.md](auto-update.md) | 应用内更新：去哪找新版本、每个 Mac 包的 channel、发版要传的文件、发版前怎么手动验真替换 |
| [naming.md](naming.md) | 产品为什么有四个名字（AfterFrame / media-workspace / …） |
| [mcp-testing.md](mcp-testing.md) | MCP 从协议到真实 agent 的测试方法 |
| [camera-name-rules.md](camera-name-rules.md) | 相机品牌名、机型名的决定顺序（用户改名 → 手工表 → 规则） |
| [brand-logo-census.md](brand-logo-census.md) | 内置品牌 logo 的 EXIF 标识、来源、许可与商标风险（2026-10-01 调研） |
| [dji-camera-models.md](dji-camera-models.md) | 大疆各机型在 EXIF 里写的型号代码（2026-09-30 调研） |
| [review/](review/) | 所有 code review 记录（一次 review 一个文件，含 CONFIRMED / REFUTED 判定） |

## 进行中 / 部分完成（顶部有状态行，看它）

| 文档 | 状态 |
|---|---|
| [photo-workflow-rfc.md](photo-workflow-rfc.md) | [#746](https://github.com/YIWANG3/AfterFrame/issues/746) 摄影工作流讨论稿。易用性优先，修图留在外部软件。[交互演示](prototypes/photo-workflow.html)涵盖跨库选版和返修范围 |
| [photo-workflow-roadmap.md](photo-workflow-roadmap.md) | [#746](https://github.com/YIWANG3/AfterFrame/issues/746) 各份设计稿的步骤排成一张先后顺序表（2026-12-30，建议，未排期）：收回成片 → 就地保存和批量套用 → 来源 → 插件和发布预览；哪些不排、开工前要先定什么 |
| [card-ingest.md](card-ingest.md) | [#746](https://github.com/YIWANG3/AfterFrame/issues/746) 存储卡长期保留旧片时，如何识别新片、沿用年份目录、校验拷贝并交给 Lightroom |
| [multiple-photo-sources.md](multiple-photo-sources.md) | [#756](https://github.com/YIWANG3/AfterFrame/issues/756) 一次搜遍文件夹、Lightroom Classic 和 Capture One，保留所选版本，处理离线与预览缺失 |
| [photo-source-survey.md](photo-source-survey.md) | [#756](https://github.com/YIWANG3/AfterFrame/issues/756) 的调研附件（2026-12-30）：每种图库怎么读、要什么权限、工作量；两个真实 Lightroom 目录的解析结果；离线照片不建条目是最大缺口 |
| [photo-sources-offline-and-ui.md](photo-sources-offline-and-ui.md) | [#756](https://github.com/YIWANG3/AfterFrame/issues/756) 的设计稿（2026-12-30，待评审）：硬盘没接的照片怎么建条目和补全；来源怎么进侧栏、怎么添加、怎么自动更新；六件要拍板的事 |
| [finished-photos-return.md](finished-photos-return.md) | [#746](https://github.com/YIWANG3/AfterFrame/issues/746) 修图交接的设计稿（2026-12-30，待评审）：Lightroom 导出的成片自动认回原片、同一张原片的多个调色版本放在一起；含一个真实图库的实测（6,849 张成片配上 0 张）和原因 |
| [paste-edits-and-plugins.md](paste-edits-and-plugins.md) | [#746](https://github.com/YIWANG3/AfterFrame/issues/746) 作品制作的设计稿（2026-12-30，待评审）：拷贝编辑、粘贴编辑的批量套用（裁剪比例、边框水印），图包从它来；结果照苹果相册就地显示、能复原；插件基础的现状核对、Sooty 和 Refto 的做法；内置模块可开关，第一个带界面的插件是小红书和抖音的发布预览 |
| [web-sync-and-accounts.md](web-sync-and-accounts.md) | [#746](https://github.com/YIWANG3/AfterFrame/issues/746) 多端的考虑稿（2026-12-30，暂不实施）：另一端是网页不是原生应用，只看图和基础编辑；两台电脑同步整理信息；账号、端到端加密、收费和国内访问各有哪些选择 |
| [catalog-history-sync.md](catalog-history-sync.md) | 历史图库切换，Lightroom Classic 和 Capture One 导入与单向同步 |
| [tags-redesign.md](tags-redesign.md) | 标签分组 / 同义归并 / 标签页：设计与实现备注（2026-11-09，schema 14，feat/tag-groups） |
| [soft-proof-design.md](soft-proof-design.md) | 软打样（灯箱的校样）：第一版已实现（2026-12-30，`feat/soft-proof`）：纸张预设、ICC 配置文件、色域警告；第二版的纸张尺寸、白边和底色未开工，预设数值未校准 |
| [geo-map-design.md](geo-map-design.md) | Phase 1（GPS）+ Phase 2（AI 地名离线解析）已实现；有网时的街道底图（第 14 节）已实现；Phase 3 未开始 |
| [mcp-parity-plan.md](mcp-parity-plan.md) | Phase 1–2 已实现（17→34 tools）；Phase 3–4 未开始 |
| [liquid-glass-redesign.md](liquid-glass-redesign.md) | 视觉重构的调研、原型与定调；材质规则是现行约束 |
| [local-models-plan.md](local-models-plan.md) | 本地小模型与开源库的扩展规划（不做修图、不碰 1 GB 以上）：A 近似重复/相似照片第一步已实现（feat/similar-images），挑片、OCR、视频场景、语义搜索、离线标签待做 |
| [lut-plan.md](lut-plan.md) | 套 LUT 的编辑器工具：P1 已随 0.5.11 发布（#190，当时只有 Mac），2026-11-02 迁成 `features/lut/`，2026-12-31 起 Windows 上也有（RAW 除外）；P2 未开始 |
| [windows-support-plan.md](windows-support-plan.md) | Windows 现状审计、共享/分平台架构与路线；开发机见 `scripts/windows/setup-dev.ps1`。阶段 1、2 已合并，0.5.10 起发布 Windows 安装包（未签名）；签名、真机验收和阶段 3 未做 |
| [foundation-refactor-plan.md](foundation-refactor-plan.md) | Phase 1–3 与补充修复已完成（2026-07-13/14）；Phase 4 的验收条件其实已满足（`window.mediaWorkspace` 只剩 `src/api` 和 `web-main.jsx`），文内没回填；Phase 5 未开始，Phase 6 由 [refactor-plan.md](refactor-plan.md) 接手 |
| [refactor-plan.md](refactor-plan.md) | 分部分重构（2026-12-30 起）：一件事只留一份实现，行为不变；次序、规矩、怎么请 GPT 审。第 0–3 部分已合并，现在按 [重复功能清单](review/2026-12-30-重复功能清单.md) 合并重复的，然后是第 4–6 部分 |
| [lens-logos-plan.md](lens-logos-plan.md) | 镜头厂商 logo：暂缓（2026-10-01），只做了导入时读 `lens_make` |
| [folders-page-plan.md](folders-page-plan.md) | 文件夹数量上百后的独立管理页（统计、筛选、多选、批量删除 / 标注）；P1 已实现（2026-10-15，`FoldersView.jsx`、e2e 78）；P2（带搜索的"加入文件夹"选择器、设封面）未开始 |
| [format-support-plan.md](format-support-plan.md) | 进行中（2026-11-01）：对照 Eagle 的文件格式差距与四份扩展名列表互不一致的盘点；P0 格式注册表（#242）、P1 加格式 / 交代不支持 / 原图统一（#243–#245）已合并，P2 的格式 facet 按家族聚合是 #246；JXL 已做（Mac 需要 macOS 14 起，#780；Windows 用自带的 FFmpeg），`.mxf` 未开工 |
| [pet-recognition-design.md](pet-recognition-design.md) | 阶段 1、2 已实现（2026-11-23，`feat/pet-recognition`）：猫狗个体识别，并进人物任务、schema 16、人物与宠物同一面墙、含宠物筛选、MCP；宠物模型待传 `models` release，打包脚本等阶段 0.5；第 13 节 1 项待定（魔搭镜像） |
| [plugin-architecture-research.md](plugin-architecture-research.md) | 计划（2026-11-01）：本体做资源管理、编辑功能迁成 feature module、公开 API 先做处理器型；第 5 节是 LUT / AI 重绘 / 贴纸的代码地图，第 6 节是准备 PR 和 PR 1；第 8 节待拍板 |
| [feature-modules-plan.md](feature-modules-plan.md) | LUT、AI 重绘、贴纸提取的迁移记录。§12 说明清单 v2 和旧版的区别，§13 记录各功能的 i18n namespace。 |
| [edit-document.md](edit-document.md) | 设计稿（2026-12-01，12-02 定完待定问题），方向是图层文档，取代同日的两阶段版（在 git 历史 f9ef2076 里），已做完到 R6（面板、工具、画布和保存都直接读写这一份文档；右边是选中的那个的面板，加东西从照片下面的插入栏，对照片做的事从最右边的工具条），还没做的只有暂缓的 RC2（粘贴编辑）和 U5（拼图存 recipe）：编辑器按简化的 Figma / Sketch 做，一份结构化文档描述画板和图层树（图片、文字、形状、编组、模板实例；LUT 是图片图层的属性，深度文字是图片和文字成组），加唯一几何模块、按图层树渲染、带图层面板、插入栏和工具条的新界面（第 8 节）；边框就是图层，拼图只排版、保留自己的界面，拆图工具里图层锁定；迁移分 PR0a 到 PR3、R1 到 R5、D1 到 D4、T1、T2、RC1、RC2、U1 到 U6、R6（第 11 节）；起因和 31 条问题见 [review/2026-12-01-编辑管线梳理.md](review/2026-12-01-编辑管线梳理.md)；第 13 节是上一版决定的去留和 2026-12-02、12-03、12-04 定下的各项 |

## 已完成的计划（历史记录；实现以代码为准）

| 文档 | 落地 |
|---|---|
| [web-app-plan.md](web-app-plan.md) | Web 版早期方案，当前支持范围见 [web-scope.md](web-scope.md) |
| [next-features-plan.md](next-features-plan.md) | A MCP 接入配置、B 导入后分析人脸、D 智能合集（#91/#102）、E 相框模板与水印档案（#103/#107）已落地；C 手动地点搁置，F 拷贝/粘贴编辑暂停（草稿 PR #89 已关闭） |
| [people-recognition-design.md](people-recognition-design.md) | 本地人物识别，已实现（`ipc/people.js`、`db/people.py`、`native/people-worker.swift`）；0.5.7 起 ArcFace 模型随 app 内置 |
| [integration-plan.md](integration-plan.md) | 「打开方式」和监听文件夹，两项都已落地（`IntegrationsSettings.jsx`、`electron/watcher.js`，e2e 16 / 17）；文中「灯箱懒切换」一条已撤回 |
| [ui-feedback-loop-notes.md](ui-feedback-loop-notes.md) | vibepin 标注 → 修改闭环的交接笔记；vibepin 已作为依赖接入 `src/main.jsx` |
| [unified-canvas-plan.md](unified-canvas-plan.md) | 统一画布 / 图层模型，已落地；编辑的数据后来换成一份图层文档（[edit-document.md](edit-document.md)） |
| [text-tool-plan.md](text-tool-plan.md) | 文字工具当初的实现计划，历史文档：文字现在从编辑器的插入栏加，选中以后在右边的面板改（`text/LayerInspector.jsx`、`TextCanvas.jsx`） |
| [frame-watermark-plan.md](frame-watermark-plan.md) | 相框 / EXIF 水印，已落地（`useFrameTool`、`frameRender.js`，e2e 20） |
| [handwriting-sticker-plan.md](handwriting-sticker-plan.md) | Phase 1 / 1.5 已完成（2026-08-01） |
| [batch-collage-plan.md](batch-collage-plan.md) | P1 已实现（e2e 25） |
| [split-carousel-plan.md](split-carousel-plan.md) | P1 已实现（e2e 33、129） |
| [settings-transfer-plan.md](settings-transfer-plan.md) | P1 已实现（e2e 34） |
| [mcp-coverage-audit.md](mcp-coverage-audit.md) | 2026-08-16 的一次性盘点，是 mcp-parity-plan 的前置 |
| [review-2026-06.md](review-2026-06.md) | 2026-06 综合 review 与清理计划（`db.py` 拆包、`main.js` 抽 transport 都源于此；后续 review 记录改放 `review/`） |
| [sticker-board-spec.md](sticker-board-spec.md) | 贴纸功能规格（2026-05） |

## 已删除

已撤回、被取代或事实上放弃的设计稿，2026-11-13 删除，需要时去 git 历史里找：`current-plan.md`（2026-05 的「当前计划」）、
`image-asset-model.md`（2026-04 的资产模型设想，没采用；实际模型是 `resource_sets` + `asset_links`）、`demo-projects.md`
（agent 基准任务集，没落地）、`people-faces-plan.md`（被 people-recognition-design 取代）、`editoroverlay-refactor-plan.md`
（只做了 Phase 0）、`cover-editor.md` / `editor-ui-requirement.md`（2026-04 的编辑器设计与需求稿）。

计划文档的目录名保持 `docs/` 而不是移进 `docs/archive/`，是因为代码注释会直接引用它们
（例如 `sidecar/commands.js` 引用 `docs/review-2026-06.md P3-3`）。
