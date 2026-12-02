# 编辑管线重构：两阶段编辑、结构化编辑文档、唯一变换核心、两遍渲染

> **状态（2026-12-01）**：已拍板。产品负责人定了两条原则（LUT 只调照片；边框和拆图都是单向的出口），设计随之改成两阶段结构，原来第 11 节的 17 个问题也都有了结论（见第 11 节；随后冒出来的 8 个产品问题和 1 处偏差也已同日拍板，全部按推荐；同日又补了调整列表、蒙版、版本与只读规则、可换的执行器，PR13 改为必做，见 11.4；拼图等 3 项还没定，见 11.5）。仍未动代码。问题清单与核实结论见 [review/2026-12-01-编辑管线梳理.md](review/2026-12-01-编辑管线梳理.md)。

下文凡是说「今天」的代码事实，都对照 main 617bc043 的文件核对过；需要运行时才能确认的地方单独标出。拍板后的改写引用了五份按区域写的读代码报告（边框与模板、拆图、照片阶段工具与编辑器外壳、e2e 与测试后门、Agent 与持久化），抽查了其中 11 处，都对得上代码；文中写「已核对」的是对照代码复核过的，写「读代码报告」的是报告里的、没有逐条复核。行号会漂移，以函数名定位为主。

路径约定：路径相对仓库根目录，但省略公共前缀 `apps/desktop/`（`shared/…`、`electron/…`、`features/…`、`e2e/…`、`e2e-web/…`、`native/…`、`src/…` 都在它下面）；编辑器内部的文件再省略 `src/components/editor/`，例如 `render/saveImage.js` 即 `apps/desktop/src/components/editor/render/saveImage.js`；`EditorOverlay.jsx` 在 `src/components/` 下，其余不在编辑器目录里的渲染端文件带 `src/` 写（例如 `src/agent/renderBridge.js`、`src/components/CollageOverlay.jsx`）。仓库根目录下的 `services/`、`tests/`、`docs/`、`scripts/` 写全（`scripts/bench-editor/` 在仓库根目录，不是 `apps/desktop/scripts/`）。

## 1. 结论

1. **编辑器分两个阶段，单向走。**
   - 照片阶段：裁剪、转向、镜像、拉直，LUT，照片上的文字和贴纸图层（带深度遮挡）。这些工具随意切换，什么都不烘焙，共用一条撤销历史。抠贴纸进库和 AI 重绘是旁路工具：它们产出别的素材，不改这张照片的编辑。
   - 输出阶段：边框或拆图，二选一。输入是「成品照片」：照片阶段渲染出来的结果（几何，只作用在照片上的 LUT，不调色的照片图层画在上面，深度遮罩已应用），只在内存里渲染，不落盘。输出阶段里只能改输出；出口是保存或导出、关闭，或者「返回改照片」。返回时输出设置保留，再进来时按新的成品照片重新排版。撤销按阶段分开，输出阶段的撤销碰不到照片的编辑。
2. **LUT 只调照片像素。** 文字、贴纸、logo、边框图层、机模、底色一律不调色。模糊背景、取色背景和边框文字的自动配色从「调过色、不带图层」的照片取样，照片上的字不会糊进模糊背景；照片本身和机模屏幕显示带图层的成品照片。深度遮挡只在照片阶段存在，边框图层永远在前。
3. **根因不在深度代码本身，而是编辑器没有规范的源坐标空间**：裁剪框存屏幕像素，图层存「转过的照片」S2 的比例，贴纸选区被 sharp 当成未应用 EXIF 的 S0，深度图从不声明自己在哪个空间；每个使用方各自重算旋转、镜像、拉直、裁剪，取整也各不相同，所以任何一次旋转、镜像、拉直或「应用」都可能让它们彼此错开（F1 到 F9、F23、F27）。边框和照片共用一组图层、一条历史、一个视图，又让这类错开多了一倍：边框开着时还能改裁剪、转向，边框图层只好存成照片坐标跟着几何走。
4. 新建纯 ESM 模块 `shared/editGeometry.mjs`，独占 D4 代数（从 `electron/ipc/saveFile.js` 原样搬来）、S1 到 S3 的仿射帧和唯一的取整规则；渲染端只见 S1，EXIF 只在主进程出现。边框阶段的布局（S3 到 S4）只是渲染端的一个小函数，没有 D4、角度和裁剪。
5. `EditDocument` v2 分两部分：`photo { process, geometry, adjustments, masks, layers }` 和 `output: null | 边框 | 拆图`，外加编码参数。只存与分辨率、视口无关的量：照片图层用照片锚（S1n），边框图层只有画布锚（钉边，就是用户模板 v1 的格式，单位是成品照片的短边）。缩放、平移、选择等视图状态移出撤销历史，`rebaseViewport` 删除。
6. 派生数据（深度图等）按渲染件身份计算一次，带一个冻结的「到 S1」放置矩阵，使用时乘上和照片像素同一个矩阵；贴纸检测的输入改由渲染端按当前几何渲染成 PNG 字节送进主进程，主进程不再读 S0。
7. **渲染分两遍**：`renderPhoto` 出成品照片（按 `doc.photo` 与渲染件的哈希缓存），`renderOutput(成品照片, output)` 出带边框的图或拆图分片。保存、拆图、缩略图、Agent、贴纸输入和预览底图都走这两遍；只有几何时（没有照片图层、没有启用的调整）保存走 sharp 原生路径，参数从同一份计划推出（保持 rotate 加 extract，不改用 affine）；DOM 只负责交互。图层在 PR13 之前仍由 DOM 画，PR13（必做）之后预览和导出用同一套画法，到这一步才只有一个渲染层。
8. 「应用」改成不烘焙的「完成」，紧跟 PR1 做（原 PR10 并入 PR1b），不做过渡修复（PR4 取消）：深度和贴纸修复从一开始就面对真实的渲染件，过渡期要写、终态又要删的代码一行都不写。每次保存把文档写进 `asset_links`（parent 为输出、child 为源、`relation_type = 'edit_source'`，与今天的 `collage_source` 同向），由此支持再次编辑（带边框的输出再次编辑时直接落在边框阶段）、粘贴编辑和以文档片段形式存在的模板。
9. 迁移分 4 个独立小修（PR0a 到 PR0d；PR0e 并入）和 14 步（PR1、PR1b、PR1c、PR1d、PR2、PR3、PR5 到 PR9、PR11 到 PR13；PR13 从可选改为必做），每步一个从 main 切出、可单独合并的 PR。顺序按「少写会被删的代码」排：PR1 → PR1b（「完成」）→ PR1c（两阶段与边框），之后是 PR1d（拆图）和 PR2（深度），两者都在 PR1c 之后；PR3（贴纸）在 PR1b 之后随时可做。PR0a 到 PR0d 互相独立，但要赶在用到它们的 PR 之前合并（第 9 节「依赖」）。
10. **给以后的图片编辑留好位置**（2026-12-01 补充，11.4）：调色从「一个 LUT」改成调整列表 `adjustments`，按固定的管线槽位执行，今天只实现 LUT；蒙版成为独立的一类数据 `masks`，深度遮挡改成图层引用深度蒙版，以后的局部调整也引用它；渲染计划只描述操作，执行器可以换，Canvas 2D 是第一个，GPU 执行器（16 位浮点、广色域）是之后的路线。这些格式在 PR5 定下、PR11 随 recipe 冻结。每项调整和蒙版带自己的参数版本 `v`，照片带渲染语义的版本 `process`，所以以后加调整、蒙版的 kind 不用升文档版本；当前应用不认识或这台机器做不了的文档只读打开（第 3 节「版本」）。几何类的扩展只预留了透视校正（`geometry.warp`），镜头畸变校正要升文档版本（3.6）。

### 1.1 取舍记录

最初评审了三套方案：「文档优先」（先定编辑文档，再让所有使用方改吃文档）、「渐进」（先修用户报告的 bug，文档后补）、「派生数据与持久化」（先把深度等派生数据和 recipe 存储设计清楚）。以文档优先为骨架，按渐进的节奏上线，派生数据仓库和 recipe 持久化的细节取自第三套。2026-12-01 拍板后加了两阶段结构，表里前七行是拍板带来的。

| 分歧 | 选择 | 理由 |
|---|---|---|
| 编辑器结构（拍板） | 照片阶段 → 输出阶段（边框或拆图二选一），单向；输出阶段只改输出 | 边框开着时能改照片，是边框图层存照片坐标、预览实时重排、「应用」要换算边框层的根源；拆开后这些代码都能删（第 9 节 PR1c） |
| LUT 的作用范围（拍板） | 只调照片像素 | 文字、logo、底色是用户指定的颜色，不该被风格化。导出今天其实已经这样（`saveImage` 先给内容调色、再画图层），要改的是预览和取样 |
| 成品照片放哪 | 内存：进入输出阶段时按预览档渲染一次，保存时按全分辨率再渲染；都不落盘 | 落盘就是又一份烘焙文件（全分辨率 PNG 每张 60 到 90 MB，磁盘常年快满），还要管它的生命周期 |
| 撤销 | 两条独立历史，各有基线 | 一条历史加「阶段下限」行不通：今天每个条目是整份快照，撤销恢复整份，会把画布一起带回去 |
| 返回改照片 | 输出文档保留；再进入时按新的成品照片重新排版，用户对模板图层的改动按拍板第 17 项保留 | 回去改个裁剪不该丢掉边框；成品照片的尺寸、方向可能已经变了，所以必须重排 |
| 拆图（拍板） | 成品照片上的单向输出，与边框互斥；默认区域是整张成品照片；不再因图层禁用 | 文字、贴纸随成品照片一起被切开；带边框的拆图不存在，「带图层、留白的拆图」这项不用做 |
| 背景取样（拍板） | 模糊、取色背景和边框文字自动配色取「调过色、不带图层」的照片；照片本身和机模屏幕用带图层的成品照片 | 字不会糊进模糊背景、不会左右配色；屏幕上看到的照片和导出一致 |
| 早期修复要不要等文档 | 不等文档，但等结构：PR2 在 PR1c 之后、PR3 在 PR1b 之后；两者仍直接吃今天的 `editorState`（`geometryFromLegacy`） | 「完成」在前，深度和贴纸永远不用处理烘焙过的源；两阶段在前，深度只需要照片阶段一种遮罩 |
| 「应用」之后的源 | 不烘焙；「完成」紧跟 PR1；不做过渡修复（拍板第 2 项） | 过渡修复写的代码终态都要删；提前做「完成」，这些代码就不用写 |
| 图层空间 | 照片图层：照片锚（S1n）；边框图层：画布锚（钉边，= 用户模板 v1）；overlay 铺满所在阶段的照片矩形，不需要锚点 | 去掉渐进方案的临时「turned」空间、`role` 字段和内容锚（它原来只给 overlay 用）；画布锚直接复用 `pinAxis/placeAxis` |
| 照片锚尺寸单位 | `W1/1920`（S1 宽度的 1/1920） | 在不转向时与今天的数值相同（今天存储是 `W2/1920`）；S1 宽度不随 D4 变，修 F9。文字面板记住的上次样式今天存的是显示基准（有留白时是输出宽度），本来就和存储不一致，PR7 把它定成锚点单位并换新键 |
| 照片锚与拉直角（拍板第 4 项） | 位置跟随，字形不倾斜；迁移适配器用同一矩阵求逆，迁移瞬间位置不变 | e2e 111 断言的是 overlay 横条（铺满内容），不约束文字（已核对 e2e 111 的用例「a layer on a straightened photo lands where it is shown」） |
| sharp 路径 | 保持 `rotate().flop()` 加自由角 `rotate` 加 `extract`；画布按 sharp 的整数网格反推框心 | 改用 `.affine` 是新风险，现有路径有 `electron/ipc/saveFile.test.js` 守着 |
| 调色顺序 | 导出保持「几何后调色」；预览在 S1 预览图上调色 | F31 已核实是预期的近似；「先调色」改变导出顺序却没有正确性收益 |
| 深度遮挡的范围 | 只在照片阶段 | 边框图层永远在前；遮罩只投影到 S3，不再有留白里填白、合成视图另一套矩阵 |
| 深度场的输入（拍板第 12 项） | 当前编辑用的渲染件，不是 RAW 原件 | 镜头校正后的渲染与原件取景可能不同，深度要和屏幕上的像素同源 |
| 贴纸选区（拍板第 10 项） | 与裁剪框同语义（S2n 中心与尺寸，跟随拉直角），可以超出裁剪框 | 把选区限制在内容里是没人提过的体验变化；所以贴纸工具保留工作区视图 |
| 预览改造 | 照片阶段：PR1b 起没有边框时显示裁剪结果，PR1c 起任何时候都是（11.3），PR9 换成计划底图（`PlanCanvas`）；边框阶段：PR1c 起底图就是一张画布（`composeFrame`，与导出同一函数）；两个阶段的图层在 PR13 之前由 DOM 画，PR13（必做）改成执行器画，DOM 只留命中区域、手柄和输入用的透明 contentEditable（字形仍由画布画） | 一次把预览整个换成画布是单点大改，所以放在最后、等一致性测试稳定后做；但不做就永远有两套图层画法（F19 的根子），所以是必做 |
| 渲染件身份 | 平台无关的 `workspace:rendition-info`（PR1），不从深度 IPC 顺带拿 | 深度只在 Mac 上有（`api.can("depth")`），贴纸选区失效、加载时的方向断言、内容缓存在 Windows 上也要这个键 |
| 会话中换渲染件 | `source` 在历史之外可更新，换后重跑 `constrainCrop`，成品照片缓存跟着失效 | RAW 进 LUT 工具会换成中性渲染，S1 尺寸、指纹都会变（`EditorOverlay.jsx` 的重置 effect） |
| 链接方向 | `parent = 输出, child = 源, 'edit_source'` | 已核对 `services/sidecar/src/media_workspace/derived.py`：`collage_source` 就是 parent 为拼图输出、child 为源 |
| D4 存法 | 正规形 `{ q, flop }`，不存 `flipH + flipV` | 正规形唯一，`docEquals`、哈希稳定；与 sharp、`composeOrientation` 同构 |
| 调色的数据形态（11.4） | `adjustments` 列表，每项有 `kind` 和参数版本 `v`；渲染顺序由固定的管线槽位和槽内固定的 kind 顺序决定，数组顺序只在同一 kind 的多项之间起作用（3.6） | 像 Lightroom、Capture One 那样固定顺序：结果可预测，粘贴编辑、批量时不会因为存的顺序不同得出不同的图；列表只是存法 |
| 蒙版（11.4） | 独立的 `masks`，图层和调整用同一种 `MaskRef` 按 id 引用 | 深度、主体、渐变、画笔都是蒙版，深度只是第一种；几何变化时所有蒙版经同一个照片矩阵对上 |
| 执行器（11.4） | 计划只描述操作；先做 Canvas 2D 执行器，sharp 留作只有几何时的原生保存路径，GPU 执行器后做；照片记渲染语义的版本 `photo.process` | 今天 LUT 是主线程按行带 `getImageData` 读出，每带交给一个 Worker（最多 4 个，预览只用 1 个）跑四面体插值，再 `putImageData` 写回，Worker 起不来时在主线程算（`lutPool.gradeCanvas`，已核对）；每加一个调整就多一遍整幅的读写和逐像素 JS，预计拖动时跟不上（未测；`lutKernel.js` 注释：24 MP 单线程约 0.4 s），8 位叠加可能出色带（推断，未实测）。计划不绑执行器，换执行器不用改计划；GPU 复现不了今天的渲染时升 `process`，旧文档仍按旧语义渲染（3.6） |

## 2. 坐标空间与唯一的变换模块

### 2.1 空间

| 名称 | 定义 | 尺寸 | 谁用 |
|---|---|---|---|
| S0 | 文件里存的栅格，未应用 EXIF | W0×H0 | 只有主进程和原生工具（sharp、ImageIO） |
| S1 | 应用 EXIF 方向后的源（Chromium 解码 `<img>`、`createImageBitmap` 得到的就是它） | W1×H1 | 渲染端。**规范源空间**；归一化的 S1n = S1 / (W1, H1) 与渲染件分辨率无关 |
| S2 | S1 经过用户 D4（`geometry.orient`） | W2×H2，q 为奇数时宽高互换 | 裁剪框、贴纸选区（都用归一化 S2n） |
| S3 | 内容：裁剪框，照片在框下绕框心转过 `angle` | W3 = w·W2，H3 = h·H2 | 照片阶段的视图和保存；照片图层的投影目标 |
| F | 成品照片：S3 的像素调色后，画上照片图层（不调色，带深度遮罩）。坐标与 S3 相同 | W3×H3 | 照片阶段到此为止；输出阶段的唯一输入。归一化的 Fn 是拆图区域的坐标 |
| S4 | 只在边框阶段存在：F 加解析后的留白（用户留白、机模机身、比例补边），再乘 `outScale` | W4×H4 | 画布锚、背景、机模 |
| W | 裁剪工作区：S2 绕裁剪框心转 `angle`、不裁切 | 同 S2 的旋转外接框 | 裁剪、贴纸工具的屏幕交互 |
| FIELD | 派生栅格自己的像素，例如 scaleFill 的 518×392 深度图 | fw×fh | 自带 `placement` 矩阵到 S1 |
| SCREEN | `View(W)`、`View(S3)` 或 `View(S4)`；View 是等比缩放加平移 | 屏幕 | 只在视图状态里，不进文档 |

拆图不再用 S2：它切的是成品照片，区域在 Fn 里轴对齐，没有角度。

### 2.2 D4 与组合顺序

- 元素表示 `{ q: 0|1|2|3, flop: boolean }`：「先在当前帧绕竖轴镜像（flop），再顺时针转 q×90°」。这就是 `electron/ipc/saveFile.js` 注释里写明的正规形（sharp 在一条管线里总是先 flop 后 rotate；canvas 的 translate → rotate → scale → drawImage 也是先执行 scale 镜像），只是把 0/90/180/270 写成 q。
- 组合律原样搬来：`compose(after, before) = { q: (after.q + (after.flop ? -before.q : before.q)) mod 4, flop: after.flop XOR before.flop }`。
- 三段：
  - EXIF：`E = d4FromExif(tag)`，S0 → S1（表就是今天的 `EXIF_ORIENTATION`）。
  - 用户：`G = geometry.orient`，S1 → S2。
  - 文件到 S2：`compose(G, E)`，只给 sharp 用。
- 今天 `editorState` 的 `{ quarterTurns, flipX, flipY }` 表示「先在 S1 里翻 X、翻 Y，再转」：`d4FromLegacy = compose(R(q), compose(flipY ? FLIP_Y : I, flipX ? FLIP_X : I))`，其中 `FLIP_X = { q: 0, flop: true }`，`FLIP_Y = { q: 2, flop: true }`（竖直镜像 = flop 后转 180°）。这与 `buildRegionPipeline` 里的组合顺序完全一致。
- 屏幕轴命令（新的旋转、镜像按钮，修 N1；拍板第 6 项：镜像同时取反拉直角，按钮是一次性动作）：
  - 顺时针转：`G' = compose({ q: 1, flop: false }, G)`
  - 屏幕左右镜像：`G' = compose(FLIP_X, G)`（作用在 S2 坐标轴上，所以永远是屏幕上的左右）
  - 屏幕上下镜像：`G' = compose(FLIP_Y, G)`
- 已核对：`canvasHelpers.buildTransformedCanvas` 是 `translate → rotate → scale(flipX, flipY)`，即先在 S1 里镜像再转；`components/CropPanel.jsx` 的翻转按钮切换的正是这个 S1 里的 `flipX/flipY`，所以奇数次转向后「水平翻转」在屏幕上是上下翻（N1）。旋转按钮会把 `freeAngle` 清零，翻转按钮不会（N3）。

### 2.3 仿射矩阵

全部是连续坐标、y 向下；仿射用 canvas `setTransform` 的顺序 `[a, b, c, d, e, f]`，即 x' = a·x + c·y + e，y' = b·x + d·y + f。模块里的矩阵从一开始就存成 3×3 齐次矩阵，仿射是最后一行为 (0, 0, 1) 的特例，交给 `setTransform` 时取前两行；这样以后的透视校正（`geometry.warp`，3.6）不用换矩阵类型和投影函数。

- `M(S1→S2) = T(W2/2, H2/2) · R(90°·q) · S(flop ? -1 : 1, 1) · T(-W1/2, -H1/2)`，与 `buildTransformedCanvas` 逐项相同。
- 裁剪框心 `c = (cx·W2, cy·H2)`：`M(S2→S3) = T(W3/2, H3/2) · R(angle) · T(-c)`，与 `cutRotatedCrop` 相同；`angle` 正值为顺时针，与 CSS `rotate` 同号。F 与 S3 坐标相同，`M(S3→F)` 是恒等。
- `M(F→S4)`（只在边框阶段，由渲染端的 `frameLayout` 求，见 2.4）`= S(k) · T(pl·s3, pt·s3)`，其中 s3 = min(W3, H3) 是成品照片的短边，(pt, pr, pb, pl) 是解析后的上、右、下、左留白（单位 s3），k = `outScale`。`contentRect = (pl·s3·k, pt·s3·k, W3·k, H3·k)`，`W4 = (W3 + (pl + pr)·s3)·k`，`H4 = (H3 + (pt + pb)·s3)·k`。留白为零时 S4 = F、k = 1。边框阶段的输入本来就没有裁剪，所以不会再出现「零留白就是整张照片」的分支（F14）。
- `M(S1→W) = T(c) · R(angle) · T(-c) · M(S1→S2)`。
- 派生栅格的 `placement`（FIELD px → S1 px）。scaleFill 深度图是 `S(W1/fw, H1/fh)`；在内容渲染上算出的栅格是「计算当时的 `M(S3→S1)` 乘缩放」。

### 2.4 模块 `shared/editGeometry.mjs` 与渲染端的 `frameLayout`

纯 ESM，无 DOM、无 import。渲染端由 Vite 打包，主进程 `require()`（与今天 `electron/ipc/saveFile.js` 引入 `shared/splitGeometry.mjs` 的方式相同）。单测 `shared/editGeometry.test.mjs` 用 `node --test`，需要加进 `apps/desktop/package.json` 的 `test:electron` 列表（vitest 只扫 `src/` 和 `features/`，已核对 `vite.config.js`）。

```js
// D4：从 electron/ipc/saveFile.js 搬来，saveFile.js 改为 import
export const D4_ID;                               // { q: 0, flop: false }
export const FLIP_X, FLIP_Y, TURN_CW, TURN_CCW;
export function d4Compose(after, before): D4;     // after ∘ before
export function d4Invert(g): D4;
export function d4Det(g): 1 | -1;                 // flop ? -1 : 1
export function d4SwapsAxes(g): boolean;          // q 为奇数
export function d4FromExif(tag /* 1..8 */): D4;
export function d4FromLegacy({ quarterTurns, flipX, flipY }): D4;
export function d4ToLegacy(g): { quarterTurns, flipX, flipY };    // { q, flop, false }
export function d4ToSharp(g): { angle: 0|90|180|270, flop };       // sharp 管线直接用
export function d4Dims(g, w, h): { w, h };
export function d4Matrix(g, w, h): Affine;        // S px → g(S) px
export function d4MapNorm(g, u, v): [u, v];       // 单位正方形上的点

// 仿射（存成 3×3 齐次矩阵，2.3；apply 做齐次除法，isAffine 判断最后一行，toCanvas 取 setTransform 的六个数）
export const affine = { identity, mul, invert, apply, translate, scale, rotateDeg, quad, bbox, isAxisAligned, isAffine, toCanvas };

// 几何（第 3 节的 photo.geometry 形状）
export function geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop, aspectKey }): Geometry;
export function legacyFromGeometry(geometry): { quarterTurns, flipX, flipY, freeAngle, normalizedCrop, aspectKey };
export function turnGeometry(geometry, dir /* +1 顺时针 | -1 逆时针 */): Geometry;   // 保留裁剪框与角度，比例互换（拍板第 5、15 项）
export function mirrorGeometry(geometry, axis /* "h" | "v"，屏幕轴 */): Geometry;    // 角度取反（拍板第 6 项）
export function cropFits(geometry, s2 /* { w, h } */, eps): boolean;
export function constrainCrop(geometry, s2): Geometry;     // 绕框心缩小，再推回照片内
export function geometryKey(geometry): string;             // 规范 JSON 的 SHA-1

// 帧：一份几何在一个渲染件尺寸上的求值
export function makeFrames(geometry, { s1 /* { w, h } */ }): Frames;
// Frames = {
//   s1, s2, s3,                   // { w, h } 浮点；s3 也是成品照片 F 的尺寸
//   orient, angle,
//   crop: { cx, cy, w, h },       // S2 px 浮点（框心与框尺寸）
//   unit: { photo: s1.w },        // 照片图层尺寸的单位长度 L（第 3 节）
//   M(from, to): Affine,          // from、to ∈ "S1n" "S1" "S2n" "S2" "S3" "S3n" "W"
//   P(from, to): (pt) => pt,
// }

// 唯一产生整数的地方
export function boxToPx(box /* 角点式归一化框 */, W, H): { x, y, w, h };
//   w = clamp(round(box.w·W), 1, W)；x = clamp(round(box.x·W), 0, W − w)；y、h 同理
export function rotatedBounds(w, h, deg): { width, height };   // 从 saveFile.js 搬来，libvips 取整
export function sharpLattice(frames): { extract: IntRect, bounds: { width, height }, centreS2: { x, y } };
export function rasterize(frames, scale): Raster;
// Raster = {
//   size: { w, h },            // max(1, round(v·scale))；scale = 1 时就是成品照片的全分辨率整数尺寸
//   contentPx: IntRect,
//   photoMatrix: Affine,       // S1 px → 栅格 px（精确，不对中心取整）
//   exactBlit: IntRect | null, // angle 为 0、D4 为单位元、scale 为 1：整数拷贝，保住 e2e 111 的「原样字节」
//   sharp: { orient, angle, extract, bounds } | null,   // 主进程补上 EXIF 后直接用
// }
export function placementForField({ fw, fh }, s1): Affine;      // S(W1/fw, H1/fh)
export function stableHash(value): string;                      // 键排序、浮点取 1e-6 的规范 JSON 的 SHA-1
```

`Frames` 便宜，按（`geometryKey`、s1）记忆化。主进程只用到 S0 到 S3。

边框阶段的布局不进共享模块。新文件 `render/frameLayout.js`（PR1c 新建，取代 `resolveCanvasPad`、`mockupOutputScale` 散在各处的用法）导出 `frameLayout({ w, h } /* F */, canvas, env) => { s4, contentRect, padPx, outScale, unit /* min(w, h) */, M(F→S4) }`，内部就是今天的 `resolveCanvasPad`、`mockupOutputScale`（依赖机模数据），没有 D4、角度、裁剪。按（F 尺寸、`stableHash(doc.output)`）记忆化。Agent 的边框也在渲染端算，主进程用不到它。

### 2.5 EXIF

- 渲染端只在 S1 工作。PR1 新增平台无关的 `workspace:rendition-info`，返回 `{ renditionKey, orientation, W0, H0, decodedPath }`。加载时断言解码尺寸等于 `d4Dims(d4FromExif(orientation), W0, H0)`（按渲染件等比缩放），可以抓到渲染件与原件取景不一致；不一致时这份文档不走 sharp 原生路径（只走画布，5.1）并记日志。
- 「orientation」一律指**渲染端实际解码的那个文件**的标签：
  - JPEG、PNG 等原件：原件自己的 EXIF。
  - sips 转码件（HEIC 等）：转码件保留 EXIF（`electron/media/protocol.js`）。HEIC 的有效方向是 irot，不是 HEIC 自己 EXIF 里的值，由转码写进转码件的标签，`electron/mcp/saveGeometry.js` 已经这样处理。sharp 不能解码 HEVC，也读不到 irot，所以 HEIC 不用 sharp `metadata()` 取方向。
  - RAW：读渲染件 JPEG（HD 预览或中性渲染）的标签，不读 RAW 本身。
- sharp 管线用 `d4ToSharp(compose(G, E))`，然后照旧 `.rotate(angle).flop()`，再做自由角的 `rotate` 加 `extract`。主进程不再自己算几何，`extract` 的整数来自计划（第 5 节）。
- 降采样的源：`useEditorImage` 在 `Image.decode()` 失败时用 `createImageBitmap` 解出最长 2200 px 的画布并标 `downsampled`。这种源只算预览档：没有「full」档，没有 `exactBlit`，不走 sharp 原生路径。保存和拆图的每一条画布路径都要守这条规则（今天拆图的 LUT 画布路径完全不查 `downsampled`，已核对 `state/useSplitExport.js`）；具体是拒绝还是提示，照今天 `useSplitExport` 的提示规则。
- 原生工具不再收到 S0：
  - `native/compute-depth.swift` 改用 `CGImageSourceCreateThumbnailAtIndex`，选项照 `native/image-features.swift` 已有的写法：`kCGImageSourceCreateThumbnailFromImageAlways: true`（不加它会拿到内嵌的 160×120 小缩略图，3:2 照片还带黑边，或者直接返回 nil）、`kCGImageSourceCreateThumbnailWithTransform: true`、`kCGImageSourceThumbnailMaxPixelSize: 1536`。得到正立的 CGImage 后 `VNImageRequestHandler(cgImage:, orientation: .up)`，断言其宽高比等于 W1/H1，并在 stdout 一行带前缀的 JSON 里声明 `{ "space": "S1", "width": fw, "height": fh, "srcW": W1, "srcH": H1 }`。
  - `extract-sticker` 只收渲染端产出、不带方向标签的 PNG。
- 今天的 `VNImageRequestHandler(url: inputURL, options: [:])` 是否应用 EXIF，读代码无法确定（F1 修正第 4 点，**需运行时确认**）。改动前先用 tag 6 的 JPEG 和带 irot 的 HEIC 跑一遍现有工具，记录它产出的是 S0 还是 S1，作为 PR 描述里的基线；新写法传入的已是正立图并声明 `.up`，不会重复转向。

### 2.6 规则（堵住这一类 bug）

1. 旋转只在等比像素空间（S2、S3、F、S4 的等比缩放）里做；各向异性缩放只出现在 `placement` 里，并在任何旋转之前相乘（F3）。
2. D4 命令在同一次 reducer 里改写裁剪框：中心经 `d4MapNorm`，`d4SwapsAxes` 时宽高互换，`angle ← angle · d4Det(g)`；贴纸选区随 geometryKey 变化清掉（4.4）；照片锚和派生栅格住在 S1，不需要改写（F9、F1）。拆图区域住在成品照片里，照片阶段的命令碰不到它。
3. 镜像按钮作用在 S2（屏幕）轴（N1）。
4. 任何使用方都从 `makeFrames`（边框阶段从 `frameLayout`）拿几何；`buildTransformedCanvas`、`cutRotatedCrop`、`getContentDims`、`cropRectToPixels`、`getOutputDimensions` 和 `saveImage` 里的 `contentSrc` 变成薄包装或删除（F11）。
5. 取整：角度为 0 时画布与 sharp 都用 `boxToPx`（今天画布不夹取、sharp 收缩宽度，边缘可能差 1 px，见 N9）；角度不为 0 时 `sharpLattice` 先按 `rotatedBounds` 算出 sharp 的整数 `extract`，再反推画布用的框心 `centreS2 = (W2/2, H2/2) + R(-angle)·(left + cw/2 − bw/2, top + ch/2 − bh/2)`，两条路径采样同一网格（F17）。这依赖 libvips 把照片中心放在旋转外接框正中，**需运行时确认**：在 `electron/ipc/saveFile.test.js` 里对真实 sharp 输出加断言。拆图的整数区域嵌进同一网格（5.1）。
6. 裁剪框有效性在 S2 像素里判断（`cropFits`：转过的框整体在 [0, W2]×[0, H2] 内，留 eps = 5e-4 × S2 短边），不再像 `getNormalizedCrop` 那样在归一化单位里逐字段夹取（F11 里「宽于约 2.4:1、接近 45°」的边界情况随之消失）。今天的最小裁剪 48 px（`cropMath.js`、`state/useViewportWheel.js`）只保留为屏幕手势约束，不是文档有效性。
7. 输出阶段不改照片：几何、调色、照片图层只能在照片阶段改；输出阶段的滚轮、拖动、空格拖动只动视图，Enter 不触发任何照片操作。
8. 调色只作用在照片像素上（P1）：照片图层、边框图层、机模、底色都在调色之后画，调色函数的输入里永远没有它们。

## 3. 编辑文档 schema

位置：`shared/editDocument.mjs`（schema 常量、默认值、`normalizeDoc`、`validateDoc`、`migrateDoc`、`docEquals`、`LAYER_SIZE_FIELDS`）；`doc/migrate.js`（需要文字测量的 v1 → v2 转换）；`doc/commands.js`（纯的文档转移函数）。Sidecar 只把它当不透明 JSON。

版本：`schema: "afterframe.edit"`，`version: 2`。v1 定义为今天只在内存里存在的快照（PR1c 之前是一份 `{ state, layers }`，之后是照片、输出两份）和 MCP `edit_asset` 的简写参数。`migrateDoc` 只接受 v1、v2。文档里还有两层更细的版本：每项调整和蒙版带 `v`（这个 kind 的参数版本，从 1 起，改参数时升），`photo.process` 是渲染语义的版本（缺省为 1，3.6）。

只读规则：出现下面任何一种情况，整份文档只读打开，永不覆盖写回，只能「编辑这个文件」（7.5）：
- `version` 高于当前应用；
- 有当前应用不认识的调整或蒙版 kind，或某项的 `v` 高于当前应用支持的；
- `photo.process` 高于当前应用；`geometry.warp` 是当前应用不支持的（3.6）；
- 有这台机器上没有任何执行器支持的调整（5.5；例如 Windows 版今天没有 LUT 工具，已核对 `electron/capabilities.js` 与 `features/lut/manifest.mjs`）；
- 有被引用的派生蒙版在这台机器上算不出来（能力关闭：Windows 和 macOS 12 版没有深度，已核对 `electron/capabilities.test.js`、`mac-builds.cjs`）。

`normalizeDoc` 原样保留不认识的字段和项，返回 `{ doc, readOnly: null | { reason } }`，由调用方提示原因。写入路径（编辑器、MCP `edit_asset` 的 `recipe` 参数，7.9）拒绝登记了但没实现的 kind，所以它们不会写进任何 recipe。

### 3.1 顶层、照片与输出

```js
EditDocument = {
  schema: "afterframe.edit",
  version: 2,

  source: {
    assetId: string | null,    // 原件的 catalog asset（RAW 就是那张 RAW）
    path: string,              // 原件绝对路径：身份与重新定位的线索
    rendition: "original" | "transcode" | "raw-embedded" | "raw-hd" | "raw-render",   // 解码像素用的哪一份，仅供参考
    fingerprint: { size, mtimeMs } | null,   // 原件的，用来发现「编辑之后原件变了」
    s1Aspect: number,          // S1 宽/高（已应用 EXIF）。文档里没有任何量依赖渲染件像素数，只依赖这个比例
    orientation: 1..8,         // 渲染端实际解码的那个文件的标签（S0→S1）；转码件保留 EXIF，HEIC 是写进转码件的 irot（2.5）
  },                           // source 不进撤销历史；会话中 RAW 换渲染件时在历史之外更新，并重跑 constrainCrop

  photo: {                     // 照片阶段。渲染结果就是成品照片 F
    process: 1,                // 渲染语义的版本（3.6）：1 = Canvas 2D、8 位 sRGB 语义，即今天的渲染；缺省为 1
    geometry: {
      orient: { q: 0|1|2|3, flop: boolean },   // S1→S2 的 D4 正规形：先 flop，再顺时针 q×90°
      angle: number,           // 度，[MIN_FREE_ANGLE, MAX_FREE_ANGLE] = [-45, 45]（cropMath.js）；顺时针为正；照片在框下绕框心转
      crop: { cx, cy, w, h },  // S2n。cx、cy ∈ [0,1] 为框心（也是旋转中心）；w = 框宽 px / W2，h = 框高 px / H2
                               // 框在 S3 里轴对齐；在 S2 里看是绕 (cx, cy) 转了 -angle 的框。总是显式，默认 {0.5, 0.5, 1, 1}
      aspect: "free" | "original" | "custom" | "W:H",   // 裁剪工具约束（今天的 aspectKey，取值是 cropMath.js 的 ASPECT_PRESETS）
                               // 奇数次转向时 W:H 互换（3:2 → 2:3，拍板第 15 项）；预设表里没有的反向比例（2.35:1 → 1:2.35）存成 custom
      customAspect: { w, h } | null,   // 新增；今天的裁剪工具没有自定义比例
      overflow: boolean,       // 默认 false；只有 Agent 来的文档可为 true：裁剪可超出转过的照片，超出部分透明（3.4，拍板第 16 项）
      warp: null,              // 预留给透视校正（3.6）；今天永远是 null
    },
    adjustments: Adjustment[], // 只作用在照片像素（P1）；渲染顺序按管线槽位和槽内的 kind 顺序（3.6），数组顺序只在同一 kind 的多项之间起作用。今天只实现 kind "lut"
    masks: Mask[],             // 独立的蒙版（3.6）。今天只实现 kind "depth"：feather 从 useSceneDepth 的 useState 移进来（PR6；它改变导出，N4）
    layers: PhotoLayer[],      // 绘制顺序，[0] 在最底；画在调过色的照片上，自己不调色
  },

  output: null                 // null：只存成品照片
    | { kind: "frame",
        canvas: {
          pad: { top, right, bottom, left },   // 用户留白，成品照片短边 min(W3, H3) 的比例（机模机身与比例补边由 resolveCanvasPad 在渲染时加）
          aspect: null | "1:1" | "4:5" | "3:4" | "9:16",   // 输出比例：窄边均匀补留白
          bg: null | { mode: "solid", color } | { mode: "gradient", gradient } | { mode: "palette", ... }
                  | { mode: "blur", blur /* 成品照片短边的百分比，frameBackdrop 单位 */ },
                  // 纯色、渐变不调色；模糊、取色从调过色、不带图层的照片取样（4.6）
          photo: null | { radius: 0..100, shadow: 0..100 },   // 相对 S4 里照片矩形的短边（frameBackdrop 单位）
          mockup: null | { id, fit, rotation, layout, reflection, exposure, radius },   // 形状不变；「屏幕」布局的显示屏上画带图层的成品照片
          preset: null | { id, version, defaults },   // 当前内置模板与它给的画布默认值。今天在 presetCanvasRef 里，撤销不恢复，
                                                      // 换照片也不清（重置 effect 不碰它），下一张照片会把旧模板的比例当成默认值
        },
        layers: FrameLayer[],   // 永远画在成品照片之上；不调色、不受深度遮挡
      }
    | { kind: "split",
        aspectKey, custom: { w, h }, count: int | null,
        region: { x, y, w, h },  // Fn，轴对齐的角点式归一化框，没有角度；默认整张成品照片 {0, 0, 1, 1}（拍板第 14b 项；预设面板比例时取最大居中区域，11.2 第 5 项）
      },                         // 今天的 split.basis（预览像素，N5）删除

  encode: { format: null | "jpeg" | "png" | "webp", quality: 1..100 /* 默认 92 */ },
}
```

顶层不再有并列的 `canvas` 和 `split`：输出是一个和类型，边框与拆图互斥由形状保证，`validateDoc` 不需要额外规则，`splitBlockedReason` 也就没有存在的理由。原来叫 `output` 的编码参数改名 `encode`，把 `output` 留给阶段。`canvas.scrim` 去掉：v1 的非空 scrim 迁移成边框图层的第 0 层 overlay（3.4）。

不变量（`validateDoc`）：
- `crop.w > 0`、`crop.h > 0`；`overflow` 为 false 时 `cropFits(geometry, S2)` 成立（S2 的形状由 `source.s1Aspect` 与 `orient` 推出，在任意等比尺度下判断）。
- 两组图层的 `id` 各自唯一。照片锚的 u、v 只要求有限；拖出照片的部分在成品照片的边上被裁掉，照片图层进不了留白（11.2 第 4 项）。
- `adjustments`、`masks` 的 `id` 各自唯一；每项都有整数 `v ≥ 1`。
- 每个 `MaskRef`（图层的 `occlusion`、调整的 `mask`，3.6）指向 `masks` 里存在的一项；指向深度蒙版时必须有 `z ∈ [0, 1]`（0 合法），指向别的蒙版时没有 `z`。没有被引用的蒙版可以存在，不进 finishedKey。
- 文档里没有屏幕像素、预览像素或任何来自视口的值；同一份文档在 2200 px 预览、45 MP 原图、同取景的另一份 RAW 渲染件上排版完全相同。

### 3.2 图层

```js
LayerCommon = {
  id: string,
  type: "text" | "sticker" | "overlay",
  rotation: number,                // 度，顺时针，所在帧里的倾斜；不继承 D4 和拉直角，字形永远正立、不镜像（拍板第 3、4 项）
  opacity: 0..100,
}

PhotoLayer = LayerCommon & {
  anchor: { space: "photo", u, v },   // S1n 的点。位置跟随 orient、crop 和 angle（拍板第 3、4 项）。单位长度 L = W1
  occlusion: null | MaskRef,          // 被蒙版遮挡（MaskRef 见 3.6）；今天只引用深度蒙版，z 就是今天的 zPosition（滑杆 0 到 100%，0 合法）；
                                      // null = 总在前。滑杆拉到 100% 时写 null，同今天 zPosition >= 1 不遮挡
}                                     // overlay 没有 anchor：铺满 S3

FrameLayer = LayerCommon & {
  anchor: { h: Pin, v: Pin },         // 钉在 S4 的边上。单位长度 L = min(W3, H3)，即成品照片的短边
  preset: null | {                    // 模板生成的层；用户自己加的（照片信息、文字、我的 logo、相机 logo、从访达拖进来的 logo）为 null
    id, version,                      // 内置模板 id 与版本
    element: number,                  // 模板元素序号：重新排版时靠它对上用户改过的层（拍板第 17 项）
    overrides: string[],              // 用户改过的字段名（文字内容、样式）；自动配色 adaptFrameColors 改的不算
  },                                  // 用户拖动、缩放、旋转过一个模板层后 preset 置 null，它变成普通边框图层，不再随模板移动
}                                     // overlay 没有 anchor：铺满 S4 里成品照片的矩形

Pin = { edge: "left" | "center" | "right" /* h */ | "top" | "center" | "bottom" /* v */, d: number }
     // 与 frameUserTemplates 的 pinAxis/placeAxis 完全相同：从输出边到图层外接框边的距离，单位 min(W3, H3)

// 尺寸字段一律是「单位长度为 1920 时的像素」：目标像素 = 值 × L × k / 1920（照片图层 k 是成品照片的渲染缩放，边框图层 k 是 outScale）；
// 贴纸 scale = 显示宽度 / L

TextLayer = (PhotoLayer | FrameLayer) & {
  type: "text",
  text: string, tokenSource?: TokenSource,   // tokenSource：照片信息（EXIF）字段，内容随照片解析
  // 无单位样式字段照旧：fontFamily, fontWeight, bold, italic, underline, strikethrough, tracking (em),
  // lineHeight (倍), textCase, align, fill*, gradient*, strokeEnabled, strokeColor, bgMode, bgColor,
  // bgOpacity, bgPad* (字号的百分比), shadow, shadowColor, shadowOpacity, glow, glowColor, glowOpacity, glowIntensity
  fontSize, strokeWidth, shadowX, shadowY, shadowBlur, glowBlur,   // L/1920 单位
}

StickerLayer = (PhotoLayer | FrameLayer) & {
  type: "sticker",
  image: { kind: "library", id } | { kind: "asset", sha1 } | { kind: "file", path }
       | { kind: "brand-logo", logoRef } | { kind: "personal-logo", key },
       // 文档和历史里不再出现 data: URL：手写贴纸在会话内放内存 blob 仓库（按 sha1，PR6 的 doc/blobStore.js），保存时写入 edit-assets（第 7 节）
  naturalWidth, naturalHeight,     // 只是提示；渲染时以解码出来的图片尺寸为准（含烘焙进去的描边留白）。
                                   // 贴纸库旧条目、旧图层、v1 模板存的都是加描边前的尺寸，不回填（F19）
  scale,                           // 照片图层：显示宽度 / L
  height,                          // 边框图层：显示高度 / L（= 模板 v1 的 heightS）。logoRef 在不同相机上解析成不同宽高比的图，
                                   // 按高度存才能和今天的模板一样，换相机后 logo 高度不变
  shadowX, shadowY, shadowBlur, glowBlur,   // L/1920 单位
  outlineWidth, outlineColor, outlineOpacity,   // outlineWidth 是贴纸自然像素（同今天）
}

OverlayLayer = (PhotoLayer | FrameLayer) & {
  type: "overlay",                 // 铺满所在阶段的照片矩形：照片阶段是 S3，边框阶段是 S4 里成品照片的矩形
  mode, color, opacity, gradient, edge, coverage,   // 同今天
}

export const LAYER_SIZE_FIELDS = {
  text: ["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"],
  sticker: ["shadowX", "shadowY", "shadowBlur", "glowBlur"],   // 外加 scale（宽度比例）或 height
};   // 唯一一份。投影、迁移、模板、drawLayers 都用它（F13）
```

两阶段之后不再需要的东西：`role` 和 `fromPreset`（图层在哪个列表里就是哪种），`isFrameLayer`、`mergeOwnLayers`、`TextCanvas` 的 `isLocked`、切工具时的选择过滤和文字工具里「边框有几项」的提示，内容锚，「`zPosition` 只在 contentRect 内生效」，「照片锚可以拖进留白」。

单位选择的理由：
- 照片图层用 `L = W1`：今天存储基准是 `W2/1920`（`imageMath.js` 的 `STORAGE_BASIS` 与 `saveImage.mapLayer` 的 `k`），q 为偶数时 W2 = W1，所以绝大多数照片的存储数值完全不变；S1 宽度不随 D4 变，奇数次转向不再让字号跳 W/H 倍（F9）。
- 文字面板记住的上次样式（`TextPanel.jsx` 的 `TEXT_STYLE_PREF`，字段表是 `textState.js` 的 `TEXT_STYLE_KEYS`，含字号、描边、阴影、glowBlur）今天是从 `displayLayers` 写的，有留白时单位是输出宽度，和存储基准并不一致。PR7 把面板的编辑单位定为锚点单位 L/1920，读写偏好时换算，并换一个新的偏好键（旧键读一次、换算、丢弃）。
- 边框图层用 `L = min(W3, H3)`，即成品照片的短边：与用户模板 v1 一致（`templateFromLayers` 存的 `sizeS` 是「短边的比例」，`pin.d` 也是短边单位，已核对 `frameUserTemplates.js`）。换算是 `sizeS = 值 / 1920`，边框贴纸的 `height` 就是 `heightS`，没有近似。转向只发生在照片阶段，转完再进边框阶段时整个边框按新的短边重新排版，所以留白里的字不会在转向后溢出到照片上（F9 修正第 3 点从构造上消失）。
- 内置模板的尺寸单位（`render/frameRender.js` 的 `geometry()` 算出的 wref，`templateLayoutUnit` 是它除以短边）：没有机模的内置模板（横条、边框、模糊与取色背景、overlay 这几类）是 `layoutRef = 1.5 × 短边` 乘 `adjust.margin`，编辑器里 `adjust` 固定，所以就是短边的固定倍数；只有带机模的内置模板随机模相机变，取 `max(1.5 × 短边, 相机图的 layoutRef)`（已核对 `layoutRef`、`geometry()`）。即便如此，内置模板换比例、换机模、换相机以及每次进入边框阶段仍要重新排版（7.7），不能只在套用时产出一次画布锚：比例补边和量出来的文字排版都依赖 F 的形状，机模模板还依赖相机。

会话内的存法：边框阶段里，边框图层按成品照片 F 的比例存（位置是 F 宽高的比例，留白里的层在 [0,1] 外；尺寸单位 F.w/1920）。F 在一次阶段内不变，所以这样存最省事；PR1c 起只在离开阶段和写 recipe 时用 `templateFromLayers` 的算法折成钉边，再进入时用 `layersFromTemplate` 放回。这样不用每次渲染都量一遍文字（原设计在 PR6、PR7 担心的问题）。

### 3.3 投影规则（`doc/projectLayers.js`）

```js
projectPhotoLayer(layer, frames, measure) => ResolvedLayer      // S3 px：{ x, y, fontPx, widthPx, rotation, ... }
projectFrameLayer(layer, layout, measure) => ResolvedLayer      // S4 px；layout 来自 frameLayout
unprojectLayer(resolved, frames | layout, measure) => Layer     // 拖动结束时折回锚点
anchorAtContentCentre(frames) => { space: "photo", u, v }       // = P(S3→S1n)(S3 中心)（F22）
```
- 照片锚：`p3 = M(S1n→S3)(u, v)`，用照片矩阵（含 angle）：位置随拉直角绕框心转，字形不转（拍板第 4 项）。
- 画布锚：在 (W4, H4) 上按 `placeAxis`，短边取 `min(W3, H3)·k`，外接框由 `measure` 量出（与今天 `layersFromTemplate` 相同）。
- overlay：照片图层铺满 S3，边框图层铺满 `contentRect`。
- 交给 `drawLayersOnCanvas` 时换成它的约定：位置是目标的比例，尺寸是「目标宽度 / 1920」的倍数。

### 3.4 从 v1（今天的内存状态）迁移：`docFromLegacy`

参数 `({ photoState, photoLayers, outputState, frameLayers, depth }, { imageRect, s1, measure, frameLayout })`。PR1c 之后内存里已经是照片、输出两份快照。`depth` 是 `{ feather, modelKey }`：PR6 之前羽化还在 `useSceneDepth` 里，迁移只能从那里拿；没有深度场时为 null。`modelKey` 今天只有主进程知道（`electron/ipc/depth.js` 的 `resolveDepthModelPath`，已核对），PR2 起随深度结果返回（4.3）。

- `photo.geometry.orient = d4FromLegacy(state)`；`angle = state.freeAngle`；`crop` = `getNormalizedCrop(state, imageRect)` 的中心与宽高（null 视为整幅）；`aspect = state.aspectKey`；`warp = null`，`photo.process = 1`（今天的渲染就是 process 1）。
- 照片锚：v1 的 x、y 是 S2 全幅比例。按今天的渲染规则算出它在 S3 里的位置 `p3 = (x·W2 − c.x + W3/2, y·H2 − c.y + H3/2)`（`saveImage.mapLayer` 只做平移），再 `(u, v) = P(S3→S1n)(p3)`。`P` 与 `projectPhotoLayer` 用同一个含 angle 的矩阵，所以迁移那一刻屏幕和导出上的位置都不变（如果迁移只做 D4 的逆、不做 R(−angle)，带拉直角的照片上的图层会在迁移那一刻挪位，往返测试也抓不到）。
- 照片图层尺寸：`v2 = v1 × W2 / W1`（q 为偶数时恒等）；贴纸 `scale_v2 = scale_v1 × W2 / W1`。
- 边框图层（PR1c 起按 F 的比例存，见 3.2「会话内的存法」）：经 `pinAxis` 求钉边；尺寸 `v2 = v1 × F.w / min(F.w, F.h)`；贴纸 `height = scale_v1 × F.w × naturalHeight / naturalWidth / min(F.w, F.h)`（宽高比取解码尺寸）。PR1c 之前的 `fromPreset` 层（S2 全幅比例）只在内存里存在过，PR1c 起模板直接产出 F 的比例，不需要换算。
- `zPosition < 1` 变成 `occlusion: { mask: "depth", invert: false, z: zPosition }`（`zPosition = 0` 照样迁，今天两个深度滑杆的下限都是 0，`buildDepthAlphaMask` 把 z 夹在 [0, 1]，已核对），`>= 1` 或 null 变成 `occlusion: null`；`canvas.scrim`（按读代码报告，界面里已经没有入口，只有 MCP `edit_asset` 会传）变成边框图层的第 0 层 overlay；`data:` 贴纸进内存 blob 仓库。
- 拆图状态不迁移：v1 只在内存里，重新取默认区域。
- 深度蒙版：任一图层 `zPosition < 1` 或 `depth` 不为 null 时建 `{ id: "depth", kind: "depth", v: 1, feather, model }`：`feather` 取 `depth.feather`，没有时取今天 `useSceneDepth` 的默认值 0.08；`model` 取 `depth.modelKey` 对应的 `{ key, name }`，没有时为 null。都没有时 `masks = []`。这样迁出来的 `occlusion` 不会悬空。
- 今天的 `state.lut`（`{ id, name, strength }`，没有 hash，已核对 `state/editorStateModel.js` 的 `BASE_STATE`）变成 `adjustments[0] = { id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength, lut: { id, name, hash: null, input: "display" } }`，`hash` 在保存写 recipe 时补（7.4）；没有 LUT 时 `adjustments = []`。迁移出来的 id 固定（`"lut"`、`"depth"`），同一份 v1 状态每次迁出同一份文档；id 本来也不进任何缓存键（4.1）。
- MCP 简写（`renderBridge.handleEdit` 今天的参数：位置是 S2 比例、字号 `size × 1920` 以转过的全幅宽为基准、翻转按 S1 顺序）走 `docFromAgentRecipe`，换算精确（拍板第 13 项保留简写）：
  - 几何和图层进 `photo`，`canvas.pad/bg` 进一份没有模板的边框文档。
  - 给了留白时，按几何算出中心落在内容矩形外的图层，转成边框图层（`pinAxis` 求钉边，尺寸 `× W2 / min(W3, H3)`），其余是照片图层（尺寸 `× W2 / W1`）。这样 e2e `28-mcp-render` 那条放在下留白里的说明文字照旧出现（11.2 第 4 项）。
  - `scrim` 转成边框图层的第 0 层 overlay（压在照片文字上，11.2 第 3 项）。
  - 几何有两处今天的行为文档模型不允许，迁移时显式保留（拍板第 16 项）：不给裁剪只给 `free_angle` 时，今天输出与照片同尺寸、四角是空的：框默认是整张照片，从转过的外接框里切出来，旋转填的是透明，JPEG 编码丢掉 alpha 后成了黑角，只有 PNG 才透明（`edit_asset` 不给 `format: "png"` 就写 `.jpg`；`src/agent/renderBridge.js` 与 `electron/ipc/saveFile.js` 的自由角分支，读代码，黑角没实际跑过），而文档默认裁剪是 `{0.5, 0.5, 1, 1}` 且必须通过 `cropFits`；Agent 给的裁剪可以超出转过的照片（F17 修正）。做法：Agent 来的文档带 `geometry.overflow: true`，跳过 `constrainCrop` 与 `cropFits`，超出部分透明；编辑器里打开这样的 recipe 时先 `constrainCrop` 再编辑，并提示。

### 3.5 示例

```json
{
  "schema": "afterframe.edit", "version": 2,
  "source": {
    "assetId": "a1", "path": "/Photos/IMG_42.JPG", "rendition": "original",
    "fingerprint": { "size": 8123456, "mtimeMs": 1764547200000 },
    "s1Aspect": 0.6667, "orientation": 6
  },
  "photo": {
    "process": 1,
    "geometry": {
      "orient": { "q": 1, "flop": false }, "angle": -2.5,
      "crop": { "cx": 0.52, "cy": 0.48, "w": 0.8, "h": 0.6 },
      "aspect": "free", "customAspect": null, "overflow": false, "warp": null
    },
    "adjustments": [
      { "id": "lut", "kind": "lut", "v": 1, "enabled": true, "mask": null, "strength": 0.7,
        "lut": { "id": "k2383", "name": "Kodak 2383", "hash": null, "input": "display" } }
    ],
    "masks": [
      { "id": "depth", "kind": "depth", "v": 1, "feather": 0.08,
        "model": { "key": "bundled:DepthAnythingV2SmallF16:1", "name": "DepthAnythingV2SmallF16" } }
    ],
    "layers": [
      { "id": "t1", "type": "text",
        "anchor": { "space": "photo", "u": 0.31, "v": 0.62 },
        "rotation": 0, "opacity": 100, "occlusion": { "mask": "depth", "invert": false, "z": 0.4 },
        "text": "Hello", "fontSize": 96, "strokeWidth": 0, "shadowX": 0, "shadowY": 4, "shadowBlur": 8, "glowBlur": 24 }
    ]
  },
  "output": {
    "kind": "frame",
    "canvas": {
      "pad": { "top": 0.05, "right": 0.05, "bottom": 0.2, "left": 0.05 },
      "aspect": null, "bg": { "mode": "solid", "color": "#ffffff" }, "photo": null, "mockup": null,
      "preset": { "id": "classic-white", "version": 1, "defaults": { "pad": { "top": 0.05, "right": 0.05, "bottom": 0.2, "left": 0.05 } } }
    },
    "layers": [
      { "id": "f1", "type": "text",
        "preset": { "id": "classic-white", "version": 1, "element": 0, "overrides": [] },
        "anchor": { "h": { "edge": "center", "d": 0 }, "v": { "edge": "bottom", "d": 0.06 } },
        "rotation": 0, "opacity": 100,
        "text": "", "tokenSource": { "exif": { "fields": ["camera_model"], "labeled": false } }, "fontSize": 67.2 }
    ]
  },
  "encode": { "format": null, "quality": 92 }
}
```

### 3.6 调整、蒙版与色彩管线（2026-12-01 补充，11.4）

目的：以后加曝光、白平衡、曲线、HSL、暗角、颗粒、局部调整时，只加新的 `kind` 和执行器里的实现，不改文档结构、不升文档版本（每个 kind 自带参数版本 `v`，参数变了只升它）。今天只实现 LUT 和深度蒙版；其余 kind 只在 schema 里登记，编辑器没有入口，写入路径拒绝它们。当前应用不认识的 kind、更新的 `v` 或 `process`，以及这台机器做不了的调整和蒙版，都按第 3 节「版本」的只读规则处理。

几何类的扩展只预留了一项：`geometry.warp` 留给透视校正（射影变换，Canvas 2D 的 `setTransform` 画不出来，要 GPU 执行器或网格变形），今天永远是 null，以后是 `{ kind, v, ... }`，同样按只读规则处理；`shared/editGeometry.mjs` 的矩阵和投影函数从一开始就是 3×3 齐次的（2.3）。镜头畸变校正（网格、径向）没有预留，加的时候要升文档版本（11.4）。

```js
Adjustment = {
  id: string,                         // 只是引用名，不进任何缓存键（4.1）
  kind: "lut"                         // 今天唯一实现的
      | "white-balance" | "exposure" | "tone" | "curve" | "hsl"
      | "vignette" | "grain" | "sharpen",   // 登记，未实现
  v: number,                          // 这个 kind 的参数版本，从 1 起；改参数时升（第 3 节「版本」）
  enabled: boolean,
  mask: null | MaskRef,               // 局部调整；null = 整张
  strength: 0..1,                     // 在所在槽的编码里与输入混合（见槽位表后的公式）；今天 LUT 的强度
  ...params,                          // 各 kind 自己的参数；lut 是 { lut: { id, name, hash, input: "display" } }
}
// lut.input：LUT 的输入编码，今天只有 "display"（显示参考的 sRGB 编码值，第 5 槽）。Log 类 LUT 今天只打标签
// （shared/lutLogGuess.mjs），套法与外观类相同。docs/lut-plan.md 的 P2（RAW 按 Log 素材处理）以后可能加别的取值；
// 那种 LUT 吃场景参考的 Log 编码，自己就是显示变换，它和第 3、4 槽谁先谁后到 P2 再定

MaskRef = { mask: string, invert: boolean, z?: number }
// 图层的 occlusion 和调整的 mask 共用这一种。mask 是 masks 里的 id；指向深度蒙版时必须有 z ∈ [0, 1]
// （深度阈值，0 合法），指向别的蒙版时没有 z

Mask = {
  id: string,                         // 同 Adjustment.id，不进缓存键
  kind: "depth"                       // 今天唯一实现的：深度场（派生栅格，4.3）
      | "subject"                     // 主体蒙版：Vision 前景实例，派生栅格
      | "linear" | "radial"           // 参数蒙版：几何定义在 S1n，跟随转向、镜像、拉直，和照片锚一样
      | "brush",                      // 画笔：笔画存在 S1n，像素化的结果放 edit-assets
  v: number,                          // 同 Adjustment.v
  ...params,                          // 各 kind 的参数，羽化也在这里，单位各自写明：
  // depth：{ feather /* 深度值上的过渡宽度，0..0.5；就是今天面板上的「柔和」，滑杆 0 到 30% */,
  //          model /* 调 z 时用的模型，仅供参考；深度场按当前设置的模型计算（4.1 的 modelKey） */ }
  // subject：{ seed /* S1n 里的一个点 */ } 或 { box /* S1n 里的实例框 */ }：用来重新找回那个实例。不存 Vision 的
  //          实例序号，序号不是稳定的标识，重跑或系统更新后可能指向另一个主体
  // linear、radial：{ 几何（S1n）, feather /* 单位 W1/1920，同照片锚 */ }
  // brush：{ strokes /* S1n */, feather /* W1/1920 */, asset }
}
```

蒙版组合（交、并、减）留作以后的一种 Mask kind（例如 `combine`，参数是几项 `{ mask, op, invert }`），只预留名字，不登记、不实现；组合的结果仍是一个蒙版，`MaskRef` 的形状不用变。

蒙版和图层、调整的关系：
- 蒙版只回答「照片上哪里」，自己不画任何东西；图层的 `occlusion` 和调整的 `mask` 都是 `MaskRef`，按 id 引用它。今天的深度遮挡就是「图层引用深度蒙版，阈值 z」。
- 派生类蒙版（depth、subject）按 4.1 的键计算一次，带 `placement` 放进 S1，和 4.3 设计里深度场的放法相同（PR2 起；今天的深度场是直接拉伸到照片上的，不跟编辑的变换，见第 1 节第 3 条）；参数类、画笔类蒙版存在 S1n，经同一个照片矩阵投影。所以几何变化时所有蒙版自动对上，没有哪种蒙版需要自己的换算。
- 派生蒙版在这台机器上算不出来（能力关闭）时，引用它的文档按第 3 节「版本」只读打开并提示：引用它的调整不能按整张做，也不能跳过，两样都会得出错的图。
- 主体蒙版：用 `native/extract-sticker.swift` 抠贴纸的同一个 Vision 请求（`VNGenerateForegroundInstanceMaskRequest`，已核对），但单独在正立的整张 S1 渲染件上算（和深度一样，键为 renditionKey 加工具版本），带 `placement` 进派生数据仓库（4.2）。贴纸抠图仍按 4.4 用当前几何渲染的选区作输入：那张图只覆盖选区，坐标随几何变，当不了 S1 上的蒙版。两者共用请求，不共用结果。

管线槽位（槽的顺序固定，每个槽里 kind 的顺序也固定）：

| 槽 | kind（槽内按这个顺序） | 在哪种编码里算 | 和几何的关系 |
|---|---|---|---|
| 1 输入 | 解码，转进工作空间 | | S1 |
| 2 白平衡、曝光 | `white-balance`、`exposure` | 线性光 | 逐像素，与几何可交换。对 RAW，这里作用在显示参考的渲染件上，是近似；做成解码参数会改变渲染件，到时要把解码参数从 renditionKey 里分出来（免得调白平衡就重算深度），单独决定 |
| 3 色调 | `tone`、`curve` | 感知编码（sRGB 传递函数） | 逐像素 |
| 4 颜色 | `hsl` | 感知编码 | 逐像素 |
| 5 风格 | `lut` | 显示参考的 sRGB 编码值（和今天的做法一致，已核对；外观类 Rec709 LUT 按这个设计，用户的 LUT 是否都按这个设计没有核对；Log 类 LUT 今天只打标签，套法相同，见上面的 `lut.input`） | 逐像素 |
| 6 效果 | `vignette`、`grain`、`sharpen` | 暗角在线性光，颗粒、锐化在感知编码 | 在几何之后按 S3 算。暗角的中心和半径用 S3 的归一化坐标（跟着裁剪走）；颗粒、锐化的尺寸用照片锚的单位，W1 的 1/1920（跟着源分辨率走），颗粒按 S1 坐标取随机种子（瓦片之间不出接缝，图案不随裁剪、瓦片划分变）。预览按比例近似，只在 1:1 时与导出逐像素可比，一致性测试对第 6 槽单独定容差（5.4） |

- 槽内顺序：每个 kind 在所在槽里有固定位置（表里 kind 一列的顺序，例如第 3 槽先 `tone` 后 `curve`）；数组顺序只在同一 kind 的多项之间起作用（例如两个 LUT）。同一组调整不论存成什么顺序，结果都一样。
- 局部调整不另占一个槽：带 `mask` 的调整在它 kind 所在的槽里执行，`out = in + strength · m · (adj(in) − in)`，m 是投影到当前目标的蒙版（含 `invert` 和蒙版自己的羽化），整张的调整 m = 1；同一槽内先做整张的，再做局部的。
- 第 2 到 5 槽只放逐像素的 kind；邻域运算（锐化、清晰度、去雾、降噪）一律在几何之后（第 6 槽），按瓦片执行时带重叠边。
- 今天唯一的调整 LUT 在第 5 槽，前后都没有别的；导出仍是几何之后调色、再画图层（同今天 `saveImage`），canvas2d 的第 1 槽在 8 位 sRGB 下是恒等，LUT 仍由 `gradeCanvas` 计算，所以今天的导出不变。
- 逐像素的槽（2 到 5）在预览里可以先在 S1 预览图上算、再做几何（今天 LUT 预览就是这样），导出时在几何之后算；第 6 槽永远在几何之后。LUT 的强度在第 5 槽里混合，在第 6 槽之前（4.5）。
- 工作空间：Canvas 2D 执行器是 8 位 sRGB（编辑器代码里没有任何画布设 `colorSpace`，已核对），只支持第 5 槽的 LUT。GPU 执行器（5.5）的工作缓冲是 16 位浮点、线性广色域，但每个槽按表里「在哪种编码里算」进出：第 3、4 槽转到感知编码算完再转回；第 5 槽先把值截到 sRGB 色域和 [0, 1]（同今天 `prepareLut` 把输入夹进 LUT 的定义域），编码成 sRGB 再查表，查表用四面体插值，强度在 sRGB 编码值里混合（同 `features/lut/renderer/lut/lutKernel.js`）；图层在输出编码（sRGB 编码值）里合成，与 Canvas 2D 一致。
- 输入同样限制精度，16 位和广色域要连输入一起改：RAW 的编辑渲染件今天是 sips 出的 8 位 JPEG（`services/sidecar/src/media_workspace/preview_service.py` 用 `sips -s format jpeg -s formatOptions 95`，`electron/rawEditSource.js` 缓存的也是 `.jpg`，已核对），内嵌预览也是 JPEG；HEIC、P3 JPEG 要按广色域解码。改输入之前，GPU 执行器只减少多次叠加的取整，找不回高光和层次。广色域（P3）照片今天进画布时会被压到 sRGB（推断，未实测），记为已知限制。
- 渲染语义版本 `photo.process`：1 是今天的渲染（Canvas 2D、8 位 sRGB 语义），缺省为 1。GPU 执行器要在测得的误差上限内复现 process 1（5.5 的一致性测试），做不到时 process 1 的文档留在 canvas2d；新的语义记为 process 2，只在用户选了时才用（同 Lightroom 的 Process Version）。这样 GPU 执行器上线后，旧 recipe 再次编辑、粘贴出来的像素不会悄悄变。

## 4. 派生数据

原则：派生栅格是一个键的纯函数，键里永远没有视图状态；它定义在自己的像素空间里，由冻结的 `placement` 放进 S1，使用时以 `M(S1→目标) · placement` 投影。PR1b 起没有烘焙，「完成」不改变源，所以缓存在任何时候都不需要因为「应用」重置。

### 4.1 键

```
renditionKey = sha1(realpath(渲染件文件) | size | floor(mtimeMs) | orientation)      // 解码像素的来源
               // 转码件（HEIC 经 media:// 的 sips 转码，缓存会被淘汰、重生成时 mtime 会变）不用缓存文件的身份，
               // 用原件的 realpath | size | mtime 加 TRANSCODER_VERSION；RAW 的渲染件同理用 RAW 身份加渲染类型与渲染器版本
               // 由 PR1 的 workspace:rendition-info 统一计算，渲染端不自己拼
modelKey     = 内置模型："bundled:<文件名>:<DEPTH_MODEL_VERSION>"
               自选模型：sha1(realpath(模型包) | 包内每个文件的 (相对路径, size, floor(mtimeMs)))      // F29
depthKey     = sha1(DEPTH_PIPELINE_VERSION = 2 | renditionKey | modelKey)
geometryKey  = stableHash(doc.photo.geometry)
adjustKey    = stableHash(启用的 adjustments 去掉 id 和 lut.name，LUT 带文件 hash)   // 今天等价于原来的 gradeKey（LUT 的 id、hash、强度）；
               // 局部调整的 mask 换成被引用蒙版的派生键与参数
preLutKey    = 同 adjustKey，只取第 5 槽之前的启用调整（今天为空）
photoLayersKey = stableHash(doc.photo.layers 去掉 id)
contentKey   = sha1(process | renditionKey | geometryKey | adjustKey | scaleTier)   // 调好色、转好角、不带图层：背景与配色的取样源（plain）
contentKey0  = sha1(process | renditionKey | geometryKey | preLutKey | scaleTier)   // LUT 之前（今天等于未调色）：LUT 缩略图底图
finishedKey  = sha1(contentKey | photoLayersKey | 被引用的蒙版：各自的派生键（depthKey 等）与参数（feather、z）)   // 成品照片 F
outputKey    = stableHash(doc.output)
```
键里不带任何 `id`：调整、蒙版、图层的 id 只是引用名，粘贴后 id 不同、改 LUT 的显示名都不该让缓存失效；引用处换成被引用蒙版的派生键和参数。

内置模型不用 mtime：应用每次更新安装都会改 mtime，用了会让所有深度缓存随版本失效；只有换模型时才升 `DEPTH_MODEL_VERSION`。今天的键只取 `path.basename(modelPath)`（已核对 `electron/ipc/depth.js`），所以同名的两个自选模型、与内置同名的自选模型、原地替换的模型都会撞键。

成品照片只在照片图层用到的字体加载完、贴纸图片解码完、需要的深度场就绪之后才渲染并入缓存（照今天 `handleTextApply` 先 `loadLayerFonts` 再查陈旧结果的做法），所以键里不带字体状态。

### 4.2 派生数据仓库：`derived/derivedStore.js`

```js
createDerivedStore({ maxEntries, maxBytes }) => {
  get(key) => { status: "missing" | "pending" | "ready" | "error", value, error },
  ensure(key, compute /* () => Promise<value> */) => Promise<value>,   // 按键去重；结果只存进自己的键
  subscribe(listener) => unsubscribe,
  evict(predicate),
}
```
使用方只显示「当前键」下的条目。照片 A 的慢推理完成时落在 A 的键下，永远画不到照片 B 上（F24 的通用解）。缓存查找（`checkOnly`）和它之后的图片解码也走 `ensure`，补上 F24 修正里「解码那一段没有复查」的小窗口。PR1b 的 ROI 栅格和 PR1c 的成品照片预览缓存先各自带一个小 LRU，PR2 引入这个仓库后并进来。

### 4.3 深度

- 计算：主进程 `workspace:compute-depth` 收 `{ sourcePath, checkOnly, force }`，`sourcePath` 是**当前编辑用的渲染件**（JPEG、HEIC 原件；RAW 的 HD 预览或中性渲染 JPEG），返回 `{ outputPath, width, height, space: "S1", renditionKey, modelKey }`（`modelKey` 让渲染端能把模型记进深度蒙版，3.4、3.6）。缓存文件 `<userData>/depth-cache/<depthKey>.png`，元数据（空间、场尺寸、源尺寸）写进 PNG 的 tEXt 块，不另起 `.json`：今天 `electron/ipc/depth.js` 的 `pruneToBudget` 只统计和删除 `*.png`，旁边多一个文件就永远删不掉。没有元数据的旧条目视为未命中。今天 `electron/ipc/depth.js` 解析工具输出时固定取 `lines[1]`，PR2 改为找带前缀的那一行 JSON，找不到就报错，不猜。
- 放置：`placement = S(W1/fw, H1/fh)`（W1、H1 是该渲染件在当前分辨率下的 S1 尺寸）。
- alpha：`buildDepthAlphaMask` 的循环不变，在 FIELD 空间里按 (depthKey, z 取 3 位小数, feather) 算并缓存。
- 投影：`projectDepthAlpha(alpha, placement, matrix, size, clip)`（新文件 `render/depthProjection.js`）：画布先填白（clip 外 = 在前），再在 clip 里 `setTransform(matrix · placement)` 画 alpha。深度只在照片阶段存在，目标只有三种：
  - 成品照片（保存、另存版本、输出阶段的输入）：成品照片尺度的 `M(S1→S3)`；照片阶段没有留白，clip 就是整张。
  - 照片阶段预览（PR1b 起显示裁剪结果，`TextCanvas` 盖在屏幕上的 S3 矩形上）：`View(S3) · M(S1→S3)`，遮罩画布按 S3 比例、长边上限 1024，CSS `mask-size: 100% 100%`。PR13 起由执行器在计划像素里按 `plan.layers[].mask` 合成，不再用 CSS 遮罩。
  - 深度调试图（在裁剪窗口里的 CSS 旋转容器里面）：`M(S1→S2)`。
  - 缓存键：(alphaKey, 矩阵取 1e-4, 尺寸)。
  - 边框阶段没有遮罩：照片图层已经带着遮罩画进了成品照片，边框图层永远在前。
- 渲染件切换（F25，RAW 进 LUT 工具时换成中性渲染）：新的 renditionKey 先查缓存；未命中且两份 S1 宽高比相差 < 0.5%，把场挪到新键下继续用（S1n 相同）；否则清掉。
- PR1b 在 PR2 之前落地，「完成」不烘焙，深度场永远对着真实渲染件，F4、F23 在深度一侧不需要任何过渡处理。

### 4.4 贴纸检测

- 选区：`{ cx, cy, w, h }`，S2n，跟随 `geometry.angle`，与裁剪框同语义。在工作区 W 上画成屏幕上轴对齐的选框，换算时用 `M(S1→W)` 的逆（框心经绕裁剪框心的反向旋转回到 S2，尺寸除以屏幕比例）。选区可以超出裁剪框（拍板第 10 项），所以贴纸工具保留工作区视图（像裁剪工具），不用其他工具的裁剪结果视图。
- 输入：渲染端用照片计划的 photo-only 目标（`stage: "geometry"`；PR8 之前是同逻辑的 `renderPhotoRegion`）以 `crop := 选区` 渲染一张不含任何调整的栅格，长边上限 4096，`encodeCanvas` worker 编成 PNG，经 `api.stickerDetect({ pngBytes })` 送进主进程；主进程写成 scratch 目录里的 `input.png` 再跑 `extract-sticker`，不再调用 sharp 的 `metadata()`、`extract()`（F5、F26）。
- 没有选区时：输入是当前裁剪框（编辑后的内容，含转向、镜像、拉直；拍板第 10 项）。今天没有选区时是整张原件，按 NSImage 的 EXIF 正立方向（F6 已用真实工具验证）。
- 适用于 HEIC（渲染端解码的是 media:// 转码）和 RAW（渲染件）。
- 选区在 (itemKey, renditionKey, geometryKey) 变化时清掉（F27）。用 itemKey 而不只是 assetId，是因为编辑器常驻挂载，`asset_id` 为空时今天的 `useStickerTool` 会把选区带到下一张照片；重新打开同一张照片也要清。renditionKey 来自 PR1 的 `workspace:rendition-info`，所以 PR3 不依赖只在 Mac 上有的深度 IPC。
- 选区和抠图都不含任何调整（贴纸进库后会用在别的照片上）。贴纸工具是旁路工具，在输出阶段隐藏。

### 4.5 LUT

- 只调照片（P1）：预览的 LUT 叠层只盖在照片画布上；图层、边框、机模、底色不过 LUT。导出今天已经是「内容调色、再画图层」，不变。
- 预览：在 `previewSource`（S1，长边 ≤ `PREVIEW_MAX_EDGE = 2200`）上调色，按 (renditionKey@preview, preLutKey, lut.id, hash) 缓存（preLutKey 见 4.1，今天为空；有第 2 到 4 槽之后，LUT 的输入是它们的结果），强度在绘制时用透明度混合（同今天：`useLutTool` 按强度 1 调一次色，强度滑杆只改叠上去的透明度，已核对）。强度在第 5 槽里混合、在第 6 槽之前，所以透明度叠加（LUT 之前的图上叠调过色的图）只在第 6 槽的效果等叠完再做时成立。预览缓存不带 geometryKey：逐像素的槽在 S1 预览图上算，与几何无关（3.6）。D4 和角度为 0 的裁剪只是像素置换，与逐像素 LUT 可交换（F31）。紧裁剪用 ROI 栅格时给 ROI 调色。
- 导出：几何后调色（同今天 `saveImage` 的顺序），浮点混合强度。
- 剩下的差别（角度不为 0 时重采样在 LUT 的哪一侧、强度 < 1 时预览多一次 8 位取整）按 F31 的结论属于预期近似，由一致性测试的容差覆盖，不算缺陷。
- 缩略图显示裁剪后的内容（拍板第 8 项）：PR1b 先把 `useLutTool` 的 `thumbBase` 用 `cutRotatedCrop` 切到裁剪再缩到 280 px，按几何作键；PR9 起底图是 LUT 之前的内容栅格（contentKey0，今天等于未调色），逐个 LUT 调色。

### 4.6 两份取样源：plain 与成品照片

渲染一次照片阶段同时得到两张图：plain（调过色、转过角、裁好、不带图层）和成品照片 F（plain 加照片图层）。分工：

| 用途 | 取样源 |
|---|---|
| 模糊背景、取色背景（`frameBackdrop` 的 `drawBlurredCover`、`photoPalette`）、面板的 `bgPalette` | plain |
| 边框文字的自动配色：`useFramePlacement` 的 `photoLightness`、`marginLightness`、`adaptFrameColors`；`useFrameTool.generatePresetLayers` 里 overlay 与 photo-bg 两类模板的明暗采样（`drawFrameBase` 画 plain，scrim 照画）；`frameRender` 的 `sampleLuminance` | plain |
| 边框里的照片本身、机模「屏幕」布局的显示屏、「叠放」布局的照片 | F |
| 边框模板缩略图 | 画 F，从 plain 取样（4.7） |

预览和导出调用同一个函数、同一个输入（F12；今天预览采样的是未调色、未拉直的 `transformedPreview` 裁剪区，`MockupCanvas` 拉直了但不调色，「屏幕」布局下调过色的照片被隐藏）。这一节在 PR1c 就做完，不需要渲染计划：`frameRender.renderFrame` 和 `frameUserTemplates.renderUserTemplate` 加一个 `sample` 参数（缺省等于 `photo`，`src/frame-lab.js` 和 PR8 之前的 `apply_frame` 不用改），`FrameBackgroundCanvas`、`MockupCanvas` 删掉，边框阶段的底图由 `composeFrame` 画在一张画布上。

`frameRender` 里 `adjust` 的文字、留白旋钮在编辑器里没有对应物，PR8 由 `applyTemplate` 从 plain 算出颜色后写进图层。

取色只需要很小的副本（今天 `photoPalette` 直接把源矩形画进 28×28 的画布采样，`PALETTE_SAMPLE = 28`，已核对 `render/frameBackdrop.js`）。模糊背景不能随便缩：`drawBlurredCover` 的工作副本是输出宽的 `min(1, 10/radius)` 倍（radius = blur% × 0.08 × 短边），blur 10%、短边 4000 px 时约为输出宽的 31%，所以模糊的源至少要这么大，或者直接从全分辨率 plain 取，导出像素才和今天一样。全分辨率保存时不同时留两张整幅栅格的做法见 5.1。

### 4.7 缩略图

- 边框模板缩略图：PR1c 起是 `renderFrame` / `renderUserTemplate` 画在小尺寸的 F 上、从小尺寸的 plain 取样，键 (finishedKey, tpl.id, 模板版本, exifKey)。缩略图就是套用该模板的结果，裁剪、拉直、LUT、照片图层都与导出一致。今天的缩略图从未调色、未拉直的整幅预览切裁剪，并且因为边框开着时裁剪还能变，带 `cropKey` 量化和 200 ms 防抖；输出阶段里 F 不变，这些都删掉。PR8 起是输出计划的 thumbnail 目标。
- 目录里输出文件的预览：由 sidecar 在注册时生成。覆盖同一路径时若输出指纹变了，强制重新生成（N7）。

### 4.8 一览

| 派生数据 | 计算空间 | 放置与投影 | 缓存键 | 失效 |
|---|---|---|---|---|
| 预览源与全分辨率源 | S1 | `M(S1→目标) · S(1/s)` | renditionKey | 换照片、换渲染件 |
| ROI 栅格（PR1b） | S1 子矩形（内容四边形的 S1 外接框，外扩 5%，量化到 64 px；缩放档按 √2） | 平移加缩放到 S1 | renditionKey、量化框、档位 | 同上；内存预算 LRU（建议 256 MB） |
| plain（内容栅格） | S3（几何后调色，无图层） | 直接画进照片矩形 | contentKey | 几何、调色、渲染件 |
| 成品照片 F | S3 | 同上 | finishedKey | plain 变化、照片图层、被引用的蒙版（深度场、羽化） |
| 深度场 | 渲染件的 S1（正立输入，scaleFill 到模型尺寸） | `S(W1/fw, H1/fh)`，再乘 `M(S1→目标)` | depthKey | 渲染件、模型、管线版本 |
| 深度 alpha | FIELD | 同深度场 | depthKey、z、feather | z、羽化 |
| 投影后的遮罩 | 照片阶段的目标像素 | `projectDepthAlpha` | alphaKey、矩阵、尺寸 | 几何、视图尺寸 |
| 贴纸检测输入 | 选区的 S3（不含任何调整） | 自己的像素 | 不缓存 | 无 |
| LUT 缩略图 | contentKey0 的 280 px 底图（LUT 之前） | 无 | contentKey0、lut.id、hash | 几何、第 5 槽之前的调整、渲染件、LUT 文件 |
| 背景取样、配色 | plain | 无 | contentKey | 几何、调色 |
| 边框模板缩略图 | 小尺寸 F 与 plain | 无 | finishedKey、tpl.id、版本、exifKey | 成品照片变化 |
| 目录预览 | sidecar | 无 | asset_id | 输出指纹变化 |

### 4.9 事件与失效

| 事件 | 变化的键 | 结果 |
|---|---|---|
| 文件被替换或 EXIF 被改写 | renditionKey | 全部派生未命中；文档照样能用（归一化），`source.fingerprint` 提示变化 |
| RAW 渲染件切换 | renditionKey | 内容类、成品照片重算；深度按 4.3 的规则查找、挪用或清掉 |
| 转向、镜像、拉直、裁剪 | geometryKey | 内容类、成品照片与投影重算；深度场本身不动；贴纸选区清掉 |
| 调 LUT 或其他调整 | adjustKey | 调色类、成品照片重算；改的是第 5 槽之前的调整时，LUT 缩略图和 LUT 预览也重算（preLutKey） |
| 改照片图层 | photoLayersKey | 只重算成品照片（输出阶段里改不了，所以只在下一次进入时发生） |
| 进入输出阶段 | 无（查 finishedKey） | 未命中就渲染成品照片预览栅格；边框按 7.3 重新排版，模板缩略图按新 F 重算 |
| 换模型 | modelKey | 深度重算 |
| 升级原生工具 | DEPTH_PIPELINE_VERSION | 深度每张照片重算一次 |
| 羽化、遮挡阈值 z | alpha 键 | 重算遮罩和成品照片（只看被引用的蒙版；没有被引用的蒙版不影响任何键） |
| 改边框、拆图设置 | outputKey | 只重算输出；成品照片不动 |
| 视口变化 | 无 | 只重算视图矩阵 |

## 5. 两遍渲染

### 5.1 计划与执行器

```js
// render/renderPlan.js：纯函数，无 DOM；文字测量由 env 注入
planPhoto(photo, frames, target, env) => PhotoPlan
target =
  | { kind: "finished", scale }                // 成品照片：输出阶段的输入、拆图、保存
  | { kind: "view", scale }                    // 照片阶段预览底图（裁剪结果）
  | { kind: "photo-only", region?: Box, stage: "geometry" | "before-lut" | "graded", maxEdge? }
                                               // 贴纸输入用 "geometry"（不含任何调整）；LUT 缩略图底图用 "before-lut"（第 5 槽之前）
PhotoPlan = {
  size: { w, h },                              // rasterize 给的整数
  process: 1,                                  // doc.photo.process（3.6），选执行器时用
  photo: { tier: "preview" | "full" | "roi", matrix /* S1 px → 计划 px */, clip: IntRect, exactBlit,
           sharp /* rasterize 给的 sharp 整数（2.4）；只有几何时 sharp 适配器从这里推出参数 */ },
  adjust: [{ slot, kind, params, strength, mask: ResolvedMask | null, at: "source" | "after-geometry" }],
           // 按 3.6 的槽位和槽内的 kind 顺序排好，同一槽内整张的在前、局部的在后；
           // 建计划不看执行器，执行器按 5.5 的规则每份文档选一次
  layers: [{ resolved /* 计划 px */, box /* 四边形，用于命中测试 */, mask: ResolvedMask | null }],   // 图层的 occlusion
  keys: { contentKey, finishedKey },
}
ResolvedMask = { ref: MaskRef, key /* 被引用蒙版的派生键或参数哈希 */, params /* feather 等 */,
                 matrix /* 蒙版栅格 px → 计划 px（派生类是 FIELD px，乘了 placement） */, clip }

planOutput(finishedSize, output, target, env) => OutputPlan
target = { kind: "export" } | { kind: "view", scale } | { kind: "thumbnail", maxEdge } | { kind: "split", panel?: int }
OutputPlan =
  | { kind: "frame", size, background: { bg, contentRect, userPadPx, outShort } | null,
      mockup: { spec, asset, contentRect, outScale } | null,
      photoStyle: { radiusPx, shadowPx } | null,   // 来自 min(W3, H3)·k（F15）
      photoRect, layers: [{ resolved, box }],      // 没有 mask
      encode }
  | { kind: "split", region: IntRect /* F 全分辨率像素 */, panels: [{ x, w }] /* panelBoundaries */, encode }

// render/finishedPhoto.js：PR1c 从 saveImage 的无留白分支和图层循环抽出，PR8 改为执行 PhotoPlan
renderPhoto(photo, scale, res) => { finished, plain }   // 预览档按 finishedKey 缓存；全分辨率只在保存、拆图导出时渲染，不缓存
// render/composeFrame.js：PR1c 从 saveImage 的留白分支抽出
composeFrame(ctx, finished, plain, frameDoc, layout, res)
renderOutput(finished, plain, output, target, res) => canvas | panels
res = { source(tier, roi?), lut(id), mask(maskId), depthAlpha(depthKey, z, feather),   // 调整由执行器按 plan.adjust 执行（5.5）
        sticker(imageRef), mockupImage(id), logos, fonts }

// render/saveDocument.js：取代 saveImage.saveEditedImage
saveDocument(doc, { savePath, originPath, recipe }) => { assetId, width, height }
// render/encodeOutput.js：唯一编码入口（encodeCanvas worker 加 quality）
```

执行顺序（以后只有这一种）：

照片一遍，得到成品照片：
1. 内容：源经 `photo.matrix` 重采样（`exactBlit` 时整数拷贝；只有 D4 时沿用今天 `buildTransformedCanvas` 的两步，先转出整幅再整数裁切，保住 e2e 111「转过的照片按转过保存」等用例的逐像素比较；有角度时单矩阵一次重采样，若 e2e 证明 Chromium 在 90° 倍数下也是逐字节拷贝，再把 D4 情形并进单矩阵）。
2. 调整：按 3.6 的槽位执行 `adjust`（今天只有 LUT；导出时逐像素的槽在几何之后）。这时的画布就是 plain。
3. 照片图层按顺序画在上面，不调色；带 `occlusion` 的图层乘投影后的蒙版（今天只有深度，`destination-in`）；overlay 铺满 S3。得到 F。

输出一遍，边框：
4. 背景：纯色、渐变照原样画；模糊、取色从 plain 取样。
5. 机模机身（「屏幕」布局下显示屏上画 F）。
6. 照片阴影（`outShort` 已乘 outScale，F15）。
7. F，带圆角裁切。e2e 111 要求 outScale 为 1 时 F 按 1:1 画上去。
8. 边框图层按顺序，不调色、不遮罩。今天编辑器（`setCanvasPreset` 把 scrim 放在图层数组最前）、`frameRender.drawFrameBase` 和 `saveImage`（`canvasScrim`）都把 scrim 放在照片之上、所有图层之下（已核对）；两阶段后照片文字成了 F 的像素，scrim 作为边框图层的第 0 层 overlay 改压在照片文字上（11.2 第 3 项）。

输出一遍，拆图：F 按区域取整（`boxToPx`）、按 `panelBoundaries` 切片。

内存：全分辨率时不同时留两张整幅栅格。先得到 plain，从它缩出取样用的副本（取色只要很小一张；模糊的副本至少是输出宽的 `min(1, 10/radius)` 倍，见 4.6，或者在画照片图层之前先把模糊背景画好），然后在同一张画布上画照片图层得到 F；没有照片图层时两者本来就是同一张。

sharp 原生路径（不是 5.5 的执行器，只用于保存）：文档只有几何时（没有照片图层、没有启用的调整，保存的是成品照片本身或拆图分片），sharp 适配器从 `plan.photo.sharp` 和编码参数推出 `processAndSave({ sourcePath, savePath, orient, angle, extract, bounds, quality, exif })`，主进程原样执行（计划里不再有单独的 `native` 字段）：`rotate(90q).flop()`（与 EXIF 复合后），有角度时照旧 raw 往返、`rotate(angle)`、`extract`。整数来自 `sharpLattice`，主进程只校验尺寸一致，不一致就退回今天的计算并记日志。`processAndSave` 已有 `exif` 合并参数（已核对），后续另存版本也用它。拆图的 native 路径把区域嵌进裁剪的同一网格：`crop` 取 `sharpLattice(frames).extract`（有角度）或 `boxToPx(crop, W2, H2)`（无角度），`R = boxToPx(region, F 的整数尺寸)`，`extract = { left: crop.left + R.x, top: crop.top + R.y, width: R.w, height: R.h }`；这样 native 和画布切的是同一批像素。边框输出永远走画布。

### 5.2 各场景怎么用

| 场景 | 用法 |
|---|---|
| 照片阶段预览：文字、LUT 工具 | PR1b 起没有边框时显示裁剪结果（有边框时 PR1b 保留今天的留白视图，PR1c 起任何时候都是裁剪结果，见 11.3）：用今天有留白时的「裁剪窗口」分支、留白为零，S2 预览画布（紧裁剪时是 ROI 栅格）在窗口里绕窗口中心做 CSS 旋转；`TextCanvas` 盖在屏幕上的 S3 矩形上。PR9 起底图由 `PlanCanvas` 画照片计划的 view 目标，图层仍由 DOM 画，位置、尺寸、遮罩来自 `plan.layers`。PR13 起图层也由执行器画进 `PlanCanvas` 的图层层，DOM 只留命中框和输入用的透明 contentEditable（5.3） |
| 照片阶段预览：裁剪、贴纸工具（工作区） | 保留今天的 `transformedPreview` 画布加 CSS `rotate`，旋转原点取 `View(c)`，矩阵全部来自 `Frames`；`CropOverlay`、`AngleRuler`、`StickerRegionOverlay` 是 DOM |
| 边框阶段预览 | PR1c 起底图是一张画布：`composeFrame(成品照片预览栅格, plain, 边框文档)`，与导出同一函数；边框图层由 DOM 的 `TextCanvas` 画在 S4 上，没有遮罩；照片图层已是 F 的像素，不能选中。PR9 起换成输出计划的 view 目标；PR13 起边框图层也由执行器画，DOM 只留命中框和输入用的透明 contentEditable |
| 拆图阶段预览 | 成品照片预览栅格加 `SplitOverlay`；分片缩略图从同一张栅格切（PR1d） |
| 保存、快速保存、导出 | 没有输出文档：无照片图层、无启用的调整时走 sharp 原生路径，否则画布渲染成品照片；边框：全分辨率成品照片加 `composeFrame`，永远走画布；拆图见下一行。PR8 起统一为 `saveDocument(documentRef.current)`。照片阶段保存而边框文档还保留着时，存带边框的那张（11.2 第 1 项） |
| 拆图导出 | `canExportSplit()` 守卫，按钮、Enter、⌘S、测试后门共用；native：无照片图层、无调色时 `processAndSavePanels` 吃渲染端算好的整数（5.1）；canvas：全分辨率成品照片切片，编码走 worker（今天逐片在主线程 `canvasToBlob`，F18）；PR8 起每片一个计划目标 |
| 「完成」 | PR1b 起不烘焙；「存为新版本并继续编辑」= 保存后用新文件重开（只在照片阶段） |
| 边框模板缩略图、`frameUserTemplates.renderUserTemplate`、`frameRender.renderFrame` | PR1c 起画在小尺寸 F 上、从小尺寸 plain 取样（`sample` 参数）；PR8 起是输出计划的 thumbnail 目标 |
| Agent `edit_asset` | `docFromAgentRecipe(payload)` 或新的 `recipe` 参数 → `normalizeDoc` → `saveDocument`；源按编辑器的同一规则解析（`editSourceFor(item)`，RAW 用渲染件，F20） |
| Agent `apply_frame` | 边框阶段：输入是该资产的成品照片。普通资产就是单位几何的照片文档，渲染件按 `editSourceFor` 取（今天传 `detail.image_path`，RAW 必然加载失败）；AfterFrame 做出来、带 recipe 的版本按 7.9 处理。PR8 之前保持今天的 `renderFrame`，传 `sample = photo`，输出不变 |
| MCP `crop_assets`（只在主进程，不经渲染端） | 今天用旧的 `{ quarterTurns, freeAngle, flipX, flipY }` 加角点式裁剪直接调 `processAndSave`（`electron/mcp/tools/assets.js`、`electron/mcp/saveGeometry.js`），sharp 直接读 RAW 文件，`TRANSCODE_RE` 里也没有 RAW。PR1 让它在主进程里用 `shared/editGeometry.mjs` 求 `Frames` 和 sharp 整数（参数形状不变）；PR8 起 RAW 走 `withRawHdPreviews`；PR11 在主进程里拼一份只有几何的文档（`editDocument.mjs` 无 DOM）作为 recipe 写进去 |
| 贴纸输入、LUT 缩略图底图 | 照片计划的 photo-only 目标（PR8 之前分别是 `renderPhotoRegion` 和切到裁剪的 `transformedPreview`） |
| `logoPlacement.js` 的碰撞框（`layerBoxes`）和换 logo（`swapLogo`） | 今天按 S2 全幅比例、只平移的裁剪映射自己算框（`x·fullW − cropX + left`）；PR1c 起在 F 的基准上算（`cropX = 0`、`fullW = F.w`）；PR7 起取 `projectFrameLayer` 的 S4 结果 |

### 5.3 必须保留 DOM 的部分

- 交互叠加层：`CropOverlay`（遮罩、手柄、网格）、`AngleRuler`、`SplitOverlay`（画在成品照片上）、`StickerRegionOverlay`、`SelectionHandles` 与对齐线、图层命中框。
- 正在编辑的那个文字图层的 contentEditable。PR13 起它是透明的，只提供光标和选区；正在输入的图层仍由画布画（每次输入重画图层层），字形位置来自画布的测量，所以编辑中和失焦后的像素相同，光标落在画布的字形之间。
- PR13（必做）之前，两个阶段所有图层的绘制（`TextCanvas` 的 `TextLayerEl`、`StickerLayerEl`、`OverlayLayerEl`）。理由：拖动、输入、选中、合并提交都在这里，整层画布化是最大的单点风险。贴纸描边在 PR9 统一成一个算法（`render/stickerOutline.js` 的 24 点盖印），DOM 里显示它产出的位图，不再用 SVG `feMorphology`（F19）。PR13 之后 DOM 只剩前两条：交互叠加层、命中区域，和输入用的透明 contentEditable；图层像素一律由执行器画，编辑中也是。

所有 DOM 元素的位置都由计划给出的框经同一个 View 矩阵换算。

### 5.4 用测试保证一致

1. `editGeometry` 单测：群律穷举 8×8×8；`d4FromExif` 与 `electron/ipc/saveFile.test.js` 的 `previewReference` 对表；`d4Matrix` 与 `buildTransformedCanvas` 在网格点上一致（8 个 EXIF × 4 转向 × 2 × 2 翻转）；`P(a→b) ∘ P(b→a) = I`；`turnGeometry` 四次 = 恒等，`mirrorGeometry` 两次 = 恒等；裁剪框在 S1 里的原像四角在转向、镜像下不变。
2. 计划快照（vitest，纯函数）：照片计划 EXIF {1, 3, 6, 8} × q × flop × angle {0, 12.5} × 图层 × 深度遮罩，比对尺寸、图层解析位置、遮罩矩阵；输出计划在固定的 F 上 × {无画布, 留白, 比例, 机模叠放, 机模屏幕}，比对输出尺寸、contentRect、边框图层位置，含 F15（机模 outScale < 1）和「比例等于 F 的比例时输出就是 F」。`adjust` 按 3.6 的槽位和槽内的 kind 顺序排，与数组顺序无关（打乱数组后计划相同），同一 kind 的多项保持数组顺序，同一槽内整张的在局部的之前。
3. native 与 canvas：扩展 `electron/ipc/saveFile.test.js` 和 e2e 107，覆盖所有 EXIF × D4 × 角度和贴边裁剪，断言标记点位置相同、平均差 ≤ 1 级灰度；收紧而不是放宽现有阈值。拆图同样比 native 与 canvas（`lastPath`）。
4. 预览与导出：`editorTestApi.renderPreviewAt(scale)` 返回预览在已知分辨率下的像素，把保存的文件缩到同尺寸逐像素比，平均 |Δ| < 2/255。两个夹具：照片阶段（tag 1/3/6/8、转向、镜像、角度 7°、LUT、深度遮挡的文字，用合成深度场）；输出阶段（固定的 F 上的模糊背景、机模、边框文字）。PR9 起比底图（几何、LUT、背景、机模）；图层（深度遮挡的文字、边框文字）在 PR13 之前用 `sampleComposedPixel` 截屏比，PR13 起并进 `renderPreviewAt`。以后有第 6 槽的效果时，它们单独定容差（3.6）。
5. 深度：四象限合成场的质心必须落在预测的输出象限，单测覆盖 8 个 D4 × 角度 × 裁剪，e2e 同时断言预览遮罩和保存的像素；带边框的保存里照片文字照样被遮挡，边框文字永远不被遮挡。
6. 图层：e2e 里一个彩色标记上的文字在转向、镜像、拉直之后仍压在标记上、相对照片的大小不变；边框文字在「返回改照片、转向、改裁剪、再进入」之后仍在它的留白里。
7. 调色只碰照片（P1）：强 LUT 下纯白留白仍是 255，边框文字、logo、照片文字的像素保持原色，机模机身不变。

### 5.5 执行器（2026-12-01 补充，11.4）

```js
// render/executors/index.js
Executor = {
  name: "canvas2d" | "gpu",
  supports(need /* { kinds, slots, process }，从文档推出 */) => { ok: true } | { ok: false, reason },
  run(plan, res, sink) => Promise<Raster | { savePath }>,
  // sink = { kind: "raster" }                       预览、缩略图、成品照片缓存
  //      | { kind: "file", savePath, encode }       保存：执行器自己编码写文件（GPU 的瓦片导出不必先拼成一整张栅格）
}
```
- 计划（5.1）只描述操作：重采样矩阵、按槽位排好的调整、蒙版引用、图层的解析结果、合成顺序、编码参数。计划里没有任何 canvas、WebGL 或 sharp 的调用。
- `canvas2d`：PR8 的执行器，8 位 sRGB，实现 process 1；调整只支持第 5 槽的 LUT，沿用今天 `features/lut/renderer/lut/lutPool.js` 的 `gradeCanvas`（主线程按行带 `getImageData` 读出，每带交给一个 Worker，最多 4 个，预览只用 1 个，Worker 里跑四面体插值，再 `putImageData` 写回；Worker 起不来时在主线程按 512 行一带算，已核对）；图层用 `render/drawLayers.js`。
- sharp 不是执行器，不放进 `render/executors/`：它在主进程里编码写文件（`electron/ipc/saveFile.js` 的 `processAndSave`），不返回栅格，也画不了预览。只有几何的文档保存时走它，参数由 sharp 适配器从 `plan.photo.sharp` 推出（5.1），与画布路径的一致由 5.4 第 3 条守着。
- `gpu`：之后的路线，不在本次迁移的 PR 里。WebGPU 优先（Electron 带的 Chromium 里默认是否可用要实测），退路 WebGL2（渲染到 16 位浮点要 `EXT_color_buffer_half_float` 或 `EXT_color_buffer_float`，可用性同样要实测；没有时这个执行器的 `supports` 为 false）。工作缓冲 16 位浮点、线性广色域，各槽进出的编码按 3.6；LUT 存成 3D 纹理，按格点取值，在着色器里做四面体插值，不用硬件三线性过滤；全分辨率导出按瓦片执行（邻域运算带重叠边，3.6），内存有上限。文字仍用 Canvas 2D 画成位图再作为纹理合成，字形排版只有一处实现。它要在测得的误差上限内复现 process 1，做不到时 process 1 的文档不选它（3.6）。
- 选择规则：每份文档选一次，按文档里启用的调整的 kind、所在的槽和 `photo.process`，取第一个 `supports` 的执行器（有 GPU 执行器之后先看 `gpu`，再看 `canvas2d`）；这几样变了才重选。同一份文档的预览和保存用同一个执行器，免得预览走 GPU、导出走 CPU 出现差异。选定的执行器在保存中途失败（纹理上限、内存、设备丢失）时保存报错并说明原因，不悄悄换成另一个执行器。建计划不看执行器，计划不会因为执行器支持与否报错；没有任何执行器 `supports` 时，文档按第 3 节「版本」的规则只读打开并提示。
- 一致性：5.4 第 4 条的预览与导出比较对每个执行器各跑一遍；加 GPU 执行器时，同一份计划在两个执行器上的输出差异要有上限测试，这个上限就是「复现 process 1」的标准。

## 6. 视图、阶段与撤销历史

### 6.1 移出文档的状态

```js
EditorView = {
  stage: "photo" | "output", outputKind: "frame" | "split" | null,
  tool /* 照片阶段的工具 */, selection: Set<id>, editingLayerId: id | null, activeInteraction,
  viewport: { w, h },                                // ResizeObserver
  cropView: { zoom /* 相对适配的倍数 */, center: { x, y } /* 屏幕中心对着的 S2n 点 */ },   // 取代 imageZoom、imageOffsetX/Y
  photoView: { scale, x, y },                        // 照片阶段裁剪结果视图的平移缩放（今天的 viewTransform）
  outputView: { scale, x, y },                       // 输出阶段视图的平移缩放
  depthMapVisible, compare, sticker: { region, drag }, split: { drag }, panelUi,
}
viewMatrix(view, frames, stageSize) => Affine        // fit(stage, W、S3 或 S4) ∘ zoom/pan，每次渲染重算
```
屏幕上的裁剪框、图片矩形、尺寸标签、各视图矩形都是每次渲染推导出来的，不存。`cropView` 是无量纲的，视口变化只需重算 `viewMatrix`，所以 `state/rebaseViewport.js`、`rebaseHistory` 和 `state/useCropTool.js` 里那段 placement 重映射 effect 全部删除（F10）；`createInitialSnapshot` 变成与视口无关的 `initialDoc(source)`，「重置」也不再需要 rebase。

### 6.2 手势到文档

| 手势 | 文档 | 视图 |
|---|---|---|
| 拖裁剪手柄 | `crop` 由屏幕框反算（逆 W 矩阵），再 `constrainCrop` | 不变 |
| 在框下拖照片（裁剪工具里空格拖动、拖图） | 框心在 S2 里移动 `-R(-angle)·Δ / viewScale` | `cropView.center` 同步移动同一 S2 增量，框在屏幕上不动 |
| 裁剪缩放滑杆（照片在固定框下缩放） | `crop.w, h` 绕框心除以 k | `cropView.zoom` 乘 k，框保持屏幕尺寸 |
| 竖向滚轮、捏合（今天的「工作区缩放」，框与照片一起放大） | 不变（今天 normalizedCrop 也不变） | 当前视图的 zoom 乘系数；不再进撤销（拍板第 7 项，N2） |
| 横向触控板滚动 | 裁剪工具里：框下平移照片，记一步（160 ms 防抖，同今天）；其他工具和输出阶段：不改文档 | 其他地方只平移视图（拍板第 7 项，N2） |
| 照片阶段非裁剪工具里拖照片空白处 | 不变 | 平移 `photoView`。今天 LUT 工具里拖照片会走 `beginImagePan`，在看不见的裁剪框下平移照片、改变导出（读代码确认，没有实际操作过） |
| 输出阶段的拖动、空格拖动 | 不变 | 只平移 `outputView` |
| 拖拉直标尺 | `angle`，再 `constrainCrop`（像今天一样随角度收紧） | 不变 |
| Enter | 裁剪工具：「完成」；拆图阶段：导出（`canExportSplit`）；其他地方：无 | 不变 |
| 视口变化 | 不变 | 重算适配 |

### 6.3 历史：两条，各管一个阶段

- 照片历史：条目 `{ photo, cropView }`；输出历史：条目 `{ output }`。`source` 不进条目，会话中换渲染件时在历史之外更新（3.1）。`cropView` 是无量纲的，视口变化无需改写历史；撤销时一并恢复，裁剪工具里的手感与今天相同（今天撤销会恢复 `imageZoom` 与偏移）。
- 落地分两步：PR1c 先把 `state/useEditorHistory.js` 参数化成 `useEditorHistory({ base, clone, equals })`，建两个实例（照片那份保留 `rebaseHistory`，输出那份保留 `dropEditedSources`），把 `canvas`、`split` 从 `state/editorStateModel.js` 的 `BASE_STATE` 挪到输出模型；PR6 再把每份换成 `state/useEditDocument.js`，管各自那一部分文档。一条历史加「阶段下限」的做法否决了：条目是整份快照，撤销会把画布一起恢复。
- 撤销、重做、`commitCurrent`、`commitLayers` 按当前阶段路由；每个面板的撤销按钮读本阶段的 `canUndo`。撤销在输出阶段碰不到照片编辑，在照片阶段碰不到输出设置。
- 只有文档变化才推条目（`docEquals` 逐字段比较，可在拖动路径里跑）；只改视图（滚轮缩放）不推。
- 上限各 80（同今天 `MAX_HISTORY`），条目是整份快照（同今天的 `{ state, layers }`）；每个实例的 API 沿用今天的名字：`apply`、`applyLayers`、`record`、`commitLayers`、`commitLayersCoalesced`、`flushLayerCommit`、`commitCurrent`、`undo`、`redo`，外加 `syncHistory`（已核对 `state/useEditorHistory.js` 的返回值）；PR6 换成 `useEditDocument` 时再统一改名。
- 每个阶段一个头引用，`documentRef.current` 由两者拼成 `{ source, photo, output, encode }`。保存、LUT 调色、拆图都在动作发生时读它，不再把渲染时的 props 和 ref 混在一个保存上下文里（F21；按 F21 核实结论这不是用户可见 bug，而是结构隐患）。`renderCaughtUp` 保留为守卫，直到测试全部迁完。
- 进入输出阶段时，输出历史以重新排版后的边框（或拆图的默认、保留区域）为基线。每次进入都重开输出历史，重新排版不算一步；撤销到基线就停，不退出阶段（11.2 第 2 项）。
- 「重置」：照片阶段的重置恢复默认几何，保留调整、蒙版和照片图层；文字面板的重置只清照片图层；边框面板的重置清掉边框文档（输出历史里一步）；拆图的重置就是 `resetRegion`。照片阶段的重置碰不到输出文档。今天裁剪面板的重置会把拆图区域一起清掉（拆图状态在同一份基线快照里，已核对 `createInitialSnapshot` 与 `handleReset`），文字面板的重置会连边框图层和深度场一起删（已核对 `layerReset`）。
- `canvas.preset`（今天的 `presetCanvasRef`）进输出文档，撤销时一起恢复，换照片时清掉。
- 手写贴纸像素放内存 blob 仓库（sha1，PR6 新建 `doc/blobStore.js`），条目里只有引用，历史条目变轻（N8）。
- PR1b 起「完成」不清历史，撤销可以跨过它。

### 6.4 阶段切换

- `enterOutput(kind)`：先冲掉照片阶段挂起的提交（`flushLayerCommit`、`flushWheelCommit`、`flushZoomSlider`）；等照片图层用到的字体加载完、贴纸图片解码完、有带 `occlusion` 的图层时等它引用的深度场；渲染成品照片的预览栅格（尺度取舞台尺寸 × dpr，不超过裁剪的像素尺寸，约 3 MP，两张栅格各约 13 MB，读代码报告估计 150 ms 以内，未实测）；边框调 `relayoutFrameDoc`（7.3），拆图取默认或保留的区域；最后切换阶段。
- `backToPhoto()`（「返回改照片」）：冲掉输出阶段挂起的提交；边框图层用 `templateFromLayers` 的算法折成钉边（3.2「会话内的存法」），连同画布一起留在输出文档里；回到进入前的照片工具。再进入时 `relayoutFrameDoc` 用 `layersFromTemplate` 把它们放回。
- 进入输出阶段的入口：工具栏的边框、拆图按钮；`applyFramePreset`；从访达拖进 logo（`handleLogoDrop` 先进边框阶段再放）；测试后门的 `setTool`。
- 输出阶段里照片工具隐藏，旁路工具（抠贴纸、AI 重绘）也隐藏；工具栏只显示当前的输出工具和「返回改照片」（边框和拆图之间可以直接切换，另一个的设置本次会话里留着，保存时只存当前那个，11.2 第 2 项）。照片图层在边框阶段是 F 的像素，不能选中。
- 剪贴板按阶段分开：照片图层不能粘贴成边框图层，反之亦然。
- 边框阶段放 logo 和照片信息时照旧避开照片上的字：照片阶段导出照片图层在 F 里的外接框，和边框图层一起作为占用区。
- 「存为新版本并继续编辑」只在照片阶段提供，而且永远只存成品照片、不带输出，即使「返回改照片」后边框文档还保留着：在输出阶段做或者带上边框，都等于把边框烘焙进新源的像素。重开后那份边框文档带进新会话，进入边框阶段时按新源重新排版（11.2 第 1 项）。
- 「已编辑」标志：照片部分（`process`、几何、`adjustments`、`masks`、图层）与基线不同（`docEquals`），或者输出文档非空。PR6 起羽化在 `masks` 里、可以撤销，只改羽化也算编辑过。
- 换照片时清掉两条历史、输出文档、成品照片缓存，阶段回到照片。
- 工具栏分两组：照片（裁剪、LUT、文字、贴纸、AI 重绘）和输出（边框、拆图），中间一条分隔；`editorTools.js` 的每一行带 `stage`，`tool-<label>` 的 testid 不变。界面细节随 PR1c 出图再定。

### 6.5 测试 API

今天的 `sampleDisplayPixel` 读的是 `imageCanvasRef`，也就是只有照片的 S2 画布：没有拉直角（CSS 旋转在它外面），没有 `TextCanvas` 的图层，也没有 CSS 遮罩。所以凡是要断言「预览里的遮罩、图层、发光」的 e2e 都不能用它。最先需要它的 PR0d 在 `e2e/helpers/screenshot.js` 里新增 `sampleComposedPixel(app, page, fx, fy)`，基于已有的 `captureElement`：经 Playwright 的 app 句柄拿到 BrowserWindow，`webContents.capturePage()` 截编辑器舞台的已知矩形再取像素（界面缩放不是 100% 时也成立，见 #340 的经验）。它不能放进 `editorTestApi.js`：后门跑在渲染端，`capturePage` 是主进程的 API，渲染端唯一的通道 `annotate:capture` 只在 `devServerUrl` 存在时注册（已核对 `electron/main.js`），e2e 跑的是 `dist/`，没有这条通道。窗口被遮挡或还没画出来时 `capturePage` 返回空图，`captureElement` 会抛错。PR2 再在后门里加 `getLayerMask(id)`，直接读每层的遮罩画布（PR13 改读执行器的遮罩栅格，见下面）。PR9 之后底图的预览断言统一用 `renderPreviewAt`，图层到 PR13 才并进去（5.4 第 4 条）。

各 PR 对 `editorTestApi.js` 和 `e2e/helpers/app.js` 的改动：
- PR1b：去掉 `applyText`。没有边框时照片阶段的 `outputRect` 就是裁剪结果的矩形；有边框时 PR1c 起才是（11.3）。
- PR1c：新增 `getStage()`（`{ stage, outputKind }`，与 6.1 的 `EditorView` 同名）、`enterOutput(kind)`、`backToPhoto()`、`getFinishedPhoto()`（`{ preview: { width, height }, full: { width, height }, key }`：`preview` 是内存里常驻的预览档栅格的尺寸，`full` 是保存时会渲染的全分辨率整数尺寸，即 `rasterize(frames, 1).size`，不需要真的渲染；`key` 用来断言重新进入时重渲）、`sampleFinishedPixel(fx, fy)`（读预览档栅格）、`getOutputReady()`、`addFrameTextLayer(text, pin)`、`getFrameLayerCount()`。`setTool` 改走和工具栏同一个阶段切换：`setTool("frame" | "split")` 进入输出阶段，等成品照片渲染完才返回；输出阶段里 `setTool(照片工具)` 抛错并在信息里点名 `backToPhoto`，旧 spec 会响亮地失败而不是悄悄切过去。`setPad`、`applyFramePreset` 自动进入边框阶段；`setAspect`、`addTextLayer` 在输出阶段抛错。`getState()` 另给 `photoLayers` 和 `frameLayers`（边框图层是 F 的比例；没有裁剪的夹具上和今天的 S2 数值相同）；`layers` 保留为兼容字段，直到最后一个迁移 PR（与 PR6 的做法一致）：照片图层在前、边框图层在后，边框图层带 `fromPreset: true`，坐标同 `frameLayers`。现有 spec 通过 `layers` 读边框图层的地方（`100-frame-mockup`、`80-frame-backgrounds` 按 `fromPreset` 过滤，`56-brand-logos` 的 `cameraLogoLayers`，`54-frame-user-templates`，`55-personal-logos` 的 `personalLayers`，已核对）因此不用改；新写的 spec 用 `photoLayers`、`frameLayers`。`historyIndex`、`historyLength` 是当前阶段的，另给 `photoHistoryLength`、`outputHistoryLength`；`canvas*` 来自边框文档，没有时为 null。`renderCaughtUp` 同时比较阶段、输出文档和两条历史的头。`e2e/helpers/app.js` 的 `openEditorOn` 对输出工具等 `getOutputReady`，新增 `backToPhoto(window)`。
- PR1d：`getSplitState()` 的 `rect` 改成 Fn，另给 `finishedRect`、`finishedDims` 和 `lastPath`（`"native" | "canvas"`）。
- PR6：`getDocument()`（两部分）、`getView()`、`getFrames("preview" | "full")`；`getState()` 继续返回今天的全部字段（`cropRect`、`imageZoom`、`quarterTurns`、`flipX` 等），由文档和视图推导，直到最后一个迁移 PR，现有 spec 不改断言就能跑。`setTestLayers` 接受 v1 图层并经 `docFromLegacy` 转换。
- PR7：`frameLayers[].box` 给出 S4 里的归一化外接框，边框位置的断言改在输出空间里写。
- PR9：`renderPreviewAt(scale)`。
- PR13：DOM 里没有每层的遮罩画布了，`getLayerMask(id)` 改读执行器的遮罩栅格（`plan.layers[].mask` 投影后的结果）；新写的断言直接用 `renderPreviewAt`。

## 7. 「完成」、输出阶段与持久化

### 7.1 不做过渡修复（拍板第 2 项）

- PR4 取消。F7、F8 由 PR1b 修：文字面板没有「应用」了，裁剪的「应用」变成不烘焙的「完成」。PR1b 紧跟 PR1，这两个高严重度问题在两步之后消失。
- F8 的另一半（边框文字掉到照片上）在 PR1c 从构造上消失：边框在输出文档里，照片阶段的任何操作都碰不到它。

### 7.2 「完成」（PR1b，原 PR10 并入）

- 裁剪面板的「应用」改为「完成」（en 与 zh-CN 文案；Enter 等同）：退出裁剪工具回到进入前的工具（首次进入则回到文字工具、不选中图层）。裁剪本来就在编辑状态里，所以不烘焙像素、不清历史，撤销能跨过它，画布、边框、拆图都保留。
- 文字面板的「应用」去掉，两种模式都去（图层一直是活的）。边框模式下的「应用」今天也走 `handleTextApply`，把边框图层烧到 S1 上、落到画布外，是 F7、F8 的变体（读代码报告）。
- 文字、LUT 工具显示裁剪结果（拍板第 8 项）：没有边框时不再显示留白；PR1c 起照片阶段任何时候都不显示留白。做法是用今天有留白时的「裁剪窗口」分支，留白为零，S2 预览画布在窗口里绕窗口中心旋转，所以 F28 的旋转原点问题从构造上消失。PR1b 里有边框时先保持今天的留白视图，等 PR1c 整个换掉。这是相对拍板（「完成」那个早期 PR 要让文字工具显示没有留白的裁剪结果）的偏差，理由是 PR1b 不另写一套临时的第二图层基准（照片图层按内容、边框图层按输出，却在同一个数组和同一条历史里），PR1c 就会删掉它；只影响 PR1b 合并到 PR1c 合并之间、开着边框的会话。产品负责人已接受这处偏差（11.3）。
- 紧裁剪的清晰度靠简单的 ROI 栅格：按 S3 区域从 `sourceImage` 重采样，尺度为舞台尺寸 × dpr，档位按 √2，LRU 预算（建议 256 MB）；PR1c 的成品照片预览复用它。
- LUT 缩略图底图先切到裁剪（4.5）。
- 新文字落在裁剪结果中心（F22 的无留白情形）。
- LUT 工具里拖照片只平移视图（6.2 的新发现）。
- 唯一有破坏性的操作是可选的「存为新版本并继续编辑」（编辑器头部菜单，只在照片阶段）：保存成品照片（永远不带输出，6.4）→ 注册为版本并写 recipe（PR11 之后）→ 用该文件作为新源、新文档重开。它不在内存里改写会话。重开编辑器的入口是推断，PR1b 里确认。
- 删除：`promoteBakedSource`、`handleApply` 的烘焙、`handleTextApply`、`render/bakeCrop.js` 及其测试（`cropRectToPixels` 若还有调用方，移进 `editGeometry`）、`imageMath.js` 的 `bakeLayersIntoCrop`、`frozenSourceRef`、`bakedItem` 与 `sourceBaked`、`carryLutRef`、`nativeSaveSourcePathRef`（换成 `sourcePath`）、`features/lut/renderer/useLutSource.js` 的 `"baked"`、`state/useSplitExport.js` 里「Apply 之后走画布」的分支与注释、`imageMath.js` 的 `hasPad` 捷径（`getOutputDimensions`、`layerFractionToPhoto`、`photoToLayerFraction`、`basisWidth`，原 PR0e 的照片阶段部分）、`getBasePlacement` 没人传的 pad、crop 参数。之后 `sourcePath` 永远是真实渲染件；深度、贴纸、重绘、对比都不再看到「烘焙前的文件」（F4、F7、F8、F23）。

### 7.3 单向输出阶段（PR1c 边框，PR1d 拆图）

**成品照片**：进入输出阶段时按预览档渲染一次（6.4），保存、拆图导出时按全分辨率渲染；都不落盘。PR1c 把它从 `render/saveImage.js` 抽成 `render/finishedPhoto.js` 的 `renderPhoto(photo, scale, res) → { finished, plain }`（`photo` 是照片部分：PR6 之前由 `editorState` 和 `useSceneDepth` 拼出 `{ geometry, lut, layers, feather }`，PR6 起是 3.1 的 `{ process, geometry, adjustments, masks, layers }`，PR8 之前只认 `adjustments` 里的 LUT；`res` 提供源、LUT、蒙版、贴纸图片和字体，见 5.1）：今天 `saveEditedImage` 的无留白分支加图层循环已经在做这件事（几何、LUT、照片图层带深度遮罩），只是绑在原生快速路径、编码、保存和全分辨率上。抽出来后不编码、不走原生路径、不注册。

**边框**：
- 边框文档 `{ canvas, layers }`。边框图层钉在画布上（比如底部留白里的签名），永远在前，不调色，没有深度遮挡（面板里不给「深度位置」滑杆，边框图层没有 `occlusion`）。用户在边框工具里自己加的东西（照片信息、文字、我的 logo、相机 logo、从访达拖进来的 logo）都是普通边框图层。模板生成的层带 `preset`（3.2）。
- `relayoutFrameDoc(frameDoc, finished)`（新，放在 `state/useFrameTool.js`，取代 `EditorOverlay.relayoutCanvas`；它重排的是边框文档，几何本身来自 2.4 的 `frameLayout`，两者别弄混），每次进入边框阶段都跑：
  1. 有内置模板时，按当前画布（留白换算成模板单位）和 F 重新生成模板层（`generatePresetLayers`）；
  2. 按 `preset.element` 对上旧层，用户改过的文字内容和样式保留，位置和尺寸重算（拍板第 17 项）；
  3. 普通边框图层（包括被用户挪过、已经脱离模板的层）按钉边放回（`layersFromTemplate`）；
  4. 对用户没改过颜色的层跑 `adaptFrameColors`。
  结果就是这一次输出历史的基线。
- 换比例、换机模、换相机时同样走 `relayoutFrameDoc`（今天的 `relayoutCanvas`、`changeMockup`）。今天 `setCanvasPreset` 会把所有边框图层删掉，用户在边框工具里自己加的文字和 logo 也带 `fromPreset`，一起丢（已核对）；改为只替换模板层（按 `preset.id`），用户的边框图层保留（11.2 第 6 项）。scrim overlay 也带上 `preset`：今天 `currentPreset` 靠任意一个带 `presetId` 的层找模板，只有 scrim 一层的模板找不到（读代码报告）。
- 取样按 4.6。
- 「返回改照片」保留边框文档；再进入时 F 重新渲染，边框按上面的步骤重排。

**拆图**：
- 输入是成品照片，文字和贴纸随之一起被切开；区域在 Fn 里，轴对齐，默认整张成品照片（拍板第 14b 项；「自由」比例铺满整张，预设比例取最大居中区域，可以拖动；再进入时宽高比变化不超过 0.5% 就保留区域，否则重取默认，分片数和比例不变，11.2 第 5 项）。不再因为有图层而禁用；带边框、带留白的拆图不存在（拍板第 14c 项）。
- `canExportSplit()`（PR0a 引入）由按钮、Enter、⌘S、测试后门共用。PR1d 起它的条件是：成品照片已渲染（字体、贴纸、深度场就绪）、有区域、分片数 ≥ 2、区域像素宽度 ≥ 分片数（否则主进程会抛错）、不在导出中。
- native：没有照片图层、没有调色时走 `processAndSavePanels`，整数按 5.1 嵌进裁剪网格；canvas：全分辨率渲染一次成品照片再切片，编码走 worker；PR8 起每片一个计划目标（一张全局照片矩阵按整数偏移平移），分片无缝、内存只占一片、不撞 Chromium 的画布尺寸上限（上限没在代码里核对）。
- 降采样的源按 2.5 处理。HEIC、PSD 在 PR8 让主进程读渲染端解码的那份（`editSourceFor`）之后走 native；在那之前保留今天「native 失败后才退回画布」的规则。

**保存在各阶段的含义**：边框阶段保存带边框的图；拆图阶段导出分片；照片阶段保存而边框文档还保留着时存带边框的那张，头部写明当前的输出；当前输出是拆图时，照片阶段保存只存成品照片（11.2 第 1 项）。

### 7.4 保存时写 recipe（PR11）

1. `head = documentRef.current`（`{ source, photo, output, encode }`）；`out = saveDocument(head, …)`。
2. `collectEditAssets(head)`：把内存 blob 和两组图层、蒙版（以后的画笔蒙版，3.6）引用到的图片复制进 `<catalog>/edit-assets/<sha1[0..2]>/<sha1>.png`（按内容寻址、去重；新文件 `electron/ipc/editAssets.js`，目录加入 media:// 白名单），并把引用改成 `{ kind: "asset", sha1 }`。「引用到的图片」指：手写贴纸、贴纸库里的贴纸（库里的可以被删，`features/sticker/electron/stickers.js`）、我的 logo（在 userData 里，`electron/ipc/frameTemplates.js`），一律复制。内置品牌 logo 随应用发布，只存 `logoRef`。recipe 依赖但不复制的外部东西：用户 LUT 只存 id 和文件哈希（这一步补上调整里的 `lut.hash`，3.4），再次编辑时哈希对不上就提示并照 id 使用；系统字体只存名字，缺字体时用回退字体并提示。
3. `api.quickRegister(savePath, originPath, { collageSourceIds, editRecipe })`：今天第三个位置参数是 `collageSourceIds`（`src/agent/renderBridge.js` 的 `handleCollage` 和 `src/components/CollageOverlay.jsx` 的两处调用），`shared/ipcChannels.mjs` 声明的参数个数是 3（已核对），按读代码报告，多传的第四个参数会被悄悄丢掉。所以第三个参数改成选项对象，三处拼图调用跟着改，`apiSurface` 一致性测试同步。主进程把 recipe 写成临时文件，调用 `quick-register --edit-recipe-file <tmp.json>`（recipe 可能有几十 KB，不走 argv）。
4. Sidecar `register_image_file(..., edit_recipe=None)` 注册完成后 `link_assets(parent = 新输出 asset, child = 原件 asset（RAW 就是 RAW）, relation_type = "edit_source", confirmed_by = "editor", recipe_json = …)`。`asset_links` 表和 `link_assets` 的 `ON CONFLICT DO UPDATE` 已存在（已核对 `services/sidecar/src/media_workspace/schema.py`、`services/sidecar/src/media_workspace/db/resource_sets.py`），不需要 DDL；同一输出再次保存就是更新（`upsert_image_asset` 对已有路径保留 asset_id，读代码报告，`services/sidecar/src/media_workspace/db/assets.py`）。几条规则：
   - `register_image_file` 今天分几步提交，不是一个事务。链接的写入自成一个事务：先删掉这个 parent 已有的其他 `edit_source` 行，再写新行。唯一键是 (parent, child, relation_type)，不删的话同一输出换个源再存一次会留下两行。
   - 输出等于源（导出覆盖原图，`state/useEditorSave.js` 没有拦）时不写链接并提示，不然会出现 parent = child、recipe 指向已被覆盖像素的自环。
   - `edit_recipe=None` 的调用不碰已有链接。`renderBridge.handleEdit` 今天会注册两次（一次在 `saveEditedImage` 里，一次自己再注册、不带 recipe），第二次删掉，改用 `saveDocument` 返回的 assetId。
5. 覆盖同一输出路径且指纹变化时强制重新生成预览（N7）。
6. 拆图每个分片写一行，存同一份文档，`file.panel = { index, count }`，共用一个 `provenance.batchId`；Agent 的输出也写。
7. Sidecar 只校验：能解析、`kind == "afterframe.edit-recipe"`、`v` 是已知整数、≤ 256 KiB。

```json
{
  "kind": "afterframe.edit-recipe", "v": 1,
  "doc": { "schema": "afterframe.edit", "version": 2, "...": "..." },
  "file": { "format": "jpeg", "quality": 92, "width": 6000, "height": 4000,
            "panel": null, "fingerprint": { "size": 0, "mtimeMs": 0 } },
  "render": { "executor": "canvas2d", "app": "0.5.x", "maskKeys": { "depth": null } },
  "provenance": { "via": "editor", "batchId": null, "derivedFrom": null, "at": "2026-12-01T00:00:00Z" },
  "assets": ["<sha1>"]
}
```
信封里描述输出文件的字段叫 `file`（原来叫 `output`），免得和文档里的 `output` 阶段混淆。`render.executor` 取 5.5 的名字（只有几何、走 sharp 原生路径时记 `"sharp"`），以后用来判断旧 recipe 是哪个执行器渲染的；`maskKeys` 按蒙版 id 记派生键。渲染语义的版本在 `doc.photo.process` 里，不在信封里重复。一份输出一份文档，没有 recipe 链；`provenance.derivedFrom` 只作参考。

读取：
- `get-edit-recipe --asset-id` 返回 `{ source_asset_id, source_path, source_exists, source_changed, output_changed, outputKind /* null | "frame" | "split"，与 EditorView.outputKind 同义：null 就是只有照片 */, panel, recipe }`；`list-edit-outputs --asset-id` 返回某个源的全部输出（新的在前）。对应 IPC 与 MCP 工具 `get_edit_recipe`。
- `services/sidecar/src/media_workspace/db/maintenance.py` 的 `delete_image_asset_from_catalog` 删除资产时会删掉两端的 `asset_links`（已核对），所以 recipe 随输出一起消失；源被删时输出也失去 recipe（见风险）。
- edit-assets 的 GC 放进 sidecar 维护任务：只保留被任一 recipe 的 `assets` 引用的 sha1。

### 7.5 版本

- recipe 信封 `v` 与 `doc.version` 各自独立。`migrateDoc` 负责 doc v1 → v2（以后 v3）；按第 3 节「版本」的规则只读的 doc（版本、kind、某项的 `v` 或 `process` 新于当前应用，或这台机器做不了其中的调整、算不出被引用的派生蒙版）只能「编辑这个文件」，不覆盖写回。
- 旧版应用忽略 `recipe_json`，向前安全；目录 schema 不升级。是否为「这张照片的所有编辑版本」加 `asset_links(child_asset_id, relation_type)` 索引（schema 17）留作开放问题，表很小，先不加。
- 文档格式在 PR11 才对外冻结；之前的 PR 可以改字段而无需迁移（只有内存状态和用户模板，模板格式不变）。

### 7.6 再次编辑（拍板第 11 项）

- 打开有 `edit_source` 链接的资产时显示「由 <源> 编辑而来」，默认动作「从原图再次编辑」（拍板第 11 项的文案，en 与 zh-CN 都按它定）：打开源的渲染件，照片历史的基线取 `recipe.doc.photo`，输出历史的基线取 `recipe.doc.output`，快速保存路径设为该输出，保存时覆盖这个输出并更新 recipe。
- 落在哪个阶段：没有输出 → 照片阶段；边框 → 边框阶段，照片是固定的，「返回改照片」可用；拆图 → 拆图阶段。拆图分片再次编辑后保存时另写一组，不动旧文件（11.2 第 7 项）。
- 「编辑这个文件」：以该输出为新源开一份新文档，保存成它的 `<stem>_edited` 子版本（形成链）。
- `source_changed`：横幅提示；宽高比相差在 0.5% 内几何照用，否则重置几何、保留图层和调色，并提示；边框在进入时照常重新排版（拍板第 17 项）。
- 源缺失：只能「编辑这个文件」，并提供重新定位。
- `output_changed`（被外部改过）：覆盖前确认。
- 旧输出不回填 recipe（拍板第 11 项）：没有 `edit_source` 链接的版本打开时照旧，只能「编辑这个文件」。
- 「从原图再次编辑」是界面上常驻可见的控件（Inspector 与灯箱），不是悬停才出现。

### 7.7 模板

- 用户边框模板保持 `USER_TEMPLATE_VERSION = 1`，不迁移：它存的钉边与短边尺寸本来就是画布锚图层，持久化的边框文档就是「用户模板 v1 的形状（画布加钉边图层）加模板来历」。`applyTemplate(doc, tpl)` 与 `templateFromDoc(doc)` 取代 `layersFromTemplate`、`templateFromLayers` 里经 S2 绕的那一圈（`sizeS = 值 / 1920`）；PR1c 先去掉 `outputGeometry` 的 crop 参数和 `templateFromLayers` 里的 `cropX`，因为边框阶段的输入没有裁剪。
- 模板向前兼容：PR0d 把 glowBlur 和贴纸阴影、发光放进 `sizeS` 后，旧版应用（比如设置迁移到另一台还没升级的机器）只认它自己的 `TEXT_SIZE_FIELDS`，会把发光丢掉。所以写模板时 `sizeS` 和样式里的原值都写，读时优先 `sizeS`，版本号不升。`templateFromLayers` 的贴纸分支今天把贴纸阴影、发光存成样式原值，PR0d 一并改成相对 `heightS`。
- 内置模板仍生成可编辑图层（统一画布的既有决定）。因为比例补边和量出来的文字排版依赖 F 的形状，带机模的模板还随相机变（3.2「单位选择的理由」最后一条），`applyTemplate` 保留重新排版：触发时机是换比例、换机模、换相机和每次进入边框阶段；「边框开着时改裁剪、转向」这个触发没有了，输出阶段里改不了照片。模板给的画布默认值存在 `canvas.preset`。重新排版按拍板第 17 项保留用户的改动（7.3 的 `relayoutFrameDoc`）。
- `applyTemplate` 在一个输出历史条目里替换边框文档；编辑器、Agent 的 `apply_frame`、粘贴编辑、模板缩略图共用。

### 7.8 粘贴编辑（重启 PR #89，PR12）

- 剪贴板 `{ doc, include: { orient, angle, crop, adjustments, photoLayers, output } }`，来源可以是编辑器，也可以是网格里任意有 recipe 的资产（「拷贝编辑」）。按第 3 节「版本」只读的来源不能拷贝编辑。
- 对每个目标 `adaptDocument(doc, targetSource, include)`：沿用 #89 `pasteEdits.js` 的裁剪规则（转向后宽高比相同就用同一个归一化框，否则保持比例居中再 `constrainCrop`）；照片锚保持 (u, v)；边框文档在目标的成品照片上按目标的 EXIF 重新 `applyTemplate`；拆图区域保持 Fn。
- 调整与蒙版：`adjustments` 整个替换目标的列表（槽位和槽内顺序固定，3.6，替换不会因为顺序得出不同的图）。粘贴的调整、图层引用的 `masks` 项一起带上：派生类蒙版（今天只有深度）在目标上按目标的 renditionKey 懒计算；参数类蒙版（渐变）保持 S1n；画笔蒙版不复制（笔画是照着源照片画的），用到它的调整也不粘贴。id 与目标里留下的项撞了就重新编号，引用一并改写。
- 渲染用 `saveDocument`，顺序执行并让出主线程；只有几何的目标走 sharp 全分辨率；HEIC、RAW 走 `editSourceFor`。每个输出写 recipe，`provenance = { via: "paste", batchId }`。
- 「撤销粘贴」把该 `batchId` 的输出移到废纸篓（可恢复），执行前确认数量。

### 7.9 Agent

- 阶段对应：`crop_assets`、`add_text` 只碰照片阶段；`edit_asset` 跨两个阶段，几何和图层是照片阶段，`canvas.pad/bg` 是一份没有模板的边框；`apply_frame` 就是边框阶段。今天没有 MCP 拆图（40 个工具，e2e `08-mcp-http` 断言 40），Agent 碰不到拆图输出。
- `edit_asset` 新增 `recipe` 参数（EditDocument v2 子集：照片部分加 `output.kind = "frame"`，经 `normalizeDoc`；含登记了但没实现的 kind 时报错，按第 3 节「版本」会只读的 recipe 也报错并给出原因）；旧的简写参数经 `docFromAgentRecipe` 精确换算（3.4），字号仍是「转过的全幅宽的比例」、翻转仍是 S1 顺序，外部 Agent 的提示词不会失效（拍板第 13 项）。几何上 Agent 文档带 `overflow: true`，不给裁剪只给 `free_angle` 时仍输出与照片同尺寸、四角空着的图（JPEG 黑角，PNG 透明，同今天，3.4；拍板第 16 项）。返回值加 `outputKind`（同 7.4 的取值）。在 AfterFrame 做出来的版本上调 `edit_asset` 是链式的：它的坐标是那个文件的像素，源就是那个文件。
- `apply_frame` 的输入是该资产的成品照片。普通资产是单位几何的照片文档，渲染件按 `editSourceFor` 取，RAW 不再失败。AfterFrame 做出来、带 recipe 的版本：从原图按它 recipe 的照片部分重建，换上新的边框，原有的边框被替换，不会出现「框套框」；recipe 无法重放时（源缺失或变了，或者文档按第 3 节「版本」的规则只读：版本、kind、某项的 `v` 或 `process` 新于应用，含这台机器上没有执行器支持的调整，或有引用派生蒙版（深度、主体）的图层或调整而这台机器算不出来）退回「把文件当成照片直接加框」。结果加 `rebased` 与原因。拆图分片上 `apply_frame` 拒绝并给出清楚的错误；结果挂在原图的版本下（11.2 第 7 项）。
- `apply_frame` 的选项（背景、比例、照片、机模）改成套模板之后作用在边框文档上的命令：`src/agent/frameOptions.js` 变成 `frameOptionsToCommands`，按编辑器的规则（`adaptFrameColors`、`readableTextColor`）给边框图层换色，而不是改模板元素的样式。
- 纯色背景的两种写法：内置模板（`frameTemplates.js` 里全部 23 处）和改模板的 `withFrameOptions` 都写 `{ type: "solid", color }`，编辑器画布写 `{ mode: "solid", color }`（`components/BorderControls.jsx`），`generatePresetLayers` 把没有 `mode` 的模板背景转成 `{ color }`；`drawCanvasBackground` 只认 `mode` 和 `color`，所以三种都能画（已核对）。决定：模板格式不动，`normalizeDoc` 和 `applyTemplate` 读入时把 `type` 规范成 `mode`，文档里只出现 `mode`（3.1）；`frameOptions.js` 继续跟模板格式走。只改 `frameOptions.js` 会让 `apply_frame` 的输出和所有内置模板不一样，所以不那样修。
- `crop_assets` 的输出也写只有几何的 recipe：矩形模式在主进程里拼文档；比例模式走 sidecar 的 `create_derived_crop`（Pillow），由它自己写链接（框在 S1n、方向为单位元），或者改走主进程。`saveGeometry` 返回实际用的是哪份源（转码件时记 `rendition = "transcode"` 和转码件的方向）。
- 新增 `get_edit_recipe(asset_id)`；`get_asset` 加一段 edit_source 摘要。`electron/mcp/server.js` 的 `SERVER_INSTRUCTIONS`、`electron/mcp/tools/app.js` 里 `show_in_app` 的描述、`docs/agent-native-mcp.md` 更新：阶段模型、照片图层被裁在照片里（留白文字的归类）、scrim 的位置、`apply_frame` 替换而不叠加边框、RAW 可用、新增的 `quality` 参数（PR8）、`add_text` 不写 recipe，工具数改为 41（`docs/README.md` 索引里那一行同步改）。
- `add_text`（sidecar 的 Pillow 合成，字号以高度为基准，字体链也和编辑器不同）不改，在文档里写清单位差异；它的输出没有 recipe，只能「编辑这个文件」。
- MCP 拆图（`split_asset` 或 `recipe.output.kind = "split"`）暂不做，需要时另开。

## 8. 问题与 PR 的对应

31 条问题（F1 到 F31）、新发现（N1 起）和查漏补上的缺口，各自的核实结论、修正后的范围和归属哪个 PR，统一记在 [review/2026-12-01-编辑管线梳理.md](review/2026-12-01-编辑管线梳理.md)，修完在那里勾选。本文只讲怎么修。

## 9. 迁移步骤

通用要求（AGENTS.md）：每个 PR 在前一个合并后从 main 切出，不堆叠；在自己的 `.claude/worktrees/<名字>` 里做（不放 scratchpad），先链接 `node_modules`、`native/bin`、`native/exiftool`、深度模型；完成前跑 `npm run check` 和列出的 e2e（渲染端改动后先 `cd apps/desktop && npm run build`），PR 描述写明跑了哪些命令、输出是什么；新的用户可见行为都有 e2e；现有 spec 因有意的行为变化而改时在 PR 里说明，绝不为变绿放宽；所有新文案进 `src/i18n/locales/en/` 和 `zh-CN/`；改了 Swift 工具要 `npm run build:native`（用 Xcode 工具链），改了主进程或 sidecar 要提醒重启 dev。

新 e2e spec 的编号（下文的 121、123 到 134）只是占位，动手时取 main 上下一个空号。这些编号原本对照 617bc043 定，main 现在已经有 `121-stats-lens-padding.spec.js`（已核对 origin/main），所以这个前提不再成立。

依赖（不堆叠，所以下面每个箭头的前一个都要先合并进 main）：
- PR0a 到 PR0d 互相独立，随时可发，但要赶在用到它们的 PR 之前：PR0a → PR1b（Enter 用 `canExportSplit`）；PR0c → PR2（PR2 改的是 PR0c 换过的深度键）；PR0d → PR1c、PR2（两者的 e2e 用 `sampleComposedPixel`）。PR0e 并入 PR1b、PR1c。
- PR1 → PR1b → PR1c → PR1d。PR3 依赖 PR1b，可与 PR1c 并行开发（各自从 main 切）。PR2 依赖 PR1c（11.2 第 8 项）。
- PR5 依赖 PR1c：`docFromLegacy` 吃的是 PR1c 才有的照片、输出两份快照。
- PR6 依赖 PR1c、PR1d（拆图的 `basis` 已在 PR1d 删掉）、PR2（羽化 PR2 还在 `useSceneDepth` 里，PR6 移走）、PR5。
- PR7 依赖 PR6。
- PR8 依赖 PR7，也直接用到 PR1d（拆图的逐片目标建在 PR1d 上）、PR2（depthKey、`projectDepthAlpha`、`derivedStore`）、PR3（`renderPhotoRegion` 并进 photo-only 目标）。
- PR9 依赖 PR8，也用到 PR2（深度调试图走 PR2 的投影）。
- PR11 依赖 PR8（`saveDocument`）；PR12 依赖 PR11；PR13 必做，依赖 PR9。

为什么是这个顺序（目标是少写会被删的代码）：
- PR1b 在 PR1c 之前：「完成」先删掉整团烘焙代码（`promoteBakedSource`、`handleTextApply`、`bakeCrop` 和它们周围的状态），PR1c 就不用把它们带进两条历史；PR1b 的裁剪窗口视图原样成为照片阶段的视图。PR1b 有边框时保留今天的留白视图，避免写一套临时的第二图层基准（相对拍板的偏差，已接受，11.3）。
- PR1c 在 PR2 之前：PR2 只写 S3 一种遮罩投影，不写有留白的合成视图遮罩和 S4 的白边遮罩。
- PR1d 在 PR1c 之后：PR1c 先把拆图挪进输出阶段（行为不变，仍切 S2、有图层时仍禁用），PR1d 再换它切的东西。
- PR3 在 PR1b 之后：贴纸永远看不到烘焙过的源。

### PR0a 拆图 Enter 守卫（F16）
- 文件：`state/useSplitExport.js` 导出 `canExportSplit(ctx)`，条件今天等于按钮的禁用条件（`splitBlockedReason` 为空、有区域、分片数 ≥ 2、不在导出中）；`exportSplit` 入口、`EditorOverlay.jsx` 的 Enter、`components/SplitPanel.jsx` 的按钮都用它。
- 测试：e2e `33-split` 新用例：有文字图层时按 Enter 不写文件、显示原因。
- 行为：仅修 bug。函数和接线在 PR1d 保留，只去掉其中「有图层、留白」的条件，那时这个用例改成「有文字图层时 Enter 导出带文字的分片」（有意的行为变化，PR1d 里说明）。

### PR0b 机模叠放布局的圆角与阴影（F15）
- 文件：`render/saveImage.js` 的 `drawPhotoShadow`、`clipToPhoto` 传 `outShort`（PR1c 把这段搬进 `composeFrame` 时原样带过去）。
- 测试：e2e `100-frame-mockup` 新用例：大图、「机模 · 上下」模板、照片圆角，导出的照片角点像素等于背景色、阴影宽度与预览比例一致。
- 行为：仅修 bug。

### PR0c 深度缓存键（F29）
- 文件：`electron/ipc/depth.js` 的 `depthCachePath`：内置模型的 modelKey 字符串保持今天的文件名（缓存不失效）；自选模型改用 realpath 加包内文件 (相对路径, size, mtime) 摘要，并加前缀区分，不可能与内置撞键。PR2 升管线版本时统一换成 4.1 的 `bundled:<文件名>:<DEPTH_MODEL_VERSION>` 格式（那时所有缓存本来就要失效一次）。
- 测试：`electron/ipc/depth.test.js`：同名的两个自选模型键不同；与内置同名的自选模型键不同；原地替换后键变化；内置模型键不随应用路径和 mtime 变。
- 行为：自选模型的缓存失效一次；内置模型缓存不受影响。

### PR0d 发光与贴纸阴影的尺寸换算（F13）
- 文件：新 `src/components/editor/layerSizeFields.js`（PR5 时移进 `shared/editDocument.mjs`）；`imageMath.js` 的 `rescaleLayerSize`、`render/saveImage.js` 的 `mapLayer`、`state/useFrameTool.js` 的 `placeLayers`、`frameUserTemplates.js` 的 `TEXT_SIZE_FIELDS` 都改用它（文字加 `glowBlur`，贴纸加 `shadowX/Y/Blur`、`glowBlur`）。旧模板 `sizeS` 里没有 `glowBlur` 时保留样式里的原值，不能被 0 覆盖。`templateFromLayers` 的贴纸分支把阴影、发光改成相对 `heightS`；写模板时 `sizeS` 和样式原值都写（7.7 向前兼容）。`e2e/helpers/screenshot.js` 加 `sampleComposedPixel(app, page, fx, fy)`（基于 `captureElement`；窗口被遮挡时 `capturePage` 返回空图，6.5），PR1c、PR2 复用。
- 测试：`frameUserTemplates.test.js`（旧模板的发光不变）；新 `src/components/editor/imageMath.test.js`；e2e `19-editor-layers` 新用例：无留白、开发光，`sampleComposedPixel` 与保存像素在发光边缘一致；`54-frame-user-templates` 新用例：存一个带发光和贴纸阴影的模板，在另一张不同尺寸的照片上套用，发光和阴影按比例变化。
- 行为（拍板第 9 项）：发光和贴纸阴影随照片缩放，与字号同一基准。

### PR0e（并入 PR1b、PR1c）
照片阶段的 `hasPad` 捷径在 PR1b 删掉；边框阶段的输入没有裁剪，`placeLayers` 的 S2 换算（含 padZero 分支）在 PR1c 整段删掉，F14 从构造上不会再出现。

### PR1 共享几何模块（纯重构，无像素变化；定下 F11、F17、N9 的取整规则）
- 文件：新 `shared/editGeometry.mjs`、`shared/editGeometry.test.mjs`（加进 `test:electron`）；`electron/ipc/saveFile.js` 改为 import D4 与 `rotatedBounds`（继续导出 `rotatedBounds` 给它的测试）；`render/canvasHelpers.js` 的 `buildTransformedCanvas`、`cutRotatedCrop` 用模块的矩阵实现，取整保持今天的样子（`boxToPx`、`sharpLattice` 先只被新代码使用）；新增平台无关的 `workspace:rendition-info`（`electron/ipc/` 新文件、`shared/ipcChannels.mjs`、`src/api` 与 web 垫片），返回 2.5、4.1 定义的 `{ renditionKey, orientation, W0, H0, decodedPath }`；`electron/mcp/saveGeometry.js` 与 MCP `crop_assets` 改用模块求几何（参数形状不变）。
- 测试：5.4 第 1 条全部；`rendition-info` 单测（JPEG tag 6、HEIC irot、RAW 渲染件、转码缓存重生成后键不变）；`crop_assets` 带 free_angle 和不给裁剪的单测；`electron/ipc/saveFile.test.js` 不改且通过；`render/canvasHelpers.test.js`、`render/bakeCrop.test.js` 通过；e2e `06-save`、`18-editor-transform`、`107-straighten-save`、`108-mcp-crop-heic`、`111-canvas-save-worker`、`33-split`。
- 行为：无。

### PR1b 不烘焙的「完成」（F4、F7、F8、F23、F28，F2 的无留白分支，F11 的 `bakeCrop`，F22 的无留白情形，N10；原 PR10，原 PR0e 的照片阶段部分）
- 依赖：PR1、PR0a。
- 文件：
  - `components/CropPanel.jsx`：「应用」改「完成」。
  - `TextPanel.jsx`：去掉「应用」（文字、边框两种模式）。
  - `EditorOverlay.jsx`：删除 7.2 列出的烘焙代码；Enter：裁剪工具里是「完成」，拆图里导出（经 PR0a 的 `canExportSplit`），其他地方不响应；没有边框时文字、LUT 工具走裁剪窗口分支（留白为零，CSS 旋转在窗口内绕窗口中心），深度调试图挂在窗口里；`depthMaskGeom` 传 `dx = dy = 0, dw = dh = 1`、裁剪作为 `sx..sh`；`getFitTransformForState`、`resetViewToFit` 适配裁剪结果，在裁剪与其他工具之间切换、「完成」、改裁剪时重新适配；非裁剪工具里拖照片走视图平移（`beginOutputViewPan` 改名为视图平移，成为文字、LUT 工具里拖空白处的唯一行为）。
  - 删除 `render/bakeCrop.js`、`render/bakeCrop.test.js`。
  - `imageMath.js`：删 `hasPad` 捷径与 `bakeLayersIntoCrop`；`getOutputView` 的照片变体返回 `rect = contentRect`；`getBasePlacement` 去掉没人传的参数。
  - `state/useEditorViewport.js`：`outputView` 是裁剪结果。
  - `features/lut/renderer/useLutSource.js`：去掉 `sourceBaked` 与 `"baked"`；`features/lut/renderer/useLutTool.js`：`thumbBase` 先切到裁剪、按几何作键；ROI 生效时给 ROI 调色。
  - 新 `render/roiRaster.js`：ROI 栅格与它的 LRU（4.8）。
  - `state/useSplitExport.js`：`nativeSaveSourcePathRef` 换成 `sourcePath`，删「Apply 之后」的分支与注释。
  - `state/useTextTool.js`：`addTextLayer` 落在裁剪结果中心。
  - `editorTestApi.js`：去掉 `applyText`。
  - 编辑器头部菜单：「存为新版本并继续编辑」；en 与 zh-CN 文案。
- 测试：新 e2e `126-done-keeps-history.spec.js`（裁剪后「完成」退出工具、不清历史，撤销跨过它；裁剪工具里 Enter = 完成；边框工具里点模板再按 Enter 什么都不做（F8）；没有边框时文字工具显示裁剪结果、`outputRect` 等于内容矩形；紧裁剪预览的高频能量与导出相当，即 ROI 生效；文字面板没有「应用」；LUT 缩略图显示裁剪后的内容；LUT 工具里拖动不改导出裁剪；「存为新版本并继续编辑」注册版本并重开）；重写（意图变化在 PR 里说明）：`19-editor-layers` 的「Overlay layers」Apply 用例（加入、重排的 overlay 跨工具切换后仍在、出现在保存里，`sampleSourcePixel` 不变，即没有烘焙）、`114-text-apply-frame-font` 的第 1 个用例（在裁剪工具里加字、字体还没加载时直接保存，结果与字体加载后的保存逐像素相同；边框阶段的版本在 PR1c 加）、`18-editor-transform` 的「pad=0 时 outputRect === imageRect」（改为照片阶段 `outputRect` 等于裁剪结果矩形）；更新：`03-editor`、`41-text-layer-panel` 的辅助函数（基准改用 `outputRect`）、`04-sticker`（完成后检测）、`80-repaint-reference`（`sourcePath` 不再冻结在烘焙前的文件）、`33-split`、`67-lut`；ROI 内存上限的单测。`21-canvas-pad` 不改且通过（有边框时仍是留白视图）。
- 行为（拍板第 1、8 项）：「应用」不再烘焙、不清历史，改名「完成」；文字面板的「应用」去掉；没有边框时文字、LUT 工具显示裁剪结果（有边框时随 PR1c，11.3）；LUT 缩略图显示裁剪后的内容；新文字落在裁剪结果中心；Enter 在裁剪工具里是「完成」，在拆图里导出，其他工具里不响应；LUT 工具里拖动只平移视图；新增「存为新版本并继续编辑」。

### PR1c 两阶段与单向边框输出（F8 收尾、F12 边框部分、F14 边框部分、F9 边框部分、F2 合成视图分支，N2 的输出阶段部分、N11、N12、N14、N15、N16；4.6 取样）
- 依赖：PR1b、PR0d。
- 文件：
  - 阶段外壳：`EditorOverlay.jsx`（`stage`、`outputKind`，`enterOutput`、`backToPhoto`，`selectTool` 走它们、删掉按 `isFrameLayer` 过滤选择；合成视图只在 `stage === "output" && outputKind === "frame"` 时显示；输出阶段里关掉裁剪的滚轮和 `beginImagePan`；Enter、⌘S 按阶段路由；换照片的重置 effect 清输出文档、输出历史和成品照片缓存；「已编辑」标志；`useStickerImageCache` 吃两组图层；剪贴板按阶段；进入时重新适配；旁路工具在输出阶段隐藏；`splitBlockedReason` 暂时保留：拆图进了输出阶段但仍切 S2、有图层时仍禁用，到 PR1d 再换）；`editorTools.js`（两组，每行带 `stage`，未归位检查覆盖两组）；`components/ToolRail.jsx`（分隔线、「返回改照片」、输出阶段隐藏照片工具，testid 不变）。
  - 两条历史：`state/useEditorHistory.js` 参数化（6.3）；`state/editorStateModel.js`（`canvas`、`split` 移出照片快照，删 `canvas.scrim`，`stateEquals` 只比照片部分）；`presetCanvasRef` 进输出文档的 `canvas.preset`，换照片时清掉。
  - 成品照片：新 `render/finishedPhoto.js`（`renderPhoto`）、新 `render/composeFrame.js`（今天 `saveImage` 的留白分支）、新 `render/frameLayout.js`（2.4，取代 `resolveCanvasPad`、`mockupOutputScale` 的散用，`composeFrame`、`useFramePlacement`、`logoPlacement.js` 都从它拿几何）；`render/saveImage.js` 的编辑器入口按「只存成品照片 / 带边框」分派；`saveEditedImage` 今天的签名（一组图层、`canvas`、`canvasScrim`）原样留给 `src/agent/renderBridge.js` 的 `handleEdit` 用到 PR8：它内部仍按今天的单阶段次序画（照片、调色、scrim 压在内容矩形上、全部图层，留白里的图层照样画在留白里），不经 `renderPhoto`、`composeFrame`，所以「只给 scrim、不给留白」和「留白里放说明文字」的 MCP 输出在 PR1c 到 PR8 之间不变，PR8 改走 `docFromAgentRecipe` 后删掉这条旧入口；原生快速路径的条件改为没有照片图层、没有调色、没有边框；`buildOutputDepthMask` 去掉留白填白和清空内容矩形，遮罩在 S3 里算；`mapLayer` 把照片图层映射进 S3，边框图层从 F 的比例映射进 S4，不调色、不遮罩；`state/useSceneDepth.js` 的深度场版本和羽化进成品照片缓存键。
  - 边框吃成品照片：`state/useFrameTool.js`（删 `buildBaseCanvas`；输入换成 `finished = { photo, plain, key }`；缩略图按 `finished.key` 作键，删 `cropKey` 量化和 200 ms 防抖；`generatePresetLayers` 从 plain 采样；生成的层记 `preset.element` 和模板版本，不再在解构时丢掉元素序号；`useFrameTool` 和文字面板提交模板层的文字内容或样式时把字段名记进 `preset.overrides`（`adaptFrameColors` 的改色不记）；拖动、缩放、旋转一个模板层提交时把它的 `preset` 置 null，它从此是普通边框图层；删 `placeLayers` 的 S2 换算（含 padZero 分支），只留盖 `preset` 的那一步；`userTemplateLayers`、`saveTemplate` 在 F 上算、不带裁剪；新 `relayoutFrameDoc`（7.3）；`backToPhoto` 时用 `templateFromLayers` 的算法把边框图层折成钉边，再进入时 `relayoutFrameDoc` 用 `layersFromTemplate` 放回（6.4），这样测试 131 的「改过的文字保留样式」「拖过的 logo 钉在原来的边上」在 PR1c 就成立）；`state/useFramePlacement.js`（亮度取 plain，几何取 F；作用在边框图层栈上；`adaptFrameColors` 跳过用户改过的颜色；`handleLogoDrop` 先进边框阶段；占用区 = 边框图层加照片图层在 F 里的框）；`render/frameRender.js` 的 `renderFrame`、`frameUserTemplates.js` 的 `renderUserTemplate` 加 `sample` 参数；`frameUserTemplates.js` 的 `outputGeometry` 去掉 crop 参数、`templateFromLayers` 去掉 `cropX`；`logoPlacement.js` 在 F 的基准上算；`imageMath.js`（新 `getFrameView(F, canvas, view)`，只是 `frameLayout` 的结果乘上视图矩阵的薄包装，`effectiveCanvasPad` 去掉 crop 参数，`convertLayersBasis` 的留白一半删掉，`getOutputView` 的画布分支删掉）。
  - 删 `components/FrameBackgroundCanvas.jsx`、`components/MockupCanvas.jsx` 和 `previewContentRect`：边框阶段的底图由 `composeFrame` 画在一张画布上，`canvas[data-frame-background]`、`[data-frame-mockup][data-mockup-ready]`、`[data-frame-photo]` 这些 hook 挪到新元素上，断言含义不变。
  - 面板：`TextPanel.jsx`（删 `ownLayers` 过滤、`mergeOwnLayers` 调用、`data-frame-layers-hint` 提示和它的 `frame.inFrameTool` 文案、`styleSource` 里的 `isFrameLayer` 判断；边框模式的底栏：重置清掉边框、「返回改照片」；边框模式下 `StickerLayerInspector` 的 `hasSceneDepth` 传 false）；`EditorOverlay.jsx` 的 `layerReset` 去掉 `clearSceneDepth()`，文字面板的重置只清照片图层、不再清深度场（N15，6.3）；`text/textPanelLogic.js` 删 `mergeOwnLayers`；`TextCanvas.jsx` 删 `isLocked` 和合成视图的 `depthMaskGeom` 分支。
  - `setCanvasPreset` 变成一个输出历史条目，只替换模板层，用户的边框图层保留，scrim 放在边框图层栈的第 0 层并带 `preset`；`relayoutCanvas`、`changeMockup` 改走 `relayoutFrameDoc`。
  - `src/agent/renderBridge.js` 的 `handleFrame` 传 `sample = photo`（输出不变）；`handleEdit` 照旧调 `saveEditedImage` 的旧签名（见上面「成品照片」一项）。
  - 测试后门与辅助函数：6.5 的 PR1c 一条。
  - 文案（en、zh-CN）：「返回改照片」、边框重置、工具栏分组；删 `frame.inFrameTool`。
- 测试：
  - 新 e2e `129-output-stage.spec.js`：从工具栏和 `applyFramePreset` 进入边框阶段，照片工具隐藏、`setTool(照片工具)` 抛错，「返回改照片」可见；裁剪、加字、进边框、套 bar-id、改留白后撤销三次，边框没了，裁剪和照片文字不变；「返回改照片」后撤销能撤到文字；边框阶段里滚轮、横向滚动、空格拖动不改 `getState` 的裁剪和 `imageZoom`，Enter 什么都不写；边框保留时照片阶段不画留白、不画边框图层；照片阶段从访达拖进 logo 会进入边框阶段并放好。
  - 新 e2e `130-frame-finished-photo.spec.js`：照片阶段 1:1 裁剪、转 90°、强 LUT、一个标记文字，进边框套 bar-id；预览（`sampleComposedPixel`）和保存里的照片区域都等于不带边框保存同一份照片编辑（标记文字在内）；横条底色和边框文字像素严格等于模板颜色，即没被调色（P1）；保存用的是全分辨率成品照片（导出里照片区域的宽等于裁剪的像素宽，夹具 ≥ 3000 px，`getFinishedPhoto().full` 与之相等），进入阶段时内存里是预览档（`getFinishedPhoto().preview` 不超过舞台尺寸 × dpr），源文件夹和目录里没有多出文件；模糊、取色背景：照片边上放一大块白字，有字和没字两次保存的模糊留白相同，开 LUT 后留白颜色变化；边框文字自动配色不受照片文字影响；机模「屏幕」模板的显示屏上导出里有标记文字，并在屏幕边缘被裁掉；bar-id 缩略图的宽高比等于裁剪后的照片加横条。
  - 新 e2e `131-frame-reentry.spec.js`：套 bar-full，改模板里型号文字的内容和颜色，拖动一个模板 logo，加一段自由的边框文字；返回改照片，裁成 4:5、转 90°，再进入：留白、底色、模板保留，模板层在横条里重新排版，改过的文字保留内容和样式（拍板第 17 项），拖过的 logo 钉在原来的边上、不再跟模板走，自由文字还在；套着模板换比例、换机模时，用户加的边框文字和 logo 保留（11.2 第 6 项）。
  - 新 e2e `132-frame-no-depth.spec.js`：载入测试深度场，边框 logo 没有深度滑杆，保存出的边框文字和 logo 在近处也不被遮挡；同一会话里照片文字在成品照片里照样被遮挡；overlay-exif 的 scrim 压在照片文字上的像素按 11.2 第 3 项断言（scrim 压在照片文字上）。
  - `28-mcp-render` 新用例：`edit_asset` 只给 `canvas.scrim`、不给留白，以及 scrim 加留白加留白里的说明文字，两种输出都与今天相同（scrim 在照片之上、文字之下，说明文字在留白里），守住 `handleEdit` 走的旧签名，PR8 换实现时这个用例按 11.2 第 3、4 项改（scrim 压在照片文字上；留白里的说明文字转成边框图层，输出不变）。
  - 单测：`renderPhoto` 在不转向、无角度时与今天无留白的 `saveImage` 逐字节相同，其余情况 ≤ 1 级灰度；没有照片图层时 `composeFrame(renderPhoto(…))` 等于今天有留白的保存；两条历史不会跨阶段撤销，「返回改照片」保留输出历史的头。
  - 重写或更新（意图变化在 PR 里说明）：`21-canvas-pad` 整个 describe（留白只在边框阶段设；「加底边后文字仍在照片中心」和「留白撤销重做不漂移」改成导出检查：多次改留白和撤销重做后照片文字的质心仍在照片矩形中心，照片历史不变；「加边框后滚轮仍改变视图」改为只断言视图、历史长度不变；拖动平移改在边框阶段做）、`54-frame-user-templates`（「边框和文字工具各列自己的图层」改为：照片阶段不显示边框，重新进入后边框还在；「预设加自己的文字存成模板」改走 `backToPhoto`）、`19-editor-layers`（「套边框是一步原子撤销」用当前阶段的历史字段，并断言照片历史长度不变；「快速连续编辑合成一步」先 `backToPhoto`；scrim 用例从 `frameLayers` 读）、`56-brand-logos`（离开再进入改走 `backToPhoto`）、`80-frame-backgrounds`（hook；「文字背景圆角」先 `backToPhoto`，保存内容按 11.2 第 1 项（存带边框的那张））、`100-frame-mockup`（hook；「换比例后模板文字仍在画布上」的 id 变化断言换成位置断言，因为按拍板第 17 项重排可以保留 id）、`20-frame`（后门进入阶段；保存按全分辨率渲染成品照片，断言宽 3000）、`55-personal-logos`（F 的比例，没有裁剪的夹具上数值不变）、`114-text-apply-frame-font`（加边框阶段的用例：在裁剪工具里加字后马上进边框，预览和保存都用它自己的字体）、`33-split`、`58-edit-add-to-folder`、`68-remembered-choices`（`setTool("split")` 进入输出阶段；58 在拆图之后调 `setTool("ai")` 前先 `backToPhoto`）、`e2e-web/03-web-split`（入口）、`18-editor-transform`、`103-focus-rings`、`111-canvas-save-worker`、`06-save`。
- 行为（拍板，含 11.2 第二轮的几项）：编辑器分两个阶段，输出阶段里照片工具不可用；撤销按阶段；文字工具从不显示留白；边框预览（模糊、取色、机模、模板缩略图、边框文字配色）来自调过色、拉直过的照片；机模屏幕上能看到照片上的字；边框图层不受深度遮挡；照片文字被裁在照片边上（11.2 第 4 项）；scrim 压在照片文字上（11.2 第 3 项）；换比例、换机模时保留用户自己的边框文字和 logo（11.2 第 6 项）；「返回改照片」保留边框并在再进入时重排（拍板第 17 项）；换到下一张照片不再沿用上一张的模板默认值。

### PR1d 拆图成为成品照片上的单向输出（F16 收尾、N5、F12 的拆图缩略图（N13）、N17、F17 与 F18 的拆图部分、N9 的拆图部分）
- 依赖：PR1c（输出阶段外壳）、PR1（`boxToPx`、`sharpLattice`、`rasterize`）。
- 文件：
  - `EditorOverlay.jsx`：删 `splitBlockedReason`（连同 en、zh-CN 的 `split.layersBlocked`、`SplitPanel` 的 `blockedReason` 属性和 `split-blocked` 提示）；`splitSourceDims` 换成 `finishedDims`（`rasterize(frames, 1).size`，也就是 native 网格和画布渲染用的同一组整数）；尺寸标签的拆图分支改用 `SplitPanel` 显示的同一批分片算（今天取整方式和导出不同，可能差 1 px，还基于没裁剪的照片）；删 `splitCenter` 和拆图里的 CSS 旋转；拆图视图是成品照片预览栅格，字体、贴纸、深度场到了就重渲。
  - `state/useSplitTool.js`：边界是成品照片在屏幕上的矩形（宽高比取 `finishedDims`）；删 `basis`；区域存 Fn；第一次进入时取默认，再进入时宽高比变化不超过 0.5% 就保留区域，否则重取默认（11.2 第 5 项）。
  - `splitMath.js`：去掉所有 `freeAngle` 参数（`fitSplitRect` 变成轴对齐的先缩后夹，不再 import `cropExtentForAngle`）；`regionToPixels` 换成 `boxToPx`。
  - `components/SplitPanel.jsx`：缩略图切自成品照片预览栅格（今天切的是未调色、未拉直的 `transformedPreview`，开 LUT 或拉直时和导出不一样，已核对），`sourceDims` 是 `finishedDims`，覆盖率是成品照片的百分比。
  - `state/useSplitExport.js`：`canExportSplit` 去掉「有图层、留白」，加上「成品照片已渲染」；native 条件改为没有照片图层、没有调色，整数按 5.1 嵌进裁剪网格；画布路径全分辨率渲染一次成品照片再切片，用 `render/encodeCanvas.js` 的 worker 编码；降采样规则覆盖每一条画布路径。
  - `electron/ipc/saveFile.js` 的 `processAndSavePanels`：接受 `{ orient, angle, bounds, extract }` 整数，校验 `bounds = rotatedBounds(W2, H2, angle)`，不一致就记日志并拒绝，不自己重算；保留「解码一次再切片」和 `panelBoundaries`（`shared/splitGeometry.mjs` 不动）；分片路径去掉旧的 `quarterTurns`、翻转、区域参数；`buildRegionPipeline` 留给 `processAndSave` 和 `crop_assets`，到 PR8。
  - `state/editorStateModel.js`：拆图状态进输出模型，没有 `basis`。
  - 测试后门：6.5 的 PR1d 一条。
  - `docs/split-carousel-plan.md`（拆图忽略裁剪、不带图层）和 `docs/lut-plan.md`（Apply 之后画布路径支持拆图）里过时的说法，在这个 PR 里改掉。
- 测试：`33-split` 的「拉直过的照片也能无缝拆」重写（今天它其实没设角度）：tag 6 夹具加转 90°、翻转、拉直 7°、裁剪，分片拼起来等于同一张成品照片的单张保存（native 平均差 ≤ 1 级，canvas ≤ 2 级），分片宽度差 ≤ 1，高度相同；PR0a 的 Enter 用例按上面改；HEIC 用例的注释更新。新 e2e `133-split-finished-photo.spec.js`：文字、贴纸、overlay 加 LUT 后拆图，没有禁用提示，导出里有这些图层，文字像素保持图层颜色（不调色）而照片像素调过色，分片拼起来等于成品照片的保存；深度遮挡的区域在分片里露出照片；先裁剪再拆图，默认区域和自动分片数按裁剪后的尺寸，`split-panel-size` 等于文件尺寸；开 LUT 和角度时缩略图像素等于成品照片预览的对应像素；阶段流程（「返回改照片」保留比例、分片数、区域，改裁剪比例后按 11.2 第 5 项的规则，拆图里撤销撤不到裁剪，照片阶段的重置不动拆图设置，边框与拆图互斥）；Enter、⌘S 只在 `canExportSplit` 时导出；同一份只有几何的文档 native 与强制 canvas 的分片尺寸、位置相同、平均差 ≤ 1 级，含裁剪加角度，加一个文字图层就走 canvas（`lastPath`）；HEIC 加文字；降采样的源加文字图层时按约定提示，绝不悄悄导出预览尺寸的分片；RAW 进 LUT 工具换渲染件再回拆图，区域不变（N5）。另有：`e2e-web/03-web-split` 改入口并加一个带文字的拆图；`electron/ipc/saveFile.test.js` 用嵌进裁剪网格的整数 `extract` 切出的结果等于从成品照片栅格里切 R，`bounds` 不一致时拒绝；`splitMath.test.js` 去掉角度（删「旋转外接框放不下时缩小区域」那条），加一条和尺寸标签共用的 `boxToPx` 分片测试；`state/splitFallback.test.js` 扩到降采样规则覆盖每条画布路径（PR8 让 native 读解码那份之后整个删掉）；`58`、`68`。
- 行为（拍板第 14b、14c 项）：拆图切成品照片（裁剪、拉直、LUT、照片图层都在）；不再因为图层禁用；默认区域是整张成品照片（预设面板比例时取最大居中区域，11.2 第 5 项）；边缘分片可能挪 1 px（`boxToPx`）；有图层时 Enter 也导出。

### PR2 深度跟随编辑（用户报告的 bug：F1、F2、F3、F24、F25，N6）
- 依赖：PR1c（遮罩只投影到 S3；11.2 第 8 项）、PR0c（深度键）、PR0d（`sampleComposedPixel`）。
- 先测：用现有工具跑 tag 6 的 JPEG 和带 irot 的 HEIC，把结果（S0 还是 S1）写进 PR 描述。
- 文件：
  - `native/compute-depth.swift`：正立 CGImage 输入、stdout JSON 声明空间。
  - `electron/ipc/depth.js`：键加 `DEPTH_PIPELINE_VERSION = 2`，renditionKey 取自 `rendition-info`；工具输出改为找带前缀的那一行 JSON（今天固定取 `lines[1]`）；元数据写进 PNG tEXt 块（`pruneToBudget` 只认 `*.png`），返回 `space`、`renditionKey`、`modelKey`。
  - 新 `derived/derivedStore.js`（ROI 和成品照片的小缓存并进来）。
  - `state/useSceneDepth.js`：按 renditionKey 走仓库，记下结果里的 `modelKey`（PR5 的 `docFromLegacy` 要用，3.4；羽化仍在这里，PR6 移走）。
  - 新 `render/depthProjection.js`；`render/canvasHelpers.js` 的 `buildDepthMaskCanvas` 改为调用它。
  - `render/finishedPhoto.js` 的遮罩改用 `M(S1→S3)`。
  - `TextCanvas.jsx`：`depthMaskGeom` 换成 `depthMask { matrix, width, height, clip }`，`getMaskUrl` 按矩阵缓存。
  - `EditorOverlay.jsx`：深度调试图 effect、照片阶段视图的遮罩矩阵 `View(S3) · M(S1→S3)`、渲染件切换的查找。
  - `editorTestApi.js`：`getLayerMask(id)`（6.5）。
  - 所有矩阵来自 `makeFrames(geometryFromLegacy(editorState), …)`，不需要文档。
- 测试：vitest `render/depthProjection.test.js`（四象限质心，8 个 D4 × 角度 {0, 12.5, -30} × 裁剪）；node `electron/ipc/depth.test.js`（版本进键、带前缀行的解析、PNG 元数据读写、旧条目未命中、预算清理）；新 e2e `121-depth-follows-geometry.spec.js`（`loadTestDepth` 左近右远的合成场，全宽文字 z = 0.5；用例：转 90°、水平翻、垂直翻、拉直 12°、拉直后平移视图、裁剪、带边框保存时照片文字在成品照片里被遮挡而边框文字不被遮挡；断言 `getLayerMask` 与 `sampleComposedPixel` 的预览、保存像素三者一致且落在预测的一侧）；`07-depth` 扩展 tag 6 JPEG 与 HEIC（真模型，近处物体在原图一侧，深度近处一侧对得上）；`19-editor-layers`、`114-text-apply-frame-font`、`132-frame-no-depth`。
- 行为（拍板第 12 项）：深度遮挡跟随旋转、镜像、拉直、裁剪（修 bug）；升级后每张照片的深度重算一次（约 2 秒）。

### PR3 贴纸从渲染像素检测（用户报告的 bug：F5、F6、F26、F27）
- 依赖：PR1b（「完成」不烘焙，贴纸永远面对真实渲染件；renditionKey 来自 PR1 的 `rendition-info`，不依赖 PR2，Windows 上也成立）。
- 文件：
  - `features/sticker/electron/stickers.js`：`workspace:sticker-detect` 收 `{ pngBytes }`，写 scratch `input.png`，像素级最小尺寸检查，去掉 sharp。
  - 新 `render/renderPhotoRegion.js`（PR8 时变成照片计划的 photo-only 目标）。
  - `features/sticker/renderer/StickerPanel.jsx`：`handleDetect` 先渲染输入。
  - `features/sticker/renderer/StickerRegionOverlay.jsx`：在工作区上画，输出 `{ cx, cy, w, h }`。
  - `features/sticker/renderer/useStickerTool.js`：选区按 (itemKey, renditionKey, geometryKey) 失效，重新打开同一张照片、没有 asset_id 的照片也清掉。
  - `EditorOverlay.jsx`：把 `Frames` 和视图传给叠加层；贴纸工具保留工作区视图。
- 测试：`features/sticker/electron/stickers.test.js`（字节路径、过小、无 sharp）；e2e `04-sticker` 扩展：tag 6 夹具（角落里一个彩色主体）加转向加镜像加选区，抠图内容与比例对应画出的选区，转向后选区清空，无选区时用裁剪框；`37-heic-import` 新增 HEIC 选区检测；`43-sticker-library` 通过。
- 行为（拍板第 10 项）：无选区时检测裁剪后的内容；抠图跟随转向、镜像、拉直；输入长边上限 4096；不含 LUT。

### PR4（取消）
拍板第 2 项不做过渡修复；F7、F8 由紧跟 PR1 的 PR1b 修（7.1）。

### PR5 编辑文档模块与适配器（UI 不用）
- 依赖：PR1c（`docFromLegacy` 吃 PR1c 才有的两份快照）。
- 文件：新 `shared/editDocument.mjs`（两部分的 schema、`normalizeDoc`、`validateDoc`、`migrateDoc`、`docEquals`、`LAYER_SIZE_FIELDS`）、`shared/editDocument.test.mjs`（加进 `test:electron`）、`doc/migrate.js`（`docFromLegacy` 吃照片、输出两份快照；`docFromAgentRecipe`）、`doc/commands.js`、`doc/projectLayers.js`（先只给测试用）；`layerSizeFields.js` 并入 `LAYER_SIZE_FIELDS`。这一步定格式：3.6 的 `adjustments`、`masks`、`MaskRef`、管线槽位表（今天只实现 lut、depth，其余 kind 登记不实现），每项的 `v`，`photo.process`，`geometry.warp`；第 3 节「版本」的只读规则（`normalizeDoc` 返回 `readOnly`）；3.4 的迁移（`docFromLegacy` 多吃一个 `depth`）。
- 测试：照片图层、边框图层每种类型的 v1 → v2 → v1 往返误差 ≤ 1e-9；`validateDoc` 不变量（id 唯一、`MaskRef` 不悬空、指向深度蒙版时有 z、`v` 是正整数）；`stableHash` 稳定，键里不带 id（同一份编辑换了 id 键不变）；`state.lut`、`zPosition`、羽化迁成 `adjustments[0]`（id 固定为 `"lut"`，`hash: null`）、`occlusion`、深度蒙版，含 `zPosition = 0`，以及有 `zPosition < 1` 的图层但没有深度场时也建深度蒙版、引用不悬空；不认识的字段和项往返后原样保留；不认识的 kind、更新的 `v`、更新的 `process`、非空的 `warp` 都只读打开并给出原因；MCP 简写迁移夹具（没有留白时全是照片图层；有留白时中心在内容外的层变成钉边的边框图层；scrim；只给 `free_angle` 时 `overflow`）。
- 行为：无。

### PR6 文档化撤销历史，视图移出（F10、F21、N2、N4、N8）
- 依赖：PR1c、PR1d、PR2、PR5。
- 文件：新 `state/useEditDocument.js`（取代参数化后的 `state/useEditorHistory.js`；每个阶段一个实例，照片那份带 `cropView`）、`state/useEditorView.js`；新 `doc/blobStore.js`（按 sha1 的内存 blob 仓库：手写贴纸的 `data:` URL 换成 sha1 引用，历史条目和文档里只存引用；PR11 的 `collectEditAssets` 从这里取像素，N8）；删除 `state/rebaseViewport.js` 及其测试（由视图测试取代）；`state/useCropTool.js`（手势写文档和视图，删除重映射 effect）；`state/useViewportWheel.js`（竖向 = 视图缩放；横向 = 仅裁剪工具里平移框下照片）；`state/useEditorViewport.js`（`normalizedCrop` 由文档推导）；拆图状态挪进输出文档（`basis` 已在 PR1d 删掉）；`useSceneDepth` 的羽化移进 `doc.photo.masks` 里深度蒙版的 `feather`（「柔和」滑杆写它；还没有深度蒙版时滑杆显示默认值 0.08，第一次拖动时建 `{ id: "depth", kind: "depth", v: 1, feather, model }`，和这次拖动同一步历史）；`state/useEditorSave.js` 与保存参数读 `documentRef`；`features/lut/renderer/useLutTool.js` 的调色读同一快照的 `doc.photo.adjustments`；`editorTestApi.js`（6.5 的 PR6 一条）。
- 图层：这一步照片图层仍保持 v1 形状（S2 全幅比例，深度仍是 `zPosition`），边框图层仍是 F 的比例，PR7 才换成锚点和 `occlusion`。
- 测试：vitest 手势数学（屏幕 → 文档 → 屏幕恒等、视口变化不变、与 `clampImagePlacement` 在大窗口下一致到 1e-6）；新 e2e `123-editor-resize-history.spec.js`（历史中途缩放窗口，撤销后归一化裁剪不变，缩放后「重置」正确）；`03-editor`、`18-editor-transform`、`40-crop-mouse`（「滚轮是工作区缩放」不再加一步历史）、`109-wheel-zoom`（滚轮缩放不再进撤销，复位改为设视图而不是连按撤销；spec 更新并说明）、`21-canvas-pad`、`33-split`、`90-edit-survives-window-blur`、`91-ui-scale`、`19-editor-layers`、`06-save`。
- 行为（拍板第 7 项）：滚轮缩放不进撤销；裁剪工具之外横向滚动只平移视图；羽化可撤销。

### PR7 图层锚点与 D4 命令（F9、F13 收尾、F22、N1、N3）
- 依赖：PR6。
- 文件：`doc/projectLayers.js` 投入使用；`imageMath.js` 删除 `layersToDisplay`、`layersFromDisplay`、`convertLayersBasis`（剩下的一半）、`rescaleLayerSize`；`TextCanvas.jsx`、`TextPanel.jsx` 吃解析后的图层；`state/useTextTool.js` 与 `TextPanel` 加字用 `anchorAtContentCentre`；钉边成为文档里边框图层的存法（PR1c 起离开阶段已经折叠，这里把它定成文档字段，写 recipe 时也用它；阶段内仍按 F 的比例）；`frameUserTemplates.js` 直接按钉边套用、保存；`components/CropPanel.jsx` 的按钮改为 `turnGeometry`、`mirrorGeometry` 的一次性动作；`useCropTool.commitTransform` 删除（保留裁剪与角度）；`render/finishedPhoto.js` 的映射改为 `projectPhotoLayer`，`render/composeFrame.js` 改为 `projectFrameLayer`；`src/agent/renderBridge.js` 的 `handleEdit` 这一步不动，仍走 `saveEditedImage` 的旧签名（PR1c），PR8 一次换成 `docFromAgentRecipe` 加 `saveDocument`；`logoPlacement.js` 的 `layerBoxes`、`swapLogo` 改取 `projectFrameLayer` 的 S4 结果；`state/useFramePlacement.js` 的几何从 `frameLayout` 取；`TextPanel.jsx` 的 `TEXT_STYLE_PREF` 换新键、按锚点单位读写（3.2）；边框贴纸存 `height`；拍板第 17 项的 `preset.overrides` 成为文档的一部分；照片图层的 `zPosition` 换成 `occlusion`（`MaskRef`，3.2）：`StickerLayerInspector`、`TextPanel` 的深度滑杆写 `occlusion.z`，拉到 100% 写 null，第一次设 z < 1 时如果还没有深度蒙版就建一个（默认羽化，同 PR6）；`render/finishedPhoto.js` 和 `TextCanvas.jsx` 的遮罩改读 `occlusion` 引用的蒙版。
- 测试：vitest `doc/projectLayers.test.js`（照片图层 D4 × 角度 × 裁剪往返，边框图层 × 留白 × 机模；分辨率无关）、`frameUserTemplates.test.js`、`logoPlacement.test.js`；`100-frame-mockup` 新用例：套内置模板后换相机，边框层重新排版且不落到照片上；新 e2e `124-layers-follow-turns.spec.js`（彩色标记上的照片文字在转向、镜像、拉直后仍在标记上、相对大小不变；边框文字在「返回改照片、转向、改裁剪、再进入」后仍在留白里；保存探针）；更新 `18-editor-transform`（转向保留裁剪、比例互换，翻转按屏幕轴，PR 里说明）；`55-personal-logos`、`56-brand-logos` 的边框位置断言改在输出空间写（`frameLayers[].box`）；`19-editor-layers`、`114-text-apply-frame-font`（今天用到 `zPosition` 的两个 spec，已核对）、`20-frame`、`41-text-layer-panel`、`54-frame-user-templates`、`100-frame-mockup`、`112-text-save-font`、`113-font-kerning`、`21-canvas-pad`、`26-mcp-parity`。
- 行为（拍板第 3、4、5、6、15 项）：照片图层的位置跟随转向、镜像、拉直，字形正立；转向保留裁剪与角度，比例互换（2.35:1 存成自定义）；镜像取反角度；翻转按钮按屏幕轴、变为一次性动作。

### PR8 两遍渲染计划覆盖所有输出（F11、F17、F18、F20、F31、N9、N18）
- 依赖：PR7，也直接用到 PR1d、PR2、PR3（第 9 节「依赖」）。
- 文件：新 `render/renderPlan.js`（`planPhoto`、`planOutput`，调整按 3.6 的槽位和槽内顺序排，图层和调整的蒙版引用解析成 `ResolvedMask`）、`render/executePlan.js` 与 `render/executors/`（5.5 的接口、`canvas2d` 执行器和每份文档选一次的选择规则）、sharp 适配器（从 `plan.photo.sharp` 推出 `processAndSave` 的参数，不放进 `render/executors/`，5.1）、`render/saveDocument.js`（`render/saveImage.js` 删除或变成薄包装）、`render/encodeOutput.js`（`encodeCanvas` 加 quality；WebP 目标把原始 RGBA 交给 sharp 只编码一次，不先编一张全尺寸 PNG 再过 IPC）；`render/finishedPhoto.js`、`render/composeFrame.js` 改为执行计划；`frameRender.renderFrame`、`frameUserTemplates.renderUserTemplate`、`useFrameTool` 的缩略图改走输出计划的 thumbnail 目标；`frameRender` 的 `adjust` 和自适应对比由 `applyTemplate` 算好写进图层（4.6）；`apply_frame`、`crop_assets` 的源走 `editSourceFor` / `withRawHdPreviews`；Agent 文档的 `overflow`（3.4）；降采样的源按预览档处理（2.5）；`electron/ipc/saveFile.js` 的 `processAndSave` 接受计划整数与 quality；`state/useSplitExport.js` 的画布路径改成每片一个计划目标，主进程读渲染端解码的那份后 HEIC、PSD 走 native，删 `SHARP_UNREADABLE_FAMILIES`、`canvasFallbackAllowed` 和 `state/splitFallback.test.js`；`src/agent/renderBridge.js`（`handleEdit` 经 `docFromAgentRecipe` 走 `saveDocument`，删掉 `saveEditedImage` 的旧签名和 `canvasScrim` 参数；`handleFrame` 在资产的成品照片上建边框文档、走 `saveDocument`，拼图走 `encodeOutput`）；`src/agent/frameOptions.js` 变成 `frameOptionsToCommands`，纯色背景按 7.9 的格式决定（`normalizeDoc`、`applyTemplate` 读入时 `type` → `mode`）；`electron/mcp/tools/render.js` 给 `edit_asset`、`apply_frame` 的 inputSchema 加 `quality`（今天两者都没有这个参数，`handleEdit` 解构出的 `quality` 永远是 undefined），经 `askRenderer` 转给渲染端，`electron/mcp/toolSchemas.test.js` 覆盖它；新 `src/components/editor/editSource.js`（从 `EditorOverlay` 的 `resolvedSourcePath` 移出 `editSourceFor(item)`）；`renderPhotoRegion` 并入 photo-only 目标。
- 测试：vitest `render/renderPlan.test.js` 快照（5.4 第 2 条，含打乱 `adjustments` 数组后计划不变）；vitest `render/executors/index.test.js`（`canvas2d` 只支持第 5 槽的 LUT 和 process 1；同一份文档的预览和保存选到同一个执行器；没有执行器支持时返回只读和原因，不在建计划时报错；执行器保存中途失败时报错，不换执行器）；sharp 适配器单测（只有几何时参数从 `plan.photo.sharp` 推出、与今天 `processAndSave` 的参数相同；有启用的调整或照片图层时不走 sharp）；`electron/ipc/saveFile.test.js` 扩展角度、贴边、中心网格断言；`src/agent/frameOptions.test.js` 重写，与编辑器边框面板的结果一致；e2e `06-save`、`107-straighten-save`（收紧为标记位置加平均差 ≤ 1 级）、`111-canvas-save-worker`、`33-split`、`67-lut`、`80-frame-backgrounds`、`100-frame-mockup`、`54-frame-user-templates`、`20-frame`、`28-mcp-render`（新增 RAW 的 `edit_asset`、`apply_frame`，新的 `quality` 参数改变文件大小；不给裁剪只给 `free_angle` 时输出与今天相同：与照片同尺寸，JPEG 四角是黑的，`format: "png"` 时四角透明；留白里的说明文字有像素断言，按 11.2 第 4 项（转成边框图层，输出不变）；PR1c 加的 scrim 用例按 11.2 第 3 项改）、`26-mcp-parity`、`09-agent-bridge`、`27-agent-mcp`、`108-mcp-crop-heic`（新增 RAW 的 `crop_assets`）、`112-text-save-font`、`63-save-dialog`（WebP 只编码一次）。
- 行为：拉直导出最多 1 px 的对齐变化；WebP 只编码一次；`edit_asset`、`apply_frame` 新增 `quality` 参数，RAW 可用；`apply_frame` 按编辑器的规则给边框文字换色。

### PR9 照片阶段预览走计划（F19、F31 预览侧）
- 依赖：PR8，也用到 PR2（深度调试图走 PR2 的投影）。
- 文件：新 `components/PlanCanvas.jsx` 画照片计划的 view 目标（裁剪结果、调色、拉直、ROI 档、深度调试图）；边框阶段的底图从直接调 `composeFrame` 换成输出计划的 view 目标（同一个函数）；`TextCanvas.jsx` 的输入换成 S3 或 S4 矩形、解析后的图层、遮罩；新 `render/stickerOutline.js`，`render/drawLayers.js`、`features/sticker/renderer/StickerPanel.jsx` 的 `bakeOutline` 与 `OutlinePreview`、`TextCanvas` 的贴纸共用；渲染时贴纸尺寸以解码出来的图片为准，`features/sticker/electron/stickers.js` 新存的条目记录加描边后的实际尺寸（旧条目、旧图层、v1 模板不回填）；`features/lut/renderer/LutPanel.jsx` 缩略图底图用 contentKey0（LUT 之前，photo-only 的 `stage: "before-lut"`）；`editorTestApi.renderPreviewAt`。
- 测试：新 e2e `125-preview-export-parity.spec.js`（5.4 第 4 条的两个夹具；先只比底图，图层用 `sampleComposedPixel` 截屏比，PR13 再并进来）；`113-font-kerning`、`41-text-layer-panel`、`115-focus-layers`、`80-frame-backgrounds`、`100-frame-mockup`、`67-lut`、`43-sticker-library`、`24-handwriting`、`21-canvas-pad`；`scripts/bench-editor/` 拖动帧时间前后对比写进 PR。
- 行为：预览描边与导出同一算法（大描边不再被裁、角变圆）。

### PR10（并入 PR1b）
非破坏性「完成」提前到 PR1 之后，内容见 PR1b 和 7.2。

### PR11 recipe 持久化、再次编辑与 MCP（F30、F20 收尾、N7、N8）
- 依赖：PR8（`saveDocument`）。
- 文件：
  - Sidecar：`services/sidecar/src/media_workspace/derived.py`（`register_image_file(edit_recipe=None)`，同事务 `link_assets`；指纹变化强制重生预览；`create_derived_crop` 写只有几何的 recipe）、`services/sidecar/src/media_workspace/cli.py`（`quick-register --edit-recipe-file`、`get-edit-recipe`、`list-edit-outputs`）、db 帮助函数、`services/sidecar/src/media_workspace/db/maintenance.py`（edit-assets GC）。
  - Electron：`electron/sidecar/commands.js`、`electron/ipc/assets.js`（`quickRegister(savePath, originPath, { collageSourceIds, editRecipe })` 写临时文件）、新 `electron/ipc/editAssets.js`、`shared/ipcChannels.mjs`、`src/api` 的浏览器垫片（无目录时门控掉）；`src/components/CollageOverlay.jsx` 的两处调用和 `src/agent/renderBridge.js` 的 `handleCollage` 改用选项对象。
  - 渲染端：`saveDocument`、拆图分片（`file.panel`、`batchId`）、`renderBridge` 传信封（`handleEdit` 只注册一次）；Inspector 与灯箱的「从原图再次编辑」控件（常驻可见，en 与 zh-CN 文案）；编辑器载入 recipe，两条历史各取基线，落在对应的阶段（7.6）；载入时按第 3 节「版本」判断只读，只读时只给「编辑这个文件」并写明原因（en 与 zh-CN 文案）。
  - MCP：`electron/mcp/tools/render.js`（`edit_asset` 加 `recipe`，拒绝登记了但没实现的 kind，第 3 节「版本」；返回 `outputKind`；`apply_frame` 按 7.9 重建或退回直接加框，返回 `rebased`）、`electron/mcp/tools/browse.js`（新工具 `get_edit_recipe`，`get_asset` 加摘要）、`electron/mcp/tools/assets.js`（`crop_assets` 矩形模式写 recipe）、`electron/mcp/saveGeometry.js`（返回实际用的源）、`electron/mcp/server.js`、`electron/mcp/tools/app.js`；更新 `docs/agent-native-mcp.md`，`docs/README.md` 索引里 agent-native-mcp.md 那一行的工具数同步改成 41。
- 测试：新 `tests/test_edit_recipe.py`（更新、覆盖、RAW 原件、删除级联、大小上限、错误 kind、同一输出换个源再存只剩一行、输出等于源时不写链接、`edit_recipe=None` 不碰已有链接、旧版本 recipe 经 `migrateDoc` 能打开；输出为边框、拆图的 recipe 原样存取；带拼图 id 又带 recipe 的 quick-register；同一路径再存保留 asset_id、只有一行；比例模式写只有几何的 recipe）；`editAssets` 单测（库贴纸、我的 logo 都复制进来，删掉库贴纸后 recipe 仍能渲染）；`apiSurface`、`ipcChannels` 一致性；`toolSchemas.test` 覆盖新参数，`edit_asset` 的 `recipe` 里有 `exposure` 调整（登记了但没实现）时报错；新 e2e `127-edit-recipe.spec.js`（裁剪加 LUT 加文字加手写贴纸保存，链接存在，「从原图再次编辑」恢复 `getDocument()`（除 id 与路径外深相等），再保存覆盖同一文件并更新链接；带边框的保存再次编辑时落在边框阶段，「返回改照片」改裁剪再保存，边框重新排版，更新的是同一个输出；只有照片的输出在照片阶段再次编辑；拆图导出写 N 行、共用文档和 batchId，分片再次编辑落在拆图阶段；recipe 里有当前应用不认识的 kind 或更新的 `v` 时只能「编辑这个文件」，保存不改写原 recipe）；新 e2e `134-mcp-two-stage.spec.js`（`edit_asset` 带裁剪、照片内文字、留白里的说明文字和留白，`get_edit_recipe` 给出照片部分和边框部分；`edit_asset` 之后在它的输出上 `apply_frame`，recipe 的源是原图、`rebased: true`、照片区域与编辑输出一致；连续两次 `apply_frame` 第二次替换边框；在 recipe 里有大块白字的资产上用模糊、取色背景，留白等于没有这段字的照片，机模屏幕上能看到字；在拆图分片上 `apply_frame` 按 11.2 第 7 项（拒绝并报错）；`show_in_app` 打开 `apply_frame` 的输出时落在边框阶段，保存覆盖同一路径、同一 asset_id、只有一行）；`08-mcp-http`（工具数改为 41，有意的变化）、`06-save`、`58-edit-add-to-folder`、`63-save-dialog`、`74-version-navigation`、`28-mcp-render`、`27-agent-mcp`。
- 行为（拍板第 11、13 项）：目录为每次新保存存 recipe；打开编辑过的版本默认「从原图再次编辑」，并落在对应的阶段；旧输出不回填；`apply_frame` 在 AfterFrame 版本上替换而不叠加边框（11.2 第 7 项）；新增 `get_edit_recipe`。

### PR12 粘贴编辑与模板片段（重启 #89；F30 收尾）
- 依赖：PR11。
- 文件：从 `feat/paste-edits` 挑出 `pasteEdits.js` 与 `imageDisplaySize`；新 `doc/adaptDocument.js`（7.8）；网格「拷贝编辑 / 粘贴编辑」；批量渲染与 `batchId`；「撤销粘贴」。
- 测试：新 e2e `128-paste-edits.spec.js`（不同宽高比、不同 EXIF 的目标；带边框的编辑粘贴后边框按目标重新排版；从已保存资产拷贝；撤销粘贴）。
- 行为（拍板）：默认粘贴范围。

### PR13（必做）图层改为画布绘制（F19 收尾；2026-12-01 从可选改为必做，11.4）
- 依赖：PR9；前提是 PR9 的一致性 spec 与 bench 稳定。
- 文件：`TextCanvas.jsx` 的 `TextLayerEl`、`StickerLayerEl`、`OverlayLayerEl` 只留命中框；图层像素由执行器画进 `PlanCanvas` 的图层层（底图与图层分层缓存，拖动只重画图层层）；`render/drawLayers.js` 成为唯一的图层画法；删 `TextCanvas` 的 `depthMask`、`getMaskUrl` 与 CSS mask（遮罩由执行器按 `plan.layers[].mask` 合成，4.3）；`editorTestApi.getLayerMask` 改读执行器的遮罩栅格（6.5）。编辑态（5.3）：画布一直画正在输入的图层，每次输入重画图层层；contentEditable 是透明的，只提供光标和选区；字形位置来自画布的测量，DOM 里不再有文字的描边、阴影、发光样式。
- 测试：`125-preview-export-parity` 把图层并进 `renderPreviewAt`：文字、贴纸、描边、发光、深度遮挡的图层（5.4 第 4 条）；新用例「编辑中与失焦后像素相同」（同一个带描边、发光、深度遮挡的文字图层，进入编辑和失焦后 `renderPreviewAt` 逐像素相同）、「光标落在画布字形之间」（在字中间点一下，光标的屏幕位置落在画布量出的相邻两个字形之间）；`113-font-kerning`（字形框不跳）、`115-focus-layers`、`41-text-layer-panel`、`19-editor-layers`；`scripts/bench-editor/` 拖动帧时间预算。
- 行为：预览里的文字、贴纸与导出用同一套画法，编辑中也是（F19 的根子拔掉）。

## 10. 风险

- **范围**：十几个顺序 PR 都要动 1619 行的 `EditorOverlay.jsx` 和约 30 个金标准 e2e。缓解：`docFromLegacy`、`legacyFromDoc` 适配器与 `getState()` 推导字段让每步只换一个使用方；每步都能单独发布。
- **PR1c 是最大的一步**：阶段外壳、两条历史、成品照片渲染、边框改吃成品照片，外加十几个 spec 的重写。缓解：先落 `renderPhoto` 与今天保存逐字节相同的单测，再换使用方；测试后门在输出阶段里对照片工具抛错，旧 spec 会响亮地失败；hook 名字保留，断言含义不变。
- **顺序依赖**：不能堆叠，每步合并后才切下一步，整体周期长；PR0a 到 PR0d 随时可发，但要赶在用到它们的 PR 之前（PR0a 在 PR1b 前，PR0d 在 PR1c 前，PR0c 在 PR2 前）；PR3 在 PR1b 之后可与 PR1c 并行开发。
- **深度修复推迟**：用户报告的深度问题排在 PR1、PR1b、PR1c 之后（11.2 第 8 项）。
- **成品照片的时延与内存**：预览档约 3 MP，两张栅格各约 13 MB，进入输出阶段估计 150 ms 以内（读代码报告的估算，未实测，PR1c 用 `scripts/bench-editor/` 量）；全分辨率保存时按 5.1 不同时留两张整幅栅格；有图层或 LUT 的全景图拆图走画布路径，会碰到 Chromium 的画布尺寸和面积上限（没在代码里核对），PR8 的逐片目标之前要给清楚的报错，不能悄悄导出预览尺寸。
- **字体、贴纸未就绪**：成品照片要等字体和贴纸图片，渲染后查陈旧结果（4.1）；否则输出阶段里的照片文字会是回退字体。
- **预览观感与性能（PR9）**：照片阶段的预览从 DOM 加 CSS 换成画布，2200 px 预览、dpr 2、拖动时重画。缓解：底图换成画布，图层仍是 DOM；`scripts/bench-editor/` 前后对比；一致性 spec 先绿再删旧组件。
- **ROI 内存（PR1b）**：GFX 11648×8735 这类源；`sourceImage` 今天已是全分辨率解码（解码失败退回的 2200 px 降采样源除外，按预览档处理，见 2.5），ROI 只是它的子区域重采样，但要有 LRU 预算（建议 256 MB）和量化，避免拖动时反复重建。
- **重采样一致性**：libvips 与 Skia 不可能逐字节相同；角度为 0 走 `exactBlit` 保住「原样字节」；容差测试一律配合标记位置断言，防止容差掩盖几何错误。
- **compute-depth 方向**：今天 Vision 对 `url:` 输入的方向处理没有验证，先测再改；HEIC 的 irot 与 EXIF 是 ImageIO 已知的坑，夹具里必须有 HEIC。
- **渲染件取景**：RAW 的嵌入 JPEG、Apple 渲染、LibRaw 渲染在镜头校正下边缘可能差几个百分点。文档按 S1n 存，换渲染件时校验 `s1Aspect`，超过 0.5% 重新适配裁剪并提示；深度按渲染件计算。
- **行为变化多**：第 11 节的每一项都要写进发布说明，包括 scrim 压到照片文字上、照片文字不能再拖进留白这类不显眼的变化；MCP 的变化写进 `docs/agent-native-mcp.md`。
- **recipe 是长期义务**：迁移链要一直维护；PR11 才冻结格式；旧版应用忽略 `recipe_json`。源资产被删时 `services/sidecar/src/media_workspace/db/maintenance.py` 会删掉链接，输出失去 recipe，MCP `apply_frame` 只能退回直接加框；要保留需要改 schema，暂不做。
- **edit-assets 增长**：放在目录（`.afcatalog` 文件夹）里随目录移动，需要 GC；用户磁盘常年紧张，GC 要随维护任务跑。
- **原生工具重编与开发环境**：深度、贴纸改动需要 `npm run build:native`（`DEVELOPER_DIR` 指向 Xcode，不能用 CLT）并重启 dev；深度缓存版本升级让每张照片重算一次。用户的 dev app 跑在主工作树上，切分支和改 `src/` 会经 HMR 打进用户正开着的窗口，所以每个 PR 在自己的 worktree 里做，切主工作树分支前先提醒。长时间满载的测量先说一声，e2e 与测量不并行。
- **测试 API 依赖**：大量 spec 读 `cropRect`、`displayLayers`、`imageRect` 等内部字段；推导字段保留到最后一个迁移 PR，断言只改写成文档术语，不弱化。
- **Web 外壳**：没有目录、没有原生路径；`shared/` 模块保持无 DOM，持久化与原生路径用 `api.has()`、能力门控。Web 上带文字的拆图走画布路径、以下载形式输出，`e2e-web/03` 覆盖。

- **调整与蒙版先定格式**（11.4）：`adjustments`、`masks` 在 PR5 进 schema、PR11 随 recipe 冻结，但除 LUT 和深度外都没有实现，格式在没有实现验证的情况下冻结，有定错的风险。缓解：未实现的 kind 编辑器没有入口，写入路径拒绝它们，不会写进任何 recipe；真正实现时如果要改参数，升那个 kind 的 `v`，外层结构不动，旧版应用遇到更新的 `v` 只读打开（第 3 节「版本」），不会按旧参数悄悄渲染，也不会在重新保存时抹掉新参数。
- **8 位与色彩空间**：Canvas 2D 执行器是 8 位 sRGB，多个调整叠加容易出色带，广色域照片很可能被压到 sRGB（推断，未实测，见 3.6）；输入本身也是 8 位（RAW 的编辑渲染件是 sips 出的 8 位 JPEG），只换 GPU 执行器只能减少叠加的取整。在 GPU 执行器和 16 位、广色域的输入之前记为已知限制，只开放 LUT，不开放其他调整。
- **PR13 必做的代价**：文字输入、选中、拖动都要在画布图层上重做命中和光标，`113-font-kerning` 这类字形对齐的 spec 最容易回归。缓解：底图与图层分层缓存，拖动只重画图层层；拖动帧时间预算（`scripts/bench-editor/`）；编辑态按 5.3 仍由画布画字形，contentEditable 只给光标，PR13 的两条新用例守着编辑中与失焦后一致。

## 11. 拍板结果

### 11.1 已拍板（2026-12-01）

| 项 | 决定 | 对设计的影响 |
|---|---|---|
| 结构：两阶段 | 照片阶段 → 输出阶段（边框或拆图二选一），单向；输出阶段只能改输出，出口是保存或导出、关闭、「返回改照片」 | 第 1、6、7.3 节；PR1c、PR1d；边框图层不再跟着照片几何走，`isLocked`、`mergeOwnLayers`、`placeLayers` 的 S2 换算、`FrameBackgroundCanvas`、`MockupCanvas` 等删除 |
| 原则：LUT 只调照片 | 文字、贴纸、logo、边框图层、机模、底色一律不调色；背景取样和边框配色用调过色、不带图层的照片，照片本身和机模屏幕用成品照片 | 2.6 规则 8；4.5、4.6；取样源分成 plain 和 F 两份，PR1c 就做完 |
| 原则：拆图单向 | 拆图是成品照片上的单向输出，与边框互斥 | 3.1 的 `output` 和类型；PR1d；`splitBlockedReason` 删除 |
| 成品照片 | 照片阶段的渲染结果，只在内存里，不落盘 | 7.3；`render/finishedPhoto.js` |
| 撤销按阶段 | 输出阶段的撤销碰不到照片编辑 | 6.3；两个历史实例 |
| 返回改照片 | 保留输出设置；再进入时按新的成品照片重新排版 | 7.3 的 `relayoutFrameDoc`、7.7 |
| 「完成」提前 | 紧跟 PR1，原 PR10 并入 PR1b；同一 PR 让文字工具显示没有留白的裁剪结果，并加简单的 ROI | 第 9 节顺序；深度、贴纸从不面对烘焙过的源。无留白的裁剪结果视图：PR1b 在没有边框时做，有边框时随 PR1c（相对拍板的偏差，已接受，见 11.3） |
| 1 「应用」的终态 | 裁剪的「应用」改为不烘焙的「完成」（撤销可跨过）；去掉文字面板的「应用」；另有可选的「存为新版本并继续编辑」 | 7.2；PR1b |
| 2 过渡期修复 | 不做，PR4 取消 | 7.1；PR4 只留标题 |
| 3 图层跟随转向与镜像 | 照片图层的位置跟随，字形正立、不镜像，倾斜不变 | 3.2、3.3；PR7 |
| 4 图层跟随拉直角 | 位置跟随，字形不倾斜 | `projectPhotoLayer` 用含 angle 的照片矩阵；PR7 |
| 5 转向保留裁剪 | 转向时保留裁剪框与拉直角 | `turnGeometry`；PR7 |
| 6 翻转按钮 | 按屏幕轴镜像，取反拉直角，改为一次性动作 | `mirrorGeometry`；PR7 |
| 7 滚轮 | 滚轮、捏合缩放只改视图，不进撤销；裁剪工具之外横向滚动只平移视图 | 6.2；PR6（输出阶段 PR1c 起就只动视图） |
| 8 视图 | 工具显示裁剪结果（照片阶段从此不显示留白）；LUT 缩略图显示裁剪后的内容 | PR1b（原定 PR9）：裁剪结果视图在没有边框时做，有边框时随 PR1c（偏差，已接受，11.3）；LUT 缩略图在 PR1b |
| 9 发光与贴纸阴影 | 随照片缩放，与字号同一基准 | PR0d |
| 10 贴纸检测 | 输入按当前几何渲染；没有选区时是裁剪后的内容；选区可以超出裁剪框；不含 LUT；长边 ≤ 4096 | 4.4；贴纸工具保留工作区视图；PR3 |
| 11 再次编辑与存储 | 每次保存存文档（`asset_links`，`'edit_source'`，parent 输出、child 源）和复制进 `<catalog>/edit-assets` 的素材（带 GC）；打开 `_edited` 版本默认「从原图再次编辑」（保存覆盖这个版本），另有「编辑这个文件」；旧输出不回填 | 7.4 到 7.6；再次编辑落在对应的阶段；PR11 |
| 12 深度来源 | 按当前编辑的渲染件计算（RAW 用 HD 预览或中性渲染），升级后每张照片重算一次 | 4.3；PR2 |
| 13 MCP | `edit_asset` 保留今天的简写，新增 `recipe` 参数和 `get_edit_recipe` 工具；`add_text` 不改，只写明单位差异 | 3.4、7.9；PR5、PR11 |
| 14a 重绘输入 | 保持原图 | 重绘是旁路工具，输出阶段隐藏 |
| 14b 拆图输入 | 切成品照片（取代早先「整张照片、不管裁剪」的回答） | PR1d；默认区域是整张成品照片 |
| 14c 带边框的拆图 | 不存在；拆图自动带照片图层 | `output` 和类型；「带图层、留白的拆图」这项去掉 |
| 15 转向时的裁剪比例 | 跟着互换（3:2 变 2:3）；2.35:1 没有反向预设，存成自定义 | 3.1 `aspect`；PR7 |
| 16 Agent 的超界裁剪 | 保留（Agent 文档带 `geometry.overflow`） | 3.4；PR8 |
| 17 内置模板重新排版时的用户改动 | 保留改过的文字内容和样式，位置与尺寸重算；手动挪过的图层变成普通边框图层，不再随模板移动。重新排版的时机包括换比例、换机模、换相机和「返回改照片」后再进入 | 3.2 的 `preset.element`、`overrides`；7.3 的 `relayoutFrameDoc`；PR1c 起生效，PR7 写进文档 |

### 11.2 第二轮拍板（2026-12-01，全部按推荐）

按区域读代码时冒出来的 8 个问题，产品负责人当天逐项定了，全部按每项的推荐执行；正文里引用的地方已写成结论。

1. **各阶段的「保存」存什么**：「返回改照片」之后输出文档还保留着，这时在照片阶段按保存，存带边框的结果还是只存成品照片？头部要不要标出「有边框待输出」？拆图阶段的保存和 ⌘S 是不是就是导出分片？另外，「存为新版本并继续编辑」永远只存成品照片、不带输出（6.4，这一点不随本题变）；重开之后，原来保留的边框文档丢掉还是带进新会话？结论（按推荐）：保存跟着输出走，边框文档在就存带边框的那张，头部写明当前的输出；拆图阶段的保存和 ⌘S 导出分片（同一个 `canExportSplit` 守卫）；拆图文档在照片阶段不导出，照片阶段保存的是成品照片；「存为新版本并继续编辑」重开后把边框文档带进新会话，进入边框阶段时按新源（像素与原来的成品照片相同）重新排版，免得用户为了换源丢掉排好的边框。
2. **进出输出阶段**：输出阶段第一步再按撤销是什么都不做，还是等于「返回改照片」？「返回改照片」再进入后，上一次的输出撤销历史保留还是重开？重新排版本身算不算一步？边框和拆图能不能在输出阶段里直接互换，另一个的设置是丢掉、留着还是先问？结论（按推荐）：撤销到基线就停，不退出阶段；每次进入重开输出历史，基线是重排后的结果，重排不算一步；可以直接互换，另一个的设置在本次会话里留着，recipe 只存当前的那个。
3. **模板的 scrim 压在照片文字上**：overlay 一类模板（例如 overlay-exif 底部的渐变）今天插在照片图层下面，两阶段之后它是成品照片之上的边框图层，会把用户写在照片上的字也压暗。MCP `edit_asset` 的 `canvas.scrim` 同理。接受吗？结论（按推荐）：接受，边框图层一律在成品照片之上；MCP 同时给 scrim 和文字的输出会因此变化，写进 `docs/agent-native-mcp.md`。
4. **照片图层进不了留白**：照片文字被裁在成品照片的边上，不能再拖进边框留白（要写在留白里就在边框阶段加边框文字）。MCP `edit_asset` 里放在留白中的图层（e2e 28 把说明文字放在 0.1 到 0.9 裁剪之外的 y = 0.93）是转成边框图层，还是照样裁掉？结论（按推荐）：接受裁切，文字工具里拖出照片时给个淡提示；MCP 按图层中心是否落在内容外自动转成边框图层，今天的输出不变。
5. **拆图默认区域与面板比例**：第 14b 项定了默认区域是整张成品照片。面板比例选了预设（例如 4:5 × 3）时，整张成品照片一般不是这个比例：放宽比例让分片铺满整张，还是取能放下的最大居中区域（今天的规则）？拆图阶段还保留区域拖动吗？「返回改照片」后成品照片的形状变了，区域怎么办？结论（按推荐）：「自由」比例时铺满整张；预设比例时取最大居中区域，保证分片比例准确（发到平台不被二次裁切）；保留拖动；再进入时宽高比变化不超过 0.5% 就保留区域，否则重新取默认，分片数和比例都保留。
6. **用户自己加的边框内容在换模板、重排时**：从一个模板换到另一个模板时，用户在边框工具里自己加的文字和 logo 留不留（今天 `setCanvasPreset` 全删）？再进入时成品照片变了（新的 LUT 或裁剪），没被用户改过颜色的边框文字要不要自动重新配色？结论（按推荐）：换模板只替换模板层，用户自己的边框图层保留；重新配色只作用在用户没改过颜色的层。
7. **再次加工已有的输出**：Agent 在 AfterFrame 做出来的版本上 `apply_frame`，是按 recipe 从原图重建并替换原有边框，还是把文件当照片直接加框（可能框套框）？在拆图分片上 `apply_frame` 是拒绝还是当普通照片加框（等于绕开「边框与拆图互斥」）？重建出来的输出挂在原图的版本栈下还是 Agent 指定的那个版本下？拆图分片在编辑器里再次编辑后保存，是重写整组（分片数变了要把多出的旧文件移进废纸篓）还是另写一组？结论（按推荐）：按 recipe 重建、替换边框，recipe 无法重放时退回直接加框并在结果里写原因；分片上 `apply_frame` 拒绝并给清楚的错误；挂在原图下（与 recipe 一致）；分片再次编辑另写一组，不动旧文件。
8. **PR2 的时机**：按「少写会被删的代码」的顺序，深度修复（用户报告的 bug）排在 PR1、PR1b、PR1c 之后。接受吗？结论（按推荐）：接受。要更早，就把 PR2 放在 PR1b 之后，代价是有边框时的留白视图要写一份带留白的遮罩，PR1c 再删掉。

### 11.3 相对拍板的偏差（已接受）

1. **PR1b 有边框时仍显示留白视图**：拍板时附带的决定是「完成」那个早期 PR 要让文字工具显示没有留白的裁剪结果。设计里 PR1b 只在没有边框时这样做；开着边框时文字、LUT 工具先保持今天的留白视图，PR1c 起照片阶段任何时候都不显示留白（7.2）。理由：今天照片图层和边框图层在同一个数组、同一条历史里，有留白时显示基准是输出宽度；要在 PR1b 里同时显示无留白的裁剪结果，就得写一套临时的第二图层基准（照片图层按内容、边框图层按输出），或者按工具切换显示基准，PR1c 拆成两个阶段时这些代码都要删。影响只在 PR1b 合并到 PR1c 合并之间、开着边框的会话里；`21-canvas-pad` 在 PR1b 不改，到 PR1c 整个重写。结论：接受（产品负责人 2026-12-01 确认）。

### 11.4 补充的基础设计（2026-12-01）

看完两阶段设计后，产品负责人问：按这个设计，有没有结构化的编辑数据、统一的渲染层、给以后的图片编辑打好基础？当时的回答是只做到一部分：结构化数据要到 PR7 才真正用上；渲染层统一了输出，但图层一直有 DOM 和画布两套画法；调色只有一个 LUT，没有蒙版，执行器是 8 位的 Canvas 2D。于是补了下面几项，当天确认写进设计：

| 项 | 决定 | 对设计的影响 |
|---|---|---|
| 图层画法统一 | PR13 从可选改为必做：图层像素一律由执行器画，编辑中也是；DOM 只留命中区域、手柄、对齐线和输入用的透明 contentEditable | 5.3；PR13 |
| 调整列表 | 调色从单个 LUT（设计旧稿里的 `photo.grade`，今天代码里是 `state.lut`）改为 `photo.adjustments`，固定管线槽位和槽内的 kind 顺序，今天只实现 LUT（`input: "display"`） | 3.1、3.4、3.6、4.1、5.1、7.8；PR5 定格式，PR6 编辑器读写，PR8 按槽位执行 |
| 蒙版 | 新增 `photo.masks`；图层和调整用同一种 `MaskRef` 引用蒙版，深度遮挡改成图层引用深度蒙版（`occlusion`）；羽化是各 kind 自己的参数；主体、渐变、画笔蒙版先登记格式，组合（`combine`）只预留名字 | 3.1、3.2、3.6、4.1、5.1；PR5 定格式，PR6 移羽化，PR7 换 `occlusion`，PR8 计划引用蒙版 |
| 版本与只读 | 每项调整和蒙版带参数版本 `v`；照片带渲染语义的版本 `process`（1 = 今天的 Canvas 2D、8 位 sRGB）；不认识或这台机器做不了的文档只读打开，只能「编辑这个文件」 | 第 3 节「版本」、3.6、7.5、7.9；PR5 定规则，PR11 编辑器与 MCP 按它处理 |
| 执行器 | 计划只描述操作，执行器可换，每份文档选一次，预览和保存用同一个，中途失败就报错不换；先做 Canvas 2D，sharp 留作只有几何时的原生保存路径（不是执行器），GPU 执行器是之后的路线，要复现 process 1 | 5.1、5.5；PR8 |
| 位深与色彩空间 | 8 位 sRGB 记为已知限制；GPU 执行器的工作缓冲用 16 位浮点、线性广色域，各槽按自己的编码进出；16 位、广色域还要改输入（RAW 渲染件今天是 8 位 JPEG） | 3.6、5.5、第 10 节 |
| 几何扩展 | 预留 `geometry.warp`（透视校正，射影变换）；`shared/editGeometry.mjs` 的矩阵一开始就是 3×3 齐次的；镜头畸变校正不预留，加的时候升文档版本 | 2.3、3.1、3.6；PR1、PR5 |

### 11.5 还没定的

1. **拼图要不要并进两阶段**：拼图今天是另一个编辑器（`src/components/CollageOverlay.jsx`），有自己的模板、渲染和保存。按两阶段的思路它可以是一种输出：输入是多张成品照片（每张有自己的照片阶段），输出是拼图版式。好处是拼图里的每张照片也能裁剪、调色、加字并存成 recipe，渲染走同一套执行器；代价是输出阶段的输入从一张成品照片变成多张，`output` 的形状、撤销、再次编辑都要扩展。单独讨论。
2. **用户报告的深度问题要不要提前**（按真实使用场景复盘时提出）：深度文字是营销主推的「做封面」功能，#295 是 GitHub 上唯一一条真实用户报的编辑问题（已核对 issue 列表）。可以把 PR2 挪到 PR1b 之后、PR1c 之前（PR3 本来就可以在 PR1b 之后做，不用挪），PR2 的依赖从 PR1c 改为 PR1b：没开边框时完整修好（封面一般不加边框）。代价在开着边框的会话上：PR1c 之前那里仍是今天的合成视图，而 PR2 改了 `native/compute-depth.swift` 的输入和深度键，所有路径拿到的深度场都变成 S1。PR2 要么为合成视图写一段 PR1c 会删掉的过渡投影（这正是 11.2 第 8 项为了「过渡期的代码一行不写」而避开的），要么保留今天的错位，开着边框时 #295 照样能复现，直到 PR1c。这会改动 11.2 第 8 项已定的顺序，需要重新确认。
3. **给只用边框的人补入口**（同上提出）：很多人在别的软件里修完图，只用 AfterFrame 加边框。可以在 PR1c 之后加一个 PR：从画廊或灯箱直接进边框阶段；对选中的多张批量加边框（同一份边框设置，每张读各自的 EXIF）。今天界面里没有批量加边框（画廊右键菜单只有批量拼图和批量 AI 标注，已核对 `src/components/GalleryContextMenu.jsx`）；Agent 的 MCP `apply_frame` 已经接受多个 `asset_ids`，逐张读 EXIF 加框（已核对 `electron/mcp/tools/render.js`），界面上的批量加边框可以复用这条路径（PR8 起它走 `saveDocument`）。
