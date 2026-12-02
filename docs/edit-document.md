# 编辑管线重构：结构化编辑文档、唯一变换核心、唯一渲染计划

> **状态（2026-12-01）**：设计稿，未动代码；第 11 节的 17 个问题待拍板后再开 PR1。问题清单与核实结论见 [review/2026-12-01-编辑管线梳理.md](review/2026-12-01-编辑管线梳理.md)。

下文凡是说「今天」的代码事实，都对照 main 617bc043 的文件核对过；需要运行时才能确认的地方单独标出。行号会漂移，以函数名定位为主。

## 1. 结论

1. 评审了三套方案：「文档优先」（先定编辑文档，再让所有使用方改吃文档）、「渐进」（先修用户报告的 bug，文档后补）、「派生数据与持久化」（先把深度等派生数据和 recipe 存储设计清楚）。以文档优先为骨架，按渐进的节奏上线：用户报告的深度、贴纸错位最先修，而且这两步只依赖新的变换模块、直接吃今天的 `editorState`，不必等编辑文档落地；派生数据仓库和 recipe 持久化的细节取自第三套方案。
2. 根因不在深度代码本身，而是编辑器没有规范的源坐标空间：裁剪框存屏幕像素，图层存「转过的照片」S2 的比例，贴纸选区被 sharp 当成未应用 EXIF 的 S0，深度图从不声明自己在哪个空间；每个使用方各自重算旋转、镜像、拉直、裁剪，取整也各不相同，所以任何一次旋转、镜像、拉直或「应用」都可能让它们彼此错开（F1 到 F9、F23、F27）。
3. 新建纯 ESM 模块 `apps/desktop/shared/editGeometry.mjs`，独占 D4 代数（从 `electron/ipc/saveFile.js` 原样搬来）、S1 到 S4 的仿射帧和唯一的取整规则；渲染端只见 S1，EXIF 只在主进程出现。
4. `EditDocument` v2 只存与分辨率、视口无关的量：几何（D4 正规形、拉直角、S2 归一化的裁剪框中心与尺寸）、调色、画布、图层（照片锚在 S1 归一化坐标、画布锚就是用户模板 v1 的钉边格式、内容锚）、深度羽化、拆图、输出；缩放、平移、选择等视图状态移出撤销历史，`rebaseViewport` 删除。
5. 派生数据（深度图等）按渲染件身份计算一次，带一个冻结的「到 S1」放置矩阵，使用时乘上和照片像素同一个矩阵；贴纸检测的输入改由渲染端按当前几何渲染成 PNG 字节送进主进程，主进程不再读 S0。
6. 一条渲染计划 `planRender` 加一个画布执行器服务保存、拆图、缩略图、Agent、贴纸输入和预览底图；sharp 是同一计划的第二个执行器（保持 rotate 加 extract，不改用 affine）；DOM 只负责交互，图层的 DOM 绘制先保留，等预览与导出一致性测试稳定后再决定要不要换成画布（可选的最后一步）。
7. 「应用」先由一个小的临时修复保证不再丢画布和几何，终态改为不烘焙的「完成」，撤销可以跨过它；每次保存把文档写进 `asset_links`（parent 为输出、child 为源、`relation_type = 'edit_source'`，与今天的 `collage_source` 同向），由此支持再次编辑、粘贴编辑和以文档片段形式存在的模板。
8. 迁移分 5 个小修（PR0a 到 PR0e）和 13 步（PR1 到 PR13，最后一步可选），每步一个从 main 切出、可单独合并的 PR；共有 17 处行为变化需要产品负责人拍板（第 11 节）。

### 1.1 三份方案之间的取舍记录

| 分歧 | 选择 | 理由 |
|---|---|---|
| 早期修复要不要等文档 | 不等。PR1 的 `makeFrames` 接受 `geometryFromLegacy(editorState)` | 文档优先方案的深度、贴纸修复暗中依赖文档和渲染计划落地；渐进方案的写法让用户报告的 bug 真正独立 |
| 「应用」之后的源 | 不落盘烘焙文件；终态「完成」不烘焙 | 烘焙 PNG 每张 60 到 90 MB、磁盘常年快满、recipe 要重放；不烘焙就没有这些问题 |
| F4 的过渡期 | PR2 在 `handleApply` 里用照片矩阵把深度场重投影进烘焙图 | 不能把陈旧深度留到 PR10；渐进方案用的是只平移的图层矩阵，带拉直角时会差 r·sinθ |
| 图层空间 | 照片锚（S1n）、内容锚（S3n）、画布锚（钉边，= 用户模板 v1） | 去掉渐进方案的临时「turned」空间；画布锚直接复用 `pinAxis/placeAxis`，模板格式不变 |
| 照片锚尺寸单位 | `W1/1920`（S1 宽度的 1/1920） | 在不转向、无留白时与今天的数值相同（今天存储是 `W2/1920`）；S1 宽度不随 D4 变，修 F9。文字面板记住的上次样式今天存的是显示基准（有留白时是输出宽度），本来就和存储不一致，PR7 把它定成锚点单位并换新键 |
| 照片锚是否跟随拉直角 | 默认跟随；迁移适配器用同一矩阵求逆，迁移瞬间位置不变 | e2e 111 断言的是 overlay 横条（内容锚），不约束文字（已核对 111 的第 213 行起）；否决时只改 `projectLayer` 里一处矩阵 |
| sharp 路径 | 保持 `rotate().flop()` 加自由角 `rotate` 加 `extract`；画布按 sharp 的整数网格反推框心 | 改用 `.affine` 是新风险，现有路径有 `saveFile.test.js` 守着 |
| 调色顺序 | 导出保持「几何后调色」；预览在 S1 预览图上调色 | F31 已核实是预期的近似；「先调色」改变导出顺序却没有正确性收益 |
| 深度场的输入 | 当前编辑用的渲染件，不是 RAW 原件 | 镜头校正后的渲染与原件取景可能不同，深度要和屏幕上的像素同源 |
| 贴纸选区 | 与裁剪框同语义（S2n 中心与尺寸，跟随拉直角），可以超出裁剪框 | 把选区限制在内容里是没人提过的体验变化 |
| 预览改造 | 先用 PlanCanvas 画合成底图，图层仍由 DOM 的 TextCanvas 画（位置与遮罩来自计划）；整层画布化是可选的 PR13 | 一次把预览整个换成画布是单点大改，风险最大 |
| 渲染件身份 | 平台无关的 `workspace:rendition-info`（PR1），不从深度 IPC 顺带拿 | 深度只在 Mac 上有（`api.can("depth")`），贴纸选区失效、加载时的方向断言、内容缓存在 Windows 上也要这个键 |
| 会话中换渲染件 | `source` 在历史之外可更新，换后重跑 `constrainCrop` | RAW 进 LUT 工具会换成中性渲染，S1 尺寸、指纹都会变（`EditorOverlay.jsx` 的重置 effect） |
| 链接方向 | `parent = 输出, child = 源, 'edit_source'` | 已核对 `derived.py`：`collage_source` 就是 parent 为拼图输出、child 为源 |
| D4 存法 | 正规形 `{ q, flop }`，不存 `flipH + flipV` | 正规形唯一，`docEquals`、哈希稳定；与 sharp、`composeOrientation` 同构 |

## 2. 坐标空间与唯一的变换模块

### 2.1 空间

| 名称 | 定义 | 尺寸 | 谁用 |
|---|---|---|---|
| S0 | 文件里存的栅格，未应用 EXIF | W0×H0 | 只有主进程和原生工具（sharp、ImageIO） |
| S1 | 应用 EXIF 方向后的源（Chromium 解码 `<img>`、`createImageBitmap` 得到的就是它） | W1×H1 | 渲染端。**规范源空间**；归一化的 S1n = S1 / (W1, H1) 与渲染件分辨率无关 |
| S2 | S1 经过用户 D4（`geometry.orient`） | W2×H2，q 为奇数时宽高互换 | 裁剪框、拆图区域、贴纸选区（都用归一化 S2n） |
| S3 | 内容：裁剪框，照片在框下绕框心转过 `angle` | W3 = w·W2，H3 = h·H2 | 覆盖层（overlay）、内容锚 |
| S4 | 输出：S3 加解析后的留白（用户留白、机模机身、比例补边），再乘 `outScale` | W4×H4 | 画布锚、背景、机模 |
| W | 裁剪工作区：S2 绕裁剪框心转 `angle`、不裁切 | 同 S2 的旋转外接框 | 裁剪、拆图、贴纸工具的屏幕交互 |
| FIELD | 派生栅格自己的像素，例如 scaleFill 的 518×392 深度图 | fw×fh | 自带 `placement` 矩阵到 S1 |
| SCREEN | `View(W)` 或 `View(S4)`；View 是等比缩放加平移 | 屏幕 | 只在视图状态里，不进文档 |

### 2.2 D4 与组合顺序

- 元素表示 `{ q: 0|1|2|3, flop: boolean }`：「先在当前帧绕竖轴镜像（flop），再顺时针转 q×90°」。这就是 `saveFile.js` 注释里写明的正规形（sharp 在一条管线里总是先 flop 后 rotate；canvas 的 translate → rotate → scale → drawImage 也是先执行 scale 镜像），只是把 0/90/180/270 写成 q。
- 组合律原样搬来：`compose(after, before) = { q: (after.q + (after.flop ? -before.q : before.q)) mod 4, flop: after.flop XOR before.flop }`。
- 三段：
  - EXIF：`E = d4FromExif(tag)`，S0 → S1（表就是今天的 `EXIF_ORIENTATION`）。
  - 用户：`G = geometry.orient`，S1 → S2。
  - 文件到 S2：`compose(G, E)`，只给 sharp 用。
- 今天 `editorState` 的 `{ quarterTurns, flipX, flipY }` 表示「先在 S1 里翻 X、翻 Y，再转」：`d4FromLegacy = compose(R(q), compose(flipY ? FLIP_Y : I, flipX ? FLIP_X : I))`，其中 `FLIP_X = { q: 0, flop: true }`，`FLIP_Y = { q: 2, flop: true }`（竖直镜像 = flop 后转 180°）。这与 `buildRegionPipeline` 里的组合顺序完全一致。
- 屏幕轴命令（新的旋转、镜像按钮，修 N1）：
  - 顺时针转：`G' = compose({ q: 1, flop: false }, G)`
  - 屏幕左右镜像：`G' = compose(FLIP_X, G)`（作用在 S2 坐标轴上，所以永远是屏幕上的左右）
  - 屏幕上下镜像：`G' = compose(FLIP_Y, G)`
- 已核对：`canvasHelpers.buildTransformedCanvas` 是 `translate → rotate → scale(flipX, flipY)`，即先在 S1 里镜像再转；`CropPanel.jsx` 的翻转按钮切换的正是这个 S1 里的 `flipX/flipY`，所以奇数次转向后「水平翻转」在屏幕上是上下翻（N1）。旋转按钮会把 `freeAngle` 清零，翻转按钮不会（N3）。

### 2.3 仿射矩阵

全部是连续坐标、y 向下；仿射用 canvas `setTransform` 的顺序 `[a, b, c, d, e, f]`，即 x' = a·x + c·y + e，y' = b·x + d·y + f。

- `M(S1→S2) = T(W2/2, H2/2) · R(90°·q) · S(flop ? -1 : 1, 1) · T(-W1/2, -H1/2)`，与 `buildTransformedCanvas` 逐项相同。
- 裁剪框心 `c = (cx·W2, cy·H2)`：`M(S2→S3) = T(W3/2, H3/2) · R(angle) · T(-c)`，与 `cutRotatedCrop` 相同；`angle` 正值为顺时针，与 CSS `rotate` 同号。
- `M(S3→S4) = S(k) · T(pl·s3, pt·s3)`，其中 s3 = min(W3, H3)，(pt, pr, pb, pl) 是解析后的上、右、下、左留白（单位 s3），k = `outScale`。`contentRect = (pl·s3·k, pt·s3·k, W3·k, H3·k)`，`W4 = (W3 + (pl + pr)·s3)·k`，`H4 = (H3 + (pt + pb)·s3)·k`。留白为零时 S4 = S3、k = 1，不再有「零留白就是整张照片」的分支（F14）。
- `M(S1→W) = T(c) · R(angle) · T(-c) · M(S1→S2)`。
- 派生栅格的 `placement`（FIELD px → S1 px）。scaleFill 深度图是 `S(W1/fw, H1/fh)`；在内容渲染上算出的栅格是「计算当时的 `M(S3→S1)` 乘缩放」。

### 2.4 模块 `apps/desktop/shared/editGeometry.mjs`

纯 ESM，无 DOM、无 import。渲染端由 Vite 打包，主进程 `require()`（与今天 `saveFile.js` 引入 `shared/splitGeometry.mjs` 的方式相同）。单测 `shared/editGeometry.test.mjs` 用 `node --test`，需要加进 `apps/desktop/package.json` 的 `test:electron` 列表（vitest 只扫 `src/` 和 `features/`，已核对 `vite.config.js`）。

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

// 仿射
export const affine = { identity, mul, invert, apply, translate, scale, rotateDeg, quad, bbox, isAxisAligned };

// 几何（第 3 节的 geometry 形状）
export function geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop, aspectKey }): Geometry;
export function legacyFromGeometry(geometry): { quarterTurns, flipX, flipY, freeAngle, normalizedCrop, aspectKey };
export function turnGeometry(geometry, dir /* +1 顺时针 | -1 逆时针 */): Geometry;
export function mirrorGeometry(geometry, axis /* "h" | "v"，屏幕轴 */): Geometry;
export function cropFits(geometry, s2 /* { w, h } */, eps): boolean;
export function constrainCrop(geometry, s2): Geometry;     // 绕框心缩小，再推回照片内
export function geometryKey(geometry): string;             // 规范 JSON 的 SHA-1

// 帧：一份几何在一个渲染件尺寸上的求值
export function makeFrames(geometry, { s1 /* { w, h } */, layout = null /* (s3) => { pad, outScale } */ }): Frames;
// Frames = {
//   s1, s2, s3, s4,               // { w, h } 浮点
//   orient, angle,
//   crop: { cx, cy, w, h },       // S2 px 浮点（框心与框尺寸）
//   pad, outScale, contentRect,   // S4 浮点
//   unit: { photo: s1.w, content: Math.min(s3.w, s3.h) },   // 图层尺寸的单位长度 L（第 3 节）
//   M(from, to): Affine,          // from、to ∈ "S1n" "S1" "S2n" "S2" "S3" "S3n" "S4" "W"
//   P(from, to): (pt) => pt,
// }

// 唯一产生整数的地方
export function boxToPx(box /* 角点式归一化框 */, W, H): { x, y, w, h };
//   w = clamp(round(box.w·W), 1, W)；x = clamp(round(box.x·W), 0, W − w)；y、h 同理
export function rotatedBounds(w, h, deg): { width, height };   // 从 saveFile.js 搬来，libvips 取整
export function sharpLattice(frames): { extract: IntRect, bounds: { width, height }, centreS2: { x, y } };
export function rasterize(frames, scale): Raster;
// Raster = {
//   size: { w, h },            // max(1, round(v·scale))
//   contentPx: IntRect,
//   photoMatrix: Affine,       // S1 px → 栅格 px（精确，不对中心取整）
//   exactBlit: IntRect | null, // angle 为 0、D4 为单位元、scale 为 1：整数拷贝，保住 e2e 111 的「原样字节」
//   sharp: { orient, angle, extract, bounds } | null,   // 主进程补上 EXIF 后直接用
// }
export function placementForField({ fw, fh }, s1): Affine;      // S(W1/fw, H1/fh)
export function stableHash(value): string;                      // 键排序、浮点取 1e-6 的规范 JSON 的 SHA-1
```

`Frames` 便宜，按（`geometryKey`、画布布局键、s1）记忆化。画布布局依赖机模数据（`resolveCanvasPad`、`mockupOutputScale`），不进共享模块，由渲染端以 `layout` 回调传入；主进程只用到 S0 到 S3。

### 2.5 EXIF

- 渲染端只在 S1 工作。PR1 新增平台无关的 `workspace:rendition-info`，返回 `{ renditionKey, orientation, W0, H0, decodedPath }`。加载时断言解码尺寸等于 `d4Dims(d4FromExif(orientation), W0, H0)`（按渲染件等比缩放），可以抓到渲染件与原件取景不一致；不一致时关掉 `plan.native`（只走画布）并记日志。
- 「orientation」一律指**渲染端实际解码的那个文件**的标签：
  - JPEG、PNG 等原件：原件自己的 EXIF。
  - sips 转码件（HEIC 等）：转码件保留 EXIF（`electron/media/protocol.js`）。HEIC 的有效方向是 irot，不是 HEIC 自己 EXIF 里的值，由转码写进转码件的标签，`electron/mcp/saveGeometry.js` 已经这样处理。sharp 不能解码 HEVC，也读不到 irot，所以 HEIC 不用 sharp `metadata()` 取方向。
  - RAW：读渲染件 JPEG（HD 预览或中性渲染）的标签，不读 RAW 本身。
- sharp 管线用 `d4ToSharp(compose(G, E))`，然后照旧 `.rotate(angle).flop()`，再做自由角的 `rotate` 加 `extract`。主进程不再自己算几何，`extract` 的整数来自计划（第 5 节）。
- 降采样的源：`useEditorImage` 在 `Image.decode()` 失败时用 `createImageBitmap` 解出最长 2200 px 的画布并标 `downsampled`。这种源只算预览档：没有「full」档，没有 `exactBlit`，不走 `plan.native`，保存时照今天 `useSplitExport` 的规则提示。
- 原生工具不再收到 S0：
  - `native/compute-depth.swift` 改用 `CGImageSourceCreateThumbnailAtIndex`，选项照 `native/image-features.swift` 已有的写法：`kCGImageSourceCreateThumbnailFromImageAlways: true`（不加它会拿到内嵌的 160×120 小缩略图，3:2 照片还带黑边，或者直接返回 nil）、`kCGImageSourceCreateThumbnailWithTransform: true`、`kCGImageSourceThumbnailMaxPixelSize: 1536`。得到正立的 CGImage 后 `VNImageRequestHandler(cgImage:, orientation: .up)`，断言其宽高比等于 W1/H1，并在 stdout 一行带前缀的 JSON 里声明 `{ "space": "S1", "width": fw, "height": fh, "srcW": W1, "srcH": H1 }`。
  - `extract-sticker` 只收渲染端产出、不带方向标签的 PNG。
- 今天的 `VNImageRequestHandler(url: inputURL, options: [:])` 是否应用 EXIF，读代码无法确定（F1 修正第 4 点，**需运行时确认**）。改动前先用 tag 6 的 JPEG 和带 irot 的 HEIC 跑一遍现有工具，记录它产出的是 S0 还是 S1，作为 PR 描述里的基线；新写法传入的已是正立图并声明 `.up`，不会重复转向。

### 2.6 规则（堵住这一类 bug）

1. 旋转只在等比像素空间（S2、S3、S4 的等比缩放）里做；各向异性缩放只出现在 `placement` 里，并在任何旋转之前相乘（F3）。
2. D4 命令在同一次 reducer 里同时改写裁剪框和拆图区域：中心经 `d4MapNorm`，`d4SwapsAxes` 时宽高互换，`angle ← angle · d4Det(g)`；照片锚和派生栅格住在 S1，不需要改写（F9、F1）。
3. 镜像按钮作用在 S2（屏幕）轴（N1）。
4. 任何使用方都从 `makeFrames` 拿几何；`buildTransformedCanvas`、`cutRotatedCrop`、`getContentDims`、`cropRectToPixels`、`getOutputDimensions` 和 `saveImage` 里的 `contentSrc` 变成薄包装或删除（F11）。
5. 取整：角度为 0 时画布与 sharp 都用 `boxToPx`（今天画布不夹取、sharp 收缩宽度，边缘可能差 1 px，见 N9）；角度不为 0 时 `sharpLattice` 先按 `rotatedBounds` 算出 sharp 的整数 `extract`，再反推画布用的框心 `centreS2 = (W2/2, H2/2) + R(-angle)·(left + cw/2 − bw/2, top + ch/2 − bh/2)`，两条路径采样同一网格（F17）。这依赖 libvips 把照片中心放在旋转外接框正中，**需运行时确认**：在 `saveFile.test.js` 里对真实 sharp 输出加断言。
6. 裁剪框有效性在 S2 像素里判断（`cropFits`：转过的框整体在 [0, W2]×[0, H2] 内，留 eps = 5e-4 × S2 短边），不再像 `getNormalizedCrop` 那样在归一化单位里逐字段夹取（F11 里「宽于约 2.4:1、接近 45°」的边界情况随之消失）。今天的最小裁剪 48 px（`cropMath.js`、`useViewportWheel.js`）只保留为屏幕手势约束，不是文档有效性。

## 3. 编辑文档 schema

位置：`apps/desktop/shared/editDocument.mjs`（schema 常量、默认值、`normalizeDoc`、`validateDoc`、`migrateDoc`、`docEquals`、`LAYER_SIZE_FIELDS`）；`apps/desktop/src/components/editor/doc/migrate.js`（需要文字测量的 v1 → v2 转换）；`apps/desktop/src/components/editor/doc/commands.js`（纯的文档转移函数）。Sidecar 只把它当不透明 JSON。

版本：`schema: "afterframe.edit"`，`version: 2`。v1 定义为今天只在内存里存在的 `{ state, layers }` 快照和 MCP `edit_asset` 的简写参数。`migrateDoc` 只接受 v1、v2；更高版本只读打开，永不覆盖写回。

### 3.1 顶层与几何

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

  geometry: {
    orient: { q: 0|1|2|3, flop: boolean },   // S1→S2 的 D4 正规形：先 flop，再顺时针 q×90°
    angle: number,             // 度，[MIN_FREE_ANGLE, MAX_FREE_ANGLE] = [-45, 45]（cropMath.js）；顺时针为正；照片在框下绕框心转
    crop: { cx, cy, w, h },    // S2n。cx、cy ∈ [0,1] 为框心（也是旋转中心）；w = 框宽 px / W2，h = 框高 px / H2
                               // 框在 S3 里轴对齐；在 S2 里看是绕 (cx, cy) 转了 -angle 的框。总是显式，默认 {0.5, 0.5, 1, 1}
    aspect: "free" | "original" | "custom" | "W:H",   // 裁剪工具约束（今天的 aspectKey，取值是 cropMath.js 的 ASPECT_PRESETS）
                               // 奇数次转向时 W:H 互换（3:2 → 2:3），这是行为变化（第 11 节第 15 项）；
                               // 预设表里没有的反向比例（2.35:1 → 1:2.35）存成 custom
    customAspect: { w, h } | null,   // 新增；今天的裁剪工具没有自定义比例
    overflow: boolean,         // 默认 false；只有 Agent 来的文档可为 true：裁剪可超出转过的照片，超出部分透明（3.4）
  },

  grade: null | { kind: "lut", id, name, strength /* 0..1 */, hash /* LUT 文件 SHA-1，可为 null */ },

  canvas: {
    pad: { top, right, bottom, left },   // 用户留白，S3 短边的比例（未含机模机身与比例补边，那两样由 resolveCanvasPad 在渲染时加）
    aspect: null | "1:1" | "4:5" | "3:4" | "9:16",   // 输出比例：窄边均匀补留白
    bg: null | { mode: "solid", color } | { mode: "gradient", gradient } | { mode: "palette", ... }
            | { mode: "blur", blur /* S3 短边的百分比，frameBackdrop 单位 */ },
    photo: null | { radius: 0..100, shadow: 0..100 },   // 相对 S4 里照片矩形的短边（frameBackdrop 单位）
    mockup: null | { id, fit, rotation, layout, reflection, exposure, radius },   // 形状不变
    preset: null | { id, defaults },   // 当前内置模板与它给的画布默认值。今天在 presetCanvasRef 里，撤销不恢复，
                                       // 撤销后再换比例、机模时会用到过期的默认值（EditorOverlay.jsx 的 relayoutCanvas）
    // canvas.scrim 去掉：v1 的非空 scrim 迁移成第 0 层 overlay
  },

  layers: Layer[],             // 绘制顺序，[0] 在最底

  depth: {
    feather: number,           // 0..0.5，从 useSceneDepth 的 useState 移进文档（它改变导出，N4）
    model: { key, name } | null,   // 调 z 值时用的模型，仅供参考
  },

  split: null | {
    aspectKey, custom: { w, h }, count: int | null,
    region: { cx, cy, w, h },  // S2n，语义同 geometry.crop（按 geometry.angle 绕自身中心转）
  },                           // 今天的 split.basis（预览像素，N5）删除

  output: { format: null | "jpeg" | "png" | "webp", quality: 1..100 /* 默认 92 */ },
}
```

不变量（`validateDoc`）：
- `crop.w > 0`、`crop.h > 0`；`overflow` 为 false 时 `cropFits(geometry, S2)` 成立（S2 的形状由 `source.s1Aspect` 与 `orient` 推出，在任意等比尺度下判断）。
- 图层 `id` 唯一；照片锚、内容锚的 u、v 只要求有限，可以在 [0,1] 外（例如照片锚的文字被拖进边框留白）。
- 文档里没有屏幕像素、预览像素或任何来自视口的值；同一份文档在 2200 px 预览、45 MP 原图、同取景的另一份 RAW 渲染件上排版完全相同。

### 3.2 图层

```js
LayerCommon = {
  id: string,
  type: "text" | "sticker" | "overlay",
  role: "user" | "frame",          // 取代 fromPreset；frame = 模板生成
  preset: null | { id, tokenSource?, logoRef? },   // 模板来历（frameUserTemplates 的 tokenSource、logoRef）
  anchor: Anchor,
  rotation: number,                // 度，顺时针，输出帧里的倾斜；不继承 D4 和拉直角，字形永远正立、不镜像
  opacity: 0..100,
  zPosition: number | null,        // null 或 >= 1：总在前；< 1：被深度遮挡，只在 contentRect 内生效
}

Anchor =
  | { space: "photo",   u, v }     // S1n 的点。跟随 orient、crop，默认也跟随 angle（待拍板）。单位长度 L = W1
  | { space: "content", u, v }     // S3n 的点。L = min(W3, H3)
  | { space: "canvas",  h: Pin, v: Pin }   // 钉在 S4 的边上。L = min(W3, H3)
Pin = { edge: "left" | "center" | "right" /* h */ | "top" | "center" | "bottom" /* v */, d: number }
     // 与 frameUserTemplates 的 pinAxis/placeAxis 完全相同：从输出边到图层外接框边的距离，单位 min(W3, H3)

// 尺寸字段一律是「单位长度为 1920 时的像素」：S4 像素 = 值 × L × k / 1920；贴纸 scale = 显示宽度 / L

TextLayer = LayerCommon & {
  type: "text",
  text: string, tokenSource?: TokenSource,
  // 无单位样式字段照旧：fontFamily, fontWeight, bold, italic, underline, strikethrough, tracking (em),
  // lineHeight (倍), textCase, align, fill*, gradient*, strokeEnabled, strokeColor, bgMode, bgColor,
  // bgOpacity, bgPad* (字号的百分比), shadow, shadowColor, shadowOpacity, glow, glowColor, glowOpacity, glowIntensity
  fontSize, strokeWidth, shadowX, shadowY, shadowBlur, glowBlur,   // L/1920 单位
}

StickerLayer = LayerCommon & {
  type: "sticker",
  image: { kind: "library", id } | { kind: "asset", sha1 } | { kind: "file", path }
       | { kind: "brand-logo", logoRef } | { kind: "personal-logo", key },
       // 文档和历史里不再出现 data: URL：手写贴纸在会话内放内存 blob 仓库（按 sha1），保存时写入 edit-assets（第 7 节）
  naturalWidth, naturalHeight,     // 只是提示；渲染时以解码出来的图片尺寸为准（含烘焙进去的描边留白）。
                                   // 贴纸库旧条目、旧图层、v1 模板存的都是加描边前的尺寸，不回填（F19）
  scale,                           // 照片锚、内容锚：显示宽度 / L
  height,                          // 画布锚：显示高度 / L（= 模板 v1 的 heightS）。logoRef 在不同相机上解析成不同宽高比的图，
                                   // 按高度存才能和今天的模板一样，换相机后 logo 高度不变
  shadowX, shadowY, shadowBlur, glowBlur,   // L/1920 单位
  outlineWidth, outlineColor, outlineOpacity,   // outlineWidth 是贴纸自然像素（同今天）
}

OverlayLayer = LayerCommon & {
  type: "overlay", anchor: { space: "content" },
  mode, color, opacity, gradient, edge, coverage,   // 覆盖 S3 内容矩形，同今天
}

export const LAYER_SIZE_FIELDS = {
  text: ["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"],
  sticker: ["shadowX", "shadowY", "shadowBlur", "glowBlur"],   // 外加 scale（宽度比例）
};   // 唯一一份。投影、迁移、模板、drawLayers 都用它（F13）
```

单位选择的理由：
- 照片锚用 `L = W1`：今天存储基准是 `W2/1920`（`imageMath.js` 的 `STORAGE_BASIS` 与 `saveImage.mapLayer` 的 `k`），q 为偶数时 W2 = W1，所以绝大多数照片的存储数值完全不变；S1 宽度不随 D4 变，奇数次转向不再让字号跳 W/H 倍（F9）。
- 文字面板记住的上次样式（`TextPanel.jsx` 的 `TEXT_STYLE_PREF`，字段表是 `textState.js` 的 `TEXT_STYLE_KEYS`，含字号、描边、阴影、glowBlur）今天是从 `displayLayers` 写的，有留白时单位是输出宽度，和存储基准并不一致。PR7 把面板的编辑单位定为锚点单位 L/1920，读写偏好时换算，并换一个新的偏好键（旧键读一次、换算、丢弃）。
- 画布锚、内容锚用 `L = min(W3, H3)`：与用户模板 v1 一致（`templateFromLayers` 存的 `sizeS` 是「短边的比例」，`pin.d` 也是短边单位，已核对 `frameUserTemplates.js`）。换算是 `sizeS = 值 / 1920`，画布锚贴纸的 `height` 就是 `heightS`，没有近似。转向不改变内容短边，所以边框留白里的字不会在转向后溢出到照片上（F9 修正第 3 点）。
- 内置模板的尺寸今天不是 `min(W3, H3)` 的固定倍数：`frameRender.js` 的 `layoutRef` 取 `max(1.5 × 短边, 该相机的 layoutRef)`（`templateLayoutUnit`），随相机变。所以内置模板换比例、换机模、换相机后仍要重新排版（7.6），不能只在套用时产出一次画布锚。

### 3.3 投影规则（`src/components/editor/doc/projectLayers.js`）

```js
projectLayer(layer, frames, measure) => ResolvedLayer   // S4 px：{ x, y, fontPx, widthPx, rotation, ... }
unprojectLayer(resolved, frames, measure, anchorSpace) => Layer   // 拖动结束时折回锚点
anchorAtContentCentre(frames) => { space: "photo", u, v }          // = P(S4→S1n)(contentRect 中心)（F22）
```
- 照片锚：`p4 = M(S1n→S4)(u, v)`；默认 `M(S2→S3)` 用照片矩阵（含 angle）。若拍板「不跟随拉直角」，只把这里换成 `T(W3/2 − c)`（只平移），文档格式不变。
- 内容锚：`p4 = M(S3n→S4)(u, v)`。
- 画布锚：在 (W4, H4) 上按 `placeAxis`，短边取 `min(W3, H3)·k`，外接框由 `measure` 量出（与今天 `layersFromTemplate` 相同）。
- 交给 `drawLayersOnCanvas` 时换成它的约定：位置是 S4 的比例，尺寸是「S4 宽度 / 1920」的倍数。

### 3.4 从 v1（今天的内存状态）迁移：`docFromLegacy(state, layers, { imageRect, s1, measure, canvasLayout })`

- `geometry.orient = d4FromLegacy(state)`；`angle = state.freeAngle`；`crop` = `getNormalizedCrop(state, imageRect)` 的中心与宽高（null 视为整幅）；`aspect = state.aspectKey`。
- 照片锚：v1 的 x、y 是 S2 全幅比例。按今天的渲染规则算出它在 S3 里的位置 `p3 = (x·W2 − c.x + W3/2, y·H2 − c.y + H3/2)`（`saveImage.mapLayer` 只做平移），再 `(u, v) = P(S3→S1n)(p3)`。`P` 与 `projectLayer` 用同一个矩阵（是否含 angle 取决于拍板），所以迁移那一刻屏幕和导出上的位置都不变（如果迁移只做 D4 的逆、不做 R(−angle)，带拉直角的照片上的图层会在迁移那一刻挪位，往返测试也抓不到）。
- 尺寸：`v2 = v1 × W2 / W1`（q 为偶数时恒等）；贴纸 `scale_v2 = scale_v1 × W2 / W1`。
- `fromPreset` 层：`role = "frame"`，用当前输出几何和 `measure` 经 `pinAxis` 求钉边；尺寸 `v2 = v1 × W2 / min(W3, H3)`；贴纸 `height = scale_v1 × W2 × naturalHeight / naturalWidth / min(W3, H3)`（宽高比取解码尺寸）。
- `zPosition >= 1` 变成 null；`canvas.scrim` 变成第 0 层 overlay；`data:` 贴纸进内存 blob 仓库。
- `split.rect`（S2 角点式）变成 `region`（中心式）；`split.basis` 丢弃。
- `useSceneDepth.feather` 变成 `depth.feather`。
- MCP 简写（`renderBridge.handleEdit` 今天的参数：位置是 S2 比例、字号 `size × 1920` 以转过的全幅宽为基准、翻转按 S1 顺序）走同一函数，换算精确。几何有两处今天的行为文档模型不允许，迁移时显式保留：
  - 不给裁剪只给 `free_angle` 时，今天输出整张转过的照片、四角透明（`renderBridge.js` 与 `saveFile.js` 的自由角分支），而文档默认裁剪是 `{0.5, 0.5, 1, 1}` 且必须通过 `cropFits`。
  - Agent 给的裁剪可以超出转过的照片（F17 修正）。
  - 做法：Agent 来的文档带 `geometry.overflow: true`，跳过 `constrainCrop` 与 `cropFits`，超出部分透明；编辑器里打开这样的 recipe 时先 `constrainCrop` 再编辑，并提示。是否保留这一行为待拍板（第 11 节第 16 项）。

### 3.5 示例

```json
{
  "schema": "afterframe.edit", "version": 2,
  "source": {
    "assetId": "a1", "path": "/Photos/IMG_42.JPG", "rendition": "original",
    "fingerprint": { "size": 8123456, "mtimeMs": 1764547200000 },
    "s1Aspect": 0.6667, "orientation": 6
  },
  "geometry": {
    "orient": { "q": 1, "flop": false }, "angle": -2.5,
    "crop": { "cx": 0.52, "cy": 0.48, "w": 0.8, "h": 0.6 },
    "aspect": "free", "customAspect": null
  },
  "grade": { "kind": "lut", "id": "k2383", "name": "Kodak 2383", "strength": 0.7, "hash": null },
  "canvas": {
    "pad": { "top": 0.05, "right": 0.05, "bottom": 0.2, "left": 0.05 },
    "aspect": null, "bg": { "mode": "solid", "color": "#ffffff" }, "photo": null, "mockup": null
  },
  "layers": [
    { "id": "t1", "type": "text", "role": "user", "preset": null,
      "anchor": { "space": "photo", "u": 0.31, "v": 0.62 },
      "rotation": 0, "opacity": 100, "zPosition": 0.4,
      "text": "Hello", "fontSize": 96, "strokeWidth": 0, "shadowX": 0, "shadowY": 4, "shadowBlur": 8, "glowBlur": 24 },
    { "id": "f1", "type": "text", "role": "frame",
      "preset": { "id": "classic-white", "tokenSource": { "exif": { "fields": ["camera_model"], "labeled": false } } },
      "anchor": { "space": "canvas", "h": { "edge": "center", "d": 0 }, "v": { "edge": "bottom", "d": 0.06 } },
      "rotation": 0, "opacity": 100, "zPosition": null,
      "text": "", "fontSize": 67.2 }
  ],
  "depth": { "feather": 0.08, "model": { "key": "bundled:DepthAnythingV2SmallF16:1", "name": "DepthAnythingV2SmallF16" } },
  "split": null,
  "output": { "format": null, "quality": 92 }
}
```

## 4. 派生数据

原则：派生栅格是一个键的纯函数，键里永远没有视图状态；它定义在自己的像素空间里，由冻结的 `placement` 放进 S1，使用时以 `M(S1→目标) · placement` 投影。缓存不需要在「应用」时重置，因为终态的「完成」不改变源；过渡期的「应用」显式重投影（4.3）。

### 4.1 键

```
renditionKey = sha1(realpath(渲染件文件) | size | floor(mtimeMs) | orientation)      // 解码像素的来源
               // 转码件（HEIC 经 media:// 的 sips 转码，缓存会被淘汰、重生成时 mtime 会变）不用缓存文件的身份，
               // 用原件的 realpath | size | mtime 加 TRANSCODER_VERSION；RAW 的渲染件同理用 RAW 身份加渲染类型与渲染器版本
               // 由 PR1 的 workspace:rendition-info 统一计算，渲染端不自己拼
modelKey     = 内置模型："bundled:<文件名>:<DEPTH_MODEL_VERSION>"
               自选模型：sha1(realpath(模型包) | 包内每个文件的 (相对路径, size, floor(mtimeMs)))      // F29
depthKey     = sha1(DEPTH_PIPELINE_VERSION = 2 | renditionKey | modelKey)
geometryKey  = stableHash(doc.geometry)
gradeKey     = grade ? sha1(id | hash | strength) : "-"
canvasKey    = stableHash(doc.canvas)；layersKey = stableHash(doc.layers)
contentKey   = sha1(renditionKey | geometryKey | gradeKey | scaleTier)   // 调好色、转好角的内容栅格
contentKey0  = sha1(renditionKey | geometryKey | scaleTier)              // 未调色：LUT 缩略图底图
```
内置模型不用 mtime：应用每次更新安装都会改 mtime，用了会让所有深度缓存随版本失效；只有换模型时才升 `DEPTH_MODEL_VERSION`。今天的键只取 `path.basename(modelPath)`（已核对 `electron/ipc/depth.js`），所以同名的两个自选模型、与内置同名的自选模型、原地替换的模型都会撞键。

### 4.2 派生数据仓库：`src/components/editor/derived/derivedStore.js`

```js
createDerivedStore({ maxEntries, maxBytes }) => {
  get(key) => { status: "missing" | "pending" | "ready" | "error", value, error },
  ensure(key, compute /* () => Promise<value> */) => Promise<value>,   // 按键去重；结果只存进自己的键
  subscribe(listener) => unsubscribe,
  evict(predicate),
}
```
使用方只显示「当前键」下的条目。照片 A 的慢推理完成时落在 A 的键下，永远画不到照片 B 上（F24 的通用解）。缓存查找（`checkOnly`）和它之后的图片解码也走 `ensure`，补上 F24 修正里「解码那一段没有复查」的小窗口。

### 4.3 深度

- 计算：主进程 `workspace:compute-depth` 收 `{ sourcePath, checkOnly, force }`，`sourcePath` 是**当前编辑用的渲染件**（JPEG、HEIC 原件；RAW 的 HD 预览或中性渲染 JPEG），返回 `{ outputPath, width, height, space: "S1", renditionKey }`。缓存文件 `<userData>/depth-cache/<depthKey>.png`，元数据（空间、场尺寸、源尺寸）写进 PNG 的 tEXt 块，不另起 `.json`：今天 `depth.js` 的 `pruneToBudget` 只统计和删除 `*.png`，旁边多一个文件就永远删不掉。没有元数据的旧条目视为未命中。今天 `depth.js` 解析工具输出时固定取 `lines[1]`，PR2 改为找带前缀的那一行 JSON，找不到就报错，不猜。
- 放置：`placement = S(W1/fw, H1/fh)`（W1、H1 是该渲染件在当前分辨率下的 S1 尺寸）。
- alpha：`buildDepthAlphaMask` 的循环不变，在 FIELD 空间里按 (depthKey, z 取 3 位小数, feather) 算并缓存。
- 投影：`projectDepthAlpha(alpha, placement, matrix, size, clip)`（新文件 `src/components/editor/render/depthProjection.js`）：画布先填白（contentRect 外 = 在前），再在 clip（contentRect）里 `setTransform(matrix · placement)` 画 alpha。各视图的 `matrix`：
  - 保存、另存版本：全分辨率的 `M(S1→S4)`。
  - 合成预览（今天有留白时，TextCanvas 盖在输出矩形上）：`S(屏幕/输出) · M(S1→S4)`，遮罩画布按 S4 比例、长边上限 1024，CSS `mask-size: 100% 100%`。
  - 无留白预览（PR9 之前；TextCanvas 盖在未旋转的整幅 S2 照片上，照片本身由 CSS 绕框心转）：`T(c) · R(angle) · T(-c) · M(S1→S2)`，遮罩画布按 S2 比例。
  - 深度调试图（在 CSS 旋转容器里面）：`M(S1→S2)`。
  - 过渡期的 Text Apply（PR4 之前，画在 S1 画布上）：只缩放。
  - 缓存键：(alphaKey, 矩阵取 1e-4, 尺寸)。
- 渲染件切换（F25，RAW 进 LUT 工具时换成中性渲染）：新的 renditionKey 先查缓存；未命中且两份 S1 宽高比相差 < 0.5%，把场挪到新键下继续用（S1n 相同）；否则清掉。
- 过渡期的「应用」（F4，PR2 起，PR10 删除）：`handleApply` 在 `bakeCrop` 之后生成新场：长边取旧场长边、宽高比取烘焙图，用 `S(fw'/W3, fh'/H3) · M(S1→S3) · placement` 画旧场（**照片矩阵，含 angle**），登记在 `bake:sha1(depthKey | geometryKey)` 下。Text Apply 的烧录不改变帧，场原样保留。
- 过渡期在烘焙之后点「生成」或换模型：`sourcePath` 仍冻结在烘焙前的文件上（`frozenSourceRef`），所以照常对原件计算，再经会话里记下的烘焙矩阵链（每次 Apply 一个矩阵）投影成烘焙图的场。不能把原件的整幅场直接按烘焙图的 `S(W1/fw, H1/fh)` 放上去，那就又错了。

### 4.4 贴纸检测

- 选区：`{ cx, cy, w, h }`，S2n，跟随 `geometry.angle`，与裁剪框、拆图区域同语义。在工作区 W 上画成屏幕上轴对齐的选框，换算时用 `M(S1→W)` 的逆（框心经绕裁剪框心的反向旋转回到 S2，尺寸除以屏幕比例）。选区可以超出裁剪框。
- 输入：渲染端用照片-only 计划（PR8 之前是同逻辑的 `renderPhotoRegion`）以 `crop := 选区` 渲染一张未调色的栅格，长边上限 4096，`encodeCanvas` worker 编成 PNG，经 `api.stickerDetect({ pngBytes })` 送进主进程；主进程写成 scratch 目录里的 `input.png` 再跑 `extract-sticker`，不再调用 sharp 的 `metadata()`、`extract()`（F5、F26）。
- 没有选区时：输入是当前裁剪框（编辑后的内容，含转向、镜像、拉直）。今天没有选区时是整张原件，按 NSImage 的 EXIF 正立方向（F6 已用真实工具验证）。这一点要拍板。
- 适用于 HEIC（渲染端解码的是 media:// 转码）、RAW（渲染件）、过渡期「应用」之后（`sourceImage` 就是烘焙画布）。
- 选区在 (itemKey, renditionKey, geometryKey) 变化时清掉（F27）。用 itemKey 而不只是 assetId，是因为编辑器常驻挂载，`asset_id` 为空时今天的 `useStickerTool` 会把选区带到下一张照片；重新打开同一张照片也要清。renditionKey 来自 PR1 的 `workspace:rendition-info`，所以 PR3 不依赖只在 Mac 上有的深度 IPC。
- 选区和抠图都不含 LUT（贴纸进库后会用在别的照片上）。

### 4.5 LUT

- 预览：在 `previewSource`（S1，长边 ≤ `PREVIEW_MAX_EDGE = 2200`）上调色，按 (renditionKey@preview, lut.id, hash) 缓存，强度在绘制时用透明度混合（同今天）。D4 和角度为 0 的裁剪只是像素置换，与逐像素 LUT 可交换（F31）。
- 导出：几何后调色（同今天 `saveImage` 的顺序），浮点混合强度。
- 剩下的差别（角度不为 0 时重采样在 LUT 的哪一侧、强度 < 1 时预览多一次 8 位取整）按 F31 的结论属于预期近似，由一致性测试的容差覆盖，不算缺陷。
- 缩略图：底图改为未调色的内容栅格（contentKey0，280 px），逐个 LUT 调色。今天的底图是整幅 `transformedPreview`（S2），所以缩略图会从整张照片变成裁剪后的内容。

### 4.6 取色、模糊背景、机模上的照片

都从同一张内容栅格（调过色、转过角）取：取色固定在 256 px 长边上采样，模糊背景和机模照片按目标尺度。预览和导出调用同一个函数、同一个输入，键是 contentKey（F12；今天预览采样的是未调色、未拉直的 `transformedPreview` 裁剪区）。

同一类问题还有三处，也改成从内容栅格取：
- `state/useFramePlacement.js` 的 `photoLightness`、`marginLightness`、`adaptFrameColors`：按底下照片的明暗给边框文字换色，今天读的是未调色、未拉直的 `transformedPreview`，开了 LUT 或拉直角时会照着错的像素换色。几何也改从 `Frames` 取（今天是 `transformedPreview` 加 `normalizedCrop` 加 `outputGeometry`）。
- `render/frameRender.js` 的自适应文字对比（`onPhotoPixels`、`sampleLuminance`）和 `adjust` 的文字、留白旋钮：渲染计划和 `applyTemplate` 里没有对应物，由 `applyTemplate` 从内容栅格算出颜色后写进图层。
- 面板的 `bgPalette`、模板缩略图（4.7）。

### 4.7 缩略图

- 边框模板缩略图：`planRender(applyTemplate(doc, tpl), frames, { kind: "thumbnail", maxEdge: 240 })`，键 (contentKey, tpl.id, 模板版本, exifKey)。缩略图就是套用该模板的结果，LUT 和角度与导出一致。
- 目录里输出文件的预览：由 sidecar 在注册时生成。覆盖同一路径时若输出指纹变了，强制重新生成（N7）。

### 4.8 一览

| 派生数据 | 计算空间 | 放置与投影 | 缓存键 | 失效 |
|---|---|---|---|---|
| 预览源与全分辨率源 | S1 | `M(S1→目标) · S(1/s)` | renditionKey | 换照片、换渲染件 |
| ROI 栅格（PR10） | S1 子矩形（内容四边形的 S1 外接框，外扩 5%，量化到 64 px；缩放档按 √2） | 平移加缩放到 S1 | renditionKey、量化框、档位 | 同上；内存预算 LRU |
| 内容栅格 | S3（几何后调色） | 直接画到 contentRect | contentKey | 几何、调色、渲染件 |
| 深度场 | 渲染件的 S1（正立输入，scaleFill 到模型尺寸） | `S(W1/fw, H1/fh)`，再乘 `M(S1→目标)` | depthKey | 渲染件、模型、管线版本 |
| 深度 alpha | FIELD | 同深度场 | depthKey、z、feather | z、羽化 |
| 投影后的遮罩 | 目标像素 | `projectDepthAlpha`，contentRect 外为白 | alphaKey、矩阵、尺寸 | 几何、画布、视图尺寸 |
| 贴纸检测输入 | 选区的 S3（未调色） | 自己的像素 | 不缓存 | 无 |
| LUT 缩略图 | contentKey0 的 280 px 底图 | 无 | contentKey0、lut.id、hash | 几何、渲染件、LUT 文件 |
| 取色、模糊背景、机模照片 | 内容栅格 | 无 | contentKey | 几何、调色 |
| 边框模板缩略图 | 缩略图计划 | 无 | contentKey、tpl.id、版本、exifKey | 同上 |
| 目录预览 | sidecar | 无 | asset_id | 输出指纹变化 |

### 4.9 事件与失效

| 事件 | 变化的键 | 结果 |
|---|---|---|
| 文件被替换或 EXIF 被改写 | renditionKey | 全部派生未命中；文档照样能用（归一化），`source.fingerprint` 提示变化 |
| RAW 渲染件切换 | renditionKey | 内容类重算；深度按 4.3 的规则查找、挪用或清掉 |
| 转向、镜像、拉直、裁剪 | geometryKey | 内容类与投影重算；深度场本身不动；贴纸选区清掉 |
| 过渡期「应用」 | 新的 bake 键 | 深度场重投影；终态「完成」不改变任何键 |
| 调 LUT | gradeKey | 调色类重算 |
| 换模型 | modelKey | 深度重算 |
| 升级原生工具 | DEPTH_PIPELINE_VERSION | 深度每张照片重算一次 |
| 羽化、zPosition | alpha 键 | 只重算遮罩 |
| 视口变化 | 无 | 只重算视图矩阵 |

## 5. 一条渲染计划

### 5.1 计划与执行器

```js
// src/components/editor/render/renderPlan.js：纯函数，无 DOM；文字测量由 env 注入
planRender(doc, frames, target, env) => RenderPlan
target =
  | { kind: "export" }                         // 保存、另存为版本、Agent
  | { kind: "composed", scale }                // 编辑器合成视图（文字、边框、LUT 工具）
  | { kind: "thumbnail", maxEdge }             // 边框模板缩略图
  | { kind: "split", panel?: int }             // 区域取 doc.split.region
  | { kind: "photo-only", region?: Box, stage: "geometry" | "graded", maxEdge? }   // 贴纸输入、取色、LUT 缩略图底图
env = { s1, measure, mockupAsset, fonts }

RenderPlan = {
  size: { w, h },                              // rasterize 给的整数
  photo: { tier: "preview" | "full" | "roi", matrix /* S1 px → 计划 px */, clip: IntRect,
           exactBlit, grade: Grade | null, gradeAt: "after-geometry" | "source" },
  background: { bg, contentRect, userPadPx, outShort } | null,
  mockup: { spec, asset, contentRect, outScale } | null,
  photoStyle: { radiusPx, shadowPx } | null,   // 来自 min(W3, H3)·k（F15）
  layers: [{ resolved /* 计划 px */, box /* 四边形，用于命中测试 */,
             mask: { depthKey, z, feather, matrix /* FIELD px → 计划 px */, clip: contentRect } | null }],
  native: { orient, angle, extract, bounds, quality } | null,   // 仅当无图层、无画布、无调色
  encode: { mime, quality } | null,
  keys: { contentKey, planKey },
}

// src/components/editor/render/executePlan.js：DOM canvas 执行器
executePlan(plan, ctx, res) => Promise<void>
res = { source(tier, roi?), grade(canvas, grade), depthAlpha(depthKey, z, feather),
        sticker(imageRef), mockupImage(id), logos }
renderDocument(doc, target, res) => { canvas, plan }

// src/components/editor/render/saveDocument.js：取代 saveImage.saveEditedImage
saveDocument(doc, { savePath, originPath, recipe }) => { assetId, width, height }
// src/components/editor/render/encodeOutput.js：唯一编码入口（encodeCanvas worker 加 quality）
```

执行顺序（就是今天 `saveImage` 的顺序，以后只有这一种）：
1. 内容：源经 `photo.matrix` 重采样（`exactBlit` 时整数拷贝；只有 D4 时沿用今天 `buildTransformedCanvas` 的两步，先转出整幅再整数裁切，保住 e2e 111「转过的照片按转过保存」等用例的逐像素比较；有角度时单矩阵一次重采样，若 e2e 证明 Chromium 在 90° 倍数下也是逐字节拷贝，再把 D4 情形并进单矩阵），导出时再调色。
2. 背景：取色、模糊从内容栅格采样。
3. 机模机身（以及「屏幕」布局下机模显示屏上的照片）。
4. 照片阴影（`outShort` 已乘 outScale，F15）。
5. 照片，带圆角裁切。
6. 图层按顺序；`zPosition < 1` 的图层乘投影后的深度遮罩（`destination-in`）；overlay 解析到 contentRect。今天的 scrim 迁成第 0 层 overlay，位置与 `saveImage` 一致（`frameRender.drawFrameBase` 里那份不同的 scrim 次序随之统一）。

sharp 执行器：`plan.native` 非空时，主进程 `processAndSave({ sourcePath, savePath, orient, angle, extract, bounds, quality, exif })` 原样执行：`rotate(90q).flop()`（与 EXIF 复合后），有角度时照旧 raw 往返、`rotate(angle)`、`extract`。整数来自 `sharpLattice`，主进程只校验尺寸一致，不一致就退回今天的计算并记日志。`processAndSave` 已有 `exif` 合并参数（已核对），后续另存版本也用它。

### 5.2 各场景怎么用

| 场景 | 用法 |
|---|---|
| 预览：文字、边框、LUT 工具（合成视图） | PR9 起由 `PlanCanvas` 画 composed 计划的底图：背景、机模、照片（调色、拉直）、深度调试图。图层仍由 DOM 的 `TextCanvas` 画，位置、尺寸、遮罩都来自 `plan.layers`。无留白时显示的是 S4（裁剪结果），不再是整张照片（要拍板） |
| 预览：裁剪、拆图、贴纸工具（工作区） | 保留今天的 `transformedPreview` 画布加 CSS `rotate`，但旋转原点取 `View(c)`，矩阵全部来自 `Frames`；`CropOverlay`、`AngleRuler`、`SplitOverlay`、`StickerRegionOverlay` 是 DOM |
| 保存、快速保存、导出 | `saveDocument(documentRef.current)`：`plan.native` 时走 sharp，否则 `executePlan` 后 `encodeOutput` |
| 拆图 | native：`processAndSavePanels` 吃计划的整数；canvas：一次 split 计划，再按 `panelBoundaries` 切片，编码走 worker（今天逐片在主线程 `canvasToBlob`，F18）。`splitBlockedReason(doc)` 在 `exportSplit` 内部判断（F16） |
| 应用 | 过渡期（PR4）：`bakeCrop` 改用 `Frames` 的照片矩阵；终态（PR10）不烘焙；「存为新版本并继续编辑」= `saveDocument` 后用新文件重开 |
| 边框模板缩略图、`frameUserTemplates.renderUserTemplate`、`frameRender.renderFrame`（含 MCP `apply_frame`） | `planRender(applyTemplate(doc, tpl), frames, thumbnail)` |
| Agent `edit_asset` | `docFromAgentRecipe(payload)` 或新的 `recipe` 参数 → `normalizeDoc` → `saveDocument`；源按编辑器的同一规则解析（`editSourceFor(item)`，RAW 用渲染件，F20） |
| Agent `apply_frame` | 今天传 `detail.image_path`（`electron/mcp/tools/render.js`），RAW 必然加载失败；改用 `editSourceFor` |
| MCP `crop_assets`（只在主进程，不经渲染端） | 今天用旧的 `{ quarterTurns, freeAngle, flipX, flipY }` 加角点式裁剪直接调 `processAndSave`（`electron/mcp/tools/assets.js`、`electron/mcp/saveGeometry.js`），sharp 直接读 RAW 文件，`TRANSCODE_RE` 里也没有 RAW。PR1 让它在主进程里用 `shared/editGeometry.mjs` 求 `Frames` 和 sharp 整数（参数形状不变）；PR8 起 RAW 走 `withRawHdPreviews`；PR11 在主进程里拼一份只有几何的文档（`editDocument.mjs` 无 DOM）作为 recipe 写进去 |
| 贴纸输入、取色、LUT 缩略图底图 | photo-only 计划 |
| `logoPlacement.js` 的碰撞框（`layerBoxes`）和换 logo（`swapLogo`） | 今天按 S2 全幅比例、只平移的裁剪映射自己算框；PR7 起框取 `projectLayer` 的 S4 结果 |

### 5.3 必须保留 DOM 的部分

- 交互叠加层：`CropOverlay`（遮罩、手柄、网格）、`AngleRuler`、`SplitOverlay`、`StickerRegionOverlay`、`SelectionHandles` 与对齐线、图层命中框。
- 正在编辑的那个文字图层的 contentEditable。
- 在可选的 PR13 之前，所有图层的绘制（`TextCanvas` 的 `TextLayerEl`、`StickerLayerEl`、`OverlayLayerEl`）。理由：拖动、输入、选中、合并提交都在这里，整层画布化是最大的单点风险。贴纸描边在 PR9 统一成一个算法（`render/stickerOutline.js` 的 24 点盖印），DOM 里显示它产出的位图，不再用 SVG `feMorphology`（F19）。

所有 DOM 元素的位置都由计划给出的框经同一个 View 矩阵换算。

### 5.4 用测试保证一致

1. `editGeometry` 单测：群律穷举 8×8×8；`d4FromExif` 与 `saveFile.test.js` 的 `previewReference` 对表；`d4Matrix` 与 `buildTransformedCanvas` 在网格点上一致（8 个 EXIF × 4 转向 × 2 × 2 翻转）；`P(a→b) ∘ P(b→a) = I`；`turnGeometry` 四次 = 恒等，`mirrorGeometry` 两次 = 恒等；裁剪框在 S1 里的原像四角在转向、镜像下不变。
2. 计划快照（vitest，纯函数）：EXIF {1, 3, 6, 8} × q × flop × angle {0, 12.5} × {无画布, 留白, 比例, 机模叠放, 机模屏幕}，比对输出尺寸、contentRect、图层解析位置、遮罩矩阵；包含 F14（比例等于裁剪比例）和 F15（机模 outScale < 1）的用例。
3. native 与 canvas：扩展 `saveFile.test.js` 和 e2e 107，覆盖所有 EXIF × D4 × 角度和贴边裁剪，断言标记点位置相同、平均差 ≤ 1 级灰度；收紧而不是放宽现有阈值。
4. 预览与导出：`editorTestApi.renderPreviewAt(scale)` 返回合成预览在已知分辨率下的像素，把保存的文件缩到同尺寸逐像素比，平均 |Δ| < 2/255；夹具覆盖 tag 1/3/6/8、转向、镜像、角度 7°、LUT、模糊背景、机模、深度遮挡的文字（合成深度场）。
5. 深度：四象限合成场的质心必须落在预测的输出象限，单测覆盖 8 个 D4 × 角度 × 画布，e2e 同时断言预览遮罩（`sampleDisplayPixel`）和保存的像素。
6. 图层：e2e 里一个彩色标记上的文字在转向、镜像、拉直之后仍压在标记上、相对照片的大小不变；边框文字在转向和改裁剪之后仍在它的留白里。

## 6. 视图状态与撤销历史

### 6.1 移出文档的状态

```js
EditorView = {
  tool, selection: Set<id>, editingLayerId: id | null, activeInteraction,
  viewport: { w, h },                                // ResizeObserver
  cropView: { zoom /* 相对适配的倍数 */, center: { x, y } /* 屏幕中心对着的 S2n 点 */ },   // 取代 imageZoom、imageOffsetX/Y
  outputView: { scale, x, y },                       // 取代 viewTransform（合成视图的平移缩放）
  depthMapVisible, compare, sticker: { region, drag }, split: { drag }, panelUi,
}
viewMatrix(view, frames, stageSize) => Affine        // fit(stage, S4 或 W) ∘ zoom/pan，每次渲染重算
```
屏幕上的裁剪框、图片矩形、尺寸标签、合成视图各矩形都是每次渲染推导出来的，不存。`cropView` 是无量纲的，视口变化只需重算 `viewMatrix`，所以 `state/rebaseViewport.js`、`rebaseHistory` 和 `useCropTool.js` 里那段 placement 重映射 effect 全部删除（F10）；`createInitialSnapshot` 变成与视口无关的 `initialDoc(source)`，「重置」也不再需要 rebase。

### 6.2 手势到文档

| 手势 | 文档 | 视图 |
|---|---|---|
| 拖裁剪手柄 | `crop` 由屏幕框反算（逆 W 矩阵），再 `constrainCrop` | 不变 |
| 在框下拖照片（空格拖动、拖图） | 框心在 S2 里移动 `-R(-angle)·Δ / viewScale` | `cropView.center` 同步移动同一 S2 增量，框在屏幕上不动 |
| 裁剪缩放滑杆（照片在固定框下缩放） | `crop.w, h` 绕框心除以 k | `cropView.zoom` 乘 k，框保持屏幕尺寸 |
| 竖向滚轮、捏合（今天的「工作区缩放」，框与照片一起放大） | 不变（今天 normalizedCrop 也不变） | `zoom` 乘系数；不再进撤销（N2） |
| 横向触控板滚动 | 裁剪工具里：框下平移照片，记一步（160 ms 防抖，同今天）；其他工具：不改文档 | 其他工具里只平移视图（N2） |
| 拖拉直标尺 | `angle`，再 `constrainCrop`（像今天一样随角度收紧） | 不变 |
| 视口变化 | 不变 | 重算适配 |

### 6.3 历史：`src/components/editor/state/useEditDocument.js`（取代 `useEditorHistory.js`）

- 条目 `{ doc: { geometry, grade, canvas, layers, depth, split, output }, cropView }`；`source` 不进条目，会话中换渲染件时在历史之外更新（3.1）。`cropView` 是无量纲的，所以视口变化无需改写历史；撤销时一并恢复，裁剪工具里的手感与今天相同（今天撤销会恢复 `imageZoom` 与偏移）。
- 只有文档变化才推条目（`docEquals` 逐字段比较，可在拖动路径里跑）；只改视图（滚轮缩放）不推。
- 上限 80（同今天 `MAX_HISTORY`），API 同形：`apply`、`record`、`commitCoalesced`、`commitCurrent`、`undo`、`redo`、`flush`。
- 唯一的头引用 `documentRef`。保存、LUT 调色、拆图都在动作发生时读 `documentRef.current`，不再把渲染时的 props 和 ref 混在一个保存上下文里（F21；按 F21 核实结论这不是用户可见 bug，而是结构隐患）。`renderCaughtUp` 保留为空操作守卫，直到测试全部迁完。
- 「重置」：恢复初始文档的几何、画布与拆图，保留当前 LUT 和用户图层。今天 `handleReset` 记录基线 editorState（含默认画布）并保留 LUT，`record` 不动图层，所以边框层会留下、画布却回到默认，边框文字掉到照片上。v2 里画布锚的边框层离开画布就没有意义，重置时一并去掉 `role: "frame"` 的图层和 `canvas.preset`。
- `canvas.preset`（今天的 `presetCanvasRef`）进文档，撤销时一起恢复。
- 手写贴纸像素放内存 blob 仓库（sha1），条目里只有引用，历史条目变轻（N8）。
- 终态下「完成」不清历史，撤销可以跨过它；过渡期的「应用」仍清历史（同今天），直到 PR10。

### 6.4 测试 API

今天的 `sampleDisplayPixel` 读的是 `imageCanvasRef`，也就是只有照片的 S2 画布：没有拉直角（CSS 旋转在它外面），没有 TextCanvas 的图层，也没有 CSS 遮罩。所以凡是要断言「预览里的遮罩、图层、发光」的 e2e 都不能用它。最先需要它的 PR0d 新增 `sampleComposedPixel(fx, fy)`：用 `webContents.capturePage` 截编辑器舞台的已知矩形再取像素（界面缩放不是 100% 时也成立，见 #340 的经验）；PR2 再加 `getLayerMask(id)`，直接读每层的遮罩画布。PR9 之后预览断言统一用 `renderPreviewAt`。

`editorTestApi` 新增 `getDocument()`、`getView()`、`getFrames("preview" | "full")`、`renderPreviewAt(scale)`；`getState()` 继续返回今天的全部字段（`cropRect`、`imageZoom`、`quarterTurns`、`flipX` 等），由文档和视图推导，直到最后一个迁移 PR，现有 spec 不改断言就能跑。`setTestLayers` 接受 v1 图层并经 `docFromLegacy` 转换。

## 7. 「应用」与持久化

### 7.1 过渡期（PR4，PR10 删除）

只修 F7、F8 两个高严重度的丢编辑问题，改动集中在 `EditorOverlay.jsx`：
- Apply 保留 `editorState.canvas`（今天 `promoteBakedSource` 里 `applyState(BASE_STATE)` 把留白、背景、比例、照片样式、机模全清掉）。只在 `promoteBakedSource` 里保留不够：它把 `baseSnapshotRef` 置空，下一次渲染初始快照 effect 会记录 `createInitialSnapshot`，而那个快照展开的是 `BASE_STATE` 的默认画布，保留的画布马上被覆盖。做法照 `carryLutRef` 加一个 `carryCanvasRef`：初始快照用带过来的画布作为基线（这样「重置」也不会把它清掉），`presetCanvasRef` 一并带过去。因为烘焙后的照片就是原来的内容（短边相同），留白在像素上不变；`bakeLayersIntoCrop` 已把边框层换算到新照片的比例（留白里的层落在 [0,1] 外），画布保留后它们照旧画在留白里。
- `handleTextApply` 先做和 `handleApply` 相同的几何烘焙（`bakeCrop` 加 `bakeLayersIntoCrop`），再把**用户**图层（非 `fromPreset`）烧到烘焙图上（遮罩矩阵见 4.3），保留画布和边框层；深度场按 4.3 重投影后保留，不再被 `layerResetHard` 清掉。拖进留白里的用户图层在烧录时被照片边界裁掉，这是今天也存在的限制，PR10 之后消失。
- Enter 只在裁剪工具里触发 `handleApply`；拆图工具里触发导出（带 PR0a 的守卫）；其他工具不响应（今天在边框工具里点模板再按 Enter 会执行裁剪 Apply，F8 修正）。
- 历史仍被清空（同今天）。

### 7.2 终态（PR10）

- 裁剪面板的「应用」改为「完成」（en 与 zh-CN 文案；Enter 等同）：退出裁剪工具回到进入前的工具（首次进入则回到文字工具、不选中图层）。裁剪本来就在文档里，所以不烘焙像素、不清历史，撤销能跨过它，画布、边框、拆图都保留。
- 文字面板的「应用」去掉（图层一直是活的），按钮改为「完成」（取消选择、离开工具）。
- 紧裁剪的清晰度靠 ROI 栅格（4.8），不靠重烘焙。
- 唯一有破坏性的操作是可选的「存为新版本并继续编辑」：`saveDocument` → 注册为版本并写 recipe → 用该文件作为新源、新文档重开。它不在内存里改写会话。
- 删除：`promoteBakedSource`、`bakeCrop`（及其测试）、`bakeLayersIntoCrop`、`frozenSourceRef`、`setBakedItem`、`carryLutRef`、`nativeSaveSourcePathRef`、PR2 的深度重投影、PR7 的 `rebaseAnchorsForBake`（F4、F7、F8、F23）。之后 `sourcePath` 永远是真实渲染件；深度、贴纸、重绘、对比都不再看到「烘焙前的文件」。

### 7.3 保存时写 recipe（PR11）

1. `head = documentRef.current`；`out = saveDocument(head, …)`。
2. `collectEditAssets(head)`：把内存 blob 和图层引用到的图片复制进 `<catalog>/edit-assets/<sha1[0..2]>/<sha1>.png`（按内容寻址、去重；新文件 `electron/ipc/editAssets.js`，目录加入 media:// 白名单），并把引用改成 `{ kind: "asset", sha1 }`。「引用到的图片」指：手写贴纸、贴纸库里的贴纸（库里的可以被删，`stickers.js`）、我的 logo（在 userData 里，`electron/ipc/frameTemplates.js`），一律复制。内置品牌 logo 随应用发布，只存 `logoRef`。recipe 依赖但不复制的外部东西：用户 LUT 只存 id 和文件哈希，再次编辑时哈希对不上就提示并照 id 使用；系统字体只存名字，缺字体时用回退字体并提示。
3. `api.quickRegister(savePath, originPath, { editRecipe })`：主进程把 recipe 写成临时文件，调用 `quick-register --edit-recipe-file <tmp.json>`（recipe 可能有几十 KB，不走 argv）。
4. Sidecar `register_image_file(..., edit_recipe=None)` 注册完成后 `link_assets(parent = 新输出 asset, child = 原件 asset（RAW 就是 RAW）, relation_type = "edit_source", confirmed_by = "editor", recipe_json = …)`。`asset_links` 表和 `link_assets` 的 `ON CONFLICT DO UPDATE` 已存在（已核对 `schema.py`、`db/resource_sets.py`），不需要 DDL；同一输出再次保存就是更新。几条规则：
   - `register_image_file` 今天分几步提交，不是一个事务。链接的写入自成一个事务：先删掉这个 parent 已有的其他 `edit_source` 行，再写新行。唯一键是 (parent, child, relation_type)，不删的话同一输出换个源再存一次会留下两行。
   - 输出等于源（导出覆盖原图，`useEditorSave.js` 没有拦）时不写链接并提示，不然会出现 parent = child、recipe 指向已被覆盖像素的自环。
   - `edit_recipe=None` 的调用不碰已有链接。`renderBridge.handleEdit` 今天会注册两次（一次在 `saveEditedImage` 里，一次自己再注册、不带 recipe），第二次不能把第一次写的 recipe 冲掉。
5. 覆盖同一输出路径且指纹变化时强制重新生成预览（N7）。
6. 拆图每个分片写一行，`output.panel = { index, count }`；Agent 的输出也写。
7. Sidecar 只校验：能解析、`kind == "afterframe.edit-recipe"`、`v` 是已知整数、≤ 256 KiB。

```json
{
  "kind": "afterframe.edit-recipe", "v": 1,
  "doc": { "schema": "afterframe.edit", "version": 2, "...": "..." },
  "output": { "format": "jpeg", "quality": 92, "width": 6000, "height": 4000,
              "panel": null, "fingerprint": { "size": 0, "mtimeMs": 0 } },
  "render": { "engine": "canvas", "app": "0.5.x", "depthKey": null },
  "provenance": { "via": "editor", "batchId": null, "at": "2026-12-01T00:00:00Z" },
  "assets": ["<sha1>"]
}
```

读取：
- `get-edit-recipe --asset-id` 返回 `{ source_asset_id, source_path, source_exists, source_changed, output_changed, recipe }`；`list-edit-outputs --asset-id` 返回某个源的全部输出（新的在前）。对应 IPC 与 MCP 工具 `get_edit_recipe`。
- `db/maintenance.py` 删除资产时会删掉两端的链接（已核对第 468 行），所以 recipe 随输出一起消失；源被删时输出也失去 recipe（见风险）。
- edit-assets 的 GC 放进 sidecar 维护任务：只保留被任一 recipe 的 `assets` 引用的 sha1。

### 7.4 版本

- recipe 信封 `v` 与 `doc.version` 各自独立。`migrateDoc` 负责 doc v1 → v2（以后 v3）；新于当前应用的 doc 只能「编辑这个文件」，不覆盖写回。
- 旧版应用忽略 `recipe_json`，向前安全；目录 schema 不升级。是否为「这张照片的所有编辑版本」加 `asset_links(child_asset_id, relation_type)` 索引（schema 17）留作开放问题，表很小，先不加。
- 文档格式在 PR11 才对外冻结；之前的 PR 可以改字段而无需迁移（只有内存状态和用户模板，模板格式不变）。

### 7.5 再次编辑

- 打开有 `edit_source` 链接的资产时显示「由 <源> 编辑而来」，默认动作「再次编辑」：打开源的渲染件，载入 `migrateDoc(recipe.doc)`，快速保存路径设为该输出，保存时覆盖这个输出并更新 recipe。
- 「编辑这个文件」：以该输出为新源开一份新文档，保存成它的 `<stem>_edited` 子版本（形成链）。
- `source_changed`：横幅提示；宽高比相差在 0.5% 内几何照用，否则重置几何、保留图层和调色，并提示。
- 源缺失：只能「编辑这个文件」，并提供重新定位。
- `output_changed`（被外部改过）：覆盖前确认。
- 「再次编辑」是界面上常驻可见的控件（Inspector 与灯箱），不是悬停才出现。

### 7.6 模板

- 用户边框模板保持 `USER_TEMPLATE_VERSION = 1`，不迁移：它存的钉边与短边尺寸本来就是画布锚图层。`applyTemplate(doc, tpl)` 与 `templateFromDoc(doc)` 取代 `layersFromTemplate`、`templateFromLayers` 里经 S2 绕的那一圈（`sizeS = 值 / 1920`）。
- 模板向前兼容：PR0d 把 glowBlur 和贴纸阴影、发光放进 `sizeS` 后，旧版应用（比如设置迁移到另一台还没升级的机器）只认它自己的 `TEXT_SIZE_FIELDS`，会把发光丢掉。所以写模板时 `sizeS` 和样式里的原值都写，读时优先 `sizeS`，版本号不升。`templateFromLayers` 的贴纸分支今天把贴纸阴影、发光存成样式原值，PR0d 一并改成相对 `heightS`。
- 内置模板仍生成可编辑图层（统一画布的既有决定），生成时直接产出画布锚。因为内置模板的尺寸单位随相机变（3.2 最后一条），`applyTemplate` 保留一个重新排版步骤：比例、机模、相机变化时按模板的单位重新解析画布锚（今天的 `relayoutCanvas`），模板给的画布默认值存在 `canvas.preset`。今天重新排版会丢掉用户对边框层的改动（代码注释原话是改动「随旧排版一起走」），v2 是否保留这些改动待拍板（第 11 节第 17 项）。
- `applyTemplate` 在一个历史条目里替换 `role: "frame"` 的图层和画布；编辑器、Agent 的 `apply_frame`、粘贴编辑、模板缩略图共用。

### 7.7 粘贴编辑（重启 PR #89，PR12）

- 剪贴板 `{ doc, include: { orient, angle, crop, grade, canvas, frameLayers, userLayers } }`，来源可以是编辑器，也可以是网格里任意有 recipe 的资产（「拷贝编辑」）。
- 对每个目标 `adaptDocument(doc, targetSource, include)`：沿用 #89 `pasteEdits.js` 的裁剪规则（转向后宽高比相同就用同一个归一化框，否则保持比例居中再 `constrainCrop`）；照片锚保持 (u, v)；画布锚、内容锚不变；边框层按目标的 EXIF 重新 `applyTemplate`；有深度遮挡的图层在目标上懒计算深度。
- 渲染用 `renderDocument`，顺序执行并让出主线程；只有几何的目标走 sharp 全分辨率；HEIC、RAW 走 `editSourceFor`。每个输出写 recipe，`provenance = { via: "paste", batchId }`。
- 「撤销粘贴」把该 `batchId` 的输出移到废纸篓（可恢复），执行前确认数量。

### 7.8 Agent

- `edit_asset` 新增 `recipe` 参数（EditDocument 子集，经 `normalizeDoc`）；旧的简写参数经 `docFromAgentRecipe` 精确换算，字号仍是「转过的全幅宽的比例」、翻转仍是 S1 顺序，外部 Agent 的提示词不会失效。几何上 Agent 文档带 `overflow: true`（3.4），不给裁剪只给 `free_angle` 时仍输出整张转过的照片、四角透明。
- `crop_assets` 的输出也写只有几何的 recipe（5.2）。`apply_frame` 和 `crop_assets` 的源都改按 `editSourceFor` 解析，RAW 不再失败。
- 新增 `get_edit_recipe(asset_id)`；`docs/agent-native-mcp.md` 更新工具数和语义。
- `add_text`（sidecar 的 Pillow 合成，字号以高度为基准）不改，在文档里写清单位差异（开放问题）。

## 8. 问题与 PR 的对应

31 条问题（F1 到 F31）、新发现（N1 到 N9）和查漏补上的缺口，各自的核实结论、修正后的范围和归属哪个 PR，统一记在 [review/2026-12-01-编辑管线梳理.md](review/2026-12-01-编辑管线梳理.md)，修完在那里勾选。本文只讲怎么修。

## 9. 迁移步骤

通用要求（AGENTS.md）：每个 PR 在前一个合并后从 main 切出，不堆叠；在自己的 `.claude/worktrees/<名字>` 里做（不放 scratchpad），先链接 `node_modules`、`native/bin`、`native/exiftool`、深度模型；完成前跑 `npm run check` 和列出的 e2e（渲染端改动后先 `cd apps/desktop && npm run build`），PR 描述写明跑了哪些命令、输出是什么；新的用户可见行为都有 e2e；现有 spec 因有意的行为变化而改时在 PR 里说明，绝不为变绿放宽；所有新文案进 `apps/desktop/src/i18n/locales/en/` 和 `zh-CN/`；改了 Swift 工具要 `npm run build:native`（用 Xcode 工具链），改了主进程或 sidecar 要提醒重启 dev。

依赖：PR0a 到 PR0e 互相独立，随时可发；PR2、PR3 只依赖 PR1，二者互不依赖；PR4 依赖 PR2；PR5 起按编号顺序进行；PR13 可选。

### PR0a 拆图 Enter 守卫（F16）
- 文件：新 `src/components/editor/splitBlock.js` 导出 `splitBlockedReason({ layers, canvas })`；`state/useSplitExport.js` 的 `exportSplit` 入口调用它，命中就提示原因并返回；`EditorOverlay.jsx` 与 `components/SplitPanel.jsx` 改用同一函数。
- 测试：e2e `33-split` 新用例「有文字图层时按 Enter 不写文件、显示原因」。
- 行为：仅修 bug。

### PR0b 机模叠放布局的圆角与阴影（F15）
- 文件：`render/saveImage.js` 的 `drawPhotoShadow`、`clipToPhoto` 传 `outShort`。
- 测试：e2e `100-frame-mockup` 新用例：大图、「机模 · 上下」模板、照片圆角，导出的照片角点像素等于背景色、阴影宽度与预览比例一致。
- 行为：仅修 bug。

### PR0c 深度缓存键（F29）
- 文件：`electron/ipc/depth.js` 的 `depthCachePath`：内置模型的 modelKey 字符串保持今天的文件名（缓存不失效）；自选模型改用 realpath 加包内文件 (相对路径, size, mtime) 摘要，并加前缀区分，不可能与内置撞键。PR2 升管线版本时统一换成 4.1 的 `bundled:<文件名>:<DEPTH_MODEL_VERSION>` 格式（那时所有缓存本来就要失效一次）。
- 测试：`electron/ipc/depth.test.js`：同名的两个自选模型键不同；与内置同名的自选模型键不同；原地替换后键变化；内置模型键不随应用路径和 mtime 变。
- 行为：自选模型的缓存失效一次；内置模型缓存不受影响。

### PR0d 发光与贴纸阴影的尺寸换算（F13）
- 文件：新 `src/components/editor/layerSizeFields.js`（PR5 时移进 `shared/editDocument.mjs`）；`imageMath.js` 的 `rescaleLayerSize`、`render/saveImage.js` 的 `mapLayer`、`state/useFrameTool.js` 的 `placeLayers`、`frameUserTemplates.js` 的 `TEXT_SIZE_FIELDS` 都改用它（文字加 `glowBlur`，贴纸加 `shadowX/Y/Blur`、`glowBlur`）。旧模板 `sizeS` 里没有 `glowBlur` 时保留样式里的原值，不能被 0 覆盖。`templateFromLayers` 的贴纸分支把阴影、发光改成相对 `heightS`；写模板时 `sizeS` 和样式原值都写（7.6 向前兼容）。`editorTestApi` 加 `sampleComposedPixel`（6.4），PR2 复用。
- 测试：`frameUserTemplates.test.js`（旧模板的发光不变）；`src/components/editor/imageMath.test.js` 新文件；e2e `19-editor-layers` 新用例：无留白、裁剪未应用、开发光，`sampleComposedPixel` 与保存像素在发光边缘一致；`54-frame-user-templates` 新用例：存一个带发光和贴纸阴影的模板，在另一张不同尺寸的照片上套用，发光和阴影按比例变化。
- 行为（拍板）：发光和贴纸阴影随照片缩放，与字号同一基准。

### PR0e 零留白不再当成整张照片（F14）
- 文件：`imageMath.js` 的 `getOutputDimensions`、`layerFractionToPhoto`、`photoToLayerFraction`、`basisWidth` 用 `pad === null` 表示「无画布」，取代 `!hasPad(pad)`；`EditorOverlay.jsx`（`layoutPad`）与 `render/saveImage.js` 在 `!canvasActive` 时传 null。存储基准跟着改：`convertLayersBasis`、`bakeLayersIntoCrop` 里把 null 变成 `{}` 的 `|| {}` 去掉（`STORAGE_BASIS` 的 pad 保持 null），`handleApply` 传 null 而不是 `{}`；`state/useFrameTool.js` 的 `placeLayers` 删掉 padZero 分支（今天它先把内容比例换成全幅比例，再交给它以为是恒等的 `layersFromDisplay`，只改 `hasPad` 的话会换算两次）。
- 测试：`imageMath.test.js`；`placeLayers` 在 1:1 裁剪加 1:1 画布下的单测；e2e `21-canvas-pad` 新用例：1:1 裁剪加 1:1 画布，导出尺寸等于裁剪、照片不偏到左上、图层预览与导出位置一致。
- 行为：仅修 bug。

### PR1 共享几何模块（纯重构，无像素变化）
- 文件：新 `apps/desktop/shared/editGeometry.mjs`、`shared/editGeometry.test.mjs`（加进 `test:electron`）；`electron/ipc/saveFile.js` 改为 import D4 与 `rotatedBounds`（继续导出 `rotatedBounds` 给它的测试）；`render/canvasHelpers.js` 的 `buildTransformedCanvas`、`cutRotatedCrop` 用模块的矩阵实现，取整保持今天的样子（`boxToPx`、`sharpLattice` 先只被新代码使用）；新增平台无关的 `workspace:rendition-info`（`electron/ipc/` 新文件、`shared/ipcChannels.mjs`、`src/api` 与 web 垫片），返回 2.5、4.1 定义的 `{ renditionKey, orientation, W0, H0, decodedPath }`；`electron/mcp/saveGeometry.js` 与 MCP `crop_assets` 改用模块求几何（参数形状不变）。
- 测试：5.4 第 1 条全部；`rendition-info` 单测（JPEG tag 6、HEIC irot、RAW 渲染件、转码缓存重生成后键不变）；`crop_assets` 带 free_angle 和不给裁剪的单测；`saveFile.test.js` 不改且通过；`canvasHelpers.test.js`、`bakeCrop.test.js` 通过；e2e `06-save`、`18-editor-transform`、`107-straighten-save`、`108-mcp-crop-heic`、`111-canvas-save-worker`、`33-split`。
- 行为：无。

### PR2 深度跟随编辑（用户报告的 bug：F1、F2、F3、F24、F25、F28，F4 过渡，N6）
- 依赖：PR1。
- 先测：用现有工具跑 tag 6 的 JPEG 和带 irot 的 HEIC，把结果（S0 还是 S1）写进 PR 描述。
- 文件：
  - `native/compute-depth.swift`：正立 CGImage 输入、stdout JSON 声明空间。
  - `electron/ipc/depth.js`：键加 `DEPTH_PIPELINE_VERSION = 2`，renditionKey 取自 `rendition-info`；工具输出改为找带前缀的那一行 JSON（今天固定取 `lines[1]`）；元数据写进 PNG tEXt 块（`pruneToBudget` 只认 `*.png`），返回 `space`、`renditionKey`。
  - 新 `src/components/editor/derived/derivedStore.js`。
  - `state/useSceneDepth.js`：按 renditionKey 走仓库（羽化仍在这里，PR6 移走）。
  - 新 `render/depthProjection.js`；`render/canvasHelpers.js` 的 `buildDepthMaskCanvas` 改为调用它。
  - `render/saveImage.js` 的 `buildOutputDepthMask` 改用 `M(S1→S4)`。
  - `TextCanvas.jsx`：`depthMaskGeom` 换成 `depthMask { matrix, width, height, clip }`，`getMaskUrl` 按矩阵缓存。
  - `EditorOverlay.jsx`：深度调试图 effect、两种视图的遮罩矩阵、`handleTextApply` 的遮罩、`handleApply` 的重投影、烘焙后生成走烘焙矩阵链（4.3）、渲染件切换的查找；无留白视图里拉直的 CSS 旋转原点改为 `cropCenter · scale + (x, y)`（F28 的一行修复提前到这里：不改的话平移输出视图后，新的遮罩跟着图层走，照片却绕旧原点转，两者错开 (R−I)·d）。
  - 所有矩阵来自 `makeFrames(geometryFromLegacy(editorState), …)`，不需要文档。
- 测试：vitest `render/depthProjection.test.js`（四象限质心，8 个 D4 × 角度 {0, 12.5, -30} × {无画布, 留白加比例, 机模}）；node `depth.test.js`（版本进键、带前缀行的解析、PNG 元数据读写、旧条目未命中、预算清理）；新 e2e `121-depth-follows-geometry.spec.js`（`loadTestDepth` 左近右远的合成场，全宽文字 z = 0.5；用例：转 90°、水平翻、垂直翻、拉直 12°、拉直后平移输出视图、裁剪加留白加比例、转向后 Apply、Apply 后重新生成；断言 `getLayerMask` 与 `sampleComposedPixel` 的预览、保存像素三者一致且落在预测的一侧）；`07-depth` 扩展 tag 6 JPEG 与 HEIC（真模型，近处物体在原图一侧，深度近处一侧对得上）；`19-editor-layers`、`114-text-apply-frame-font`。
- 行为：深度遮挡跟随旋转、镜像、拉直、裁剪与 Apply（修 bug）；升级后每张照片的深度重算一次（约 2 秒）。

### PR3 贴纸从渲染像素检测（用户报告的 bug：F5、F6、F26、F27）
- 依赖：PR1（`rendition-info` 给的 renditionKey；不依赖 PR2，Windows 上也成立）。
- 文件：
  - `features/sticker/electron/stickers.js`：`workspace:sticker-detect` 收 `{ pngBytes }`，写 scratch `input.png`，像素级最小尺寸检查，去掉 sharp。
  - 新 `src/components/editor/render/renderPhotoRegion.js`（PR8 时变成计划的 photo-only 目标）。
  - `features/sticker/renderer/StickerPanel.jsx`：`handleDetect` 先渲染输入。
  - `features/sticker/renderer/StickerRegionOverlay.jsx`：在工作区上画，输出 `{ cx, cy, w, h }`。
  - `features/sticker/renderer/useStickerTool.js`：选区按 (itemKey, renditionKey, geometryKey) 失效，重新打开同一张照片、没有 asset_id 的照片也清掉。
  - `EditorOverlay.jsx` 把 `Frames` 和视图传给叠加层。
- 测试：`stickers.test.js`（字节路径、过小、无 sharp）；e2e `04-sticker` 扩展：tag 6 夹具（角落里一个彩色主体）加转向加镜像加选区，抠图内容与比例对应画出的选区，转向后选区清空，无选区时用裁剪框；`37-heic-import` 新增 HEIC 选区检测；`43-sticker-library` 通过。
- 行为（拍板）：无选区时检测裁剪后的内容；抠图跟随转向、镜像、拉直；输入长边上限 4096；不含 LUT。

### PR4 「应用」不再丢编辑（F7、F8 过渡）
- 依赖：PR2（深度重投影和 122 里的深度用例）。
- 文件：`EditorOverlay.jsx` 的 `promoteBakedSource` 与初始快照 effect（`carryCanvasRef`，基线带上画布和 `presetCanvasRef`，7.1）、`handleReset`（边框层随画布一起处理）、`handleTextApply`（先烘焙几何、只烧用户图层、保留画布与边框层、深度重投影）、`onEditorKeyDown`（Enter 只在裁剪工具里 Apply）。
- 测试：新 e2e `122-apply-keeps-edits.spec.js`：转向加翻转加裁剪加文字后 Text Apply，文字落在显示的位置，几何、裁剪、画布保留；套边框后裁剪 Apply，留白保留、边框文字仍在画布上；边框工具里点模板再按 Enter 不执行 Apply；深度保留；Apply 之后点「重置」，画布和边框仍在；Apply 之后再换比例，用的是模板的画布默认值。`19-editor-layers` 的 Apply 用例；`114-text-apply-frame-font` 更新（边框现在在 Text Apply 后保留，PR 里说明意图变化）。
- 行为（拍板）：Apply 保留画布与边框；Text Apply 保留几何；Enter 只在裁剪工具里应用。

### PR5 编辑文档模块与适配器（UI 不用）
- 文件：新 `shared/editDocument.mjs`、`shared/editDocument.test.mjs`（加进 `test:electron`）、`src/components/editor/doc/migrate.js`、`doc/commands.js`、`doc/projectLayers.js`（先只给测试用）；`layerSizeFields.js` 并入 `LAYER_SIZE_FIELDS`。
- 测试：每种图层的 v1 → v2 → v1 往返误差 ≤ 1e-9；`validateDoc` 不变量；`stableHash` 稳定；MCP 简写迁移夹具。
- 行为：无。

### PR6 文档化撤销历史，视图移出（F10、F21、N2、N4、N5）
- 文件：新 `state/useEditDocument.js`（取代 `useEditorHistory.js`）、`state/useEditorView.js`；删除 `state/rebaseViewport.js` 及其测试（由视图测试取代）；`state/useCropTool.js`（手势写文档和视图，删除重映射 effect）；`state/useViewportWheel.js`（竖向 = 视图缩放；横向 = 仅裁剪工具里平移框下照片）；`state/useEditorViewport.js`（`normalizedCrop` 由文档推导）；`state/useSplitTool.js`（区域来自文档，去掉 basis）；`useSceneDepth` 的羽化移进 `doc.depth.feather`；`state/useEditorSave.js` 与保存参数读 `documentRef`；`features/lut/renderer/useLutTool.js` 的调色读同一快照的 `doc.grade`；`editorTestApi.js`（`getDocument`、`getView`，`getState` 字段推导）。
- 图层：`doc.layers` 在这一步仍保持 v1 形状（S2 全幅比例），PR7 才换成锚点；否则每次渲染每个图层使用方都要过 `legacyFromDoc`，画布锚还要每次渲染量一遍文字。
- 测试：vitest 手势数学（屏幕 → 文档 → 屏幕恒等、视口变化不变、与 `clampImagePlacement` 在大窗口下一致到 1e-6）；新 e2e `123-editor-resize-history.spec.js`（历史中途缩放窗口，撤销后归一化裁剪不变，缩放后「重置」正确）；`03-editor`、`18-editor-transform`、`40-crop-mouse`、`109-wheel-zoom`（滚轮缩放不再进撤销，spec 更新并说明）、`21-canvas-pad`、`33-split`、`90-edit-survives-window-blur`、`91-ui-scale`、`19-editor-layers`、`06-save`。
- 行为（拍板）：滚轮缩放不进撤销；文字、边框等工具里横向滚动只平移视图；羽化可撤销。

### PR7 图层锚点与 D4 命令（F9、F13 收尾、F22、N1、N3）
- 文件：`doc/projectLayers.js` 投入使用；`imageMath.js` 删除 `layersToDisplay`、`layersFromDisplay`、`convertLayersBasis`、`rescaleLayerSize`；过渡期 Apply 改用 `rebaseAnchorsForBake`（照片锚经照片矩阵换到烘焙图的 S1n，画布锚、内容锚不变；PR10 删除）；`TextCanvas.jsx`、`TextPanel.jsx` 吃解析后的图层；`state/useTextTool.js` 与 `TextPanel` 加字用 `anchorAtContentCentre`；`state/useFrameTool.js` 产出画布锚；`frameUserTemplates.js` 直接按钉边套用、保存；`components/CropPanel.jsx` 的按钮改为 `turnGeometry`、`mirrorGeometry` 动作；`useCropTool.commitTransform` 删除（保留裁剪与角度）；`render/saveImage.js` 的 `mapLayer` 改为 `projectLayer`；`agent/renderBridge.js` 的图层经 `docFromAgentRecipe`；`logoPlacement.js` 的 `layerBoxes`、`swapLogo` 改取 `projectLayer` 的 S4 结果；`state/useFramePlacement.js` 的 `geometryFor` 改从 `Frames` 取；`TextPanel.jsx` 的 `TEXT_STYLE_PREF` 换新键、按锚点单位读写（3.2）；画布锚贴纸存 `height`；内置模板的重新排版进 `applyTemplate`（7.6）。
- 测试：vitest `doc/projectLayers.test.js`（D4 × 角度 × 裁剪 × 留白 × 机模往返；分辨率无关；零留白）、`frameUserTemplates.test.js`、`logoPlacement.test.js`（转向、拉直后碰撞框仍对）；`100-frame-mockup` 新用例：套内置模板后换相机，边框层重新排版且不落到照片上；新 e2e `124-layers-follow-turns.spec.js`（彩色标记上的文字在转向、镜像、拉直后仍在标记上、相对大小不变；边框文字在转向和改裁剪后仍在留白里；保存探针）；更新 `18-editor-transform`（转向保留裁剪、翻转按屏幕轴，PR 里说明）；`19`、`20-frame`、`41-text-layer-panel`、`54-frame-user-templates`、`100-frame-mockup`、`112-text-save-font`、`113-font-kerning`、`21-canvas-pad`、`26-mcp-parity`。
- 行为（拍板）：图层跟随转向、镜像（以及拉直）；转向保留裁剪与角度；镜像取反角度；翻转按钮按屏幕轴、变为一次性动作；新文字落在输出中心。

### PR8 一条渲染计划覆盖所有输出（F11、F12 输出侧、F14、F17、F18、F20、F31）
- 文件：新 `render/renderPlan.js`、`render/executePlan.js`、`render/saveDocument.js`（`saveImage.js` 删除或变成薄包装）、`render/encodeOutput.js`（`encodeCanvas` 加 quality；WebP 目标把原始 RGBA 交给 sharp 只编码一次，不先编一张全尺寸 PNG 再过 IPC）；`state/useFramePlacement.js` 的明暗采样、`frameRender.js` 的自适应对比和 `adjust` 改从内容栅格取（4.6）；`apply_frame`、`crop_assets` 的源走 `editSourceFor` / `withRawHdPreviews`；Agent 文档的 `overflow`（3.4）；降采样的源按预览档处理（2.5）；`electron/ipc/saveFile.js` 的 `processAndSave`、`processAndSavePanels` 接受计划整数与 quality；`state/useSplitExport.js` 的画布路径；`agent/renderBridge.js`（`handleEdit`、`handleFrame`、拼图都走 `encodeOutput`，`handleEdit` 走 `saveDocument`）；新 `src/components/editor/editSource.js`（从 `EditorOverlay` 的 `resolvedSourcePath` 移出 `editSourceFor(item)`）；`frameUserTemplates.renderUserTemplate`、`render/frameRender.js` 的 `renderFrame`、`useFrameTool` 缩略图走计划；`renderPhotoRegion` 并入 photo-only 目标。
- 测试：vitest `render/renderPlan.test.js` 快照（5.4 第 2 条）；`saveFile.test.js` 扩展角度、贴边、中心网格断言；e2e `06-save`、`107-straighten-save`（收紧为标记位置加平均差 ≤ 1 级）、`111-canvas-save-worker`、`33-split`、`67-lut`、`80-frame-backgrounds`、`100-frame-mockup`、`54-frame-user-templates`、`20-frame`、`28-mcp-render`（新增 RAW 的 `edit_asset`、`apply_frame` 与 quality 生效；不给裁剪只给 `free_angle` 时输出与今天相同）、`26-mcp-parity`、`09-agent-bridge`、`27-agent-mcp`、`108-mcp-crop-heic`（新增 RAW 的 `crop_assets`）、`80-frame-backgrounds` 新用例（开 LUT 后边框文字按调过色的照片换色）、`112-text-save-font`、`63-save-dialog`（WebP 只编码一次）。
- 行为：拉直导出最多 1 px 的对齐变化；WebP 只编码一次；Agent 的 quality 生效、RAW 可用；边框模板缩略图与导出一致（含 LUT 和角度）。

### PR9 预览底图走计划（F12 预览侧、F19、F22 无留白情形、F28）
- 文件：新 `components/PlanCanvas.jsx`；`EditorOverlay.jsx` 合成视图重写（删除图层工具里的 CSS 旋转照片、`FrameBackgroundCanvas`、`MockupCanvas` 挂载）；删除 `components/FrameBackgroundCanvas.jsx`、`components/MockupCanvas.jsx`；`TextCanvas.jsx` 的输入换成输出矩形、解析后的图层、遮罩；新 `render/stickerOutline.js`，`drawLayers.js`、`StickerPanel.jsx` 的 `bakeOutline` 与 `OutlinePreview`、`TextCanvas` 的贴纸共用；渲染时贴纸尺寸以解码出来的图片为准，`stickers.js` 新存的条目记录加描边后的实际尺寸（旧条目、旧图层、v1 模板不回填）；`features/lut/renderer/LutPanel.jsx` 缩略图底图用 contentKey0；取色板来自内容栅格；`editorTestApi.renderPreviewAt`。
- 测试：新 e2e `125-preview-export-parity.spec.js`（5.4 第 4 条）；`113-font-kerning`、`41-text-layer-panel`、`115-focus-layers`、`80-frame-backgrounds`、`100-frame-mockup`、`67-lut`、`43-sticker-library`、`24-handwriting`、`21-canvas-pad`；`scripts/bench-editor` 拖动帧时间前后对比写进 PR。
- 行为（拍板）：无留白时文字、边框工具显示裁剪结果；LUT 缩略图显示裁剪后的内容；预览描边与导出同一算法（大描边不再被裁、角变圆）。

### PR10 非破坏性「完成」（F4、F7、F8、F23 收尾）
- 文件：`components/CropPanel.jsx`（「完成」）、`TextPanel.jsx`（去掉 Apply）、`EditorOverlay.jsx`（删除 7.2 列出的全部烘焙代码）、删除 `render/bakeCrop.js` 与测试；`derived/derivedStore.js` 加 ROI 层级，`PlanCanvas` 选择层级；可选的「存为新版本并继续编辑」（编辑器头部菜单）；文案 en 与 zh-CN。
- 测试：新 e2e `126-done-keeps-history.spec.js`（裁剪、完成、撤销恢复；紧裁剪预览的高频能量与导出相当，即 ROI 生效）；`03-editor`、`18-editor-transform`、`19-editor-layers`、`114-text-apply-frame-font` 重写（意图变化在 PR 里说明）、`121-depth-follows-geometry`（完成后再转向）、`04-sticker`（完成后检测）、`80-repaint-reference`（`sourcePath` 语义变了：不再有冻结的烘焙前文件）；ROI 内存上限的单测。
- 行为（拍板）：Apply 不再烘焙、不清历史；Text Apply 去掉。

### PR11 recipe 持久化、再次编辑与 MCP（F30、F20 收尾、N7、N8）
- 文件：
  - Sidecar：`services/sidecar/src/media_workspace/derived.py`（`register_image_file(edit_recipe=None)`，同事务 `link_assets`；指纹变化强制重生预览）、`cli.py`（`quick-register --edit-recipe-file`、`get-edit-recipe`、`list-edit-outputs`）、db 帮助函数、`db/maintenance.py`（edit-assets GC）。
  - Electron：`electron/sidecar/commands.js`、`electron/ipc/assets.js`（`quickRegister(savePath, originPath, { editRecipe })` 写临时文件）、新 `electron/ipc/editAssets.js`、`shared/ipcChannels.mjs`、`src/api` 的浏览器垫片（无目录时门控掉）。
  - 渲染端：`saveDocument`、拆图、`renderBridge` 传信封；Inspector 与灯箱的「再次编辑」控件（常驻可见）；编辑器载入 recipe。
  - MCP：`electron/mcp/tools/render.js` 的 `edit_asset` 加 `recipe`，新工具 `get_edit_recipe`；更新 `docs/agent-native-mcp.md`。
- 测试：新 `tests/test_edit_recipe.py`（更新、覆盖、RAW 原件、删除级联、大小上限、错误 kind、同一输出换个源再存只剩一行、输出等于源时不写链接、`edit_recipe=None` 不碰已有链接、旧版本 recipe 经 `migrateDoc` 能打开）；`editAssets` 单测（库贴纸、我的 logo 都复制进来，删掉库贴纸后 recipe 仍能渲染）；新 e2e `127-edit-recipe.spec.js`（裁剪加 LUT 加文字加手写贴纸保存，链接存在，「再次编辑」恢复 `getDocument()`（除 id 与路径外深相等），再保存覆盖同一文件并更新链接）；`06-save`、`58-edit-add-to-folder`、`63-save-dialog`、`74-version-navigation`、`28-mcp-render`、`27-agent-mcp`。
- 行为（拍板）：目录为每次新保存存 recipe；打开编辑过的版本默认从原图再次编辑。

### PR12 粘贴编辑与模板片段（重启 #89）
- 文件：从 `feat/paste-edits` 挑出 `pasteEdits.js` 与 `imageDisplaySize`；新 `doc/adaptDocument.js`；网格「拷贝编辑 / 粘贴编辑」；批量渲染与 `batchId`；「撤销粘贴」。
- 测试：新 e2e `128-paste-edits.spec.js`（不同宽高比、不同 EXIF 的目标；从已保存资产拷贝；撤销粘贴）。
- 行为（拍板）：默认粘贴范围。

### PR13（可选）图层改为画布绘制（F19 收尾）
- 前提：PR9 的一致性 spec 与 bench 稳定。`TextCanvas` 只留命中框、手柄和正在编辑的文字；其余图层由 `PlanCanvas` 画。
- 测试：`113-font-kerning`（字形框不跳）、`115-focus-layers`、拖动帧时间预算。

## 10. 风险

- **范围**：十几个顺序 PR 都要动 1619 行的 `EditorOverlay.jsx` 和约 30 个金标准 e2e。缓解：`docFromLegacy`、`legacyFromDoc` 适配器与 `getState()` 推导字段让每步只换一个使用方；每步都能单独发布。
- **顺序依赖**：不能堆叠，每步合并后才切下一步，整体周期长；PR0a 到 PR0e、PR2、PR3 都可以在 PR1 之后独立先发。
- **预览观感与性能（PR9）**：合成视图从 DOM 加 CSS 换成画布，2200 px 预览、dpr 2、拖动时重画。缓解：底图与图层分层缓存，拖动只重画图层层；`scripts/bench-editor` 前后对比；一致性 spec 先绿再删旧组件。
- **ROI 内存（PR10）**：GFX 11648×8735 这类源；`sourceImage` 今天已是全分辨率解码（解码失败退回的 2200 px 降采样源除外，按预览档处理，见 2.5），ROI 只是它的子区域重采样，但要有 LRU 预算（建议 256 MB）和量化，避免拖动时反复重建。
- **重采样一致性**：libvips 与 Skia 不可能逐字节相同；角度为 0 走 `exactBlit` 保住「原样字节」；容差测试一律配合标记位置断言，防止容差掩盖几何错误。
- **compute-depth 方向**：今天 Vision 对 `url:` 输入的方向处理没有验证，先测再改；HEIC 的 irot 与 EXIF 是 ImageIO 已知的坑，夹具里必须有 HEIC。
- **渲染件取景**：RAW 的嵌入 JPEG、Apple 渲染、LibRaw 渲染在镜头校正下边缘可能差几个百分点。文档按 S1n 存，换渲染件时校验 `s1Aspect`，超过 0.5% 重新适配裁剪并提示；深度按渲染件计算。
- **行为变化多**：第 11 节的每一项都要写进发布说明；MCP 的变化写进 `docs/agent-native-mcp.md`。
- **recipe 是长期义务**：迁移链要一直维护；PR11 才冻结格式；旧版应用忽略 `recipe_json`。源资产被删时 `maintenance.py` 会删掉链接，输出失去 recipe；要保留需要改 schema，暂不做。
- **edit-assets 增长**：放在目录里随目录移动，需要 GC；用户磁盘常年紧张，GC 要随维护任务跑。
- **原生工具重编与开发环境**：深度、贴纸改动需要 `npm run build:native`（`DEVELOPER_DIR` 指向 Xcode，不能用 CLT）并重启 dev；深度缓存版本升级让每张照片重算一次。用户的 dev app 跑在主工作树上，切分支和改 `src/` 会经 HMR 打进他的窗口，所以每个 PR 在自己的 worktree 里做，切主工作树分支前先提醒。长时间满载的测量先说一声，e2e 与测量不并行。
- **测试 API 依赖**：大量 spec 读 `cropRect`、`displayLayers`、`imageRect` 等内部字段；推导字段保留到最后一个迁移 PR，断言只改写成文档术语，不弱化。
- **Web 外壳**：没有目录、没有原生路径；`shared/` 模块保持无 DOM，持久化与原生路径用 `api.has()`、能力门控。
- **过渡代码**：PR2 的深度重投影、PR4 的 Apply 修复、PR7 的 `rebaseAnchorsForBake` 都是会被 PR10 删除的代码，必须在 PR 描述里标明删除时点，避免长期留存。

## 11. 需要产品负责人拍板的问题

每项后面是本设计的推荐。

1. **「应用」的终态**：裁剪的「应用」改为不烘焙的「完成」（撤销可跨过），去掉文字面板的「应用」，另提供可选的「存为新版本并继续编辑」？推荐：是。
2. **过渡期修复（PR4）**：Apply 保留画布与边框层，Text Apply 保留几何，Enter 只在裁剪工具里应用？推荐：是。
3. **图层跟随转向与镜像**：照片锚图层的位置跟随转向、镜像，字形保持正立、不镜像，倾斜角不变？推荐：是。
4. **图层跟随拉直角**：照片锚图层是否也绕框心随内容转（今天不转）？推荐：跟随；否决只改一处矩阵。
5. **转向保留裁剪**：转向时保留裁剪框与拉直角（今天重置为居中最大框并把角度清零）？推荐：保留。
6. **翻转按钮**：镜像时取反拉直角；按钮按屏幕轴镜像，并从「高亮开关」改为一次性动作？推荐：是。
7. **滚轮**：滚轮缩放只改视图、不进撤销；文字、边框、LUT、贴纸工具里横向滚动只平移视图？推荐：是。
8. **合成视图**：无留白时文字、边框工具显示裁剪结果而不是整张照片；LUT 缩略图随之显示裁剪后的内容？推荐：是。
9. **发光与贴纸阴影**：随照片缩放，与字号同一基准（PR0d）？推荐：是。
10. **贴纸检测**：无选区时检测裁剪后的内容；选区可以超出裁剪框；输入不含 LUT；输入长边上限 4096（今天无选区是原图分辨率）？推荐：如上。
11. **再次编辑与存储**：打开带 recipe 的 `_edited` 版本默认「从原图再次编辑」（保存覆盖这个版本），另给「编辑这个文件」；recipe 只存在目录里（`asset_links` 加目录内带 GC 的 edit-assets），旧输出不回填？推荐：是。
12. **深度来源**：按当前编辑的渲染件计算（RAW 用 HD 预览或中性渲染，不用原始 RAW 解码），升级后每张照片重算一次？推荐：是。
13. **MCP**：`edit_asset` 保留旧简写（含旧的翻转顺序与字号基准）并新增 `recipe` 参数与 `get_edit_recipe`；`add_text` 不改，只在文档里写明它以高度为基准？推荐：是。
14. **重绘与拆图**：AI 重绘的输入保持原图（今天的设计）还是改为编辑后的内容；有裁剪时拆图区域默认取裁剪框；计划已能支持带图层、留白的拆图（P2），是否放开？推荐：重绘保持原图；拆图默认取裁剪框；P2 另议。
15. **转向时的裁剪比例**：转 90° 时裁剪比例跟着互换（3:2 变 2:3），今天是保持原来的比例键、按新方向重建居中最大框？推荐：互换（第 5 项保留裁剪框时只能这样，框本身就转过来了）；预设表里没有的反向比例（2.35:1）存成自定义。
16. **Agent 的超界裁剪**：Agent 不给裁剪只给拉直角时输出整张转过的照片、四角透明，给的裁剪可以超出照片，这两个今天的行为是否保留？推荐：保留（`overflow` 标记），不让外部 Agent 的结果悄悄变样；编辑器里打开这样的 recipe 时先收进照片内并提示。
17. **内置模板重新排版时的用户改动**：换比例、换机模、换相机时内置模板会重新排版，今天会丢掉用户对边框文字、logo 的改动。v2 是否保留（例如保留改过的文字内容和样式，只重算位置）？推荐：保留文字内容和样式，位置与尺寸重算；动过位置的图层改成用户图层，不再随模板移动。
