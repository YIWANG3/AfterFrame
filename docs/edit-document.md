# 编辑器的图层文档：画板、图层树、唯一的变换核心、按树渲染

> **状态（2026-12-28）**：方向是图层文档，第 0、1 阶段（PR0a 到 PR0d、PR1、PR1b、PR2、PR3、R1 和几个前置小修）、D1、D2（D2a 到 D2e）、D3（D3a 到 D3d）、D4（D4-ref、D4a、D4b、D4-env、D4c、D4d、D4e）已经做完；U1（图层面板，#527）也合并了；R2（渲染计划，#547）也合并了：编辑器的保存、`edit_asset`、`apply_frame` 和边框模板的缩略图都由文档的渲染计划画（6.1、6.5；有窗口时的 `add_text` 也是，#591），旧的 `render/saveImage.js` 和 `frameRender.renderFrame` 删了；U2（#553）也做完了：右边的面板随选中切换，画板能转横竖、选导出尺寸，模板元素能恢复、分离，深度挪进照片的面板（3.9、8.3、8.6、8.7）；R3（#560）也合并了：拆图切的是画板的切片，`board.slices` 是文档的一部分，比例、片数、拖区域都是撤销历史里的一步；切出来的是渲染计划画的整张画板，永远按原尺寸切，有图层、留白、模板也能切，拆图里图层锁定（3.3、6.1、6.5、8.9）；R4（`feat/r4-plan-canvas`）也做完了：舞台上照片的画由渲染计划的 `view` 目标画（`components/PlanCanvas.jsx`，有边框时画整块画板，没边框时画整张转过的图、裁窗和转角照旧走 CSS），拆图的舞台图也是 `view` 目标、等清晰图时先显示软图，贴纸描边在编辑器、抠图面板和文件里是同一个 24 点画法，文字和面板的数从文档换，LUT 缩略图、色板、排版取样、贴纸检测读计划的 `layer` 目标，深度遮罩和照片在同一个像素格上，模板缩略图也画深度（5.x、6.1、6.4、6.6、6.7、8.9）；R5（#625）也合并了，随 0.5.31 发布：舞台上的文字、贴纸、蒙层画在一张和视口一样大的图层画布上（`components/PlanCanvas.jsx` 的 `LayerCanvas`），画法就是存文件的 `render/layerRaster.js`，经 `render/layerCompositor.js` 按节点缓存，拖动只摆、不重做；`TextCanvas` 只留命中框、手柄、吸附线和透明的编辑框，命中框和画布读同一组数（计划的 `placed`）；主体后面的图层由合成器按屏幕的密度挡；打字时画布当场画打的字，打字时不带阴影、发光和描边；有边框时舞台画导出的格子（画板在屏幕上的设备像素宽的文件，一比一）；过了上限的图层和画板按屏幕的密度画看得见的那一块；存的文件里的字和舞台一样细、落在页面的基线上，左右对齐的字落回编辑器显示的位置（5.1、5.3、5.8、6.4、6.6、6.7、第 11 节 R5）；没达到门槛的几项（G3、G5、G7、G8、G15、G16）产品负责人 2026-12-20 全部接受，对 C0 的正式复测还没做（第 11 节 R5）；内边框（#690）也合并了，存在照片的样式里（7.7）；T1（测试后门只在 e2e 里装，8.14）和 T2（对照测试里失败的种子，#693）做完了；RC1 也合并了，分两个 PR：第一个把裁剪的取整收成一处（#697，4.8），第二个存 recipe（#699）：每次保存都把这次编辑存进图库，存下来的文件以后默认从原图再次编辑，Agent 能读、能改、能换边框（第 9 节）；U3（#721）也做完了：照片上的和画板上的图层都能编组，组里能再套组；几个图层有一个共同的框，一起拖、缩放、转、改透明度；文字和贴纸能附着到照片、从照片分离，整个边框能拆成图层；画布上的手势和方向键直接写节点；画布上的 ⌘ 单击改成直接选中点到的那一个（3.5、3.8、3.13、6.1、8.2、8.3、8.7、8.11、第 11 节 U3）；U4（#744）也做完了：一张照片可以用几张图来画，原图、它的 AI 重绘、连同上面的东西存成的新版本，换一张是能撤销的一步，几何、LUT 和照片上的图层都留着；重绘做完就用上；抠出的主体能直接放到照片上；照片的面板有「版本」一节；存下来的文件从当时用的那张图再次编辑（3.2、3.5、3.11、5.4、8.3、8.10、9.1 到 9.7、第 11 节 U4）；U6（#755）也做完了：原来的右侧工具栏去掉了，加东西从插入栏，右边就是选中的那个的面板；能从文件放一张图到画板上；点一下照片是选中它；改过的元素能一项一项还给模板（8.1 到 8.14、第 11 节 U6）；R6 也做完了：面板、工具、画布上打的字、保存、拆图和画法读的都是文档自己的节点，写的都是文档上的命令，重构前的编辑状态、图层数组和它们跟文档之间的过渡层整个去掉了，用户看不到变化（3.13、5.8、6.1、6.7、8.13、8.14、第 11 节 R6）；编辑器的布局重排了（分支 `feat/add-bar`，随 0.6.0 发布）：插入栏在画布底边中间（文字、贴纸、图片、形状），照片的工具在窗口右边的一条上（裁剪、边框、LUT、抠图、重绘、切图），一次开一个面板，什么都没选就没有面板；照片外面的一切在边框一个面板里，画板、照片各有自己的面板；撤销、重做、导出尺寸和版本在头部；比例处处是同一个控件；加上去的图也能裁剪、套 LUT、加圆角；形状有矩形、椭圆、三角形、多边形、星形、直线、箭头和蒙层；logo 能换成任何颜色（3.5 到 3.7、7.5、8.1 到 8.14、第 11 节「布局重排」）。这样 11.1 里的都做完了，只剩暂缓的 RC2 和 U5。落地和原设计不同的地方写在各 PR 那一条里（第 11 节），别的节写的是现在的样子。编辑器的编辑就是一份文档，深度的羽化也在里面，撤销历史里是文档；面板、工具和画布读文档的节点，写的是文档上的命令（3.13、8.13）。边框是画板上模板的实例，用户在边框里加的文字和 logo 是画板上钉边的节点，重排是文档的纯函数（3.9、4.7、7.4）。编辑器左边是图层面板，列整份文档，能显示、隐藏、锁定、改名、排序、编组、删除（8.1、8.2、8.11）。「另存为」和「覆盖」也已做完（9.7）。2026-12-01 产品负责人定了新方向：AfterFrame 的编辑器按简化的 Figma / Sketch 来想，一份结构化的 JSON 描述整个文件，里面是画板和图层树；文字、形状、图片都是图层，边框水印是一份结构化的模板数据，LUT 是图片图层的属性，深度文字是图片和文字成了一组，AI 重绘是挑一个图层来重绘；界面要把图层显示出来。本版取代同一天的两阶段版（照片阶段 → 单向的边框或拆图输出），那一版留在 git 历史的 f9ef2076 里。2026-12-02 产品负责人逐项定了 13.3 的 28 个问题，同时收窄了范围：边框就是图层（画板比图片大，再加文字、logo），不另设模式；拼图只排版、图层锁定，保留自己的界面，不并进编辑器（第 10 项）；拆图工具里图层锁定，切整张画板的成品（第 11 项）；PS 式的调整层先不做，格式里只登记（第 16 项）；右侧工具栏终态去掉、迁移期保留，新建图层的插入栏放在右上角，「模板」改叫「边框」（第 28 项）。2026-12-03 又定了几件事：「另存为」和「覆盖」（第 29 项），裁剪面板的「重置」只恢复几何，「已编辑」把图层算进去，有边框图层的照片转向从 D4 起保住裁剪，图层面板仍在 D4 之后，以及 D4 计划的四个问题（13.3 末尾）。2026-12-04 定了 D4 审阅中的四件：边框面板加的东西落在真正的留白里，用户挑的颜色换底色时留着，哪个工具都不按角色锁、选择在工具之间留着，整个越过画板边的照片文字仍归照片（13.3 末尾）。同一天产品负责人对 U1 的计划说「都按推荐」，其中两条是审查后改过的推荐：点图层行只选中、不换工具，界面放大后的窄窗口里图层面板自动收起（13.3 末尾）。2026-12-05 产品负责人定了 R2 计划的四件：比例画布补到正好、照片按整数像素放（只有那一轴两边都没留白、裁剪离比例只差几个像素时不补），压在照片上的模板 logo 加淡阴影，Agent 换成取色、虚化底时照边框面板加留白、圆角、阴影，超过画布上限的另存为缩小存下并提示、覆盖拒绝（13.3 末尾）。2026-12-06 产品负责人对 U2 的计划说四条都按推荐：点图层行以后当前工具改不了才换到「属性」、方向键也跟，导出尺寸四项、不放大、不是原尺寸时不能覆盖，照片的圆角阴影留在边框面板，文字工具留一行深度路标、画布手势不改；同一天定内衬边框（#548）搁置；2026-12-21 重做了（#690），存在照片的样式里，不在边框图层上（7.7，11.1）。2026-12-06 产品负责人对 R3 的计划说「按建议写进去」，12-07 又答了三问，共十件（D1 到 D10）：拆图里撤销还是同一份历史，图层面板里照样能改选择，拖文件进来不接，区域出不了画板，切片永远按原尺寸切（导出尺寸只管整张），缩略图是合成后的画板，舞台适配不缩放，默认框照比例取画板里最大的居中框，原生切失败和另存为一样退到画布，「重置为全高」链接去掉（13.3 末尾）。2026-12-07 产品负责人对 R4 的计划答了三问（E1 到 E3）：屏幕机模里照片上的字不裁，切图等清晰图时先显示带文字的软图，贴纸描边沿用存文件的 24 点画法（13.3 末尾，第 11 节 R4）。2026-12-13 产品负责人对 R5 的计划答了三问（甲1 到甲3）：画布照页面的排法画字，拖出画板的部分照旧看得见，任何倍数下都清楚；12-16 定了有边框时舞台按导出格子画（C5b）、打字时不画效果（C5c），12-18 定了图层画布的预算提到 2400 万像素（C6c）（13.3 末尾，第 11 节 R5）；12-20 定了 RC2（粘贴编辑、批量加边框）和 U5（拼图存 recipe、再次编辑）暂缓，R6 不再等 U5（11.1）。问题清单与核实结论见 [review/2026-12-01-编辑管线梳理.md](review/2026-12-01-编辑管线梳理.md)；界面草图在设计画布 <https://claude.ai/artifact/2zQL1kR4GFuKuEySYovARs>（八个画板，2026-12-02 画好，第一排是从打开照片到套边框的流程，能在 Play 里点着走；画的是重排以前的布局，插入栏在右上角，现在的布局以第 8 节为准）。

下文的代码事实对照 depth-orientation 工作树核对：它在 main 617bc043 之上只多了这一系列文档提交，代码与 617bc043 相同（已核对 `git diff --stat`）。核对基准是 617bc043；main 之后又往前走了 9 个提交（到 de991f80），其中 #413 改了 `render/saveImage.js`、`render/encodeCanvas.js`、`editorTestApi.js`，#420 新增了 `electron/mcp/skill/SKILL.md` 和 e2e `122-agent-clients.spec.js`（已核对 `git diff --stat 617bc043 origin/main`）。第 0、1 阶段、D1 到 D3 和「另存为」「覆盖」落地后（main 到 #485），这些 PR 涉及的段落已照代码改过；D4 落地后（main 到 #513，f2bf29ac）又照代码改了一遍；R6 落地后（main 到 #770）讲工具怎么读写文档的地方照代码重写了；3.x、4.7 里 D1 实现的部分以 `shared/editDocument.mjs` 和 `doc/` 的代码为准。每个 PR 动手前按当时的 main 重新核对它引用的代码。写「已核对」的看过代码；写「读代码报告」的来自本版的三份调研（今天编辑器的界面、各功能到图层模型的对照、Sketch / Figma / Lightroom 等的文档模型），没有逐条复核；从上一版带过来、上一版标了「已核对」的照旧写「已核对」；需要运行时才能确认的单独标出。行号会漂移，以函数名定位为主。

路径约定：路径相对仓库根目录，但省略公共前缀 `apps/desktop/`（`shared/…`、`electron/…`、`features/…`、`e2e/…`、`e2e-web/…`、`native/…`、`src/…` 都在它下面）；编辑器内部的文件再省略 `src/components/editor/`，例如 `render/saveImage.js` 即 `apps/desktop/src/components/editor/render/saveImage.js`；`EditorOverlay.jsx` 在 `src/components/` 下，其余不在编辑器目录里的渲染端文件带 `src/` 写（例如 `src/agent/renderBridge.js`、`src/components/CollageOverlay.jsx`）。仓库根目录下的 `services/`、`tests/`、`docs/`、`scripts/` 写全（`scripts/bench-editor/` 在仓库根目录，不是 `apps/desktop/scripts/`）。

## 1. 结论

1. **编辑器是一个简化的 Figma / Sketch。** 一份 `EditDocument` 描述整个文件：用到的源（目录里的照片）、用到的模板的快照、一个画板和它的图层树。
   - **图片图层**：源（目录资产和它的渲染件）加它自己的几何（D4 转向镜像、裁剪、拉直角）、调整（LUT 在这里）、蒙版、派生数据（深度等）。贴纸、logo、手写字也是图片图层，只是源不同。机模的相机图不是图层，是模板实例的几何（7.6）。
   - **文字图层**、**形状图层**（蒙层铺满照片；矩形、椭圆、三角形、多边形、星形、直线、箭头像文字、图片一样放在一处）。
   - **图片图层可以带子节点**：附着在这张图上的文字、贴纸、蒙层。它们住在这张图的源坐标里，跟着它的裁剪、转向、拉直走（超出这张图的部分照常画、不裁，13.3 第 26 项）；这张图有深度时，子节点可以在画面里前后穿插。这就是产品负责人说的「图片和文字成为一组」，本文叫**图片组**，开了深度时就是**深度组**。
   - **编组**：普通组（只是把几个节点放在一起，画板上和照片上都行，U3 做了）和裁切组（自己有框、裁掉框外，还没做）。机模屏幕、拼图的格子也是裁切框，但由模板实例解析出来、不存，里面画的是实例插槽引用的图片图层（3.9）。
   - **模板实例**：边框水印模板套用后是画板上的一个实例节点，引用文档里存的模板快照，用户的改动按元素记成覆盖，像 Sketch 的 symbol。内置模板这一版仍按今天的格式解析（区域锚、组内居中这些留在模板格式里，7.2），只有用户模板接近「一组带钉边的图层」；把内置模板也统一成带钉边的图层是以后的一个新 format。
   - **画板**：默认贴合主图（照片按原分辨率导出），有留白、比例、底色（纯色、渐变，或从某个图片图层取的模糊、取色），导出时可以按切片拆成几张。
2. **常见流程不变，还是一步。** 打开照片 = 一个贴合照片的画板加一个图片图层；裁剪改的是这个图片图层，画板跟着变；只改了几何时保存照旧走 sharp 原生路径、按原分辨率出图。不想碰图层的用户几乎感觉不到它（8.12）。
3. **从结构上解决的问题**：
   - **#295 深度和贴纸不跟编辑走**：深度是图片图层的源上的派生数据，经这个图层自己的完整变换（D4、拉直、裁剪，再加它在画板上的位置）投影。
   - **LUT 不能碰 logo**：LUT 是图片图层的属性，只调这个图层的像素；logo、文字、底色、别的图片是别的图层，结构上碰不到。
   - **边框乱**：模板里的元素钉在画板或主图上，改裁剪就是改主图的尺寸，画板重新贴合、约束重新排版；上一版为了防乱定的「边框单向」在数据上不需要了。
   - **拼图**：只排版、图层锁定，保留自己的界面，不并进编辑器（13.3 第 10 项）。数据仍是同一种文档：一个固定比例的画板加一个拼图版式的实例，照片是画板里的图片图层，实例按格子用插槽 `slots.cells` 引用它们（3.9）；每格只能换照片、拖动缩放取景、交换格子，不能单独调色、加字、加深度；保存时存 recipe，能再次编辑。
   - **拆图**：画板的导出切片（像 Sketch 的 slice），切整张画板的成品，带边框也能切，不再因为有图层、有留白而禁用；拆图工具里所有图层锁定，只改区域、片数、比例（13.3 第 11 项）。
   - **AI 重绘、存为新版本、抠出主体**：对照片做的动作（别的图片图层还没有）。前两样做出来的是照片的另一个来源版本，抠出的主体是照片上的一个新图层（8.10、5.4）。
   - **批量加边框、粘贴编辑**：把模板或某些图层属性套到多份文档上。
4. **根因与几何核心（上一版原样保留）**：动手之前，编辑器没有规范的源坐标空间：裁剪框存屏幕像素，图层存「转过的照片」S2 的比例，贴纸选区被 sharp 当成未应用 EXIF 的 S0，深度图从不声明自己在哪个空间，每个使用方各自重算旋转、镜像、拉直、裁剪，取整也各不相同（F1 到 F9、F23、F27；裁剪框 D2b、贴纸 PR3、深度 PR2、照片上的图层 D3、边框 D4c 已修，其余在 R2）。修法照旧：纯 ESM 的 `shared/editGeometry.mjs` 独占 D4 代数、S1 到 S3 的矩阵和唯一的取整规则，渲染端只见 S1，EXIF 只在主进程出现。现在每个图片图层一份，外加一个「图片内容 → 画板」的放置矩阵（4.3）。
5. **文档只存与分辨率、视口无关的量。** 画板上的长度以主图内容短边 R 为单位（3.3），附着节点用父图片的 S1n 和 W1/1920（上一版的照片锚），画板上的节点用钉边（上一版的画布锚，就是用户模板 v1 的 `pinAxis`、`placeAxis`）。缩放、平移、选择等视图状态不进文档、不进撤销。
6. **派生数据按源存**：深度、主体蒙版按渲染件身份算一次，带一个冻结的「到 S1」放置矩阵，用时乘上这个图层的完整变换（第 5 节）。贴纸检测的输入由渲染端按当前几何渲染成 PNG 字节送进主进程（PR3，已做）。
7. **渲染按树走**：渲染计划遍历图层树，每个图片图层一条管线（几何 → 调整槽位 → 带蒙版的子节点），组按自己的规则合成（第 6 节）。执行器可换：先做 Canvas 2D；文档只有一个贴合画板、只改了几何的图片图层时保存走 sharp；GPU 执行器以后做。预览和导出走同一份计划；图层改为画布绘制（R5，即上一版的 PR13）仍是必做，而且是图层界面的前提。
8. **存下来的就是文档**：文档就是 recipe，存在 `asset_links`（`relation_type = 'edit_source'`，每个输出一行，parent 是输出、child 是原图），文档引用的图片复制进 `<catalog>/edit-assets`；再次编辑打开这份文档；MCP `edit_asset` 的简写照旧可用，也收整份 recipe，`apply_frame` 用在存过的输出上是换掉那份文档的边框（第 9 节）。
9. **分阶段上线，今天的编辑器每一步都能用**（第 11 节）：独立小修 → 几何核心、不烘焙的「完成」、#295、贴纸、边框预览与导出同源 → 文档模型和适配器（界面不变）→ 图层面板（U1）→ 按树渲染、持久化和其余图层界面交错进行（11.1）。#295 已修好（深度 PR2，贴纸 PR3），有没有边框都修。
10. **换掉的**：两个阶段、单向输出和「输出」和类型、两条撤销历史、「返回改照片」、上一版的 PR 顺序（PR1c、PR1d、PR5 到 PR13 重新划分）。成品照片 F 不再是阶段边界，变成「图片组渲染结果」的缓存（5.6）。

### 1.1 取舍记录

| 分歧 | 选择 | 理由 |
|---|---|---|
| 文档形状 | 画板加图层树 | 产品负责人定的方向。两半 D4 之前已经都在：照片图层（坐标跟着照片走）和边框图层（`fromPreset`，钉在输出边上），只是按「角色」区分（D4d 起角色字段删了）；树按「父节点」区分，角色字段和各种按角色过滤的代码都可以删（读代码报告：功能对照） |
| 长度单位 | R（主图内容的短边）；文档里不存像素，也不存 point | Sketch 的 frame 是 point，Figma 会把超过 4096 px 的图压小（读代码报告：文档模型调研）；照片要按原分辨率导出。今天的留白（`canvas.pad`）、用户模板 v1 的钉边与 `sizeS` 本来就是短边单位（已核对 `frameUserTemplates.js`） |
| 深度组 | 图片图层自己带 `children`，不另设「深度组」节点 | 遮挡是把子节点在底图的前景处挖掉（`destination-out`，6.2），露出下面已经画好的内容；只有底图和子节点之间没有别的东西时，露出来的才是底图。子节点直接挂在图片上就保证了这一点。模板 scrim 排在子节点最前面时，挖空处露出的是盖了 scrim 的照片（与今天相同）（Sketch、Figma 的蒙版按兄弟顺序生效，重排会悄悄改变被遮的东西）。同时给了跟随裁剪、转向的 S1n 坐标 |
| 模板 | 实例加文档内的模板快照，按稳定的元素键记覆盖；位置也可以覆盖 | 拍板第 17 项（重排保留用户改动）的直接实现。Figma 的实例不许覆盖位置，拖一下就得分离、丢掉以后的更新；Sketch 按稳定的 id 路径记覆盖（读代码报告：文档模型调研）。内置模板的元素键 D1a 已补上；D4c 起元素键在实例里（`frame/<键>`），D4d 起图层不带 `presetKey` |
| 约束 | 钉边是存下来的真相，框每次从文档算出来，不按缩放增量回放 | Figma、Sketch 的约束按每次缩放的增量应用，结果依赖缩放历史、会累积取整（读代码报告：文档模型调研，未逐条核实）；这里裁剪会反复改，裁进去再裁回来必须完全复原 |
| 两种旋转 | 拉直在图片图层的裁剪里（像 Lightroom）；图层旋转在画板上（像 Figma）；画板没有旋转，换方向就是换比例 | 4.6 |
| 调整放在哪 | 图片图层的属性；PS 式的调整层先不做，格式里只登记节点类型（13.3 第 16 项） | 调整层会把它下面的 logo 一起调，正是「LUT 不能碰 logo」这一类问题；产品负责人 12-02 提过要调整层，拼图锁定之后它的主要用处（几格统一调色）没有了，决定先不做；Sketch 的 `colorControls`、Figma 的 `ImagePaint.filters`、Lightroom 的 `crs:` 都把调色放在图片自己身上（读代码报告：文档模型调研） |
| 撤销 | 一条历史 | 两条历史是为了保护阶段边界，阶段没了 |
| 拆图 | 画板的导出切片；拆图工具里图层锁定 | 切片只是「导出哪几块」，不和别的东西互斥；锁图层是产品负责人 12-02 定的：边框、拆图、拼图揉在一起时编辑很难做 |
| 拼图 | 只排版、图层锁定，保留自己的界面 | 同上；数据仍是图层文档（固定画板加拼图实例），所以能存 recipe、再次编辑，以后要放开也不用改格式 |
| 边框 | 就是图层：画板比图片大，再加文字、logo，不另设模式 | 产品负责人 12-02 确认；开着边框也能随时裁剪、调色、加字 |
| 新建图层的入口 | 画布底边中间的插入栏；「模板」叫「边框」，在右边的工具条上 | 产品负责人在 dev 里试过定的（12-26 到 12-28；12-02 定的是右上角、属性面板上方）：往照片上加的东西在下面，对照片做的事在右边；图层面板只放图层树，收起了也能新建 |
| 深度修复的时机 | PR2 紧跟 PR1b | 有留白的合成视图里那段遮罩投影，在图层模型里就是主图在画板上的放置矩阵，是永久代码，不是过渡代码；上一版推迟 PR2 的理由不成立了 |
| sharp 路径 | 保持 `rotate().flop()` 加自由角 `rotate` 加 `extract`；画布按 sharp 的整数网格反推框心 | 同上一版：改用 `.affine` 是新风险，现有路径有 `electron/ipc/saveFile.test.js` 守着 |
| 调色顺序 | 导出保持「几何后调色」，预览在 S1 预览图上调色 | 同上一版：F31 已核实是预期的近似 |
| 渲染件身份 | 平台无关的 `workspace:rendition-info`（PR1） | 同上一版：深度当时只在 Mac 上有，贴纸选区失效、加载时的方向断言、内容缓存在 Windows 上也要这个键 |
| 链接方向 | `parent = 输出, child = 源, 'edit_source'` | 同上一版：与今天的 `collage_source` 同向（已核对 `services/sidecar/src/media_workspace/derived.py`） |
| D4 存法 | 正规形 `{ q, flop }` | 同上一版 |
| 调整、蒙版、执行器 | 调整列表按固定槽位执行；蒙版独立、按 id 引用；计划只描述操作，执行器可换 | 同上一版（11.4 补充的基础设计），只是从「照片」挪到「图片图层」 |

## 2. 与上一版（两阶段）的关系

| 上一版的内容 | 本版 | 说明 |
|---|---|---|
| 坐标空间 S0 到 S3、D4 正规形与组合律、3×3 齐次矩阵、`boxToPx`、`sharpLattice`、`rasterize`（2.1 到 2.6） | 保留 | 每个图片图层一份；S4（边框阶段的画布）换成画板空间 A，加一个放置矩阵 `M(S3→A)`（4.3） |
| EXIF 规则、`workspace:rendition-info`、降采样的源只算预览档（2.5） | 保留 | |
| `photo.geometry`、`overflow`、`warp` | 保留 | 成为 `ImageLayer.geometry` |
| `adjustments`、管线槽位、`masks`、`MaskRef`、每项的 `v`、`process`（3.6） | 保留 | 挪到图片图层上，每个图片图层一条管线 |
| 照片锚（S1n、W1/1920）、`occlusion` | 保留 | 成为图片图层子节点（附着节点）的坐标 |
| 画布锚（钉边，单位短边） | 保留 | 成为画板上节点的坐标，单位是 R |
| `preset.element` 序号、`preset.overrides` 字段名列表 | 换掉 | 换成稳定的元素键和按键存的覆盖值（3.9） |
| 派生数据的键、仓库、深度缓存与工具改造（第 4 节） | 保留 | 键按图片图层算；深度投影多乘放置矩阵（5.3） |
| 计划与执行器、sharp 原生路径（第 5 节） | 保留 | 计划改成遍历图层树（第 6 节） |
| 版本与只读规则 | 保留并扩展 | 扩展到不认识的节点类型、组的种类、模板格式、绑定（3.11） |
| recipe 存储、edit-assets、再次编辑、粘贴编辑、MCP（第 7 节） | 保留 | 多源文档的存法是新的（9.2）；再次编辑没有阶段可落 |
| 视图状态移出文档、手势到文档的对照（6.1、6.2） | 保留 | 8.13（D2b 已做） |
| 「完成」不烘焙（PR1b） | 保留 | 上一版 11.3 的偏差（有边框时 PR1b 保留留白视图）成了终态：画布本来就显示画板 |
| PR0a 到 PR0d、PR1、PR3 | 保留 | 内容基本不变 |
| PR2 | 保留，提前 | 紧跟 PR1b；遮罩多乘一个放置矩阵，有边框时也修 |
| 两个阶段、`enterOutput`、`backToPhoto`、`stage`、`outputKind`、按阶段的工具栏、两条历史 | 去掉 | 13.2 |
| 输出的和类型（边框或拆图）、拆图单向、与边框互斥 | 去掉 | 拆图是画板的切片（3.3），带边框也能切，拆图工具里图层锁定（13.3 第 11 项） |
| 成品照片 F 作为输出阶段的唯一输入 | 改 | 变成图片组渲染结果的缓存，给派生底色、机模叠放布局、缩略图、切片用（5.6） |
| scrim 压在照片文字上（上一版 11.2 第 3 项） | 改回今天的顺序（13.3 第 9 项） | 模板放在照片上的元素画在用户的附着节点之下（7.3） |
| 照片文字进不了留白（上一版 11.2 第 4 项） | 改（13.3 第 8 项） | 拖出照片就换父节点到画板（8.7、13.3 第 8 项） |
| PR1c、PR1d、PR5 到 PR13 | 重新划分 | 第 11 节；上一版的 PR4、PR10 本来就已取消、并入 |
| 问题清单 F1 到 F31、N1 到 N21 | 保留 | 作为 bug 清单，归属改到新 PR（review 文档） |

## 3. 文档模型

位置（D1 到 D4、U1 放进来的）：

- `shared/editDocument.mjs`：schema 常量、默认值和各部分的构造函数、`normalizeDoc`、`validateDoc`、`migrateDoc`、`docEquals`、`withoutIds`、`LAYER_SIZE_FIELDS`、手写字抠图的参数 `HANDWRITING_MATTE`，转出 `stableHash`。无 DOM，主进程和渲染端都能用。
- `doc/photoDoc.js`（`photoDoc`：一张照片的文档；`blankDoc`：什么都没做的那一份）、`doc/pictures.js`（贴纸、logo、手写字的源）。
- `doc/agentRecipe.js`：MCP 简写。
- `doc/components.js`（模板与组件快照）、`doc/userTemplate.js`（从文档存用户模板，「存为模板」走它，7.1、7.4）、`doc/templateLayers.js`（把画板上的东西说成用户模板文件里的图层，只有 `doc/userTemplate.js` 能引用它，lint 守着）。
- `doc/layout.js`（排版：贴合、钉边，要量文字，只在渲染端）、`doc/boardLayout.js`（`createBoardLayout`：编辑的时候留着最近几份排版，4.7）、`doc/resolveInstance.js`（模板解析）、`doc/boxes.js`（R 里的框）、`doc/bindings.js`（EXIF 绑定与 logo）、`doc/nodeSizes.js`（一个尺寸存着的数、面板上显示的数、画的时候的数之间怎么换，3.13）、`doc/projectLayers.js`（附着节点的投影）、`doc/boardLayers.js`（画板上的东西在哪、有没有整个出了画板：`isLayer`、`isOffBoard`、`offBoardIds`、`quadOfNode`、`apart`、`within`）。
- `doc/frameColors.js`（`withColors`：排版之后给边框里的东西配色，不进文档，7.3）、`doc/sampledBoard.js`（要读哪些像素来配色）、`doc/measure.js`（`createMeasure`：量字宽的缓存，4.7）、`doc/frameResources.js`（`createFrameResources`：排版要等的资源，到了、在路上还是失败了；`useLayoutEnv` 的 `settle`、`prepare` 经 `useFrameResources` 用它，7.3、9.7 的门）。
- `doc/commands.js`：纯的文档转移函数（`setGeometry`、`patchBoard`、`patchPhoto`、`patchFeather`、`addAttached`、`removeNode`、`setNodeFields`、`reorderChildren`、`mapAttached`；`featherOf` 读羽化）；`doc/frameCommands.js`：边框的命令（`applyTemplate`、`removeFrame`、`setMockup`、`withCameraPad`、`setOverride`、`patchOverride`、`setHidden`、`addPlaced`、`replaceOnBoard`、`withUsedComponents`，读的 `frameOf`、`componentOf`、`unitOf`、`hasCameraLogo`）；`doc/canvasCommands.js`：照片和画板的设置（`setCrop`、`setLut`、`setPhotoStyle`、`setMargins`、`setRatio`、`setFill`，换底色时连留白、圆角、阴影一起给的 `setBackground`，读的 `lutOf`、`backgroundMode`、`isOfPhoto`，3.13）；`doc/layerCommands.js`：图层面板的命令（`setShown`、`setLocked`、`setOpacity`、`toggleShown`、`toggleLocked`、`renameNode`、`orderSiblings`、`moveSiblings`、`stepSiblings`、`deleteNodes`，读的 `kindOf`、`hidesOf`、`locksOf`、`canRename`、`deletable`、`deletesOf`，U1、U3，8.2）；`doc/blobStore.js`：会话里的像素（3.2）。
- 编组和换父节点（U3）：`doc/nodeTree.js`（树怎么走，只在这一处写：一个节点在哪个父节点里、在照片还是画板那一侧、在哪几个组里，组里有哪些图层，藏着还是锁着）；`doc/groupCommands.js`（`groupNodes`、`ungroupNodes`，3.8）；`doc/sides.js`（`convertNode`：一个节点从照片换到画板、从画板换到照片，看起来不动；`canConvert`：换不换得了、为什么）；`doc/reparent.js`（`attachToImage`、`detachFromImage`、`reparent`，8.7）；`doc/crossings.js`（这次打开期间谁换过侧、是拖的还是命令，3.13）；`doc/layerActions.js`（`layerActionsOf`：选中的能不能编组、附着、分离，菜单、快捷键和命令问同一个，8.2）；`doc/transformNodes.js`（画布手势、方向键和对齐怎么改节点，3.13）；`doc/copiedTrees.js`（拷贝时记下的编组，8.11）。
- 面板、工具怎么读写一个节点（3.13）：`doc/seenNodes.js`（看见的节点：带着排版给它的字、相机 logo 和颜色，`seenNode`、`seenLeaves`；面板上显示的数，`shownNode`）、`doc/fieldCommands.js`（写回去：`setFields`、`setWords`、`setLook`）、`doc/newNodes.js`（新的文字、图片、蒙层，和它放在哪里）、`doc/clipboard.js`（拷了什么、贴成什么，8.11）、`doc/same.js`（两个值算不算一样：`near`、`sameCrop`、`sameLut`、`sameGradient`）、`doc/editHistory.js`（一条历史，8.13）。
- 照片的来源（U4）：`doc/photoSources.js`（照片能用哪几张图，加一张、换一张，裁剪和附着的图层怎么换过去）、`doc/carriedCrop.js`（换过去的算术）、`doc/flattened.js`（照片连同上面的东西成为一张新图，和换上它以后的文档）（3.2、3.13、8.10）。
- 排版的环境（不在文档里）：`state/layoutEnv.js`（`createLayoutEnv`）、`state/useLayoutEnv.js`（环境、整份编辑的排版和配色、等资源）、`state/useFrameResources.js`（EXIF、档案、用户模板、logo、字体、机模图）、`render/sampleBase.js`（在 worker 里读像素）、`fontFaces.js`（页面里哪些字体已加载）。
- 测试用的（`doc/testing/`、`render/testing/`，产品代码不许引用，lint 守着；只有测试后门能引用 `doc/testing/`）：`edit.js`（打开一张照片，按命令放东西上去）、`boardEdit.js`（只看画板的一份编辑）、`overPhoto.js`（按在照片上的位置放东西，不管它在哪一侧）、`groupedEdit.js` 和 `render/testing/groupedDocs.js`（两侧都有编组的文档，U3）、`editOperations.js`（随机编辑的操作和参照模型）、`givenNodes.js`（后门的 `putLayers` 收的节点，8.14）、`v1Edit.js`、`v1Layers.js`、`legacyFrame.js`（把夹具里重构前写法的编辑换成文档）、`todaysFrame.js` 和 `frozenFrameRender.js`（重构前的边框怎么排、怎么画，给对照用）；画的那一边是 `render/testing/` 的 `drawn.js`（不经文档做一个画法收的节点）、`saveCorpus.js` 和 `recordedSave.js`（一组固定的编辑，和存它们时记下的每一次调用）。

Sidecar 只把文档当不透明 JSON。

### 3.1 顶层

```js
EditDocument = {
  schema: "afterframe.edit",
  version: 2,                 // 上一版的 v2（两阶段）没实现、没写进任何文件，这个号直接给图层文档；
                              // v1 是重构前只在内存里的编辑状态，也没写进过文件；MCP edit_asset 的简写见 3.13 末尾
  sources: { [sid]: Source }, // s1 是原图，照片另有的来源版本是 s2、s3……（3.2）；历史的每一步都带着；原图换渲染件时各步的 s1 一起换，不算一步（8.13）
  components: { [cid]: Component },   // 用到的模板的快照（3.9）
  artboards: [Artboard],      // 数组，免得以后多画板要升版本；本版 validateDoc 要求正好 1 个
  encode: { format: null | "jpeg" | "png" | "webp", quality: 1..100 /* 默认 92 */ },   // 别的 format 只读打开（3.11）
}
```

没有阶段、没有 `output` 和类型。画板就是输出：保存写整张画板，导出切片写切片（9.1）。

### 3.2 源

```js
Source = {                     // 与上一版的 source 相同
  assetId: string | null,      // 原件的 catalog asset（RAW 就是那张 RAW）；文件内容换过，编号就可能变，那时按 path 找（9.3）
  path: string,                // 原件绝对路径：身份与重新定位的线索
  rendition: "original" | "transcode" | "raw-hd" | "raw-render" | "raw-neutral",   // 像素读自哪一份；RAW 再次编辑时照它打开（下面）
  renderer?: "image-io" | "libraw",   // 只有 raw-neutral 看它：这份渲染是谁做的（Mac 的、Windows 的）；没有就是 Mac 上存的
  fingerprint: { size, mtimeMs, quick, gone? } | null,   // 原件的，保存时补，用来发现「编辑之后原件变了」（9.1）
  s1Aspect: number,            // S1 宽/高（已应用 EXIF）；文档里没有任何量依赖渲染件的像素数
  orientation: 1..8,           // 渲染端实际解码的那个文件的标签（4.5）
}                              // 会话中 RAW 换渲染件时 s1 由历史的 setPhoto 换掉，不算一步；形状变了，裁剪框和附着节点另由 useCarriedCrop 带过去（8.13）

SourceRef =                    // 图片图层的 source 字段
  | { kind: "source", sid }                    // sources 里的目录资产：照片、拼图的每一格
  | { kind: "asset", sha1, ext, path? }        // <catalog>/edit-assets 里的文件（9.1）；ext 是 png、jpg、webp；path 只在会话里，存下来的没有
  | { kind: "blob", sha1 }                     // 只在会话里：内存 blob 仓库（图层带的 data: 像素、刚抠出来的主体），保存时变成 asset。会话里这个字段是仓库的计数键（b1、b2……），内容哈希到保存时才算
  | { kind: "library", id, path? }             // 贴纸库条目（会话里；保存时复制成 asset）；path 只是线索，目前没有按 id 查路径的地方
  | { kind: "file", path }                     // 磁盘上的一个文件：手写字的原图、不在库里的贴纸（会话里；保存时复制成 asset）
  | { kind: "personal-logo", key, asset?, tintable? }   // 我的 logo；保存时留着这个种类，加上复制进去的那份 asset 和能不能上色。库里还有就用库里的，删了才用这一份
  | { kind: "brand-logo", logoRef, bind }      // 内置品牌 logo，随应用发布，只存引用；bind 是哪个图片图层的相机，默认 "driver"（主图）
  | { kind: "mockup", id /* 或 "auto" */, bind }   // 机模相机图，随应用发布；"auto" 按 bind 的 EXIF 选相机。只登记，没有节点用它（7.6）
```

`rendition` 对 RAW 不只是参考：一张 RAW 的几份图颜色不一样，再次编辑要在当时那一份上打开。`raw-hd` 是图库里现成的 HD 预览，没有就是缩略图；`raw-render` 和 `raw-neutral` 是同一个文件，RAW 按原尺寸渲染的，前者在相机自带的预览太小时用，后者是用 LUT 时的底图。`shared/editRecipe.mjs` 的 `RENDITIONS` 是全部的词，`renditionOf` 由编辑器和 Agent 各自的说法换成它。`raw-neutral` 在两个系统上不是同一份图，所以存的时候记下是谁渲染的（`electron/ipc/editAssets.js` 从渲染缓存旁的说明里读），打开时和这台电脑的不一样就说一句（9.3）。

**几张图（U4）**。一份编辑里原图永远是 `s1`（`SOURCE_ID`）；从它做出来的每一张各有一条，`s2`、`s3`……，一次打开里编号不重复给，撤销了也不回收。照片的 `source` 说现在画的是哪一张，照片的 `sourceVersions` 列出做出来的那些（3.5）。`sources` 正好是 `s1` 加列出来的这些，多一条少一条都读不了（3.11）。做出来的图的 `assetId`、`path`、`fingerprint` 是它自己那个文件的；相机、日期、地点和边框里的照片信息总是原图的（`state/frameEnv.js` 的 `envOf` 给每个 sid 的都是原图的 EXIF）。没有换过来源的编辑，文档和以前一个字节不差：打开照片时不往 `sourceVersions` 里写东西。命令在 `doc/photoSources.js`：`takeSource` 加一张并用上，`switchSource` 换到已有的一张（`addSource` 只是加的那一半，给 `takeSource` 和 `doc/flattened.js` 用）；列出来的都是照片用过的，没用上的不写进文档；`sources` 里的条目只由它们写。

重构前贴纸图层的 `stickerPath` 一个字段里混着文件路径、`data:` URL 和着过色的 logo（读代码报告：功能对照），这里拆成上面几种。文档和历史里没有 `data:` URL（N8），只有一处例外：用户模板文件里手写的 `data:` 贴纸（应用自己不存这种，文件能手改）随模板快照放在 `components` 里，仍是 URL，不进 blob 仓库（`pictures.pictureFromTemplate`，D4a）。

### 3.3 画板

```js
Artboard = {
  id, name,                    // name 默认是主图的文件名
  driver: imageLayerId | null, // 主图：R 的来源、EXIF 绑定的默认对象、原分辨率导出的基准、recipe 里的主源
  size:
    | { mode: "hug",           // 贴合：画板 = 贴合目标的外框 + 留白，再按比例把窄边补宽
        target: nodeId,        // 贴合谁：默认就是主图；套了机模的模板时是那个实例（外框含相机机身）
        pad: { top, right, bottom, left },   // 单位 R（= 今天的 canvas.pad，数值不变）
        aspect: null | "W:H" | { w, h } }    // 输出比例（面板里列出的，或自己输入的）；窄边均匀补留白
    | { mode: "fixed",         // 固定：拼图（以后的空白画板也是）。竖版故事是贴合加 aspect "9:16"，不是固定画板
        aspect: { w, h } },
  fill: null | Fill,           // 底色；null = 透明（编成 JPEG 时透明处怎么处理同今天的编码路径，不改）
  export: { scale: ExportScale },
  slices: null | Slices,       // 拆图（3.3 末尾）
  children: Node[],            // 绘制顺序，[0] 在最底；图层面板倒过来显示
}

Fill =
  | { kind: "solid", color }
  | { kind: "gradient", gradient }                    // 今天画布底色的渐变（多色标）
  | { kind: "derived", from: imageLayerId,            // 从某个图片图层取：今天的「虚化」「照片取色」
      mode: "blur" | "palette",
      // mode 是别的值：只读打开（3.11）
      blur?: number,                                  // 同今天 frameBackdrop 的单位（短边的百分比）
      angle?: number }                                // palette 的渐变角度
      // 取样源是 from 的 plain：几何加调整、不带子节点（5.6）。「改成可编辑」把当时的取色冻成 gradient（paletteGradient 已有）

ExportScale =
  | { mode: "native" }         // 默认：主图按原分辨率出图
  | { mode: "width", px }      // 画板宽 = px：拼图今天就是按宽度导出（默认 4096）
  | { mode: "long-edge", px }  // 画板长边 = px；固定画板要用 width 或 long-edge（validateDoc 不查；写成 native、factor 或不写时 pxPerR 为 null）
  | { mode: "factor", k }      // 原分辨率的 k 倍

Slices = {                     // 拆图的设置（R3 起，doc/slices.js），区域是画板的归一化坐标
  kind: "row",                 // 横向等分（只有它，panelBoundaries）
  aspectKey: "1:1" | "3:4" | "2:3" | "9:16" | "4:5" | "custom",  // SLICE_ASPECT_KEYS 加 custom
  custom: { w, h } | null,     // 各 1..100；aspectKey 不是 custom 时 docEquals 不比它（记着的自定义比例不算编辑）
  count: int | null,           // null = 自动；2..10
  auto: boolean,               // true = 区域是默认的，读的时候按画板算；这时 region 是 null
  region: { x, y, w, h } | null, // 拖过的区域：画板归一化、轴对齐的角点式框，在 [0,1]² 里
} | null                       // null（createArtboard、Agent 造的文档）读的时候按 initialSlices(null)：3:4、自动片数
```

**长度单位 R（像素语义）**。画板上的一切长度（钉边的距离、留白、圆角、底色的模糊）都以 R 为单位，文字和效果的尺寸字段以 R/1920 为单位（同上一版的边框图层，也就是用户模板 v1 `sizeS` 乘 1920）：
- 贴合画板：R = 主图内容（S3）的短边 `min(W3, H3)`。主图在画板上的框是 `(W3/R, H3/R)`，短边恰好是 1。
- 固定画板：R = 画板的短边。
- 导出时每个 R 对应多少像素（`pxPerR`）：
  - `native`：`pxPerR` = 主图在全分辨率渲染件上的 S3 短边像素数，即 `rasterize(frames, 1).size` 的短边。主图按原分辨率出图，e2e 111 的「`outScale` 为 1 时照片一比一画上去」照旧成立。套了带机模的模板时再乘 `min(1, mockupOutputScale)`（今天的规则：相机图不放大到 1.5 倍以上，已核对 `render/mockupLayout.js` 的 `MOCKUP_MAX_UPSCALE`）。
  - `width`：`pxPerR` = px / 画板宽（R 单位）。拼图今天按宽度导出：可选 1080、2048、3000、4096，默认 4096（`collage.exportWidth`，已核对 `src/components/CollageOverlay.jsx`、`src/components/collage/PanelControls.jsx`），高 = 宽 / 比例（已核对 `src/components/collage/CollageCanvas.jsx` 的 `exportToBlob`）。所以拼图迁移时用 `width`，9:16 的拼图照旧是 4096×7282；换成 `long-edge` 会变成 2304×4096，是行为变化。
  - `long-edge`：`pxPerR` = px / 画板长边（R 单位）。
  - `factor`：native 的 k 倍。
  - U2 起 `width`、`long-edge` 封在原尺寸上限，按整数像素判（`render/renderPlan.js` 的 `exportOf`）：上限是按 native（含机模的上限）导出时文件的长边，`width` 时是宽，和选项块灰不灰按的 `exportLimitOf` 是同一个格子；给的像素到了上限就按 native 存，所以选到上限就是原尺寸。比上限小几个像素的（测到过 4 px）照给的存，只有照它画出来照片的整数框、或者文件的某一边比 native 的大时，才也按 native 存。存的文件、头部、画板行都按封过的，sharp 照样能走；`factor` 不封（只有 Agent 写，界面上没有）。不知道照片像素时退回 `doc/layout.js` 的 `effectiveScale`，在 R 里判（留 1e-9 的余量）。编辑器的导出尺寸只有原尺寸、长边 2048、长边 4096、自定义长边四种（8.3），每张照片从原尺寸开始；不是原尺寸时不能覆盖（9.7）。
- 非主图的图片图层（贴纸、拼图的其他格）不决定导出尺寸：按它在导出里需要的像素挑渲染件（预览、HD、原图），同今天拼图的 `collageExportSources` 的判断（读代码报告）；放大很多时提示。
- 为什么不用 point：point 需要一个「每像素多少 point」的系数存在文档里，而这个系数随渲染件变（RAW 的 HD 预览与中性渲染、2200 px 的降采样源），就破坏了「同一份文档在任何分辨率上排版相同」。

**贴合与留白**：贴合是 Figma 自动布局的 HUG 加 padding，只用在画板上。用户自己放的节点不参与贴合；画板里不做通用的自动布局（模板内部的「组内居中、空行折叠」由模板解析器做，7.3）。

**画板换方向**不是变换：写的是画板的 `size.aspect`，照片不转（4.6，13.3 第 27 项）。就是选另一个比例，没有单独的命令。

**切片**：拆图的设置是画板的一部分，区域是画板坐标（R3）。没有过渡字段：`validateDoc` 见到旧的 `basis`、`legacy` 报 `slices-legacy`；比例不认识或自定义不在 1 到 100 报 `slices-aspect`，片数不是 2 到 10 的整数报 `slices-count`，自动时带区域、不自动时没区域、区域出了画板（留 1e-9）报 `slices-region`。打开照片时切片取记住的比例（`split.aspect` 偏好，形状 `{ aspectKey, custom: { width, height } }` 照旧，`initialSlices`），写进空白文档、基准文档和第一步，所以一打开「已编辑」不亮。
- 默认区域（13.3 第 11 项，12-07 定的 D8）：取框的范围是整张画板，没有留白和模板时就是裁剪后的照片（= 主图的框，今天的 14b），有留白、比例画布、模板实例、机模时是整张画板，同一条规则用在整张画板上，不只是里面的照片。五个预设和自定义比例都取里面最大的居中框（每片比例 × 片数），片比例和画板对不上时切掉上下或左右一点，边框也可能被切掉一块（`bar-id` 配 3:4 上下各切约 8%）；不加「整张」比例格，要铺满整张画板就用自定义比例「画板宽 / 片数 : 画板高」，取 1 到 100 的整数时差 1 px 左右。
- 自动片数按画板的宽高比（`layout.size`）算，照片裁过时多留 `CROP_COUNT_SLACK`（今天的规则），没裁过时只留 1e-9 的浮点余量；拖过的区域按它自己的比例算（`splitCountOfRegion`）。这两个输入只由 `sliceInputsOf(doc, layout)` 给，拆图、舞台图、`saveDocument` 都读 `resolveSlices`，不各算各的。
- 可以拖动，区域出不了画板（D4）。换比例或片数时拖过的区域以中心在画板里取新形状最大的框（`reshapeRegion`），片数自动时按画板算。「区域 %」相对整张画板。
- 0.5% 规则（`keepSlices`）：画板的宽高比变了（裁剪、拉直、转向、套或清模板、留白、画板的比例、裁剪面板的重置）时，拖过的区域自己的像素比例和它该有的比例（每片比例 × 片数）差了 0.5% 以上，就在改画板的那一步换回默认（`auto: true`，片数、比例不变），和那一步一起撤销。比的是区域自己的形状对 p×k，不是相邻两步，所以几步小改累计超过 0.5% 也会换，画板变宽变窄让自动片数跳到另一个整数也会换。它在 `push` 里、`docEquals` 之后做，只管这一步没动切片本身的（切片还是同一个对象：不动切片的命令按引用带过 `board.slices`，`doc/editHistory.slices.test.js` 钉住），拖的过程中（`apply`、`applyDoc`）不做，松手成步时做；`step`（撤销、重做落到的就是那一步存的）、`mapHistory`（RAW 换渲染件）不过它。裁剪平移、等比缩放（画板形状不变）以后，拖过的区域按画板上的位置留着，不跟着照片内容走。
- 读的时候按当前画板把拖过的区域绕中心修成正好 p×k（先缩，再夹进画板），差不到 1e-9 时原样给存着的；平常不写回文档。所以累计不到 0.5% 的偏差和 RAW 换渲染件带来的一点比例差，文件照样是准确的比例。
- 换来另一种形状的渲染件时（RAW 换渲染件），`setPhoto` 把拖过的区域照它在新画板上读到的样子写回去（`doc/slices.js` 的 `slicesAsRead`）：每一步、基线和此刻的文档都换，不成一步。之后 `keepSlices` 的 0.5% 从写回的这个区域算起，不从原来存着、只在读时修整的那个算。
- 拆图工具里图层锁定，切的是整张画板的成品（8.9）。

### 3.4 图层共有的字段与位置

```js
LayerCommon = {
  id: string,                  // 整份文档里唯一
  type: "image" | "text" | "shape" | "group" | "instance",   // 另登记 "adjustment"（调整层，未实现，3.6 末尾）
  name: string | null,         // null = 界面按内容起名（文字内容、贴纸名、「照片」）；今天贴纸的 sourceLabel 迁到这里
  visible: boolean,            // 新，默认 true；隐藏的节点不画、不导出、不参与贴合
  locked: boolean,             // 新，默认 false；锁定 = 画布上点不中、拖不动，面板里能选
  opacity: 0..100,             // 同今天
  blend: "normal",             // 预留；本版 validateDoc 只接受 "normal"（今天没有混合模式）
}

Rotatable = {                  // 图片、文字、形状图层有；组和实例没有
  rotation: number,            // 度，顺时针为正（与 CSS、geometry.angle 同号），绕自己的中心
}

// 节点在父节点里的位置，按父节点的种类二选一：
Place = {                      // 父节点是画板、裁切组或画板上的普通组（普通组里的照样相对画板，3.8）
  h: { edge: "left" | "center" | "right", d: number },   // 钉边：从父框的边到节点外接框的边
  v: { edge: "top" | "center" | "bottom", d: number },
  of: "parent",                // 参照框；本版只有 parent。以后可能加 { layer: id }（钉在主图下面的说明文字），先只预留
}
// d 的单位是 R；edge 为 center 时 d 是离父框中线的有符号偏移。边名、取值和含义沿用用户模板 v1 的
// pinAxis / placeAxis（已核对 frameUserTemplates.js：edge 取 left、right、top、bottom、center），组件转换时不换名

Anchor = {                     // 父节点是一个图片图层，或照片上的普通组：附着节点
  anchor: { u, v },            // 父图片的 S1n 点。位置跟着父图片的 orient、crop、angle 走（改几何不改它，D3c），字形永远正立、不镜像（拍板第 3、4 项）
  occlusion: null | MaskRef,   // 引用父图片 masks 里的一项（3.6）；今天只有深度，z 就是今天的 zPosition
}
```

- 钉边是存下来的真相，节点的框每次从文档算出来（4.7）。拖动结束时用 `pinAxis` 的规则重新挑最近的边、算 `d`（同今天的 `templateFromLayers`）。
- 尺寸：图片图层用 `width`（Place 下，单位 R；高度由内容比例推出）或 `scale`（Anchor 下，= 显示宽度 / 父图片的 W1，同上一版）；贴纸和 logo 放在画板上时用 `height`（单位 R，= 用户模板 v1 的 `heightS`：logo 在不同相机上解析成不同宽高比的图，按高度存才能换相机后高度不变）；文字按内容量出框，字号在尺寸字段里。
- 尺寸字段（`LAYER_SIZE_FIELDS`，唯一一份，F13）的单位跟父节点：附着节点是父图片的 W1/1920，画板上的节点是 R/1920。

```js
export const LAYER_SIZE_FIELDS = {
  text: ["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"],
  image: ["shadowX", "shadowY", "shadowBlur", "glowBlur"],   // 外加 width、scale 或 height
};
```

### 3.5 图片图层

```js
ImageLayer = LayerCommon & Rotatable & (Place | Anchor | {}) & {
  type: "image",
  source: SourceRef,
  sourceVersions: [{ source: SourceRef, via: "repaint" | "flatten", at, job? }],
      // 照片的来源版本（U4）：从它做出来、照片用过的图，按进这份编辑的先后，AI 重绘是 repaint，存为新版本是 flatten；
      // 原图（s1）不列。画的是哪一张由 source 说，可以是 s1。换一张是撤销历史里的一步（8.10，
      // 13.3 第 14、17 项）。at 是做出来的时间，不知道就是 null；job 是做它的任务的编号，没有就是 null。别的图片图层这里总是空的
  geometry: {                  // 与上一版的 photo.geometry 完全相同
    orient: { q: 0|1|2|3, flop: boolean },   // S1→S2 的 D4 正规形：先 flop，再顺时针 q×90°
    angle: number,             // 拉直角，度，[-45, 45]（cropMath.js 的 MIN/MAX_FREE_ANGLE），顺时针为正；图片在裁剪框下绕框心转
    crop: { cx, cy, w, h },    // S2n：框心与框宽高（框宽 px / W2，框高 px / H2），默认 {0.5, 0.5, 1, 1}
    aspect: "free" | "original" | "custom" | "W:H",   // 裁剪工具的约束（今天的 aspectKey：ASPECT_PRESETS 之一或 custom）；奇数次转向时互换
    customAspect: { w, h } | null,   // custom 的那一对数：互换出来不是预设的比例（2.35:1 转过来是 1:2.35），转回来又是预设
    overflow: boolean,         // 只有 Agent 来的文档可为 true：裁剪可超出转过的照片，超出部分透明（拍板第 16 项）
    warp: null,                // 预留给透视校正
  },
  fit: "crop" | "fill",        // crop：框的比例 = 裁剪比例（照片、贴纸）；fill：父节点给框，crop.aspect 锁到框的比例（拼图格）
  width?: number,              // Place 下的显示宽度（单位 R）；贴合画板的主图没有这个字段，位置和尺寸都由画板定
  scale?: number,              // Anchor 下：显示宽度 / 父图片的 W1
  height?: number,             // 画板上的 logo、贴纸：显示高度（单位 R）
  process: 1 | 2,              // 渲染语义的版本；加上去的图裁过、套了 LUT 或有圆角时是 2（3.6）
  adjustments: Adjustment[],   // 只调这个图层的像素（3.6）
  masks: Mask[],               // 这个图层的蒙版（深度等），给它的调整和子节点引用
  style: null | {              // 今天的 canvas.photo：照片圆角、阴影、内边框，单位相对这张图在画板上框的短边（frameBackdrop 单位）；字段都可以不写，不写就是默认值（7.7）。
                               // 加上去的图只有 radius，相对这张图留下的那一块的短边
    radius?: 0..100, shadow?: 0..100,
    innerBorderWidth?: 0..100, innerBorderWidths?: { top, right, bottom, left }, innerBorderColor?: "#rrggbb",
    innerBorderSides?: ("top" | "right" | "bottom" | "left")[], // 只读：内置模板这样写
  },
  // 贴纸、logo、手写字的样式沿用今天贴纸图层的扁平字段（不改成效果列表，免得多一轮迁移和 e2e 改动）：
  //   shadow*, glow*, outlineWidth, outlineColor, outlineOpacity（outlineWidth 是贴纸自然像素，同今天）
  tint?: { color, own?: true, auto? } | { fill },  // logo 的颜色（7.5）：own 是用户自己挑的，auto 是挑之前它自己的颜色，选回「自动」时用；
                               // 手写字上色（fill，今天的 handwriting.fill）
  natural?: { w, h },          // 图片像素尺寸的提示（今天的 naturalWidth/Height）；渲染以解码出来的尺寸为准（F19）
  pixels?: SourceRef,          // 画的是哪张图：手写字抠出来、上过色的墨迹，着过色的 logo，附着时看到的那张 logo；没有就画 source（pictures.drawnPath）
  matte?: { kind: "luminance", noiseCut, gain, alphaFloor },   // 手写字的亮度抠图（render/handwritingMatte.js 的参数）
  generation?: { kind: "handwriting", text, prompt, styleId, provider, model, refImage?, rawPath },
      // 只是记录，渲染不读；换颜色时照它重抠一遍，rawPath 同 file 源的路径
  children: AttachedNode[],    // 附着在这张图上的节点（图片组；有深度时是深度组）；附着的图片自己没有这个字段
}

AttachedNode =
  | (TextLayer | ImageLayer /* 自己不带 children 字段 */) & Anchor
  | Group /* kind: "group"，children 也是 AttachedNode[]；没有 anchor，也没有 occlusion，组里的各有各的（U3） */
  | ShapeLayer /* shape: "wash" 没有 anchor，铺满父图片的 S3；别的形状 & Anchor；都可以有 occlusion */
```

- 主图：贴合画板的 `driver`，在 `artboard.children` 里，没有 Place（画板贴着它）。本版不许主图做图层旋转、不许拖动缩放（13.3 第 23 项：像 Photoshop 的背景层）；要自由摆放就把画板改成固定。
- 附着节点画在父图片的内容之上，按 `occlusion` 被父图片的蒙版遮挡。超出父图片内容框的部分照常画在父节点上、不裁（13.3 第 26 项；今天照片文字可以一半压在留白上，`saveImage` 画图层时不裁在照片里，已核对），深度遮罩在内容框外一律当作「在前」（同 5.3）；以后真有需要再给图片图层加一个默认关闭的 `clipChildren` 开关。附着的图片、文字不能再带子节点，附着节点也不能是实例或裁切组；可以是普通组，组里能再套组（U3 放开的：新加的字默认就在照片上，不许编就等于最常见的 ⌘G 按了没用，挪到画板上再编又会丢掉遮挡、不跟着裁剪）。附着节点的 `occlusion` 只能引用父图片的 `masks`，在组里也一样；画板上的节点永远不被遮挡，要遮挡就把它拖进照片（8.7）。
- 哪些图片图层能加调整：照片，和加上去的图（贴纸、抠出来的主体、从文件放进来的，照片上的和画板上的都算；`doc/pictureEdits.js` 的 `pictureIn`）；logo 只有 `tint`；手写字只有 `tint` 的 `fill`；机模相机图只有自己的亮度参数（模板参数，不是 `exposure` 调整，见 7.6）（13.3 第 16 项）。抠出的主体放到照片上时，照片那一刻的 LUT 已经画进像素里（5.4），它自己的 LUT 是在那上面再调一次。
- 加上去的图能裁剪（连转向、镜像、拉直）、套 LUT、加圆角，写的是和照片一样的 `geometry`、`adjustments`、`style.radius`（`setPictureCrop`、`setPictureLut`、`cornersOf`），`process` 跟着是 2（3.6）。裁剪时留下来的那一块在画面里的位置和大小都不变，图层自己变小、挪过去。没有 `masks`，不能重绘、抠主体、换版本。画法（`render/editedPicture.js`）：图层画的是一个 `edited:` 开头的 `src`，里面写着裁剪、LUT 和圆角；原图只解码一次，按这个 `src` 现画，所以描边、阴影、发光跟着留下来的形状走，舞台和文件一样。LUT 每张原图留最近三种调好的，画面上用着的另外都留着，所以同一张图放几份、各套各的，也各是各的；LUT 的文件换过就重新调，调好之前舞台上留着旧的。舞台调的是长边 2048 的一份，文件调整张，由那次保存自己拿着，存完就放（`forFile`）；存的时候 LUT 用不上就不存，不会存出一张没调色的，也不会存成别的 LUT 的样子。
- 拼图格里的照片：`fit: "fill"`，存在 `artboard.children` 里，被拼图实例的 `slots.cells` 引用，没有 Place（实例解析出的格子框就是它的框，3.9）。平移、缩放 = 改 `crop`。今天拼图的 pan、zoom 存的是画布的显示像素，导出时乘 `targetWidth / 显示宽度` 换算（已核对 `src/components/collage/CollageCanvas.jsx` 的 `exportToBlob` 里的 `panScale`），会随窗口大小变；U5 迁移时按当时的显示宽度换算成 `crop`。拼图里的图片图层锁定（13.3 第 10 项）：只能改 `geometry.crop` 的框心和大小（拖动、缩放取景）和换 `source`，没有调整、蒙版、附着节点，也不转向、拉直。

### 3.6 调整、蒙版与色彩管线

这一节从上一版 3.6 原样带过来，只是作用对象从「照片」变成「这个图片图层」。目的：以后加曝光、白平衡、曲线、HSL、暗角、颗粒、局部调整时，只加新的 `kind` 和执行器里的实现，不改文档结构、不升文档版本。今天只实现 LUT（照片和加上去的图）和深度蒙版（照片）；其余 kind 只在 schema 里登记，编辑器没有入口，写入路径拒绝它们。

```js
Adjustment = {
  id: string,                         // 只是引用名，不进任何缓存键
  kind: "lut"                         // 今天唯一实现的
      | "white-balance" | "exposure" | "tone" | "curve" | "hsl"
      | "vignette" | "grain" | "sharpen",   // 登记，未实现
  v: number,                          // 这个 kind 的参数版本，从 1 起；改参数时升
  enabled: boolean,
  mask: null | MaskRef,               // 局部调整；null = 整张
  strength: 0..1,                     // 今天 LUT 的强度
  ...params,                          // lut：{ lut: { id, name, hash, input: "display" } }
}

MaskRef = { mask: string, invert: boolean, z?: number }
// 附着节点的 occlusion 和调整的 mask 共用；mask 是同一个图片图层 masks 里的 id；
// 指向深度蒙版时必须有 z ∈ [0, 1]（深度阈值，0 合法），指向别的蒙版时没有 z

Mask = {
  id: string, v: number,
  kind: "depth"                       // 今天唯一实现的：深度场（派生栅格，5.3）
      | "subject"                     // 主体：Vision 前景实例，派生栅格
      | "linear" | "radial"           // 参数蒙版，几何定义在 S1n，跟着转向、镜像、拉直
      | "brush",                      // 画笔：笔画存在 S1n，像素化的结果放 edit-assets
  ...params,
  // depth：{ feather /* 深度值上的过渡宽度 0..0.5，面板上的「柔和」 */, model /* { key, name }，仅供参考 */ }
  // subject：{ seed /* S1n 的点 */ } 或 { box /* S1n 的实例框 */ }，不存 Vision 的实例序号（不稳定）
  // linear、radial：{ 几何（S1n）, feather /* W1/1920 */ }；brush：{ strokes /* S1n */, feather, asset }
}
```

蒙版组合（交、并、减）留作以后的一种 kind（`combine`），只预留名字。主体蒙版和抠贴纸用同一个 Vision 请求（`VNGenerateForegroundInstanceMaskRequest`，已核对 `native/extract-sticker.swift`），但单独在正立的整张 S1 渲染件上算，带 `placement` 进派生数据仓库；两者共用请求，不共用结果。

管线槽位（槽的顺序固定，每个槽里 kind 的顺序也固定；数组顺序只在同一 kind 的多项之间起作用）：

| 槽 | kind（槽内按这个顺序） | 在哪种编码里算 | 和几何的关系 |
|---|---|---|---|
| 1 输入 | 解码，转进工作空间 | | S1 |
| 2 白平衡、曝光 | `white-balance`、`exposure` | 线性光 | 逐像素，与几何可交换。对 RAW 是在显示参考的渲染件上近似；做成解码参数要把解码参数从 renditionKey 里分出来，到时单独决定 |
| 3 色调 | `tone`、`curve` | 感知编码（sRGB 传递函数） | 逐像素 |
| 4 颜色 | `hsl` | 感知编码 | 逐像素 |
| 5 风格 | `lut` | 显示参考的 sRGB 编码值（和今天一致，已核对；Log 类 LUT 今天只打标签，套法相同） | 逐像素 |
| 6 效果 | `vignette`、`grain`、`sharpen` | 暗角在线性光，颗粒、锐化在感知编码 | 在几何之后按这个图层的 S3 算；暗角按 S3 归一化坐标，颗粒、锐化的尺寸按 W1/1920，颗粒按 S1 坐标取随机种子 |

- 带 `mask` 的调整在它 kind 所在的槽里执行：`out = in + strength · m · (adj(in) − in)`；同一槽内先整张、后局部。第 2 到 5 槽只放逐像素的 kind，邻域运算一律在第 6 槽。
- 今天唯一的调整 LUT 在第 5 槽；导出仍是几何之后调色、再画子节点（同今天 `saveImage`），所以今天的导出不变。逐像素的槽在预览里可以先在 S1 预览图上算再做几何（今天 LUT 预览就是这样）。
- 工作空间：Canvas 2D 执行器是 8 位 sRGB（编辑器代码里没有画布设 `colorSpace`，已核对），只支持第 5 槽的 LUT。GPU 执行器的工作缓冲是 16 位浮点、线性广色域，各槽按表里的编码进出；子节点在输出编码里合成，与 Canvas 2D 一致。RAW 的编辑渲染件今天是 8 位 JPEG，Mac 上由 sips 出，Windows 上由 LibRaw 出（已核对 `services/sidecar/src/media_workspace/preview_service.py`、`electron/rawEditSource.js`），要 16 位、广色域得连输入一起改；广色域照片今天进画布时会被压到 sRGB（推断，未实测）。
- `process`：每个图片图层各有一个。1 是今天的渲染（Canvas 2D、8 位 sRGB 语义）。加上去的图裁过、套了 LUT 或有圆角时写 2（`EDITED_PICTURE_PROCESS`），都去掉就写回 1：算法和 1 一样，这个数是写给读得了编辑步骤、却只会对照片做这几样的版本看的：遇到它按更新的版本存的办（3.11），只读，不会把那张图画成没裁过、没调过色的样子。（0.5.31 和更早的版本不存也不读编辑步骤。）照片总是 1。GPU 执行器要在测得的误差上限内复现今天的渲染，做不到时这些图层留在 canvas2d；新的语义记为下一个数，只在用户选了时才用（同 Lightroom 的 Process Version）。

**调整层（只登记，13.3 第 16 项）**：PS 式的调整层（图层树里的一种节点，调同一组里压在它下面的图层合成后的样子，可设「只调下一层」）这一版不做。D1 在 schema 里登记 `type: "adjustment"`，写入路径拒绝它，读到它的文档按 3.11 只读；以后要做时只放开这一条，不升文档版本。讨论时已经定下的约定，做的时候照用：只能放在画板或编组里，不附着在图片上、不进实例；范围按组隔离，不像 PS 默认那样穿透到组外；不含画板底色；默认插在选中图片的正上方，所以 logo 只有被用户放到它下面时才会被调；它的调整只放逐像素的 kind（第 2 到 5 槽），在合成后的显示编码上算。

### 3.7 文字、形状、贴纸与 logo

```js
TextLayer = LayerCommon & Rotatable & (Place | Anchor) & {
  type: "text",
  text: string,
  bind: null | {               // 今天的 tokenSource（照片信息：机型、镜头、参数、日期、作者），内容随绑定的图片解析
    ...今天 tokenSource 的字段,  // 例如 { exif: { fields: ["camera_model"], labeled: false } }
    from: imageLayerId | "driver",   // 读谁的 EXIF；只有多图（拼图）时才有区别
    resolved: string,          // 上次解析出的文字；只读打开、主进程渲染时用它，不再查 EXIF
  },
  autoColor: boolean,          // 画板上的文字：颜色按身后的明暗自动挑（frameColors.withColors，不写进文档，7.3）；用户改过颜色就是 false（上一版 11.2 第 6 项）。
                               // 模板解析出来的文字按 7.3；边框面板加的是 true；照片文字拖进留白归画板时是 false（D4e）
  // 无单位样式字段照旧：fontFamily, fontWeight, bold, italic, underline, strikethrough, tracking (em), lineHeight (倍),
  // textCase, align, fillEnabled（关掉就是空心字，颜色留着；旧的 fillColor "transparent" 也算关）, fillMode, fillColor, fillOpacity, gradient*, strokeEnabled, strokeColor, bgMode, bgColor,
  // bgOpacity, bgPad* (字号的百分比), bgRadius, shadow, shadowColor, shadowOpacity, glow, glowColor, glowOpacity, glowIntensity, preset
  fontSize, strokeWidth, shadowX, shadowY, shadowBlur, glowBlur,   // 父节点的尺寸单位 /1920（3.4）
}

ShapeLayer = LayerCommon & Rotatable & {
  type: "shape",
  shape: "wash",               // 蒙层 overlay，铺满父节点的内容框（附着时是父图片的 S3，画板上是整张画板），
                               // 从 edge 一侧盖 coverage；没有 Place / Anchor，rotation 为 0（3.10 的位置规则对它不适用）。
                               // 界面里加的蒙层是主图附着的 wash，只盖照片内容
  mode, color, opacity, gradient, edge, coverage,   // 同今天 createOverlayLayer
}
| LayerCommon & Rotatable & (Place | Anchor) & {
  type: "shape",
  shape: "rect" | "ellipse" | "triangle" | "polygon" | "star" | "line" | "arrow",
  width, height,               // 父节点的尺寸单位 /1920，同字号（3.4）；直线、箭头没有 height
  fillEnabled, fillMode, fillColor, fillOpacity, gradient*,   // 默认白色；直线、箭头没有填充
  strokeEnabled, strokeWidth, strokeColor, strokeOpacity,     // 描边画在轮廓里面，默认关、宽 6、#111111；直线、箭头就是描边，一直开着，默认白色
  cornerRadius,                // 单位同 width；椭圆、直线、箭头没有
  sides,                       // 多边形的边数，默认 6
  points, inner,               // 星形的角数，默认 5；里面那一圈的半径是外面的几分之几，0 到 1，默认 0.38
  shadow, shadowColor, shadowOpacity, shadowX, shadowY, shadowBlur,
}
// 矢量路径、布尔运算不做
```

- 形状（`shapes.js`、`render/drawShape.js`）：多边形和星形内接在框的椭圆里；箭头的头是两道 45° 的线，往回 3.5 个线宽，最多占线长的一半。附着、放在画板上、换父节点、编组、排序、拷贝、存为模板（模板文件里是 `type: "shape"`）都和文字一样；在照片上能到主体后面。蒙层以外的形状由 `isShape` 认，`isWash`、`isLine` 认另外两种，有哪些尺寸由 `sizeFieldsOf` 说。`sides`、`points` 是 3 到 60 的整数。

- 贴纸、从文件放进来的图、手写字、品牌 logo、我的 logo 都是图片图层（3.5），源分别是 `library` 或 `file`、`file`（手写字的原图）加 `matte` 和 `tint`、`brand-logo`、`personal-logo`；保存时贴纸、手写字和我的 logo 复制成 `asset`。手写字改色是改 `tint`，历史和 recipe 里只有原图的引用（N8 从结构上消失）。
- 贴纸的形状按解码出来的图（R4 起）：排版的 `doc/layout.js` 的 `pictureShapeOf` 取 `env.pictureSize`，没有才退 `natural`；放下（`doc/newNodes.js` 的 `placedAt`）和改大小（`doc/fieldCommands.js`、`doc/transformNodes.js`）也收 `pictureSize`，所以画板留白里的库贴纸存进文档的宽度等于拖到的（R4 之前是「拖到的 × 读回比」，读回比是加描边前后的形状之比，【输出变】）。手写字不看图：它的 `source` 是生成的原文件（`{ kind: "file", path: rawPath }`），画的却是从里面抠出来的墨迹，所以 `pictureShapeOf` 对手写字直接用 `natural`，就是墨迹的尺寸（`HandwritingModal.jsx` 给的；换颜色时也重写它，`doc/pictures.js` 的 `inkFields`），图解没解码都一样，也不为了排版去载原文件（RC1 起，MH-22、MD-22、N45；以前用的是原文件的形状）。舞台和文件都按解码出来的墨迹（节点的 `pixels`）定高（`render/layerRaster.js` 的 `stickerGeometry`），R5 起的命中框也是（`TextCanvas.jsx` 的 `stickerShape`，图解码以前按节点的 `natural`），没有东西按排版的这个框画。缩放是 0 时两处的宽不同（画法取 `scale ?? 0.4`，命中框取 `scale || 0.4`；2026-12-15 审查的 R5D-12，U4 看过，留着：改成一样，存着的缩放是 0 的贴纸画出来或点得到的样子会变）。主进程（`features/sticker/electron/stickers.js`）新存的库条目记文件自己的尺寸（加了描边的，读 PNG 头）；旧条目不回填。算不算出了画板、存的时候丢不丢（`doc/boardLayers.js` 的 `quadOfNode`、`offBoardIds`）按贴纸画出来的形状：一般是图的形状，手写字是墨迹的（节点的 `pixels`，舞台和保存画的都是它），不是生成的那张图。上面「按解码出来的图」只在排版有 `env.pictureSize`（画板上还有别的东西）、而且图已经解码时成立：没有时 `pictureShapeOf` 退回 `natural`，形状和 `natural` 不同的库贴纸放进留白时大小会跳（#615 的 M3，还没修：RC1 存贴纸的图时一起）。手写字以前也这样，界面里一个字从 8% 跳到 68%，RC1 起不跳了（e2e `24-handwriting-sticker`）。
- `{author}` 来自应用的水印档案，相机名来自 logo 注册表（读代码报告），所以绑定在重新排版时重新解析，并把结果缓存在 `resolved`。
- 文字测量今天是有意用 DOM 量的（`measureTextWidthDOM`，D4 后核对：`textState.js`、`TextCanvas.jsx`、`state/useFrameTool.js`、`state/useLayoutEnv.js`（交给 `state/layoutEnv.js` 的 `createLayoutEnv`）、`src/agent/renderBridge.js` 用它），所以要量文字的排版只在渲染端做；主进程只能拼不带文字排版的文档（9.5）。文档的排版经 `doc/measure.js` 的缓存量（4.7）。
- 不做：一个文字图层里多种样式（富文本）、路径文字。

### 3.8 编组

```js
Group = LayerCommon & {
  type: "group",
  kind: "group" | "clip",
  children: Node[],
  // group：只是把几个节点放在一起，没有自己的坐标空间，外框由子节点推出（Figma 的规则）；
  //        子节点的 Place 照样相对画板，照片上的组里 Anchor 照样相对照片（在哪一侧由父节点说，组自己不写）。
  //        可整体选中、移动、缩放、转、隐藏、锁定、改透明度
  // clip ：自己有框和圆角，裁掉框外；子节点相对这个框放。框由 Place 加 width、height（R）给出。
  //        只在格式里：没有命令会造，readRecipe 不收，渲染计划遇到就抛错（6.1）
  width?, height?, radius?,    // clip 用；radius 单位 R
} & (kind === "clip" ? Place : {})
```

机模屏幕、拼图格不是存下来的 clip 组：它们是模板实例解析出来的裁切框，只在内存里；框里画的是实例插槽引用的图片图层，那些图片存在 `artboard.children` 里（3.9）。这样每格照片的裁剪、调整、深度、附着文字都有地方存，格子本身随版式和参数重新解析。

编组的规则（U3，`doc/groupCommands.js`；和 Sketch 不同的只有透明度）：
- 编组（`groupNodes`）：组放在选中的里面最低那一个的位置和父节点里，孩子之间上下不变；一个图层也能编，组可以再套组，最多 16 层（`nodeTree.MAX_GROUP_DEPTH`）。照片上的和画板上的一起编，组在照片上，画板上的那几个换成附着节点，看起来不动、在主体前面。主图、边框实例和它的元素、蒙层不能进组；没有图可画的 logo 换不了侧。选中的里面有一个不行，就都不编。
- 取消编组（`ungroupNodes`）：孩子留在原位、全部选中。组的透明度乘进孩子（字的底色也乘），组藏着的孩子都藏；组的锁不传给孩子（Sketch 也不传；Sketch 直接丢掉透明度，画面会变，所以没照）。
- 组的透明度整体乘一次，重叠的地方不会透出底下那个（6.1）。所以取消一个半透明、孩子互相重叠的组，重叠的地方会变：单个孩子的字段说不出这种画法。
- 组不能在主体后面，组里的各有各的深度。藏着、锁着的组，里面的都算藏着、锁着，自己的 `visible`、`locked` 不改。
- 组里最后一个孩子没了，组在同一步里去掉，外层空了的也去掉；原来就空着的组（Agent 或手改的文件给的）不动。
- 用户模板里没有组（7.1）：「存为模板」把组摊平，组的透明度乘进孩子。

没有「深度组」节点：图片图层带 `children` 就是图片组（3.5）。不做 Sketch、Figma 那种按兄弟顺序生效的蒙版链；裁切只靠 clip 组，遮挡只靠 `MaskRef`。

### 3.9 模板实例与组件快照

```js
Instance = LayerCommon & {
  type: "instance",
  component: cid,              // components 里的 key。边框模板（componentId）：内置是 "builtin:<id>@<version>"，用户模板的 id 自己带
                               // "user:"，是 "<id>@<version>"。拼图版式的 U5 定，示例里写作 "builtin:collage-<id>@<version>"
  slots: {
    photo?: imageLayerId,               // 边框模板、机模：模板里「照片」的位置放哪个图片图层（默认主图）
    cells?: { [cellKey]: imageLayerId }, // 拼图（collage@1，U5）：每个格子放哪个图片图层；cellKey 是版式里格子的稳定键
  },
  // 插槽不移动节点：被引用的图片图层仍存在 artboard.children 里，带着它自己的几何、调整、蒙版和附着节点，
  // 只是画在实例解析出的框里（机模屏幕、拼图格），在实例所在的层次上画，不在自己的数组位置上再画一次
  params: {                    // 模板参数
    mockup?: MockupParams,     // 机模：{ id: "auto" | id, fit, rotation, layout, reflection, exposure, radius }，就是今天的 canvas.mockup（7.6）
    collage?: CollageParams,   // 拼图（U5）：{ gap, padding, radius, edgeBlend }，单位 R
  },
  overrides: { [elementKey]: { [field]: value } },   // 用户改过的字段：文字内容、样式、位置（pins）、显示和锁定（visible、locked，U1）
  hidden: elementKey[],        // 用户删掉的元素
  detached?: elementKey[],     // 单个分离出去的元素（U2，只有边框实例）：排版不再解析它们，「全部恢复」不放回，再套同一个模板时带着
}
// 实例的子节点不存（没有 children 字段）：排版时由组件快照、params、overrides、绑定的 EXIF 和量出的文字框解析出来（7.3），只在内存里缓存。
// 解析出的屏幕、格子这类裁切框由插槽引用的存储节点填充：框来自解析，框里的图片来自 artboard.children。
// 分离（detach）一个元素（U2）：把它此刻解析出来的样子复制成用户自己的节点，键加进 detached（不进 hidden），这一项的覆盖清掉。
//   留白里的字和 logo 放在画板上、紧跟实例之后（钉边按当时的位置，pinsAt）；照片上的字挂到照片下，是第一个附着节点。
//   蒙层（会盖住剩下的字和 logo）、照片上的 logo（排版只给画板上的 logo 找图）、还没排出来的元素不能分离（detachableOf）。
// 分离整个边框（detachFrame，U3）：画出来的元素都成为用户自己的节点（删掉的、分离过的、没有字的除外），蒙层和照片上的 logo 也在内，实例删掉。
//   留白里的占实例原来的位置，钉边照旧，两个以上放进一个以模板命名的普通组；照片上的按模板里的先后放在照片 children 的开头，也就是用户自己附着的下面。
//   主图照旧贴合，size.target 改回主图；画板的留白、底色和照片样式不动。实例藏着、锁着时每一个都藏着、锁着。带相机的不能分离（whyFrameStays）。
// 拼图实例不能分离（拼图只排版、图层锁定，13.3 第 10 项）。

Component = {                  // 文档里的模板快照：重新打开、再次编辑、Agent 渲染都不依赖应用当前的模板表
  id, version, name,
  origin: "builtin" | "user",
  format: "frame-builtin@1" | "frame-user@1" | "collage@1",   // 决定用哪个解析器（7.2）；collage@1 从 U5 起
  def: object,                 // 模板本身，冻结的 JSON 副本：内置的按 id 从 FRAME_TEMPLATES 取那一项（带元素键；不取 withMockupFor
                               // 之类为某张照片改过的副本，那种会少元素），用户的是 v1 模板文件的内容，
                               // 拼图是版式的格子（每格加 key）
}
```

- 套用模板：画板拿到模板给的默认值（`pad`、`aspect`、`fill`、主图的 `style`），加一个实例节点（7.3），id 固定是 `"frame"`，排在主图之后、用户自己的画板节点之前（`frameCommands.applyTemplate`，D4c）。默认值写进画板之后就是画板自己的值，用户改留白不算覆盖。模板没说比例、主图样式时留用户自己的；上一个模板给的不算用户的（`keptUnder`），所以下一张照片、下一个模板都不沿用上一个模板的默认值（N14，原来的 `presetCanvasRef` 删了）。模板的纯色底照原样整份存（面板在纯色里留着的渐变、虚化也在）。已有 id 叫 `"frame"` 或以 `frame/` 开头的节点时拒绝套用（`addPlaced` 同样拒绝这种 id）。
- 留白换单位：内置模板的 `canvas.pad` 以 `layoutRef` 为单位（4.7），写进画板时乘 `layoutRef / R` 换成 R：不带机模时就是 × 1.5，带机模时 `layoutRef` 取 1.5 × 短边与相机图 `layoutRef` 的较大值。单位由 `frameCommands.unitOf` 算（`render/frameRender.js` 的 `templateLayoutUnit`；D4c 删掉的 `state/presetLayers.js` 的 `builtinCanvas` 原来也这样算）。用户模板 v1 的 pad 本来就是短边单位，也就是 R，不换。带相机的内置模板，凡是改几何（裁剪、转向、拉直）的那一步里留白都按 `unitOf(新) / unitOf(旧)` 换（`withCameraPad(out, doc, { head, exif })`，7.4），换相机时 `setMockup` 同样换；两处都按画出来的那台相机算（应用里已经没有的、存下来的相机按照片自己的算）。
- 插槽的引用：一个图片图层最多被一个插槽引用，数据里它仍在 `artboard.children`。U1 的图层面板不把被引用的照片挂在实例行下面：照片是画板最底一行，实例是它上面的兄弟（8.2）；拼图在自己的界面里，没有图层面板（8.8）。交换拼图的两格就是交换 `slots.cells` 里的两个引用。
- 元素键：`def.elements[i].key`，稳定的字符串，内置模板的元素都有（D1a）；模板 scrim 的键是 `"scrim"`；用户模板 v1 的 `layers[i]` 没有键，按存下来的下标生成 `"l<i>"`（用户模板不会自己升版本，下标稳定）。内置模板的排版按 `id@version` 冻结在 `fixtures/frameTemplates.json` 里，单测逐项比，改排版就要升 `version`。
- 覆盖：只记用户改过的字段。自动配色（`frameColors.withColors`，7.3）给的颜色不写进文档；用户改过颜色才记 `fillColor`，`autoColor` 随之为 false。布局给的东西（配的颜色、相机 logo 是哪一张、绑定解析出的字）一律不写：`doc/fieldCommands.js` 只写和看见的不一样的字段。模板升版本后不认识的元素键照样留着，不生效（像 Sketch）。
  - 尺寸和位置一律用画板单位（R/1920、`place` 钉边），照片上的元素也是：先合并覆盖，再挂到插槽的图片上。
  - `text` 去掉绑定；`bind` 重新解析；一项覆盖里 `text` 和 `bind` 只有一个（改字写 `text`、清掉 `bind`，D4a）。`source`、`tint` 只用于 logo，是用户的选择（按新的源重新找图，模板在这台相机上没有 logo 的位置也能这样填上）；贴纸是哪张图由模板定，不能覆盖。改过的字算进它那一组的上下排列。用户把一行字删空，覆盖是 `{ text: "" }`，那一行照样占着它在组里的位置，接着打的字还是这一行（D4a）；模板或绑定自己没有字的行照旧没有。
  - `place` 可以只有一轴（D4a）：没写的那一轴跟模板走。`validateDoc` 放行单轴，空的 `place` 不放行。
  - 一项或一个字段为 null 等于没写；`id`、`type`、`element` 和不认识的元素键不生效，图片的 `natural`、`geometry` 不能覆盖，`place` 对 `wash` 不生效。
  - `hidden` 在解析之后才去掉，所以藏一行不会让同组的其他行重新居中。
- 拖动、缩放、旋转一个模板元素：记成位置覆盖（钉边），元素仍跟着模板走内容和样式、保留绑定（相机名、logo），另给显式的「分离」（13.3 第 5 项）；这和上一版拍板第 17 项「变成普通边框图层」的可见行为差别只在「以后换模板版本时它还跟不跟」。D4 落地的写法：只沿一轴拖只写那一轴；改大小、转角度只更新钉在边上的那一轴的距离，钉在中线的不写，所以改过大小的元素下次重排仍在横条里；模板放在照片上的元素没有自己的钉边，拖哪一轴就给哪一轴写上画板的钉边（U3 起；之前一动就两轴都写）。缩放、旋转绕中心，钉的仍是原来那条边（距离跟着改）；改字、换字体、改字距从钉的边长出去。单个元素的显式分离 U2 做了，整个边框的分离 U3 做了（下一条）。
- 恢复和分离（U2，`doc/frameCommands.js`）：
  - 「恢复」一个元素（`restoreElement`）清掉它的覆盖，只留眼睛和锁（`visible`、`locked`），删掉的放回来，一步。
  - 「恢复模板原样」（`restoreAll`）清掉所有覆盖里除眼睛和锁以外的字段，`hidden` 清空（删掉的全放回），`detached` 不动（分离出去的不回来），一步。删掉的字和 logo 也能在边框面板的「信息」里逐个放回（`deletedElementsOf`，8.6）。
  - 「分离」（`detachElement(doc, key, { env, seen, id, blobs })`）按没配色的排版造节点，`autoColor` 取解析出的那一项的，再和 `seen`（此刻看见的、配好色的排版）对一遍（`frameColors.keepColors`，U3）：留给应用配色会变样的，把看见的颜色写进节点、`autoColor` 记 false；不会变的照旧由应用配，换了底色还跟着变。实例藏着时分离出来的也藏着（U3 起，之前会露出来）。我的 logo 和照片上的 logo 分离时从 `blobs` 带上 `pixels`，否则画不出来。新节点的 id 是 `detached-<key>`，被占了就 `-2`、`-3`（`state/useInstanceEdits.js` 的 `detachedIdOf`），分离后选中它。
  - 「分离边框」（`detachFrame`，U3；`state/useInstanceEdits.js` 的 `detachAll`）：上面代码块里写的那样，一步，分离后选中组（只有一件时选中它），颜色同样经 `keepColors`。要的 logo、字体先等齐（`useLayoutEnv.prepare`，问的是分离之后那份文档要什么）再做。
  - 再套同一个模板（同一个组件）时 `detached` 带着，分离出的不会再变出一份；换成别的模板是新的一份，`detached` 清空，新模板里同名的元素照样出现在分离出的那份旁边。
  - 校验：`detached` 只查边框实例，三个新代码 `detached-key`（不是字符串列表）、`detached-duplicate`、`detached-hidden`（同一个键又在 `hidden` 里）；`hidden` 的校验不变。
  - 「改过」（`doc/overrides.js` 的 `isChanged`、`changesOf`）：覆盖里有 `visible`、`locked` 以外的字段；分离出去的不算，删掉的不算改过、单算删掉。改回原样不灭，「恢复」才灭，和「已编辑」一致。
- 模板放在照片上的元素（overlay 一类的 scrim、图内文字）在解析时挂到插槽里的图片上，画在用户附着节点之下（7.3）。它们不被深度遮挡（D4c 起边框里的 logo 和贴纸也不再被遮挡，8.7）。画出来的次序：照片上的元素 < 照片的附着节点 < 画板上的（实例和用户自己的节点，按 `artboard.children` 的次序）。U1 起实例和用户自己的画板节点之间能换次序，都在主图之上（`layerCommands.orderSiblings`、`stepSiblings`）；元素之间仍不能换；盖在照片上的模板元素永远在附着节点下面，相机永远最底，重排实例动不到它们（13.3 第 9 项，R2 再看）。

### 3.10 不变量（`validateDoc`）

- 收任何 JSON 值（Agent 会直接喂文档），从不抛错，返回 `{ path, code }` 列表；`{ forWrite }` 另外拒绝这个应用画不了的东西（代码就是 3.11 的原因；不含最后两种按平台能力的原因，那两种只有 `normalizeDoc` 拿到 `capabilities` 才查；版本不对的代码是 `version`）和非有限的数。某一部分的类型不对就原样留着并报错，不当成空的。只原样传下去的字段不查。
- 正好 1 个画板，有 `size.mode`；节点和源的 `id` 是非空字符串、不是 `Object.prototype` 上的名字，节点 `id` 在整份文档里唯一，不能以 `<某个实例的 id>/` 开头（那是解析出来的节点用的）；`adjustments`、`masks` 的 `id` 在各自的图片图层里唯一，每项有整数 `v ≥ 1`。嵌套最多 100 层。
- `schema`、`version` 就是这两个值；`source.kind: "source"` 的 `sid` 在 `sources` 里，每个源的 `s1Aspect` 为正；图片的 `geometry` 要齐（`orient.q` 是 0 到 3，`flop` 是布尔，`angle` 和裁剪的四个数是数）。
- 照片的 `sourceVersions`（U4，`checkSourceVersions`）：照片和那一项都是 `kind: "source"` 时才查，那一项的 `sid` 要在 `sources` 里（代码 `source`），不能是 `s1`、不能重复（`source-version`），`via` 是字符串（`via`）。
- 排版要算的数都在 ±1e9 以内；比例、裁剪、`{ w, h }` 一类的宽高、clip 组和导出的尺寸至少 1e-9。`export.scale` 的 `px`、`k` 为正；给了的 `rotation`、`tracking`、`lineHeight`、尺寸字段是数；图片的 `width`、`height`、`scale` ≥ 0（0 合法，窄于 1e-9 R 的画板图片当作一个点）。
- 要变成字、或者拿去查表的值是字符串或不写：节点、覆盖、用户模板图层的 `text`、`fontFamily`、`fontWeight`（字重也可以是数），绑定的 `content`、`from`、`resolved`、`exif.sep`，内置元素的 `content`、`sep`、`color`、`style.font`、`style.weight`，logo 的 `source.bind`、`source.key`、`logoRef` 的 id 和颜色、`tint.color`，`stickerPath`。
- 图片的 `style`（和模板 `def.canvas.photo`）是对象或 null；`radius`、`shadow` 是数，`innerBorderWidth` 是 ≥ 0 的数，`innerBorderWidths` 是对象、四条边各是 ≥ 0 的数，`innerBorderColor` 是字符串，`innerBorderSides` 是列表、每项是四条边之一且不重复（代码 `side`）；都可以不写。
- 节点的 `name` 是字符串或不写（`not-a-string`），`visible`、`locked` 是布尔或不写（`not-a-boolean`）；有 `driver` 时它是 `artboard.children` 的第一个（`driver-order`：照片在画板最底。R2 本来要随旧保存路径删掉它，U3 放开换父节点以后仍留着，面板也不让拖到照片下面）。这三条 U1 加。
- 贴合画板：`driver` 存在，是 `artboard.children` 里的图片图层（可以同时被 `slots.photo` 引用，比如机模屏幕），`fit: "crop"`，`rotation` 为 0；`target` 是主图或一个插槽引用主图的实例；留白可以是负的，但上加下、左加右都要大于 -1，留下至少 1e-9 R 的照片。固定画板：`aspect` 为正。
- 附着节点：有 Anchor（蒙层 `shape: "wash"` 除外），锚点的两个数只要是数，可以落在 [0, 1] 之外（D4a：半压在照片边上的文字仍是照片的，13.3 第 8、26 项；原来的范围检查和这两项打架）；没有 children 字段（`attached-children`），不能是实例或裁切组（`attached-type`）；普通组可以附着，自己不带 `occlusion`、锚点不查，里面的照这一条查（U3）；`occlusion` 指向父图片 `masks` 里存在的一项，指向深度蒙版时有 `z ∈ [0, 1]`。调整的 `mask` 同理，指向同一图层的蒙版。没有被引用的蒙版可以存在，不进缓存键。
- 形状（蒙层除外）的 `cornerRadius`、`strokeWidth` ≥ 0，`inner` 在 0 到 1，`sides`、`points` 是 3 到 60 的整数（代码 `shape-corners`）；都可以不写。
- 画板、组里的文字、形状（蒙层除外）、clip 组和图片（贴合画板的主图、被插槽引用的图片除外）必须有合法的 Place；主图、被插槽引用的图片、`wash`、普通组和实例不要 Place，写了也不查、排版不读。都没有 `occlusion`；clip 组有 `width`、`height`；文字、形状、实例没有 `children`；普通组的 `opacity` 在 0 到 100（U3，照片上的组也查）。
- `Instance.component` 在 `components` 里；`overrides`、`hidden`、`detached` 里不认识的键保留、不报错（`detached` 的三个代码见 3.9，U2）；每项覆盖是对象（null 等于没写，`slots.photo`、`slots.cells` 同样），里面的数照节点的规则查；覆盖的 `place` 可以只有一轴，但至少要有一轴，每个给了的轴照节点的规则查（`isSoundPart`，D4a）。
- 认识的 `format` 的组件有 `def` 对象，它的 `elements`、`layers`、`cells`（按 format）不写或者是对象的列表。`frame-builtin@1` 的每个元素有非空的 `key`，在模板里唯一，模板有 `canvas.scrim` 时不能叫 `"scrim"`；元素的锚（`inset`、`dx`、`dy`、数值的 `v`）、样式的字号、旋转、字距，用户模板图层的尺寸和钉边，`wash` 的色标也查。
- 插槽：`slots.photo`、`slots.cells` 的值是 `artboard.children` 里存在的图片图层，一个图片图层最多被一个插槽引用；被 `cells` 引用的是 `fit: "fill"`；没有 Place 的图片图层要么是贴合画板的主图，要么被插槽引用。
- 固定画板（本版只有拼图）：子节点只有一个拼图实例和被它 `slots.cells` 引用的图片图层；这些图片的 `adjustments`、`masks`、`children` 为空，`geometry` 只有 `crop` 和它的约束 `aspect`、`customAspect` 可以不是默认值（13.3 第 10 项）。照片只认 `slots.cells`。
- `type: "adjustment"` 只登记，写入路径拒绝（3.6 末尾）。
- 没有例外，也没有放宽的选项：见到 R3 之前那种切片（`slices.legacy`、`basis`）报 `slices-legacy`。
- `blend` 必须有，是 `"normal"`。
- 切片（3.3）：`slices` 可以是 null；比例是 `SLICE_ASPECT_KEYS` 之一或 `"custom"`，`custom` 是 null 或两边各在 1 到 100 之间的数（`slices-aspect`）；`count` 是 null 或 2 到 10 的整数（`slices-count`）；`auto` 时 `region` 为 null，不自动时 `region` 在 [0, 1]² 里（留 1e-9）、宽高为正（`slices-region`）；带 `legacy` 或 `basis` 报 `slices-legacy`。
- `geometry.overflow` 是布尔；为 false 时 `cropFits` 成立（S2 的形状由源的 `s1Aspect` 与 `orient` 推出，在任意等比尺度下判断；文档里没有形状的图片只按任何形状都成立的条件判断）。
- 文档里没有屏幕像素、预览像素或任何来自视口的值；同一份文档在 2200 px 预览、45 MP 原图、同取景的另一份 RAW 渲染件上排版完全相同。

### 3.11 版本与只读

- `schema: "afterframe.edit"`、`version: 2`；每项调整和蒙版带 `v`，每个图片图层带 `process`。`migrateDoc` 只接受 v2 和更新的整数版本（更新的交给只读规则；v1 从没写进过文件），别的、包括不是整数的 `version`，抛 RangeError，`schema` 不对抛 TypeError。`normalizeDoc` 里 `version`、`v`、`process` 不是数都按更新的版本算，`version` 没写或为 null 补成 2。RC1 起文档存进图库，格式就此冻结：改字段要升 `version`，并在 `migrateDoc` 里加一步，让以前存下来的照样能打开。
- 出现下面任何一种情况，整份文档只读打开，永不覆盖写回，只能「编辑这个文件」（9.3）：
  - `version` 高于当前应用；
  - 有不认识的节点类型、组和形状的种类、`SourceRef.kind`（覆盖里的 `source` 也算）、来源版本的 `via`（U4）、模板 `format`、绑定的 token（组件快照和覆盖里的 `bind` 也查；绑定的 `exif` 不是对象、`fields` 不是列表，没有 `exif` 的绑定 `content` 不是字符串（没写也算；内置模板的元素没写 `content` 不算），同样算不认识的 token）；
  - 有登记了的调整层（`type: "adjustment"`，原因 `adjustment-layer`）；
  - 有没见过的取值（原因 `unsupported`）：底色、尺寸、导出倍率、切片的种类，派生底色的 `mode`，`encode.format`，`blend`、`fit`、`place.of`，`matte` 的种类，多于一个画板；嵌套过深（`too-deep`）；
  - 有不认识或没实现的调整、蒙版 kind，或某项的 `v`、某个图层的 `process` 高于当前应用；`geometry.warp` 是当前应用不支持的；
  - 有这台机器上没有任何执行器支持的调整（`ADJUSTMENT_KINDS` 的 `capability`，例如没有 LUT 的版本）；
  - 有被引用的派生蒙版在这台机器上算不出来（macOS 12 版没有深度，已核对 `electron/capabilities.test.js`、`mac-builds.cjs`；Windows 从 2026-12-31 起有，换台电脑打开时在那台上重新算）。
- `normalizeDoc` 原样保留不认识的字段和项，返回 `{ doc, readOnly: null | { reason, at } }`；传进来的 `capabilities` 决定后两种。
- 从图库读出来的 recipe 走 `shared/editRecipe.mjs` 的 `readRecipe`，它在上面这些之外还查信封和这个版本画不出来的文档：信封的 `v` 更新、`sources` 不正好是 `s1` 加照片 `sourceVersions` 列出的那些、哪一条的字段不对（U4；之前不止 `s1` 就不收）、没有那张叫 `photo` 的照片或画板不贴合它、边框实例不是一个叫 `frame` 的、有裁切组、画板上或组里有蒙层、组里有实例、`rendition` 不认识。普通组两侧都收（U3，`isLayerIn`）。给用户的只有三种说法（`readOnlyKind`）：`unreadable` 读不懂，`unsupported` 这台电脑画不了（没有执行器、算不出深度），其余都是 `newer`，更新的 AfterFrame 存的。
- 只读的文档只要 `normalizeDoc` 补全过、`validateDoc` 没有意见，就照样排版，认识多少排多少：不认识的 `size.mode` 按没有留白、没有比例的贴合排（没有主图时按 1:1 的固定画板），不认识的节点类型没有框，不认识的模板格式没有节点，不认识的 EXIF 字段没有字。`version` 更新的文档不补全、原样返回，排版不保证。
- 写入路径（编辑器、MCP `edit_asset` 的 `recipe` 参数）拒绝登记了但没实现的 kind。
- 没有采用 Sketch 的 `compatibilityVersion`（`minReader`）：加新 kind 只升那一项的 `v`，已经够用；以后真有「旧版能画、只是丢掉新字段」的改动再加。

### 3.12 示例：带边框模板和深度组的一张照片

照片 IMG_42 转了 90°、拉直 −2.5°、裁剪、套了 Kodak 2383；照片上一行字被深度遮挡、一张贴纸在前；套了「信息条 · 机型」，改了机型那行字、删了镜头那行；底部留白里还有用户自己加的签名。

```json
{
  "schema": "afterframe.edit", "version": 2,
  "sources": {
    "s1": { "assetId": "a1", "path": "/Photos/IMG_42.JPG", "rendition": "original",
            "fingerprint": { "size": 8123456, "mtimeMs": 1764547200000 },
            "s1Aspect": 0.6667, "orientation": 6 }
  },
  "components": {
    "builtin:bar-id@1": {
      "id": "bar-id", "version": 1, "name": "信息条 · 机型", "origin": "builtin", "format": "frame-builtin@1",
      "def": {
        "id": "bar-id", "version": 1, "name": "信息条 · 机型",
        "family": "bar",
        "canvas": { "pad": { "bottom": 0.122 }, "bg": { "type": "solid", "color": "#ffffff" } },
        "elements": [
          { "key": "model", "type": "text", "content": "{camera_model}", "group": "info",
            "anchor": { "region": "bottom", "h": "left", "v": "center", "inset": 0.05 },
            "style": { "font": "grotesk", "weight": 400, "size": 0.024, "color": "#1a1a1a" } },
          { "key": "lens", "type": "text", "content": "{lens_model}", "group": "info",
            "anchor": { "region": "bottom", "h": "left", "v": "center", "inset": 0.05 },
            "style": { "font": "grotesk", "weight": 400, "size": 0.0165, "color": "#9a9a9a" } },
          { "key": "logo", "type": "logo", "variant": "symbol",
            "anchor": { "region": "bottom", "h": "right", "v": "center", "inset": 0.05 },
            "style": { "size": 0.062 } }
        ]
      }
    }
  },
  "artboards": [{
    "id": "ab1", "name": "IMG_42", "driver": "photo",
    "size": { "mode": "hug", "target": "photo",
              "pad": { "top": 0, "right": 0, "bottom": 0.183, "left": 0 }, "aspect": null },
    "fill": { "kind": "solid", "color": "#ffffff" },
    "export": { "scale": { "mode": "native" } },
    "slices": null,
    "children": [
      { "id": "photo", "type": "image", "name": null, "visible": true, "locked": false,
        "opacity": 100, "blend": "normal", "rotation": 0,
        "source": { "kind": "source", "sid": "s1" }, "sourceVersions": [], "fit": "crop",
        "geometry": { "orient": { "q": 1, "flop": false }, "angle": -2.5,
                      "crop": { "cx": 0.52, "cy": 0.48, "w": 0.8, "h": 0.6 },
                      "aspect": "free", "customAspect": null, "overflow": false, "warp": null },
        "process": 1,
        "adjustments": [
          { "id": "lut", "kind": "lut", "v": 1, "enabled": true, "mask": null, "strength": 0.7,
            "lut": { "id": "k2383", "name": "Kodak 2383", "hash": null, "input": "display" } } ],
        "masks": [
          { "id": "depth", "kind": "depth", "v": 1, "feather": 0.08,
            "model": { "key": "bundled:DepthAnythingV2SmallF16.mlpackage:1", "name": "DepthAnythingV2SmallF16" } } ],
        "style": null,
        "children": [
          { "id": "t1", "type": "text", "name": null, "visible": true, "locked": false,
            "opacity": 100, "blend": "normal", "rotation": 0,
            "anchor": { "u": 0.31, "v": 0.62 },
            "occlusion": { "mask": "depth", "invert": false, "z": 0.4 },
            "text": "TOKYO", "bind": null, "autoColor": false,
            "fontFamily": "Inter", "fontWeight": 800, "fillColor": "#ffffff",
            "fontSize": 220, "strokeWidth": 0, "shadowX": 0, "shadowY": 0, "shadowBlur": 0, "glowBlur": 0 },
          { "id": "k1", "type": "image", "name": "猫", "visible": true, "locked": false,
            "opacity": 100, "blend": "normal", "rotation": -8,
            "anchor": { "u": 0.72, "v": 0.81 }, "occlusion": null,
            "source": { "kind": "library", "id": "3f9c0e…" }, "sourceVersions": [], "fit": "crop",
            "geometry": { "orient": { "q": 0, "flop": false }, "angle": 0,
                          "crop": { "cx": 0.5, "cy": 0.5, "w": 1, "h": 1 },
                          "aspect": "free", "customAspect": null, "overflow": false, "warp": null },
            "process": 1, "adjustments": [], "masks": [], "style": null,
            "scale": 0.18, "shadowX": 0, "shadowY": 6, "shadowBlur": 18, "glowBlur": 0 }
        ] },
      { "id": "frame", "type": "instance", "name": null, "visible": true, "locked": false,
        "opacity": 100, "blend": "normal",
        "component": "builtin:bar-id@1", "slots": { "photo": "photo" }, "params": {},
        "overrides": { "model": { "text": "X100VI · Tokyo" } }, "hidden": ["lens"] },
      { "id": "sig", "type": "text", "name": null, "visible": true, "locked": false,
        "opacity": 100, "blend": "normal", "rotation": 0,
        "place": { "h": { "edge": "center", "d": 0 }, "v": { "edge": "bottom", "d": 0.035 }, "of": "parent" },
        "text": "© 作者", "bind": null, "autoColor": true,
        "fontFamily": "Plus Jakarta Sans", "fontWeight": 400, "fillColor": "#1a1a1a",
        "fontSize": 40, "strokeWidth": 0, "shadowX": 0, "shadowY": 0, "shadowBlur": 0, "glowBlur": 0 }
    ]
  }],
  "encode": { "format": null, "quality": 92 }
}
```

说明：`"3f9c0e…"` 是省略写法；JSON 里 Place 存在 `place` 字段下、Anchor 存在 `anchor` 和 `occlusion` 字段下。签名的 `fontSize: 40` 是 R/1920 单位；`TOKYO` 的 `fontSize: 220` 是照片 W1/1920 单位。模板快照里的 `size` 和 `pad` 是模板自己的单位（7.2）：快照里的 `pad.bottom: 0.122` 以 `layoutRef = 1.5 × 短边` 为单位，写进画板后是 0.122 × 1.5 = 0.183 R（3.9）。这份文档在图层面板里是：

```
画板 IMG_42（贴合照片，底部留白）
├ 签名「© 作者」
├ 边框 · 信息条 · 机型（实例；机型那行改过，镜头那行删了）
│  ├ 机型（「X100VI · Tokyo」，用户改过的字，不再绑定）
│  └ logo（绑定照片的相机）
└ 照片（LUT Kodak 2383 · 深度）
   ├ 猫（贴纸，在前）
   └ TOKYO（深度 40%）
```

示例二：2×2 拼图（U5 起，拼图界面保存时写这份文档）。照片是画板里的四个图片图层，拼图版式的实例按格子引用它们；拼图只排版、图层锁定（13.3 第 10 项），所以每格只有取景（`crop`）。省略写法：`…` 处的字段同上一个示例，`sources` 里每项的字段同上。

```json
{
  "schema": "afterframe.edit", "version": 2,
  "sources": { "s1": { "…": "…" }, "s2": { "…": "…" }, "s3": { "…": "…" }, "s4": { "…": "…" } },
  "components": {
    "builtin:collage-4-grid@1": {
      "id": "4-grid", "version": 1, "name": "2×2", "origin": "builtin", "format": "collage@1",
      "def": { "cells": [
        { "key": "c0", "x": 0,   "y": 0,   "w": 0.5, "h": 0.5 }, { "key": "c1", "x": 0.5, "y": 0,   "w": 0.5, "h": 0.5 },
        { "key": "c2", "x": 0,   "y": 0.5, "w": 0.5, "h": 0.5 }, { "key": "c3", "x": 0.5, "y": 0.5, "w": 0.5, "h": 0.5 } ] }
    }
  },
  "artboards": [{
    "id": "ab1", "name": "拼图", "driver": null,
    "size": { "mode": "fixed", "aspect": { "w": 4, "h": 5 } },
    "fill": { "kind": "solid", "color": "#000000" },
    "export": { "scale": { "mode": "width", "px": 4096 } },
    "slices": null,
    "children": [
      { "id": "p1", "type": "image", "source": { "kind": "source", "sid": "s1" }, "fit": "fill",
        "geometry": { "orient": { "q": 0, "flop": false }, "angle": 0,
                      "crop": { "cx": 0.5, "cy": 0.48, "w": 0.48, "h": 0.9 },
                      "aspect": "custom", "customAspect": { "w": 4, "h": 5 }, "overflow": false, "warp": null },
        "adjustments": [], "masks": [], "children": [], "…": "…" },
      { "id": "p2", "type": "image", "source": { "kind": "source", "sid": "s2" }, "fit": "fill", "children": [], "…": "…" },
      { "id": "p3", "type": "image", "source": { "kind": "source", "sid": "s3" }, "fit": "fill", "children": [], "…": "…" },
      { "id": "p4", "type": "image", "source": { "kind": "source", "sid": "s4" }, "fit": "fill", "children": [], "…": "…" },
      { "id": "grid", "type": "instance", "name": null, "visible": true, "locked": false, "opacity": 100, "blend": "normal",
        "component": "builtin:collage-4-grid@1",
        "slots": { "cells": { "c0": "p1", "c1": "p2", "c2": "p3", "c3": "p4" } },
        "params": { "collage": { "gap": 0.01, "padding": 0.02, "radius": 0, "edgeBlend": 0 } },
        "overrides": {}, "hidden": [] }
    ]
  }],
  "encode": { "format": null, "quality": 92 }
}
```

说明：四张照片都是 3:2 横幅（`crop` 的 0.48 × 0.9 在 3:2 上是 4:5），单测用的就是这份（`shared/fixtures/edit-document.json`）。格子的框由实例解析（`def.cells` 加 `params.collage`），每格的照片 `fit: "fill"`、`crop` 的比例锁在格子比例上；照片在 `children` 里的先后不决定绘制顺序，四格在实例的位置上按版式顺序画。今天的拼图版式没有格子键，转换时按下标生成 `"c<i>"`（版式是静态表，下标稳定）。拼图在自己的界面里做，没有图层面板；下面只是这份数据的结构：

```
画板 拼图（4:5，宽 4096）
└ 拼图 · 2×2（实例）
   ├ 格子 1 → 照片 1
   ├ 格子 2 → 照片 2
   ├ 格子 3 → 照片 3
   └ 格子 4 → 照片 4
```

### 3.13 工具怎么读写文档

编辑器的真相是文档。面板、工具、画布上打的字、保存、拆图和画法读的都是文档自己的节点，写的都是「从一份文档到下一份文档」的命令。没有第二份状态，也没有图层数组（R6 去掉的，第 11 节）。编辑从来没有以重构前的形状写进过文件，所以产品里没有从那种形状来的迁移；`doc/testing/v1Edit.js` 的 `docFromLegacy` 只是测试夹具的一种写法。

**读**
- 看见的节点（`doc/seenNodes.js`）：`seenNode(doc, id, layout)` 给一个，`seenLeaves(doc, layout)` 按画的次序给出全部看得见的（模板在照片上的元素、附着节点、画板上的，组里的各自给出），`seenOf(node, layout)` 是手里已有节点的那一份。节点存的东西原样给，另外带上布局给的：绑定解析出的字、此刻是哪张相机 logo、配的颜色（`GIVEN_COLOURS`）、画它用的图 `src`。模板元素的 id 是 `frame/<键>`，按实例排出来的样子给，藏着的也给得出。
  - 说的一样就是同一个对象：同一份排版里总是；换了一份排版，它说的和上次一样，还是上次那个对象。画法和面板都按对象认，没变的不重画。
  - 位置和尺寸是节点自己的单位（3.6），照片的几何变了附着节点原样不动，它们在 S1n；画板上的按钉边重排，看见的跟着变（F9）。
- 面板上显示的数（`shownNode(doc, id, ctx)`）：尺寸换成输出宽度的 1/1920，图片自己的大小是 `width`（输出宽度的几分之几），另带 `side`。换算只在 `doc/nodeSizes.js`（`sizeWays`）：附着的和画板上的各一对 `shown`、`stored`，因子按固定的次序一个一个乘，合起来乘或换个次序，最后一位会不同。照片独自、整幅、没转过时两个数就是一个（`isSame`），节点没写的尺寸照旧不写。
- 藏着的图层照样能在面板上看、能改。藏着的相机模板，它的字按模板显示着的排版读（`layoutShowing`）：相机藏着时画板不绕着机身，边上的字在别处。
- 照片和画板的设置直接读节点和画板；LUT 用 `canvasCommands.lutOf(adjustments)`（同一个 `adjustments` 给同一个对象）。拆图读 `board.slices`（`doc/slices.js`，3.3）。
- 排版留着最近 8 份（`doc/boardLayout.js` 的 `KEPT`），按它依赖的每一部分认：env 的 `version`、`exif`、`profile`、`label`、`renditions`，文档的源、组件，画板的 `size`、`fill`、`export`，主图的源、几何、样式和显隐，画板上别的节点。附着的节点不在里面，拖它不重排。形状不同的图各有一套（`editHistory` 的 `layoutsOf`，U4），撤销跨过换图，看见的还是那一步的。

**写**

一个命令是 `(doc, { head }) => 下一份文档`，`head` 是历史当前那一步的文档。规矩都一样：
- 值没变就返回同一份文档，按值说的比，不按是不是同一个对象比。
- 改回 `head` 的值，用的就是 `head` 的那个对象（节点、覆盖、几何、边距……），所以改过去再改回来不是一步。照片转过、相机藏起来以后也是：比的是 `head` 的那一份放在现在这份文档里看见的样子。
- 只写和看见的不一样的字段。布局给的东西（配的颜色、哪张 logo、绑定的字）从不写。

照片和画板的设置在 `doc/canvasCommands.js`：
- `setCrop`：工具算好的整份几何，`overflow` 不归工具说。智能体给的、超出照片的裁剪，只要还是那个框、那个角度就照留；拖动时给 `from`（开始那一刻的文档），边距、比例、底色、样式和 LUT 也回到那一份的，不管中间撤销成了什么。
- `setLut`：LUT 是 `adjustments` 里那一项，`hash` 在保存写 recipe 时补，打开过的编辑带着自己的 `hash`，改强度时留着；只换了名字的 LUT 不写。
- `setMargins`、`setRatio`（`"4:5"` 和 `{ w, h }` 说的是同一个比例，留着存的那种写法）、`setFill`、`setPhotoStyle`；`setBackground` 换底色时连它带来的留白、圆角和阴影一起给（`broughtBy`，7.4），边框面板和 MCP 的 `apply_frame` 用同一条。
- 这些和换来源、转向写完以后，历史替它们做两件跟着照片形状走的事（`editHistory` 的 `follow`）：画板比例是照片自己的比例转过来的，跟着照片转（`artboardCommands.followTurn`，4.6）；带相机的模板换留白（`frameCommands.withCameraPad`，7.4）。用户自己给的留白不动；换渲染件带过去的（`carried`）也不动。

一个图层的字段在 `doc/fieldCommands.js`：
- `setFields(doc, id, fields, { ctx, head })` 收节点自己单位的数；`setLook` 收面板上显示的数（`patch` 可以是函数，给它此刻显示的节点和像素仓库）；`setWords` 是打的字。附着节点和用户放在画板上的节点改字段，模板元素写进实例的覆盖。
- 打的字从此是用户的，和绑定断开：节点的 `bind` 置 null，元素的覆盖写 `text`、清掉 `bind`。给自己的文字挑颜色，`autoColor` 变 false。
- 画板上的变大、转了，绕它的中心，钉边跟着写（`pinsAfter`）；只写变了的那一轴（3.9）。面板上给文字换字号是另一种：从它钉着的边长出去，和字变长时一样（`keepsPins`）。
- 换一张图时，前一张的 `tint`、`matte`、`generation`、`pixels` 都不留。手写字换颜色是重抠一遍墨迹（`pictures.inkFields`），墨迹形状变了就和原来一样宽、绕同一个中心。
- 找不到的（删了、模板换了、这台相机没有那个 logo）什么都不写。

新的图层在 `doc/newNodes.js`：`newText`、`newPicture`、`newWash` 给出内容和样子，`attachInMiddle` 放到裁剪留下的那块照片中间，`placeNew` 放到画板上（文字从此按背后的颜色自动配色，`autoColor: true`），`attachNode` 给蒙层和自己有锚点的。节点在命令里面做：图的像素进历史的 blob 仓库，写之前可能先把攒着的那次编辑落成一步，仓库这时会丢掉没有哪份文档用到的像素，命令外面先做好的节点就没有图了。新 id 用 `freeId`，藏着的也算占着。

别的：
- 深度：有图层在主体后面，或者羽化不是默认的 0.08，照片上就有深度蒙版，否则没有（`doc/commands.js` 的 `patchFeather`），所以改过去再改回来还是原来那份文档；别的蒙版和已有的 `model` 不动。`setOcclusion` 写一个图层在主体前面还是后面多深。
- 蒙层（`wash`）铺满照片内容，没有位置，也不转。
- 套模板、清除、换相机是 `doc/frameCommands.js` 的 `applyTemplate`、`removeFrame`、`setMockup`（7.4）；转向和镜像用 `setGeometry` 记一步（`recordGeometry`，8.13）；图层面板的命令在 `doc/layerCommands.js`（8.2）。
- 切片：打开照片时 `setPhoto` 见到 `slices` 键就写进空白文档和当前那份，第一步和基准文档照搬，所以一打开「已编辑」不亮。换渲染件也调 `setPhoto`，不带这个键（它只管 `s1`：照片画在重绘或新版本上时，那一张和画在它上面的步都不动，U4）：形状不变时切片不动，换成另一种形状时拖过的区域照它在新画板上读到的样子写回（`slicesAsRead`，3.3），不换回默认（N5）。`docEquals` 比切片是普通的相等，只有 `aspectKey` 不是 `custom` 时不比 `custom`。
- 换来源（U4）：历史的 `changeSource(make)` 记一步，`make` 是 `doc/photoSources.js` 或 `doc/flattened.js` 的命令。先把攒着的编辑落成一步，再换，上面两件跟着形状走的事照做；剪贴板里的图层按同一个换算带过去（`carryCopies`）；裁剪框在新图上不是同一个框时，裁剪工具的缩放回到 1，撤销时原来的缩放回来。拖到一半时来源被撤销换掉，这次拖动不再写，松手也不成步。
- 会话里知道的事也由历史记着：`knowSource(sid, …)` 记一张图的像素尺寸、哪一版文件、哪一份渲染件（保存时写进 recipe），`knownSources()` 给出全部，`sourceFiles()` 给出历史每一步用到的文件（保存时不许写到这些上面，9.7），`newSid()` 给下一个编号。

**手势**（U3，`state/useLayerGestures.js`、`doc/transformNodes.js`）：画布上的拖、缩放、转和方向键直接写节点，对齐也是（`state/useSelectionEdits.js`）。`startGesture` 记下开始那一刻的文档和排版，之后每一步 `transformed` 都从那里算、写在此刻的文档上，只写这个手势管的字段：拖过去再拖回来是原来的数，拖到一半撤销了别的、改了颜色都留着。拖动从不写大小。开始时先把攒着的那次编辑（面板改动等 350 ms 合成一步）落成一步。按住方向键多久都是一步，松开才算完（`editHistory.nudge`、`endNudge`）。

**换父节点**（13.3 第 8 项，D4e；U3 起由 `doc/transformNodes.js` 判）：选中的每一个（一个组算一个，组里的不单独判）挪动以后归照片还是归画板，只有挪动判，缩放和转不判。绑定照片数据的字、两种 logo 和含着它们的组拖动时不换（菜单、面板里拖行、编组才换，8.7）；蒙层和模板元素从不换。
- 量的是画出来的四边形（大写按画出来的样子，不含底色、描边、阴影），对着同一份排版的两个框用分离轴判断：照片框 `layout.photo.box`（不是机模的屏幕）和画板框 `{ x: 0, y: 0, ...layout.size }`。组按里面看得见的那些量，全藏着时按全部。
- 附着的归画板：和照片框没有一点相交，和画板框有相交（画出来的四边形和按打的字、不带大小写的四边形都要有，后者就是 `isOffBoard` 和保存量的那个），并且任何一边的留白大于 0。整个越过画板边的不归画板，仍是照片的（13.3 末尾，12-04）；一部分在留白里、一部分越过边的归画板。贴纸按画出来的形状算（R4 起，`boardLayers.quadOfNode` 收 `pictureSize`）：一般是它的图的形状（例如老的库条目，描边烘焙在图里），手写字是墨迹的（节点的 `pixels`），不是生成的那张图。
- 画板上的归照片（U3 起是任何自己的文字、贴纸、手写字和它们的组；之前只有拖出去过的）：整个在照片框里，而且按下时不是整个在里面，有没有留白都一样。这次打开期间从照片拖出去过的，按下时已经整个在里面也归照片（2a：留白变没了以后再拖一下）。深度用离开照片时的那个，没离开过的在主体前面。拖过画板边的仍归画板。同一次拖动按松手的位置定。
- 命令放的不被微移改回去：菜单「从照片分离」出来的按下时整个在照片上，挪一下仍归画板；「附着到照片」时一点都不在照片上的，挪一下仍归照片。
- 对齐照 U3 之前的判：照片上的整个对齐到留白里归画板，画板上的只有拖出去过的才回照片。
- 谁换过侧、怎么换的记在 `doc/crossings.js`（`createCrossings`）：拖出去的 `fromPhoto`（id 到深度）、命令拿下来的深度、命令放上去的。是会话里的，不进文档，由 `editHistory` 持有，换照片时在 `end()` 里清掉；`useEditDocument` 每个编辑器一条历史（放在 ref 里），StrictMode 的第二次渲染也是同一条。
- 次序：拖出去以后画在附着节点和模板元素之上、用户别的画板节点之下（半压在横条上时还在模板的字之下，换父那一刻和模板的字重叠就到它上面去）；同一次拖动拖回来，回到开始时它压着的那个之上；后来的拖动拖回来，排在照片上别的图层之上。几个一起过去的，照原来的次序一个压一个。
- 拖出照片的文字成为 `autoColor: false`（换底色时颜色留着，13.3 末尾 12-04 定的）。画板上挑过颜色的，拷贝出来的副本也留着自己的颜色。
- 拖进留白再拖回来不是一步：回来时用的是开始那一刻的节点。`TextCanvas` 里每个图层是一个按 id 键的包装元素，换父节点那一帧还是同一个元素。

MCP 的简写（`edit_asset` 的参数：位置是转过的照片的比例，字号是 `size × 1920`、以转过的照片全幅宽为基准，翻转按 S1 顺序）走 `doc/agentRecipe.js` 的 `docFromAgentRecipe`：
- 归照片还是归画板按中心判断（拖动按画出来的四边形）：中心在裁剪留下的内容里的附着在照片上，在留白里的成为画板节点，钉边用 `newNodes.placedAt` 求（e2e `28-mcp-render` 那条放在下留白里的说明文字照旧出现）。没有留白时，只是被裁剪切掉的仍附着，中心落在照片之外的成为画板节点（不然锚点在 [0, 1] 之外）。
- `scrim` 是照片附着节点的第 0 个 `wash`，在别的图层之下。没有留白时 `fill` 为 null，`bg` 不起作用；有留白没给 `bg` 的填白。
- 画板上的节点画在照片上的一切之上（R2 之前按传入的顺序画）；不是整数的 `quarter_turns` 报错（R2 之前照画成斜的）；裁剪超出转过的照片时（包括不给裁剪只给 `free_angle`）带 `geometry.overflow: true`，保持要的尺寸，走画布画，照片外 JPEG 是黑的、PNG 透明、有留白时是底色（R2 之前只改几何时主进程截短）；只给 `free_angle` 时输出与照片同尺寸、四角空着（拍板第 16 项；e2e 28 守着）。
- `edit_asset` 在渲染端经 `src/agent/editRecipe.js` 的 `recipeDocument`（用 `boardLayout.layOutBoard` 排版，同编辑器）建文档，`saveRecipe` 用 `saveDocument` 存（`register: "required"`、`metadataPath` 是资产自己的文件、`quality`）；e2e 159 把同一份配方经 `loadRecipe` 载进编辑器存，两个文件平均差 < 1。

## 4. 坐标与几何

### 4.1 空间

| 名称 | 定义 | 尺寸 | 谁用 |
|---|---|---|---|
| S0 | 文件里存的栅格，未应用 EXIF | W0×H0 | 只有主进程和原生工具（sharp、ImageIO） |
| S1 | 应用 EXIF 方向后的源（Chromium 解码 `<img>`、`createImageBitmap` 得到的就是它） | W1×H1 | 渲染端的**规范源空间**；归一化的 S1n 与渲染件分辨率无关。附着节点、派生栅格、参数蒙版都住在这里 |
| S2 | S1 经过这个图片图层的 D4（`geometry.orient`） | W2×H2，q 为奇数时宽高互换 | 裁剪框、贴纸选区（都用归一化的 S2n） |
| S3 | 这个图片图层的内容：裁剪框，图在框下绕框心转过 `angle` | W3 = w·W2，H3 = h·H2 | 第 6 槽的效果、附着节点的投影目标、图片组的渲染栅格 |
| A | 画板空间：原点在画板左上，单位 R（3.3） | AW×AH（R） | 画板上的节点、钉边、留白、切片（归一化的 An） |
| W | 裁剪工作区：某个图片图层的 S2 绕裁剪框心转 `angle`、不裁切 | S2 的旋转外接框 | 裁剪模式、抠出主体一页的屏幕交互 |
| FIELD | 派生栅格自己的像素，例如 scaleFill 的 518×392 深度图 | fw×fh | 自带 `placement` 矩阵到 S1 |
| SCREEN | `View(A)` 或 `View(W)`；View 是等比缩放加平移 | 屏幕 | 只在视图状态里，不进文档 |

S0 到 S3 每个图片图层各有一套（上一版只有照片一套）。导出像素 = A × `pxPerR`（3.3）。上一版的 F（成品照片）和 S4（边框阶段的画布）不再是空间：F 是图片组渲染结果的缓存（5.6），S4 换成 A。

### 4.2 D4 与组合顺序（同上一版）

- 元素表示 `{ q: 0|1|2|3, flop: boolean }`：「先在当前帧绕竖轴镜像（flop），再顺时针转 q×90°」。这就是 `shared/editGeometry.mjs` 注释里写明的正规形（PR1 从 `electron/ipc/saveFile.js` 搬来；sharp 在一条管线里总是先 flop 后 rotate；canvas 的 translate → rotate → scale → drawImage 也是先执行 scale 镜像）。
- 组合：`compose(after, before) = { q: (after.q + (after.flop ? -before.q : before.q)) mod 4, flop: after.flop XOR before.flop }`。
- 三段：EXIF `E = d4FromExif(tag)`（S0 → S1，表是 `editGeometry.mjs` 的 `EXIF_ORIENTATION`）；用户 `G = geometry.orient`（S1 → S2）；文件到 S2 `compose(G, E)`，只给 sharp 用。
- 今天的 `{ quarterTurns, flipX, flipY }` 表示「先在 S1 里翻 X、翻 Y，再转」：`d4FromLegacy = compose(R(q), compose(flipY ? FLIP_Y : I, flipX ? FLIP_X : I))`，`FLIP_X = { q: 0, flop: true }`，`FLIP_Y = { q: 2, flop: true }`，与 `buildRegionPipeline` 的组合顺序一致。
- 屏幕轴命令（`turnGeometry`、`mirrorGeometry`；拍板第 6 项：镜像同时取反拉直角，按钮是一次性动作）：顺时针转 `G' = compose({ q: 1, flop: false }, G)`；屏幕左右镜像 `G' = compose(FLIP_X, G)`；屏幕上下镜像 `G' = compose(FLIP_Y, G)`。
- 已核对：`canvasHelpers.buildTransformedCanvas` 整转用 `d4Matrix`（PR1），只有不是整转的（MCP 没校验的 `quarter_turns`）还是 `translate → rotate → scale(flipX, flipY)`；裁剪面板的四个按钮是上面的命令（D3a，`useCropTool.commitTurn`）：转过的照片上「水平翻转」也是左右翻，镜像取反拉直角，转向留着它（N1、N3）；D4c 起有边框的照片也一样，`cropGestures.centredTurnEdit` 删了（4.6）。

### 4.3 矩阵

全部是连续坐标、y 向下，存成 3×3 齐次矩阵，交给 canvas `setTransform` 时取前两行 `[a, b, c, d, e, f]`。

- `M(S1→S2) = T(W2/2, H2/2) · R(90°·q) · S(flop ? -1 : 1, 1) · T(-W1/2, -H1/2)`，与 `buildTransformedCanvas` 逐项相同。
- 裁剪框心 `c = (cx·W2, cy·H2)`：`M(S2→S3) = T(W3/2, H3/2) · R(angle) · T(-c)`，与 `cutRotatedCrop` 相同；`angle` 正值为顺时针，与 CSS `rotate` 同号。
- `M(S1→W) = T(c) · R(angle) · T(-c) · M(S1→S2)`。
- **新：放置矩阵 `M(S3→A)`**，这个图片图层的内容在画板上的位置。按图层所在的位置分五种：
  - 贴合画板的主图：`T(pl, pt) · S(1/R3)`。R3 = min(W3, H3)；(pt, pl) 是解析后的上、左留白（含机身和比例补边，单位 R）。主图在画板上的框是 `(pl, pt, W3/R3, H3/R3)`。
  - 带 Place、按 `width` 定尺寸的图片图层：`T(cx, cy) · R(rotation) · S(width/W3) · T(-W3/2, -H3/2)`，(cx, cy) 是钉边解析出的中心（R）。
  - 带 Place、按 `height` 定尺寸的图片图层（画板上的 logo、贴纸）：`T(cx, cy) · R(rotation) · S(height/H3) · T(-W3/2, -H3/2)`。
  - 被插槽引用、`fit: "fill"` 的图片（拼图格）：`T(box.x, box.y) · S(box.w/W3)`，box 是实例解析出的格子框（R）；crop 的比例锁在框的比例上，所以 `W3/H3 = box.w/box.h`。
  - 附着在图片 P 上的图片（贴纸）：`M(S3_P→A) · T(p) · R(rotation) · S(scale·W1_P / W3) · T(-W3/2, -H3/2)`，p = `M(S1n_P→S3_P)(u, v)`。它自己的 `rotation` 相对画板；P 没有图层旋转（本版的主图和格子都没有），所以字形和贴纸永远正立（拍板第 3、4 项）。以后图片图层可以旋转时，它的子节点跟着一起转。
- `M(A→目标)`：导出是 `S(pxPerR)`；预览是 `View(A)`。
- 合起来：`M(S1→目标) = M(A→目标) · M(S3→A) · M(S2→S3) · M(S1→S2)`；派生栅格再右乘 `placement`（FIELD px → S1 px，scaleFill 深度图是 `S(W1/fw, H1/fh)`）。

### 4.4 模块 `shared/editGeometry.mjs`

纯 ESM，无 DOM、无 import。渲染端由 Vite 打包，主进程 `require()`（与今天 `electron/ipc/saveFile.js` 引入 `shared/splitGeometry.mjs` 的方式相同）。单测 `shared/editGeometry.test.mjs` 用 `node --test`，加进 `apps/desktop/package.json` 的 `test:electron` 列表（vitest 只扫 `src/` 和 `features/`，已核对 `vite.config.js`）。接口与上一版相同，只多了放置矩阵：

```js
// D4：从 electron/ipc/saveFile.js 搬来，saveFile.js 改为 import
export const D4_ID, FLIP_X, FLIP_Y, TURN_CW, TURN_CCW;
export function d4Compose(after, before), d4Invert(g), d4Det(g), d4SwapsAxes(g);
export function d4FromExif(tag), d4FromLegacy({ quarterTurns, flipX, flipY }), d4ToLegacy(g), d4ToSharp(g);
export function d4Dims(g, w, h), d4Matrix(g, w, h), d4MapNorm(g, u, v);

// 3×3 齐次矩阵（apply 做齐次除法，isAffine 判断最后一行，toCanvas 取 setTransform 的六个数）
export const affine = { identity, mul, invert, apply, translate, scale, rotateDeg, quad, bbox, isAxisAligned, isAffine, toCanvas };

// 一个图片图层的几何（3.5 的 geometry 形状）
export function geometryFromLegacy(state), legacyFromGeometry(geometry);
export function turnGeometry(geometry, dir /* +1 顺时针 | -1 */);   // 保留裁剪框与角度，比例互换（拍板第 5、15 项）
export function mirrorGeometry(geometry, axis /* "h" | "v"，屏幕轴 */);   // 角度取反（拍板第 6 项）
export function cropFits(geometry, s2, eps), constrainCrop(geometry, s2), geometryKey(geometry);

// 帧：一份几何在一个渲染件尺寸上的求值；place 是可选的 M(S3→A)
export function makeFrames(geometry, { s1, place }): Frames;
// Frames = { s1, s2, s3, orient, angle, crop /* S2 px 框心与尺寸 */, unit: { attached: s1.w },
//            M(from, to), P(from, to) }，from、to ∈ "S1n" "S1" "S2n" "S2" "S3" "S3n" "W"，给了 place 时还有 "A"
export function placeDriver({ s3, padTopLeft }), placeBox({ s3, center, width | height, rotation }), placeCell({ s3, box }),
       placeAttached({ parentFrames, anchor, scale, rotation, s3 });   // 4.3 的五种放置（placeBox 按 width 或 height 两种）

// 唯一产生整数的地方（同上一版）
export function boxToPx(box, W, H), rotatedBounds(w, h, deg), sharpLattice(frames), rasterize(frames, scale);
export function placementForField({ fw, fh }, s1), stableHash(value);
```

`Frames` 便宜，按数值本身（不是 `geometryKey`，它把数字取整到 1e-6，会让邻近的两份几何共用一份帧）记忆化；`place` 在入口复制并冻结。`rasterize` 返回 `{ size, contentPx, photoMatrix, exactBlit, sharp }`，溢出或 scale 不是 1 时后两项为 null。`geometryFromLegacy` 读 `normalizedCrop`，没给时读 `crop`：角点加宽高、中心加宽高（有 `cx`，四个数原样）两种写法都收，都没有就是整幅；`aspectKey` 是 `custom` 时要带 `customAspect` 那一对数，没有就是 `free`；`legacyFromGeometry` 给 `normalizedCrop`、`aspectKey` 和 `customAspect`。主进程只用到 S0 到 S3。画板的排版（贴合、钉边、模板解析）要量文字，不进共享模块，在 `doc/layout.js`（4.7）。

### 4.5 EXIF（同上一版 2.5）

- 渲染端只在 S1 工作。PR1 新增平台无关的 `workspace:rendition-info`，返回 `{ renditionKey, orientation, W0, H0, decodedPath }`。加载时的取景检查（断言解码尺寸等于 `d4Dims(d4FromExif(orientation), W0, H0)`）R2 没加：它抓不到唯一已知的不一致，WebP 的方向 `rendition-info` 本来就报 1，尺寸一定对得上。R2 改成主进程的保存和 `rendition-info` 用同一条方向规则（`electron/ipc/renditionInfo.js` 的 `orientationOf`：WebP 的标签当 1；sharp 读 WebP 时照样自动转，`keepSource` 用 `d4Invert` 把那一转撤掉，标签写回 1），编辑器的尺寸和主进程的每一条保存（另存为、覆盖、拆图、`crop_assets` 的 rect 和转向模式）都按它；剩下对不上的照 6.5 退回今天的计算并记日志，那条日志就是唯一的检查。渲染端的派生数据经 `state/loadPicture.js` 的 `askRendition` 拿 `{ renditionKey, s1 }`（U4 起；#463 时是 `state/useRendition.js`）：每张图解码时问一次，和解码过的图一起留着；只在有深度的构建里问。
- 「orientation」一律指**渲染端实际解码的那个文件**的标签：JPEG、PNG 是原件自己的 EXIF；sips 转码件（HEIC 等）保留 EXIF，HEIC 的有效方向是 irot，由转码写进转码件的标签（`electron/mcp/saveGeometry.js` 已经这样处理），sharp 读 HEIC 头时 `width`/`height` 已经按 irot 转过、不给标签（实测：把夹具的 irot 改成 3，读到 533×800 而不是 800×533，没有标签），拿它问原件会混两套空间，所以 HEIC 用转码件；WebP 的标签 Chromium 不用（方向恒为 1），BMP 读文件头；RAW 读渲染件 JPEG（HD 预览或中性渲染）的标签。
- sharp 管线用 `d4ToSharp(compose(G, E))`，照旧 `.rotate(angle).flop()`，再做自由角的 `rotate` 加 `extract`，整数来自计划。
- 降采样的源：`state/loadPicture.js`（U4 之前是 `useEditorImage`）在 `Image.decode()` 失败时用 `createImageBitmap` 解出最长 2200 px 的画布并标 `downsampled`。计划给这种源只出预览档：没有「full」档，没有 `exactBlit`，`lattice.expected` 为 null（主进程按真文件算整数）。只改几何的保存照旧走 sharp，读的是文件本身，全尺寸；走画布的另存为缩小存下并提示，覆盖拒绝（`overwriteTooLarge`）。U2 起只在原尺寸导出时提示（`smaller` 看 `isNativeScale(plan.exportScale)`）：选了长边 2048 本来就要小，不再误提示；选的长边比原图大、封到原尺寸的按原尺寸算（只改了几何时走 sharp，全尺寸）。#583 起：降采样的图（预览档）上选了宽度或长边、被封到这张图的尺寸的另存为，在画布上按这张图的尺寸画，并提示存小了（`saveDocument` 的 `heldToPicture`）：sharp 会切整个文件，比要的大；「原尺寸」照旧走 sharp，覆盖不变。已知还剩：这条退路把每张退回来的图都标成降采样，连整张解码的（≤ 2200 px）也是。Electron 43.2.0 里 `Image.decode()`、`createImageBitmap` 到 3 亿像素都不失败（2026-12-05 探针），这条退路实际碰不到。拆图的 LUT 画布路径还不查 `downsampled`（`state/useSplitExport.js`，N17），R3 做。
- 编辑器手里的图（U4，`state/photoPictures.js` 的 `createPhotoPictures`、`state/usePhotoPictures.js`）：照片的原图和做出来的版本解码一次留着，最多 4 张，在用的、原图、正在存或正在导出的那张不放掉，所以可能暂时多一张；放掉的再用时重新读。转过的预览跟着它那张图留最近两个朝向，同一张图给的总是同一个画布对象，按它记的派生（LUT、取样、排版的取色）因此都还在。关掉编辑器或换照片，全部放掉。原图读哪个文件由 `state/useOriginalPicture.js` 定（RAW 的 HD、原尺寸渲染、LUT 用的中性渲染）；照片画在别的图上时，原图留在它那些步所在的那一份上，切回去立刻显示，更新的一份准备好了再换进来，和平常换渲染件一样不成步。
- 画布的上限（R2 的 C6，`render/canvasLimit.js`）：面积 16384 × 16384（约 2.68 亿像素），单边 65535。Electron 43.2.0（Chrome 150）里探过：16385 × 16384 什么都不画（`toBlob` 给 null，`convertToBlob` 抛 `IndexSizeError`）；单边 65536 不行，32768、40000 可以。走画布的另存为超过上限时按 `fitFactor` 重新做计划（`plan.shrink`；整数还超就再缩 0.999，最多 3 次），存下的比原尺寸小，`saveDocument` 的结果带 `smaller: { w, h }`，编辑器提示「已存为 {{w}} × {{h}}」（降采样的源走画布的另存为也提示）；走画布的覆盖拒绝，文案同降采样的拒绝；只改几何的照旧 sharp 全尺寸；分块按原尺寸画以后再说（问题 4，13.3 末尾）。
- 深度工具按渲染端的说法定方向（#458）：`native/compute-depth.swift` 收 `rendition-info` 的 `decodedPath`（渲染端实际解码的文件，HEIC、PSD、TIFF 就是屏幕上那张 JPEG）和 `--orientation`，用 `CGImageSourceCreateThumbnailAtIndex`（`kCGImageSourceCreateThumbnailFromImageAlways: true`，不加它会拿到内嵌小缩略图）解出存储的像素，再把方向交给 `VNImageRequestHandler(cgImage:, orientation:)`；只有 AVIF 和 HEIC 带 `WithTransform`，由容器自己的旋转框转，方向传 `.up`。`MaxPixelSize` 按长宽比算：短边留够 784（内置模型短边 392 的两倍）或自选模型的输入边，长边在 1536 和 8192 之间。stdout 除原来两行外多一行 `AFDEPTH {"space":"S1","width","height","srcW","srcH"}`。`extract-sticker` 只收渲染端产出、不带方向标签的 PNG。
- 为什么不让系统自己找方向：#458 之前的 `VNImageRequestHandler(url:, options: [:])` 应用方向，输出的场大多已经是 S1（2026-12-02 用真模型实测，macOS 26.6.2、M3 Pro；0.5.29 里的工具输出逐像素相同）。JPEG 的标签 1 到 8，PNG、TIFF 的 1、5、6、8，HEIC 和 AVIF 的容器方向都和正立图的场一致；HEIC 的 irot 和 EXIF 标签不一致时跟 irot，与编辑器显示的转码件是同一条规则。场是整张照片 `scaleFill` 到 518×392，没有裁切，所以 5.3 的 `placement = S(W1/fw, H1/fh)` 成立。
  - 对不上的有两种：方向标签不是 1 的 WebP，和方向只写在 XMP 里的照片（例如 sips 从转过的 JPEG 做的 GIF）。Image I/O 认 JPEG、PNG、GIF 的 XMP `tiff:Orientation`、PNG 的 Raw profile EXIF 和 WebP 的标签，编辑器都不用（`electron/ipc/renditionInfo.js`）。反过来，AVIF 的 irot 在 sharp 里读成方向 1、尺寸已转，所以 AVIF、HEIC 的方向不能照 `rendition-info` 传，要由容器转。#458 用真工具比了 121 个文件（各种标签、XMP、Raw profile、irot、imir 的组合；3 个 BMP 没有可比的图），都与同样像素的普通 PNG 一致。
  - 没测：macOS 14、15 和 Intel 的实际运行，自选模型，AVIF、HEIC 序列。
  - 所以 #295 的错（F1 到 F3）全在场没有经过转向、镜像、拉直和裁剪，不在 EXIF；旧的深度缓存除了这两种都没有转错，旧条目失效是因为键换了、空间要声明。

### 4.6 两种旋转和画板换方向

| 操作 | 存在哪 | 在哪做 | 说明 |
|---|---|---|---|
| 拉直 | 图片图层的 `geometry.angle` | 裁剪模式的角度尺（±45°，0.1° 一格） | 图在固定的裁剪框下转（Lightroom 的做法），框始终轴对齐，不露空角（Agent 的 `overflow` 除外）。附着节点的位置跟着转，字形不转（拍板第 4 项） |
| 转向、镜像 | 图片图层的 `geometry.orient` | 裁剪面板的四个按钮，作用在选中的图片图层 | 按屏幕轴，一次性动作；保留裁剪框，比例互换（拍板第 5、6、15 项）。主图转向后画板重新贴合、约束重新排版。D4c 起有边框的照片也保住裁剪和角度，边框按模板重排；D4c 之前有边框图层的照片转向取居中裁剪、角度归零（`cropGestures.centredTurnEdit`，已删） |
| 图层旋转 | 节点的 `rotation` | 画布上的旋转手柄 | 文字、贴纸今天就有；非主图的图片图层以后再开（13.3 第 24 项）。主图不能做图层旋转：转过的主图要贴合它的旋转外接框，四角会空 |
| 画板换方向 | 画板的 `size.aspect` | 画板的面板和边框面板「版面」里的比例：横竖各有一格（4:5 和 5:4，9:16 和 16:9），没有转横竖的按钮 | 按 13.3 第 27 项只换画板的方向，里面的照片不转（Figma、Sketch 的画板换方向也是内容不转，未逐条核实）。照片定住一条边、另一边由留白补，所以画板不是宽高互换（3200×4000 的 4:5 换成 5:4 是 3200×2560）；模板重排，横条落到新的底边。0.5.31 以前有转横竖的按钮，用它存的编辑里比例可能是数（`{ w, h }`），照旧能打开。存成数的「照片自己的比例转过来」跟着照片走：裁剪、改留白、照片转向写下去时，写之前的文档或历史当前那一步存的比例是它照片的比例转过来，就改成新照片的比例转过来（`followTurn`，历史在写完以后做，`doc/editHistory.js` 的 `follow`）；新照片离正方形不到一个像素时去掉比例（`squareToAPixel`，按排版量照片用的短边 `NOMINAL_SHORT_EDGE` = 2000 px 算）；同一个比例存成数还是字符串都不改写。亮的是和它一样的那一格（`orientationOf`，`ArtboardSection.jsx` 的 `named`），一格都不一样时哪格都不亮。切片区域按 3.3 的 0.5% 规则保留或重取 |

裁剪面板里转主图不改画板的输出比例（今天也不改，读代码报告）。照片转向只在裁剪面板里做，画板的比例只换画板方向（13.3 第 27 项）。画布上选中主图时没有旋转手柄，拉直只在裁剪模式里做。

### 4.7 排版：贴合与约束（`doc/layout.js`）

```js
resolveArtboard(doc, env) => Layout
// env = { measure /* DOM 量字，唯一必给的 */, renditions: { [sid]: { w, h } }, exif: { [sid]: Exif }, profile /* 水印档案 */,
//         registry /* 相机 logo 表 */, logoImage(need | ref) /* 已加载的 logo 图 */, label: { [sid]: string } /* 每个 sid 都是原图的，U4 */, pictureSize(source),
//         hasGlyph(family, char), sampleBase(rect /* R */) /* 画板那一块的明暗，给 7.3 里按取样定黑白的文字 */,
//         marginLight(box, { fill, layout }) /* 派生底色那一块的明暗，只给 frameColors.withColors */,
//         version /* 表或上面哪个函数的回答会变时就变 */ }
// Layout = { size: { w, h } /* R */, pad /* 解析后的 */, bands, boxes: { [nodeId]: { quad, matrix } }, resolved: { [instanceId]: Node[] },
//            texts /* 有绑定的文字的内容 */, logos /* 存下来的相机 logo 此刻是哪张图、多高，D4a */,
//            mockups /* 机模的几何和定下来的参数 */, driver, photo: { sid, box, toS1n, unit },
//            sids, derivedFill, R3, pxPerR /* 渲染件未知时为 null */, key }   // 全是普通数据
// withColors(doc, layout, env) 在它之后另加 colors，并把模板元素的颜色换成配好的（7.3）
// D4c 起编辑器用它：历史经 boardLayout.layoutOf 排一次，useLayoutEnv 和保存读同一份
```

步骤：
1. 每个图片图层：`makeFrames(geometry, …)` 得到 W3、H3，照片的形状取 `source.s1Aspect`，不取渲染件（2200 px 预览的宽高取过整，用它排版会随分辨率挪动）。渲染件只给 `R3` 和 `pxPerR`。
2. R：贴合画板取主图的 R3 = min(W3, H3)，主图框为 `(W3/R3, H3/R3)`；固定画板取画板短边为 1。
3. 贴合目标的外框：目标是主图时就是主图框；目标是带机模的实例时，按机模的布局函数（今天的 `render/mockupLayout.js` 的 `mockupLayout`、`mockupBodyPad`）在主图框外加机身，得到外框、屏幕矩形，以及模板「带状区域」用的边界（今天的 `bandPx`：机身之外的留白，不是机身本身）。目标被隐藏时没有相机，外框和 `pxPerR` 的上限都不算它。只解析主图的边框：`slots.photo` 指向别的图片的实例、`collage@1`（U5）解析成空。
4. 留白：`pad`（R）加在外框外；有 `aspect` 时把窄边均匀补宽（`imageMath.js` 的 `resolveCanvasPad`，固定按 2000 px 的短边算：它没有留白时把差一个像素以内的当作已经符合，直接用预览的尺寸，结果会随分辨率变）。得到画板尺寸和主图框的位置。
5. 节点，按 children 顺序：
   - 带 Place 的：参照框是父框（画板，或 clip 组的框）；外接框按内容量（文字在 1920 px/R 上用 `measure` 量，量大小写转换之前的字，与用户模板的钉边同一做法；图片用 `width` 或 `height` 和内容比例，没有尺寸的图片是一个点；`wash` 铺满父框）；位置按 `placeAxis`；`rotation` 绕中心。
   - 实例：按组件的 `format` 解析（7.3，`doc/resolveInstance.js`），再按元素键合并 `overrides`、去掉 `hidden`；有位置覆盖的元素按覆盖里给了的那一轴钉，没给的一轴跟模板走；用户删空的行仍是一个元素、占着位置（3.9）；没有 `place` 的解析节点在插槽的照片上。屏幕、格子框里放插槽引用的图片（4.3 的贴合或格子放置）。
   - 附着节点：经父图片的矩阵投影（`doc/projectLayers.js` 的 `projectAttached(node, { frames, toTarget, target })`，`toTarget` 是 M(S3 → 目标 px)，给出的位置和尺寸是 `drawLayersOnCanvas` 要的形状，`wash` 给 `rect`）。附着的 logo 不跟着相机换图，按它自己的 `natural` 定形状（`layout.seenAspect`，U3）。
   - 普通组：没有自己的位置，框是里面所有有框的节点的外接框（藏着的也算），照片上的组也有；一个都没有时没有框（U3）。画布上的选框、对齐用的是看得见的那些的（8.3、8.4）。
6. 导出尺寸：`pxPerR`（3.3；`resolveArtboard` 只算到这里，U2 起排版另带存的比例 `exportScale`，在 R 里封过），整数由计划的 `latticeOf(frames, layout, { board, pxPerR, scale, overflow, shrink })`（`render/renderPlan.js`，R2 的 C4）定。U2 起 `latticeOf` 不再自己读 `board.export.scale`，收调用方算好的 `scale`（不给就是原生）：计划、`exportPixelsOf` 都用 `exportOf` 给的 `{ scale, pxPerR }`，模板缩略图照旧原生。封顶在 `render/renderPlan.js` 的 `exportOf` 一处做，按整数像素（3.3）：`width`、`long-edge` 先和原尺寸的格子（`ownLattice`）的长边或宽比，到了就是原生导出；差一点的再照给的尺寸排一次格子，照片框或文件的一边比原尺寸的大也是原生导出。`native`、`factor` 和不知道照片像素时用 `doc/layout.js` 的：存的比例是那里的 `savedScaleOf`（`effectiveScale` 在 R 里封），px/R 是 `exportScaleOf`（只在排版拿到了照片的像素时才信排版的 px/R，不然按 `s1` 照同一条规则算，不然没有像素的排版里给像素的比例没人封）。七步：
   1. `k`，照片的缩放：原生导出、没有相机时为 1；有相机（封顶，`doc/layout.js` 的 `nativeScale`、`exportScaleOf`）或 `factor` 时是导出的 px/R 除以取整后的短边；`width`、`long-edge` 除以没取整的 R3（排版的 R）。U2 起 `width`、`long-edge` 先封在原尺寸上限（含机模），封到了就是原生导出（`exportOf`，3.3）。
   2. 照片 = `rasterize(frames, k).size`。
   3. 留白（比例补的除外）= 用户的加机身的（`layout.pad − layout.bands`，单位 R），相机和不带相机同一条。
   4. 每个轴 = 照片加两边留白，一起取整；近端（上、左）的留白单独取整。
   5. 有比例时按整数判哪一轴短，补到 `round(另一轴 × 比例)`，多出来的一半给近端（`nearShare`：奇数时多的那 1 给远端；远端没有留白、近端有时给近端，不然远端的照片边上会多一条底色线）。排版在那一轴两边都没给留白时不补：裁剪离比例不到一个像素，照片边就是文件边，补半个像素会在边上留一条底色线（和 `imageMath.resolveCanvasPad`、预览一致；问题 3 (a)）。
   6. 按 `width`、`long-edge` 给像素的导出正好那么长：差的给那一轴的远端留白，没有留白时给照片；有比例时另一轴同样。
   7. 远端留白是剩下的；四边都 ≥ 0，不然抛错。
   同时给出照片在目标上的框、`k`、切的框（`cutOf`：有角度时是 `sharpLattice` 的 `extract`，按框心转；超出照片又没有 `overflow` 的框挪回照片里，同预览）和 M(S3 → 目标 px)（`toTarget`）。画板行的标签用同一个函数（`layers/exportSize.js` 的 `exportPixelsOf`），等于文件；两个例外：编辑器只能缩小解码的照片只改几何地存（实际碰不到），超过画布上限的另存为（4.5）。`native` 时主图一比一画上去（e2e 111）。
   和 R2 之前比：不补的那一轴不变；补的那一轴一般差 1 到 3 px，长条全景配 9:16 约 10 px（6000 × 4000 裁成长条加 9:16 和留白 0.05，以前存 5809 × 10336，比真的 9:16 多约 9 px，现在 5809 × 10327）；内置模板 blur-story（9:16）、palette-45（4:5）在这一类；四个相机模板（`camera-screen`、`camera-screen-plain`、`camera-screen-stack`、`camera-screen-stack-plain`）差 ≤ 2 px（叠放的 2480 × 6124 → 2479 × 6123），叠放机模不再切掉照片最后一列或贴一条底色；带留白时照片原点最多挪半个像素，边是干净的；拉直的最多挪约 1 px；裁切边正好落在半像素又贴右边、下边时不再少一列（4001 宽裁右半，以前原生路径存 2000 宽，现在 2001）。

性质：
- 是文档加环境的纯函数；结果带 `key`（`layoutKey`，5.1）供调用方缓存，模块自己不缓存；排版本身不是撤销的一步。
- 资源齐了才同步可算。要用哪些 logo、字体、机模图和贴纸由 `needsResources(doc, env)` 列出（不管加载没有；一行文字的字体连它顶替上一行时的字体一起列），加载完再排。logo 没加载完时排出来的没有那个元素；从照片上拿下相机 logo、或拿下还不知道多大的图，要等它们到了再写（`doc/sides.js` 的 `waitsForEnv`）。
- 编辑器里（D4-env、D4c）：`state/useFrameResources.js` 读 EXIF、水印档案、用户模板、logo 表、我的 logo，以及边框要的图、字体和机模图，画板或模板的面板、边框页第一次出现以后（留到进裁剪、切图或换照片，U6），或画板上除了主图还有东西时才读。`state/useLayoutEnv.js` 用它们凑 env（`state/layoutEnv.js` 的 `createLayoutEnv`）。env 不进文档：它的 `version` 在某一部分变了、图到了、像素读了、字体加载了时加一，从不成一步。编辑器关着时什么都不排，env 里也不留东西。整份编辑只排一次：历史用同一个 env 排（`createEditHistory(cropView, { env })`、`useEditDocument(view, { envRef })`），`useLayoutEnv` 拿历史的 `layoutOf` 用，等资源、读像素都对着这一份。
- 量字（`doc/measure.js` 的 `createMeasure`）：同一段字、同一种字体在 200 px 上问 DOM 一次，按字号比例换算，最多留 2000 段。字体加载以后，只重量在后备字体里量的宽；在已加载的字体里量的宽留着（#513）。字体加载没加载由 `fontFaces.js` 读页面自己的 `FontFace`，不用 `document.fonts.check()`（电脑上装了同名字体时它在页面的字体还在加载时就说有）；按族名、样式、字重配，一个字按最后定义的、`unicode-range` 含它的那个 face 算（CSS Fonts 4）。face 的族名、样式、字重只读一次，`unicode-range` 只在第一次用到、且族名样式字重对得上时才解析。页面说不清时照旧全部重量。字体加载时 env 的 `version` 照旧加一。
- 像素（7.3 的取样）在 worker 里读（`render/sampleBase.js` 的 `createSampleBase`，经 `render/inMemoryCopy.js` 交给 `readPixelsWorker`），编辑停下来以后读，从不在主线程上读 GPU。
- 裁剪拖动时只显示这张图的工作区（裁剪模式），「完成」时才重排（13.3 第 4 项）；转向、改留白（拖的每一步）、换比例、换机模、换相机、换模板立即重排。换字体、EXIF 详情、品牌 logo 的选择、档案里的作者名，布局和颜色也跟着变，不成一步（D4c）。
- 钉边是真相、框是算出来的：裁进去再裁回来，排版逐位相同（单测）。
- 单位：内置模板的元素尺寸以 `layoutRef = 1.5 × 短边`（乘 `adjust.margin`，编辑器里固定）为单位，带机模的取 `max(1.5 × 短边, 相机图的 layoutRef)`，用户模板 v1 以短边为单位（已核对 `render/frameRender.js` 的 `layoutRef`、`geometry()`、`templateLayoutUnit` 与 `frameUserTemplates.js`）。解析器把它们换成节点的 R/1920 尺寸字段。

### 4.8 规则（堵住这一类 bug）

1. 旋转只在等比像素空间里做；各向异性缩放只出现在 `placement` 里，并在任何旋转之前相乘（F3）。
2. D4 命令在同一次 reducer 里改写裁剪框：中心经 `d4MapNorm`，`d4SwapsAxes` 时宽高互换，`angle ← angle · d4Det(g)`；贴纸选区在转向、镜像、改角度时清掉（改裁剪不清，5.4）；附着节点和派生栅格住在 S1，不需要改写（F9、F1）；画板上的节点住在 A，靠钉边重排，也不改写。
3. 镜像按钮作用在 S2（屏幕）轴（N1）。
4. 任何使用方都从 `makeFrames` 和 `resolveArtboard` 拿几何；`buildTransformedCanvas`、`cutRotatedCrop`、`getContentDims`、`cropRectToPixels`、`getOutputDimensions`、散用的 `resolveCanvasPad` 和 `mockupOutputScale`、`saveImage` 里的 `contentSrc` 变成薄包装或删除（F11）。R2 起保存的几何只从计划来（`latticeOf`），`saveImage.js` 删了。RC1 起预览也是：预览切哪一块由 `renderPlan.pictureCutOf` 从文件的切法（`cutOf`）按预览的大小换算，`getContentDims`、`getOutputDimensions`、`contentRect`、`previewContentRect`、`previewCutRect` 只剩冻结的参照在用（`render/testing/legacyCuts.js`）；`cutRotatedCrop` 只管照给它的框画，自己不再决定切哪里。
5. 取整：角度为 0 时画布与 sharp 都用 `boxToPx`（N9；它把超出照片的框移回来，R2 之前 sharp 和 `regionToPixels` 是截短、画布留透明列，所以采用它的 PR（R2、`crop_assets`、R3）是行为变化；R3 起拆图也用它，`regionToPixels` 删了）；角度不为 0 时 `sharpLattice` 先按 `rotatedBounds` 算出 sharp 的整数 `extract`，再反推画布用的框心 `centreS2 = (W2/2, H2/2) + R(-angle)·(left + cw/2 − bw/2, top + ch/2 − bh/2)`，两条路径采样同一网格（F17）。这条公式的前提（libvips 把照片中心放在旋转外接框正中）经 PR1 对真实 sharp 实测**不成立**：420 例里用它算出来的框心最多差 1.20 px，按「像素下标加取整后的框原点」算最多差 0.008 px；`centreS2` 以 `shared/editGeometry.mjs` 的 `sharpLattice` 为准，`extract` 的整数与 RC1 以前的 saveFile 相同，但有两处例外：框心正好落在半像素上时取整可能差 1 px（居中的裁剪会碰到，约 4.8%），贴边的拉直框（悬出不超过 5e-4 × 短边）最多差约 2.5 px。原来的 `saveImage`、`regionToPixels` 先把框取整再调 `cutRotatedCrop`，所以它绕的是取整后的框心，和 `photoMatrix` 最多差约 1 px（F17）。切片的整数区域嵌进同一网格（6.5）。RC1 起主进程切的每个文件都走 `sharpLattice`，带不带计划的 `lattice` 都一样，`crop_assets`、`saveGeometry` 也在内；它自己原来的取整只留给拉直时文件转出来的尺寸和文件头不符的情况，走到就计数，测试里是错误。
6. 裁剪框有效性在 S2 像素里判断（`cropFits`，eps = 5e-4 × S2 短边）；今天的最小裁剪 48 px 只保留为屏幕手势约束。
7. 调整只作用在它所属的图片图层的像素上：文字、形状、别的图片、底色都在调整之后画，调整函数的输入里永远没有它们。
8. 画板上的长度只用 R 和 R/1920；像素只在 `rasterize` 和导出时出现。

## 5. 派生数据

原则（同上一版）：派生栅格是一个键的纯函数，键里永远没有视图状态；它定义在自己的像素空间里，由冻结的 `placement` 放进 S1，使用时以 `M(S1→目标) · placement` 投影。PR1b 起没有烘焙，缓存不需要因为「完成」重置。

### 5.1 键

```
renditionKey(sid) = sha1(realpath(渲染件) | size | floor(mtimeMs) | orientation)
                    // 转码件用原件身份加 transcode 与 TRANSCODER_VERSION；RAW 全尺寸渲染用它在 raw-edit-cache 里的文件名加 raw-render:<renderer> 与版本；
                    // RAW 的 HD 预览、缩略图用那张 JPEG 自己的身份（realpath | size | mtime）。参数只有 { path }；返回 null 的情形：单独的 RAW 或视频、
                    // media:// 不放行的路径、解不出来的文件、web 端。由 workspace:rendition-info 统一计算（PR1，electron/ipc/renditionInfo.js）
sourceKey(L)      = renditionKey（source 源）| sha1（asset、blob、library、personal-logo 源；file 源 R2 定）加 tint
                    | 品牌 logo、机模：解析后的资源身份 sha1(注册表条目 id | 文件 hash) 加 tint，不是 logoRef 或 "auto" 本身
                    // 一个 logoRef 最终是哪张图取决于 bind 那张图的 EXIF（厂商、机型）和应用里的 logo 偏好（7.5），
                    // "auto" 的机模同理；只拿 logoRef 当键，粘贴编辑、批量套边框时缓存里的 logo 会串到别的照片上
modelKey          = 内置 "bundled:<文件名>:<DEPTH_MODEL_VERSION>"；自选 "custom:" + sha1(realpath(模型包)，包内每个文件的 (相对路径, size, mtime))   // F29
depthKey(sid)     = sha1(DEPTH_PIPELINE_VERSION = 2 | renditionKey | modelKey)   // 主进程，electron/ipc/depth.js
geometryKey(L)    = stableHash(L.geometry)
adjustKey(L)      = stableHash(L 启用的 adjustments 去掉 id 和 lut.name，LUT 带文件 hash；
                               带 mask 的项把 MaskRef 换成被引用蒙版的派生键（depthKey 等）加它的参数（feather、invert、z）)
                    // 换深度模型、换渲染件、改羽化时，带局部调整的 plain 要跟着失效
preLutKey(L)      = 同上，只取第 5 槽之前的启用调整（今天为空）
contentKey(L)     = sha1(L.process | sourceKey | geometryKey | adjustKey | scaleTier)     // plain：几何加调整、不带子节点
contentKey0(L)    = sha1(L.process | sourceKey | geometryKey | preLutKey | scaleTier)     // LUT 之前：LUT 缩略图底图
finishedKey(L)    = sha1(contentKey | stableHash(L.children 去掉 id) | 被引用蒙版的派生键与参数 | 照片上的模板元素的解析结果)
layoutKey         = stableHash(画板的 size、export.scale、driver、底色是不是派生的；所有节点（带 id）去掉调整、蒙版、style、名字、锁定、不透明度等
                               不影响位置的字段；整个 components；各源的 s1Aspect；env 的 renditions、exif、profile、label、version)   // doc/layout.js
```

键里不带任何 `id`：粘贴后 id 不同、改 LUT 的显示名都不该让缓存失效。唯一的例外是 `layoutKey`，排版结果的框按 id 取；`env.version` 代表 logo 表和 `env` 里的函数，资源就绪也靠它。去 id 用 `editDocument.withoutIds`：它去掉文字的 `bind.from`，但留着 logo、机模的 `source.bind`，所以 `sourceKey` 仍要把它解析成实际的资源。内置模型不用 mtime（应用每次更新都会改 mtime），换模型文件时升 `DEPTH_MODEL_VERSION`，单测把它和下载清单里的 `dirHash` 绑在一起。图片组的渲染只在子节点用到的字体加载完、贴纸图片解码完、需要的深度场就绪之后才入缓存，所以键里不带字体状态。

代码里有的（R4 之后）：`renditionKey`、`geometryKey`、`layoutKey`、`modelKey`、`depthKey` 照上面；`contentKey0` 是 `render/contentKeys.js` 的 `contentKey0({ geometry, rendition, s1 })`：几何（每个数取到 1e-6，转向、拖动留下的浮点误差不让它变）、渲染件（预览档时是预览的身份）和那张图的尺寸的 `stableHash`，LUT 缩略图按它记；`contentKey`、`preLutKey`、`adjustKey`、`sourceKey`、`finishedKey` 还没有。舞台的画布另有两个键（`state/usePlanView.js`、`components/PlanCanvas.jsx`）：内容键按值，有边框时是 `framedKeyOf`（草稿的键、计划的形状和照片位置按 `artboardBacking.inSteps` 取比例、底色、照片样式和相机的 `spec`），`PlanCanvas` 再加色板的键（R5 的 C3 起不再带照片在排版里的框 `contentRect`，照片按计划的数放，97b7f58b）；没边框时是 `photoKeyOf`（`photoViewOf` 的键、档的键、LUT 的 id、调色图的强度）；尺寸键是 backing 的像素（R5 的 C5b 起有边框时是导出格子的 W × H，过了上限时是原尺寸计划在上限以内的尺寸）。两个都不含平移、缩放、窗口、DPR 和图层。

R5 起图层另有一个按节点的缓存（`render/layerCompositor.js`）。一个节点的图的键是 `[内容, 密度, 图的代数]`：内容是做图读的字段（文字是 `TEXT_KEY`：字、大小写、字体、字号、字重、粗斜体、字距、行高、对齐、填充、渐变、描边、下划线、删除线、阴影、发光；贴纸是 `STICKER_KEY`：`stickerPath`、缩放、描边、阴影、发光），密度是目标的宽取到 1/64 像素，代数只有贴纸有（它的图解码完一次加一）。键里不带 `id`，也不带位置、角度、不透明度、文字背景和蒙层：内容一样的两个节点共用一张图，拖动、转、改不透明度只摆，不重做。贴纸的路径在键里换成编号（`data:` 的手写字 PNG 有 57 KB 到 1.5 MB），编号不重复给；编辑器关掉时所有路径的编号和代数都清掉，开着时舞台的图里已经没有的 `data:` 路径也清掉，文件路径留着（#625 的审阅，08c35ecd）。字体还没载好时做的图不进键，条目上记一个 `provisional`：字体载好（`document.fonts` 的 `loadingdone`）时只把那张图的字体已经载好的条目退掉、重做，重做好之前照旧画它。替身（过了上限的节点整张按 ≤ 4 MP 做的那张）的键是 `["standIn", 内容, 代数]`；按住时（缩放、改大小）按不带字号或缩放的「样子」认图。主体后面遮好的图另有键：做它的那张图的编号、节点除 `id` 以外的所有字段、目标的尺寸、深度场的编号、羽化、放到目标上的矩阵（`render/planOnTarget.js` 的 `depthOnTarget` 给的，取到 1e-6）、clip 和放置；不带目标在画布上的位置，所以按整像素平移直接挪，不重做（5.3）。缓存的上限是 96 MiB，视口过 16 MP 时按图层画布的像素成比例多给，24 MP 及以上 144 MiB（`render/stageLattice.js` 的 `layerCacheBytesOf`，R5 的 C6d）。

### 5.2 派生数据仓库：`derived/derivedStore.js`（已做，PR2b）

```js
createDerivedStore({ maxEntries, maxBytes, bytesOf }) => {
  get(key) => { status: "missing" | "pending" | "ready" | "error", value, error },   // 没变之前是同一个对象
  ensure(key, compute, { force }) => Promise<value>,   // 按键去重；结果只存进自己的键；force 重算期间旧值还在
  put(key, value, since) => boolean,                   // 存一个在别处算好的值；since 之后仓库清过就不存
  subscribe(listener) => unsubscribe,
  evict(predicate), clear(), generation, bytes,
}
```
使用方只显示「当前键」下的条目：照片 A 的慢推理完成时落在 A 的键下，永远画不到照片 B 上（F24 的通用解）；缓存查找（`checkOnly`）和之后的解码也走 `ensure`。

- 超过上限时先丢最久没用的；正在算的和刚存进去的不丢。`bytesOf` 抛错时这个键记为错误、旧值留着，给不出有限数的不计大小。
- `useSceneDepth` 的仓库在编辑器关闭时清空。关闭时还没算完的深度不再显示（磁盘上的图留着）；重新打开时，已经算完的由 `checkOnly` 直接找到，还在跑的显示「生成」，按了接上那次。「这张照片上一次显示的场」按一次停留和用的是哪张图记（U4），不按照片记。
- 画布不放进这个仓库：它赶出时不释放画布。ROI 栅格（`render/roiRaster.js` 的 `createRoiStore`，LRU 256 MB）照旧；R4 起视图的画布在 `render/viewStore.js` 的 `createViewStore`（照 `createRoiStore` 的样子：按键、最久没用的先丢、超过 64 MB 时丢，丢掉、清空、或存进来时仓库已经清过的画布都 `release`）：有边框的舞台草稿（`render/stageDraft.js` 的切图，取代 R4 之前 `render/plainPreview.js` 的 64 MB 缓存）、拆图的清晰图（整块解码的图、调过色的内容，每张照片一个仓库，换照片清空；键里有 LUT 的 id、修订号和强度）。拆图每画好一张就把仓库赶回上限：存进来的那张比上限还大时（LUT 下整张解码的大图切出来调过色的内容）画完就放掉，不留到关图，和 R3 一样；再画时重切（R4 第二轮审阅后）。可选的 PR2c 没做。

### 5.3 深度

- 每个源一份深度场（U4 起一张照片的几张图各有各的，不拿一张的给另一张用）：深度是图片图层的**源**上的派生数据，图层自己只存 `masks` 里的 `{ kind: "depth", feather, model }`。
- 计算（PR2a，`electron/ipc/depth.js`）：主进程 `workspace:compute-depth` 收 `{ sourcePath, checkOnly, force }`，`sourcePath` 是当前编辑用的渲染件（覆盖过之后是原图的副本，`renditionKey` 仍是原图的，9.7），返回 `{ outputPath, cached, width, height, space: "S1", srcW, srcH, renditionKey, modelKey, depthKey }`（width、height 是场的，srcW、srcH 是正立照片的）。`checkOnly` 没命中时 `outputPath` 为 null、键照给；`rendition-info` 给不出这个文件时 `checkOnly` 返回 null，否则报错。照片的形状和工具说的对不上、或者算的时候文件换了一版时，拒绝这张图、不写缓存。
- 缓存文件 `<userData>/depth-cache/<depthKey>.png`，元数据 `{ v, space, srcW, srcH, renditionKey, modelKey }` 写进 PNG 的 tEXt 块（`pruneToBudget` 只统计和删除 `*.png`，旁边多一个 `.json` 就永远删不掉）；没有元数据、写了一半的条目视为未命中。先写临时文件再改名，同一个键同时只跑一次；启动时删掉 10 分钟以上的 `.tmp`。
- 放置：`placement = S(W1/fw, H1/fh)`。实现里场的最外一圈像素各多铺一格（`buildDepthOcclusion` 出 `(fw+2) × (fh+2)`，`depthPlacement` 相应平移一格），照片边缘落在目标的两个像素之间时不会和空白混色。
- 遮挡量（`buildDepthOcclusion(field, z, feather)`）：在 FIELD 空间里算每个像素遮掉多少，按 (z, feather) 缓存在场对象上，每个场最多留 8 份。
- 投影（`render/depthProjection.js`）：不先填白，而是用 `destination-out` 把被遮的部分从图层上挖掉，clip（内容矩形）之外不碰，所以保存不需要一张输出大小的遮罩画布。`applyDepthOcclusion` 直接作用在图层画布上；R5 起保存（`canvas2d` 的 `paintLayers`）和舞台的合成器都经 `occludeOn(ctx, { field, z, feather, placement, matrix, clip }, ox, oy)` 挖，一种挖法（e0419a99）；`projectDepthMask` 只留给测试后门 `getLayerMask`，白底上挖同样的部分；`drawDepthField` 画调试图。clip 是整个内容矩形：机模「填满」时相机机身下面、照片圆角外面的部分照样遮挡图层。目标：
  - 渲染计划（R2 起）：附着节点在父图片的图片组栅格里合成（S3 框；子节点超出时按 13.3 第 26 项扩到它们的外接框，6.2），`matrix = M(S1→S3)`（目标尺度）加栅格的偏移，clip 是 S3 的内容框（框外 = 在前）。父图片连同子节点再按放置矩阵画上画板，所以遮罩自动跟着图层在画板上的位置。R4 起（C7）计划的 `masks.depth.matrix` 就是照片自己的 `image.source.matrix`，深度和照片的像素在同一个格子上；R4 之前按裁切框的角放（`depthMatrixForOutput`），保存语料 373 份里 117 份差 0.1 px 以上，没拉直的最多 0.747 px、拉直的 1.159 px，现在都 ≤ 1e-9（`depthProjection.test.js` 守）。`depthMatrixForOutput` 只留在 `render/testing/` 里给 `depthProjection.test.js` 比那个差，产品里没有。
  - 画布预览（R5 起）：舞台的合成器（`render/layerCompositor.js`）按屏幕的密度挡。`EditorOverlay` 从舞台那份计划的 `masks.depth` 取 `{ field, feather, placement, matrix, clip, planSize }`（没边框时是 `{ kind: "view", scale: 1 }` 规划的文档，R5 的 C5b 起有边框时是舞台按宽度规划的那份，`{ kind: "view", width: W }`，和存成 W 宽的文件同一个格子），`render/planOnTarget.js` 的 `depthOnTarget` 把矩阵和 clip 从计划的像素换到图层画布上输出的框，所以和文件同一个格子。每个在主体后面的节点画在一张它的框外加 1 px 那么大的画布上，经 `occludeOn` 挖掉，按 5.1 的遮好的图的键留着；框太大（过了一张图的上限）时只做画布上看得见的部分加四周 256 px。键里没有目标在画布上的位置：按整像素的平移直接挪，不重做（184 第 12 条、131 守 `occlusionBuilds`）；按不到一个像素的平移先挪着画，停 150 ms 以后在新位置重做一次，这之前不算画好（R5 的 C4b，1f37c0e0，184 第 12b 条）。没有遮罩 URL、没有 CSS 遮罩，也没有 1024 的长边上限（R5 之前的 `depthMaskForView` 删了）。主体后面的图层拖出画板的部分照样画（甲2，51b2a0c7，184 第 4b 条）：深度是照片的，画板外没有东西挡它；存的文件里没有它。
  - 保存（R2 起 `canvas2d` 执行器按计划的 `masks.depth` 调 `applyDepthOcclusion`，R2 之前在 `saveImage` 的 `hideBehindPhoto` 里）：在图层画布上按计划的矩阵加内容矩形挖；场按 `masks.depth.s1 ?? image.s1` 放（`depthPlacement`）。
  - 模板缩略图（R4 起，C7）：`planDocument` 的 `env.depth = { s1, toS1 }`（`doc/thumbnailDoc.js` 的 `thumbnailDepth(doc, small)`，把照片的像素映到小图上）让缩略图的计划也带 `masks.depth`（`{ feather, matrix: source.matrix · toS1, clip, s1 }`），主体后面的图层在缩略图里也被挡住；没给 `env.depth`（没有场、或者没有图层在主体后面）时照旧画在前面。
  - 深度调试图：`components/PlanCanvas.jsx` 里的 `PlanDepthMap`，一张转过的预览那么大的画布，`M(S1→S2)` 按场的像素画，只在换场、转向、镜像时重画；照旧放在照片的裁窗和转角层里（窗口视图是 `data-frame-photo` 那个 `overflow-hidden` 的框，有边框时带照片的圆角；工作区是绕裁剪中心转的层），不画进有边框的 backing（`drawDepthField` 不裁，会漫到留白），相机屏幕上照旧隐藏。
  - 遮罩的键：R5 起是合成器的遮好的图的键（5.1），矩阵和放置取到 1e-6，另带目标的尺寸、场的编号、羽化、clip 和节点除 `id` 以外的字段（z 在里面）。R5 之前 `depthMaskForView` 的键（矩阵取 1e-4）随它删了。
- 画板上的节点永远在前：遮挡只发生在图片组里。
- 渲染件切换（F25，RAW 打开 LUT 列表时换成中性渲染；U4 起只在原图自己的几份之间，换到重绘或新版本时先给那一张算好再换，8.10）：新的 renditionKey 先查缓存；未命中且两份 S1 宽高比相差 < 0.5%，继续用原来的场（S1n 相同）；否则没有（`state/sceneDepthModel.js` 的 `pickDepthField`）。文件在打开期间被换掉时，「生成」提示关掉重开，不把新文件的深度套在旧画面上。

### 5.4 贴纸检测（PR3 已做，「放到照片上」U4 已做；对照片做）

- 抠贴纸是对照片做的动作，加上去的图不能再抠。选区 `{ cx, cy, w, h }` 在这个图层的 S2n，跟随 `angle`，与裁剪框同语义，可以超出裁剪框（拍板第 10 项），不能超出照片：拖到转过的照片边上为止，空角会让 Vision 把整张照片当主体。所以抠出主体这一页显示整张照片（视图 `browse`），选区和叠加层在空间 W 里算。没有选区而有裁剪时，裁剪框外压暗，没有框线和手柄。
- 输入：渲染端用 `render/renderPhotoRegion.js` 的 `photoRegionPng` 渲染一张不含任何调整的栅格（R4 起它就是计划的 `{ kind: "layer", stage: "geometry", region }` 目标：`regionPlanOf` 把只有这张照片、这个几何的文档规划成这个目标，`canvas2d.paint` 从照片自己的像素画；`planRegion`、`regionMatrix` 搬进了 `render/renderPlan.js`，PNG 和 R4 之前逐字节相同），长边上限 4096，`encodeCanvas` worker 编成 PNG，经 `api.stickerDetect({ pngBytes })` 送进主进程；主进程写成 scratch 目录里的 `input.png` 再跑 `extract-sticker`，检测这条路不再用 sharp（F5、F26）。没有选区时输入是这个图层的裁剪框（F6）。角度为 0 且不缩小时逐像素照抄；缩到 4096 时每条边按自己的取整各伸缩不到半个像素，正好是整个框。一边不到 32 px 时渲染端先用用户的语言提示，主进程再按 PNG 头查一次。
- 选区在换照片、换解码的图（RAW 换渲染件、重新打开）、转向、镜像、改角度时清掉，撤销也不带回来（F27）；改裁剪和滚轮不清。键是 (itemKey, 解码的图, orient 加 angle)，不看 renditionKey 和整个 geometryKey。
- 「放到照片上」（`place-cutout`，13.3 第 15 项，U4 做了；`features/sticker/renderer/cutoutLayer.js`）：把检测到的主体直接放成照片上的一个图层，正好盖在主体自己上面，照片和它之间的文字就到了主体后面，不用深度。
  - 像素按抠出来的形状从照片自己的像素上重取，不用检测出来的那张 PNG：检测的输入长边最多 4096，更大的照片上会比周围糊。取的格子就是照片按原尺寸保存的那个格子（`placementOf`），所以盖在自己上面和照片分不出来；过了画布的上限才缩小。
  - 照片有 LUT 时，按那一刻的 LUT 和强度画进像素里。以后改照片的 LUT，它不跟着变；它也能有自己的 LUT，在画进去的那份上再调（3.5）。
  - 它是一个贴纸图层，存在文档里（`blob` 源，保存时进 edit-assets），不进贴纸库。没有描边，要描边在它自己的属性里加。面板的次序也这样说：先是检测到的主体，接着「放到照片上」，再下面是「存为贴纸」一节，预览、描边（默认 0）、名字和保存按钮都在里面，最下面是贴纸库：存好的马上在里面，点一个放到照片上，和「贴纸」页是同一个（`StickerLibrary.jsx`）。名字叫「抠图」；名字框里自动填的是给贴纸库的，用户自己打了名字才用那个名字。
  - 放在照片上所有图层的最上面，选中它，右边到「属性」，一步撤销。正在取像素时换了照片、转了向或者换了来源，就不放，说「没能放到照片上。」。这时关掉这一页，就是不要了，不放、也不说（U6）。
  - 照片以后转向、镜像、拉直，它和别的附着图层一样只挪位置，不跟着转（3.7）。

### 5.5 LUT（同上一版 4.5，改成「这个图片图层」）

- 预览：在这个图层的 `previewSource`（S1，长边 ≤ `PREVIEW_MAX_EDGE = 2200`）上调色，按 (renditionKey@preview, preLutKey, lut.id, hash) 缓存，强度在绘制时混合（今天按预览图、`lut.id` 和这个 LUT 文件的修订号，11 节 R4「已知」）。R4 起只有一种混法：按比例相加（`render/renderContent.js` 的 `mixInto(ctx, base, graded, strength, matrix)`：`1 - s` 画原图，`lighter` 加 `s` 倍调过的；矩阵不是恒等时先 `setTransform`，是恒等时不调；画一律是三参数的 `drawImage`，所以保存的调用记录不变），半透明的像素保住自己的透明度。保存的 `mixContent`、舞台（有边框的草稿、没边框的 `drawPhotoBacking`，预览档和 ROI 档都是）、拆图的舞台图、`renderPreviewAt` 都经它。R4 之前没边框的视图是调过的图按透明度盖在原图上，在半透明像素上会偏（梳理文档 N22，R4 修了：`173-preview-export-parity` 第 6 条把舞台和文件都合成到舞台底色上比，门槛每通道 ≤ 4 级、透明度 ≤ 2 级；探针给的是舞台底色上 ≤ 1.4 级，算上文件自己的预乘往返 ≤ 2.6 级）。预览一侧的 F31：整张预览按强度 1 调一次、画的时候按强度混，不为每次裁剪重调；导出是先切后调，逐点的 LUT 两种次序只差重采样，但 LUT 不是线性的、照片又拉直时这一次重采样差得不少（1 像素的黑白条纹、每个通道平方的 LUT、7°：先调后拉直 127.5，文件 87.6，#615 的 R2）。舞台照旧先调后切（11 节 R4 的已知）。U4 起调过的图跟着它那张预览留着（`features/lut/renderer/lut/gradedPreviews.js`）：每张预览留最近两种 LUT（id 加文件的修订号）、各留最近两个朝向，清掉 LUT 也留着，那张图放掉时一起放掉；撤销、重做、换一个版本回来时，舞台上第一帧就是调过色的。中性渲染是 RAW 自己的事：照片画在它的重绘上时，LUT 调的是那张重绘，不换渲染件（`useLutSource` 的 `onOriginal`）。拆图的舞台图不这样（#615）：带 LUT 时预览档、清晰档、软图都按文件的次序，先按那张图自己的像素切、拉直，再用保存的调色器调，再缩到舞台大小（8.9）；整张解码的图按原像素切（R3 的做法，不去调 1 亿像素的整张）。
- 导出：几何后调色（同今天 `saveImage` 的顺序），浮点混合强度。剩下的差别按 F31 属于预期近似，由一致性测试的容差覆盖。
- LUT 缩略图显示这个图层裁剪后的内容（拍板第 8 项；PR1b 先切到裁剪）。R4 起底图是计划的 `{ kind: "layer", stage: "before-lut", maxEdge: 280 }`（`features/lut/renderer/lut/lutThumb.js` 的 `lutThumbPlan`），按 `lutThumbKey`（预览的 `contentKey0`）记，在 worker 里读回（`inMemoryCopy`），每个 LUT 的画布在内存里、`toDataURL` 后放掉；进 LUT 列表时主线程的 GPU 读回从 28 次变成 0（R4）。U6 起做好的放在 React 外面的一份里（`features/lut/renderer/lut/thumbStore.js`），一张做好只重画它那一格；关掉列表也留着，同一张照片、同样的裁切再打开不重做，换了就放掉，只留一套。裁剪停 200 ms 后才重做，转向、镜像、换图立刻重做。
- 多个图片图层各调各的：导出时每个有 LUT 的图层一遍整幅调色（预览按 contentKey 缓存）；拼图格不能调色（13.3 第 10 项）。

### 5.6 plain 与图片组的渲染

渲染一个图片图层同时得到两张图：**plain**（几何加调整，不带子节点）和**图片组的渲染**（plain 加照片上的模板元素、加带遮罩的附着节点；上一版叫成品照片 F）。都只在内存里，不落盘。

| 用途 | 取样源 |
|---|---|
| 派生底色（模糊、取色，`frameBackdrop` 的 `drawBlurredCover`、`photoPalette`）、面板的取色板 | `fill.from` 的 plain |
| 自动配色：画板上的元素和 `autoColor` 的文字、相机 logo（`frameColors.withColors`；派生底色上读 `env.marginLight`，纯色底按底色；D4c 删了原来的 `adaptFrameColors`；边框面板放新东西时 `useFramePlacement` 定一次：留白上按 `marginLightness`，照片上和虚化底上等 `useLayoutEnv` 的 `photoLight`，R4 起在 worker 里读调过色的图，见下） | 插槽图片的 plain |
| 图内叠加模板和派生底色上的模板文字的黑白（`frameRender` 的 `sampleLuminance`） | 画板合成的底：底色、插槽图片的 plain、模板 scrim，不含文字（`doc/sampledBoard.js` 说画什么，`render/sampleBase.js` 在 worker 里读；排版里由 `env.sampleBase` 给，没有时当白字）。取样位置用模板给的位置，拖过也不变（7.3） |
| 机模「叠放」布局的显示屏（Ref）、模板缩略图、切片缩略图 | 图片组的渲染（R4 时叠放的显示屏仍是 plain，6.3；模板缩略图从小尺寸的 plain 画、照片上的节点和深度另加，5.7；切片缩略图从拆图的舞台图切，8.9） |

R4 起（C6）plain 就是计划的 `{ kind: "layer", stage: "plain", tier }` 目标（`render/plainLayer.js` 的 `plainLayerPlan`、`drawPlainLayer`，`state/usePlainLayer.js` 给 `{ key, ready, draw, palette }`，取代 R4 之前的 `usePlainPreview`、`render/plainPreview.js`）：只有预览档，从转过的整张预览按裁剪和角度切，不经矩阵重采样。切哪一块 RC1 起是文件的那一块换算到预览上（`renderPlan.pictureCutOf`）：R4 钉在 `previewContentRect` 上，和文件差一点（【预览变】：拉直时一般挪不到 1 个预览像素，照片不比预览大时最多量到 2.3；不拉直的大图约三成起或止差 1 个，个别差 2 个）。谁读它：
- 排版取样（`useLayoutEnv` 的 `sampleBase`）、照片行小图（`layers/PhotoThumb.jsx`）、模板缩略图的底图（`useFrameTool`）：`plain.draw()`，键是 `plain.key`。
- 照片上放的 logo、文字的黑白（`useLayoutEnv` 的 `photoLight(geom, { limit, isWanted })` → `render/sampleBase.js` 的 `photoLight`）：在取样的 worker 里读，等这张图按当前的 LUT 调好色再读，从来不用上一次编辑的值；没有东西排版时也读（编辑器开着就行）；限期内读不到当成浅色（同 R4 之前）。
- 色板（取色底色）：两份取样，强度 0 和 1（有 LUT 时），各画成一张 plain、在 worker 里读回（`inMemoryCopy`）、`frameBackdrop.paletteSampleOf` 归成颜色，`paletteOfSamples(base, graded, strength)` 按强度混：拖 LUT 强度一次也不读回。只读预览档，清晰档到了也不换颜色（乙 1）。`PlanCanvas` 在取样读回来之前不画取色底色（留着上一帧，`data-frame-background` 那时不写），拆图的舞台图也等它。两份取样各按它是什么记（照片和裁切；调过的那份另带 LUT 的 id 和修订号），每张转过的预览各留最近六份（U4 起；之前一共六份，换一张图就把前一张的挤掉）：按住对比、强度拉过 0 再回来都不重读。裁切一直在变（拖裁剪框、拉直，底色是照片取色时）停下 150 ms 才读，不是每一步都读；单独的一步（撤销）、换图、换 LUT 立刻读。只等最近 150 ms 里变过的裁切：拖完放着、过一会儿才要颜色（先裁剪，再到画板的面板、选照片取色）立刻读（3a643cac；之前拖过一次以后，那个裁切再要颜色总晚 150 ms）。裁剪里舞台没有边框，所以拖的时候没有谁在等它（R4 第二轮审阅后）。
- 有边框的舞台草稿（`render/stageDraft.js`，`state/useStageDraft.js`）：预览档就是强度 0 和 1 的两张 plain 按强度混；ROI 档照 R4 之前 `roiParts` 的切法（`roiContentRect`，从 `paintRoi` 转过的 ROI 切）。两档和 R4 之前的 `plain.get()` 逐像素相同（`stageDraft.test.js`，按冻结的 `render/testing/todaysDraft.js` 比）。ROI 只在它盖住视图时用（和没边框的舞台同一条 `pickPicture` 的规矩）。

取色只需要很小的副本（`PALETTE_SAMPLE = 28`，已核对 `render/frameBackdrop.js`），但要先平均再取样：直接缩到 28×28 时画布只读大图里的几个像素，噪点多的高像素照片在预览和导出里会取出不同的颜色，#454 已改成先平滑缩到 280×280、再按 10×10 的块平均（Pe，独立小修）。还剩一处：颜色按色相挑，两种色相差不多强时预览可能挑了文件里的另一种（噪点多的照片上 484 例里 10 例）。R4 之前清晰的栅格到了以后还可能再换一种；R4 起色板固定读预览档，不再换（乙 1），代价是这些照片的预览一直差那一点：C4 的探针（`make-photos.js` 的噪点图和仓库里的样片，17 种裁剪，340 例）里预览档对文件两端颜色的 CIE76 差有 5 例超过 2.3、3 例超过 10，清晰档对文件 4 例和 1 例，清晰档对预览档（R4 之前看着跳的那一下）5 例和 4 例，约 1.5% 的裁剪底色和文件差一点。R6 之后保存（另存为、覆盖、存为新版本）直接用舞台的颜色：`buildSave` 按要存的那份文档的图、转向、裁切、LUT 和强度去问那两份取样（`photoLook.colorsOfLook` → `usePlainLayer.colorsOf`），给 `saveDocument` 的 `env.palette`；没读完、读不了、LUT 还没调好就是 null，照旧从照片取。批量加边框、MCP 和模板缩略图没有舞台，也照旧。拆图见 8.9。模糊背景的工作副本至少是输出宽的 `min(1, 10/radius)` 倍（radius = blur% × 0.08 × 短边），或者直接从全分辨率 plain 取，导出像素才和今天一样（同上一版）。全分辨率保存时不同时留两张整幅栅格：先得到 plain，缩出取样用的副本，再在同一张画布上画子节点。

### 5.7 缩略图

- 模板缩略图：在小尺寸的画板上解析这个组件，主图用小尺寸的图片组渲染、取样用小尺寸的 plain；键 (finishedKey, 组件 id 与版本, exifKey, 画板设置)。缩略图就是套用后的样子，裁剪、拉直、LUT、照片上的字都与导出一致。R1 起缩略图从调过色、拉直过的 plain 预览画，键是 `usePlainPreview` 的 `layoutKey`（裁剪框取到预览图的整像素，取整前先归到千分之一像素，另有角度、LUT 和强度；裁剪挪开又挪回的浮点误差不重做）加 EXIF，logo 表、用户模板、水印档案换了也重做，等选中的 LUT 调好色再做，裁剪变动合并到停下来；R1 时还不画照片上的字，每次重进边框工具都会重做一遍（水印档案和模板每次读回来都是新对象，N23）。
- R2 起（C9）模板缩略图走计划，一个模板一个任务（`state/frameThumbnails.js` 的 `drawThumbnails`）：`framedDocument`（编辑的文档套上这个模板，和点下去一样）→ 缩略图自己的 env 上 `settle`（`envFor`，自己的量字和资源；整套一个 10 秒期限，到了就用已到的画）→ `planDocument` 的 thumbnail 目标 `{ kind: "thumbnail", maxEdge: 1040 }`（照片按原生尺寸、不看导出比例，长边超过 `maxEdge` 才缩；没有深度遮罩；JPEG 82）→ `canvas2d.run(…, { inMemory: true })`（每张画布都 `willReadFrequently`，不碰 GPU）→ `toDataURL`。画不出来的模板跳过并警告。底稿是 `thumbnailBase(doc, small)`（`doc/thumbnailDoc.js`）：worker 读回来的小照片的新文档，几何恒等、没有调整，照片上的节点按比例挪进小照片的框，画板和照片样式留着。键是 `layoutKey | exifKey | thumbnailKey(doc) | stableHash({ profile, userTemplates })` 加 logo 表的引用；`thumbnailKey` 按内容，不含模板会换掉的部分（底色、留白、目标、导出、边框实例），比例和照片样式算用户自己的（`frameCommands.ownCanvas`）。`useFrameResources` 读回来相等的 EXIF、水印档案、用户模板留旧对象（`useTracked`），所以画板的面板再出现不重做，换作者名、logo、存模板、改照片上的字（200 ms 防抖）才重做（N23）；`getFrameThumbsMade()` 数做过、显示了的套数。`settle` 每一轮只排一次。已知：没有和编辑器逐像素比；新照片的一套画好之前面板还显示上一张的（同 R2 之前）。整套 32 张、24 MP 的照片中位数 87 ms（R2 之前 72 ms，门槛 1.5 倍即 108 ms），主线程没有长任务（M6，只在这台 Mac 上量）。
- R4 起（C6）缩略图的底稿从 `usePlainLayer` 的 `plain.draw()` 画（计划的 `layer`/`plain`），键里的照片部分是 `plain.key`。R4 起（C7）缩略图也画深度：有深度场、而且照片上有图层在主体后面时，`useFrameTool` 把场交给 `drawThumbnails`，计划的 `env.depth` 由 `thumbnailDepth(doc, small)` 给（5.3），主体后面的字在缩略图里也在后面；换场只在有图层在主体后面时重做。macOS 12 的构建没有深度引擎，那里照旧画在前面（同舞台）。R4 的 bench（`deep.js` 的 `thumbs`，p24，一个测试深度场加一行在主体后面的字，30 个模板）：C7 上中位 532 / 537 ms（两轮），C0 上 515 / 523 ms，没有长任务和 LoAF；这个数是从进边框工具量起，和上面的 87 ms 不是一种量法，R4 的门槛按 1.25 倍（约 645 ms）定。
- 图层面板照片行的 20 px 小图（U2 的 C8，`layers/PhotoThumb.jsx`）和模板缩略图共用 `render/thumbPhoto.js`（`thumbPhoto`、`THUMB_WIDTH` 260，从 `state/useFrameTool.js` 原样挪出）：键是同一个 `layoutKey`，源是 plain（R4 之前是 `usePlainPreview` 的 `layoutPlain`，R4 起是 `usePlainLayer` 的 `draw()`；预览的像素，20 px 够用），GPU 上缩到 260 px，经 `inMemoryCopy` 在 worker 里读回，只把内存里的那份画到行上 40×40 的画布（显示 20 px）。键停下 200 ms 后才画，画过的键不再画；拖动、sharp 底图来去、打字、挪图层都不重画；图层面板收起时不画。`getLayerThumbsMade()` 数画过几张。照片以外的行照旧是 14 px 图标。
- LUT 缩略图：计划的 `layer`/`before-lut`，280 px，按 contentKey0 记，在 worker 里读回，逐个 LUT 调色（5.5）。
- 目录里输出文件的预览：sidecar 在注册时生成；同一路径换了内容就重新生成（N7）。RC1 起，写进新的大小和时间的那个事务就把旧预览标成要重做，登记做到一半断了也不会一直显示旧图。

### 5.8 事件与失效

| 事件 | 变化的键 | 结果 |
|---|---|---|
| 文件被替换或 EXIF 被改写 | renditionKey；layoutKey（`env.renditions`、`env.exif`） | 这个源的派生全部未命中，重排；文档照样能用，`fingerprint` 提示变化 |
| RAW 渲染件切换 | renditionKey；layoutKey（`env.renditions`、`env.exif`） | 内容类重算，重排；深度按 5.3 查找、挪用或清掉 |
| 转向、镜像、拉直、裁剪某个图片图层 | 它的 geometryKey、layoutKey | 它的 plain、图片组渲染重算；重排（是主图时画板重新贴合）；深度场不动；贴纸选区清掉（只改裁剪时留着，5.4） |
| 调 LUT 或其他调整 | 它的 adjustKey | 它的 plain、图片组渲染重算；派生底色、自动配色跟着变 |
| 照片换来源：重绘做完、「用这一版」、存为新版本，撤销、重做跨过它（U4） | renditionKey、它的 geometryKey、depthKey；形状不同时 layoutKey | 换上去之前先备好：那张图解码，LUT 调好，主体后面有图层时深度算好，要照片取色时取好（`state/photoLook.js`）；然后在一次提交里换文档和画面，缓存里都有的下一帧就换。拉近看的清晰局部、按像素定的字色约 150 ms 后到（8.10） |
| 改附着节点 | finishedKey；影响位置的字段变时加 layoutKey | 只重算这个图片组；layoutKey 变时重排 |
| 改画板、实例、画板上的节点 | layoutKey；不影响位置的字段（纯色底色、不透明度、照片样式等）不进键 | 重排和重画画板，或只重画；图片的 plain 不动 |
| 换模型 / 升级原生工具 | modelKey / DEPTH_PIPELINE_VERSION | 深度重算（每张一次） |
| 羽化、遮挡阈值 z | alpha 键；舞台上是遮好的图的键（5.1） | 重算遮罩和这个图片组；舞台上只重做主体后面的这些节点 |
| 视口变化（平移、缩放、改窗口大小、换 DPR） | 无（舞台画布的尺寸键另算，5.1） | 只重算视图矩阵；有边框时舞台的两张画布（底图和图层）先按同一个映射 CSS 拉伸到排版的框上，尺寸停下 150 ms 后舞台换到新宽度的导出格子上（R5 的 C5b：`state/useStageWidth.js` 定宽度，新计划，底图画一次、图层按新密度做一次），平移不画、宽度不变；超过照片原尺寸时照旧按原尺寸计划拉伸（`render/artboardBacking.js`）；格子过了画布的上限（长边 4096、16 MP）时（R5 的 C6b）底图是原尺寸计划在上限以内拉伸，缩放不重画，舞台上看得见的部分另画在格子上（视口画布，6.6），平移过了它的边距停 150 ms 再画；过了上限的图层画看得见的一块，停 150 ms 再做（R5 的 C6a，见第 11 节 R5 的 C6 一条）；没边框时 backing 是档的像素，只走 CSS；没边框时图层画布缩放中也按 CSS 从上一次画的拉伸（`LAYER_CANVAS_FALLBACKS` 的 `zoomTransform`），停 150 ms 后按新密度做一次，平移只挪、不重做；改窗口大小时从旧图拉伸着画，停 150 ms 再做；换 DPR 当场重做 |
| 拖动、转、改不透明度、文字背景（图层，R5 起） | 无（图的键不含位置、角度、不透明度和背景，5.1） | 图层画布在命中框挪动的同一次提交里按各节点的图重摆一次，不做新图；蒙层每次直接画；主体后面的按整像素挪，不到一个像素时停 150 ms 再在新位置重做 |
| 改半透明的组的透明度，整组一起挪（U3） | 组的画布的键（里面每一个从哪张图画、它的字段、离第一个多远、在哪些里层组里） | 只把组的画布换个地方、换个透明度画一次；整组挪了不到一个像素时先按整像素挪，停 150 ms 再在新位置合一次；里面的一个变了才重合。透明度 100 的组没有画布 |
| 改一个图层的内容（字、字体、字号、效果、贴纸的缩放和描边） | 它的图的键 | 只重做这个节点；内容一样的节点共用一张图 |
| 用手柄改大小：带描边、阴影或发光的贴纸，带阴影或发光的文字 | 同上 | 按住期间从旧图拉伸着画，停 150 ms 后按新大小做一次（乙6、`holdTextResize`）；别的文字、面板上改的字号每一步都做 |
| 打字（R5 的 C5、C5c） | 草稿的字（合成器的 `setDraft`）；打字时的样子（`render/editedLook.js`：不带阴影、发光、描边，填充 ≤ 10% 不透明时留描边） | 当场做那一个节点，不看预算；打完字放掉草稿，按文档画，一次画里没有那个文字的节点（拿走了、藏起了）时也放掉（C7f）；没改字退出时直接画留着的带效果的那张 |
| 字体载好（`document.fonts` 的 `loadingdone`） | 无；只退掉 `provisional` 的条目 | 只重做字体没载好时做的、现在它的字体载好了的图，重做好之前照旧画旧的；打开字体菜单载预览不重做（184 第 11 条） |
| 贴纸的图解码完（合成器的 `pictureLoaded`） | 这条路径的代数（只有编了号的路径，5.1） | 只重做用这张图的节点；没来之前不画（184 第 10 条） |
| 关编辑器 | 无 | 合成器在下一个任务里放掉所有的图、路径编号和代数（`release()`；StrictMode 在同一个任务里卸了又挂上时留着） |

## 6. 渲染

### 6.1 计划

```js
// render/renderPlan.js：纯函数，无 DOM；排版结果（4.7）和文字测量由调用方给
planDocument(doc, layout, target, env) => DocPlan
target =
  | { kind: "export", native? }                 // 整张画板，全分辨率；native: true 时不管导出尺寸、按原尺寸（R3：切片、拆图的舞台图）
  | { kind: "view", scale }                     // 画布预览（R4：原尺寸导出 × scale）
  | { kind: "view", width }                     // 有边框的舞台（R5 的 C5b：W 宽的导出的格子）
  | { kind: "thumbnail", maxEdge }
  | { kind: "layer", id, stage: "geometry" | "before-lut" | "plain" | "finished", region?, maxEdge?, tier? }
      // 单个图片图层：贴纸检测（geometry）、LUT 缩略图底图（before-lut）、取样（plain）、机模屏幕与缩略图（finished，R4 没做）
DocPlan = {
  size: { w, h },                               // rasterize 给的整数
  need: { kinds, slots, processes },            // 选执行器用（6.4）
  fill: { kind, color | gradient | { from: ImagePlan, mode, blur, angle } } | null,
  ops: Op[],                                    // 按绘制顺序
  encode,
}
Op =
  | { op: "image", id, image: ImagePlan, place /* 这个图层的 S3 px → 目标 px */, clip, style: { radiusPx, shadowPx } | null, opacity }
  | { op: "text", id, resolved, quad, opacity }
  | { op: "shape", id, resolved, opacity }
  | { op: "begin", id, opacity }                 // 组：透明度小于 100 时先画进离屏层（U3）；裁切组以后加 clip
  | { op: "end", id }
  | { op: "ref", of /* 图片图层 id */, place, clip }       // 机模叠放布局：显示屏上再画一次那张图的图片组渲染
ImagePlan = {                                   // 上一版的 PhotoPlan，每个图片图层一份
  size: { w, h },                               // 这个图层的 S3 在目标尺度下的整数尺寸
  process,
  source: { ref, tier: "preview" | "full", matrix /* S1 px → S3 px */, clip, exactBlit, sharp },   // R4：tier 是源的，从来不是 "roi"；ROI 由画的人挑（pickPicture）
  adjust: [{ slot, kind, params, strength, mask: ResolvedMask | null, at: "source" | "after-geometry" }],
  children: Op[],                               // 照片上的模板元素在前，然后是附着节点；坐标是这个图层的 S3 px
  masks: { [childId]: ResolvedMask },           // 附着节点的 occlusion
  keys: { contentKey, finishedKey },
}
ResolvedMask = { ref, key, params, matrix /* 蒙版栅格 px → S3 px，派生类已乘 placement */, clip }
```

计划里没有任何 canvas、WebGL 或 sharp 的调用；建计划不看执行器。

R2 实现的（`render/renderPlan.js`，比上面的草图窄；R4 加了 `view` 和 `layer`）：
- 目标是 `export`、`thumbnail`（C9，5.7）、`view`、`layer`（R4）；别的（包括原来留给 R3 的 `slice`）抛「there is no target」。裁切组在哪儿都抛错（`refuseClips`），普通组 U3 起照画。
- 组（U3）：透明度 100 的组在计划里不留痕迹，只有里面的东西，所以没有半透明组的文档，计划和存出来的文件与 U3 之前逐字节相同。透明度小于 100、而且里面有东西画的组，画板上的写成 `{ op: "begin", id, opacity }` 到 `{ op: "end", id }` 之间的一段；里面每一个另带 `within`（`[{ id, opacity }]`，从最外层的组起）。照片的 `children` 里没有 `begin`、`end`，只有 `within`。
- `{ kind: "view", scale }`（R4）：原尺寸导出（`native`）乘 `scale`：`exportOf(…, { atOwn: true })`，`shrink = (env.shrink ?? 1) × scale`，`encode` 为 null；除 `target`、`encode` 外和 `planDocument(d, l, { kind: "export", native: true }, { ...env, shrink: scale })` 逐字段相等（全部语料 × `scale` ∈ {1, 0.37, 0.05} 的单测）。`behind`、`latticeOf`、`boardNodesOf` 照旧，所以 `view` 计划里有图层 op、有深度遮罩（拆图要画它们）。计划不挑档、不看屏幕：`env.sources[sid]` 永远给 S1，ROI 到了、换了档计划不变，照片不会挪半个像素；`scale` 对一份计划是定的，不跟档、窗口、缩放、DPR 走：`renderPreviewAt(scale)` 有边框时按 `scale = 1` 规划、画的时候拉到 backing 的像素（6.6），拆图按舞台的长边定（8.9）。
- `{ kind: "view", width: W }`（R5 的 C5b）：存成 W 宽（`export.scale = { mode: "width", px: W }`）的文件的计划，`exportOf` 按传进来的 `asked` 定大小、不读文档的 `export`；除 `target`、`encode` 外和那份导出计划逐字段相等（语料 × 每份约 10 个宽度的单测）。W 到了照片原尺寸就是 `{ kind: "view", scale: 1 }`。`width` 和 `scale` 不能同给，W 要是正整数（否则 `RangeError`）。保存从来不传 `asked` 和 `width`，所以存的文件逐字节不变。有边框的舞台用它（`render/stageLattice.js` 的 `stagePlanOf`、`latticeWidthOf`）：W 是画板在屏幕上的设备像素宽，到了原尺寸时不按宽度规划（`null`，照旧原尺寸计划拉伸）。长边过 4096 或过 16 MP 时 C5b 也不按宽度规划，R5 的 C6b 起照样按宽度规划：格子画不进一张画布（`latticeStretched`，`stageBoxOf` 给 `windowed`），舞台在格子上画看得见的那一块（视口画布，6.6），下面是原尺寸计划拉伸。计划代价（全部语料，各取 50 次的平均）：`export` 中位 0.0133 ms、`view` 中位 0.0103 ms，最慢都在 0.06 ms 以内。
- 档由画的人挑（R4）：`render/pickPicture.js` 的 `picturesOf`、`pickPicture`、`pickTier`（规则从 `plainPreview` 搬来）：清晰的 ROI 栅格只在它盖住看到的部分、显示 LUT 时它的调色图也到了才用，否则用预览档；一帧里不露没调色、没清晰的图。每种档给 `{ base, graded, toS1, turned, tier, key }`，`turned` 是转过、镜像过的那一份（舞台 photo 模式 1:1 画它）。
- 没裁的整张照片（R4）：裁剪、贴纸、AI 和没边框的窗口视图显示整张转过的照片，是另一份文档：`doc/photoView.js` 的 `photoViewOf(doc)` → `{ doc, layout, key }`（照片只留转向、镜像和调整，画板贴合、没有留白、比例、相机和节点；按画板、照片、源、转向、镜像、调整、process 记最近 4 份）。舞台不拿它的计划来画（画的是 `turned`），只用它的键和大小；按它的计划在预览上画（`image.source.matrix · toS1`）就是 `transformedPreview`，是整数的 D4，不重采样（单测钉住逐像素相等）。
- `{ kind: "layer", id, stage, region?, maxEdge?, tier? }`（R4）：只有图片一个 op（`fill.drawn` 为假，`encode` 为 null，除 `plain` 外 `adjust` 为空，带一个 `tooSmall`）。`id` 默认照片的 id（U4 没有用到别的图片图层，照旧），给别的 id 抛错（还只有照片能单画）。三档：`geometry`（贴纸检测，`planRegion`，`region` 可选，长边 ≤ 4096，5.4）；`before-lut`（LUT 缩略图底图，不带 `region`，`maxEdge` 必给，不放大、不调色，5.5）；`plain`（`tier: { w, h }` 必给，转过的预览档的像素尺寸；按 `pictureCutOf` 切，由 `previewContent` 切出来、不经矩阵，5.6）。`finished`（机模屏幕与缩略图的图片组渲染）R4 没做，抛「not yet」。`canvas2d.paint` 画 `geometry`、`before-lut` 时不管给的图有没有调色都按强度 0；`plain` 遇到 ROI 档或尺寸不是 `tier` 的图抛 RangeError。
- 拆图的后台解码（R4 的 C5，`render/blockDecode.js`、`blockDecodeWorker.js`：在 worker 里按文件的字节只解那一块，`createImageBitmap` 裁剪加缩放）写了、八种 EXIF 方向都有单测，164 在 macOS 上经后门 `setSplitBlockDecode` 打开它、八个方向逐个对另存为（R4 第二轮审阅后），但哪个平台都没开（`EditorOverlay.jsx` 的 `BLOCK_DECODE_PLATFORMS` 是空的）：应用里照片打开时已经整张解码过，在 macOS 上量，后台解码比主线程画整张晚约 100 ms、内存峰值高约 100 MB（1 亿像素裁到 30%：到清晰 417 / 443 ms 对 R4 之前的 302 到 329 ms，渲染进程峰值约 920 MB 对 594 到 821 MB），只省掉主线程那一下约 290 ms 的长任务。照计划的退路不开，开不开交产品负责人。网页版、Windows 本来就不开。Chromium 150 的两个坑记在 `blockDecode.js`：EXIF 6、8 的裁剪框要关于照片中心反射一次（框在正立的 S1 里，不在文件存的像素里）；`bitmaprenderer` 会把方向 5 到 8 的位图拉伸，所以转过的文件在 worker 里重画一遍。块都在一个 worker 里解（0cdc8e44）：第一块时建，答过以后不结束（转过的文件在那里画过画布，有 GPU 上下文；结束这样的 worker 要在结束它的线程上等 GPU 进程）。一块过了期限（15 s）没答，而且这块交出去以后 worker 什么都没发回来过（别的块的答、读不出来的消息都算发回来），就当它卡住：之后 15 s 里、它答出任何东西之前，要的块马上拒，调用方画整张解码的图，不再每块各等 15 s；过了这 15 s，只交给它一块试，这块等着的时候别的照样拒；答了就接着用，这块也过了期限就再拒 15 s。真卡死的 worker 每 30 s 只让一块白等一次（它自己等 15 s，再拒 15 s），只是慢的过后还能用（#615 的审阅；之前一直拒到它答，块要是永远不答，或者答成读不出来的消息，这次打开应用里就再不解块了。edc63190 只在期限以后才把读不出来的消息算作答：期限以前来的，或者这块交出去以后 worker 答了别的块，到期还是当它卡住、白拒 15 s；拒完以后也不只交一块，到第一块的期限之前要的块都交给它、各等 15 s。c4b3fa2a 之后的审阅指出这两处，6bd08a57 改了，单测三条）。
- 切片不是计划的目标（R3）：导出目标画一次整张画板，按画板格子上的整数窗口切成 N 张（`doc/slices.js` 的 `sliceWindows` = `shared/splitGeometry.mjs` 的 `windowsOf(boxToPx(region, w, h), count)`，两个进程共用）。R3 不做逐片的目标：执行器先按照片自己的像素切出整块内容（`executors/canvas2d.js` 的 `contentOf`），没有只画一个窗口的入口，拉直时逐片切和整张另存为的像素也对不上；整张画一次，峰值和另存为相当（R3 的 M3：1 亿像素走画布切 10 片，新开的应用里 1.4 秒左右、内存 +0.8 到 1.1 GB，另存为 1.9 到 2.6 秒、+1.0 到 2.8 GB）。
- 导出目标的 `native: true`（R3，D5）：`exportOf` 不看文档的导出尺寸，直接给 `{ scale: native, pxPerR: nativePxPerROf(…) }`。不能只把文档的 `board.export.scale` 换成原尺寸：画板上有第二个节点（模板、机模，隐藏的也算）时编辑器的排版带着照片的像素，`exportOf` 取的是排版里存的，切出来仍是选的长边。切片和拆图的舞台图都用它；`exportPixelsOf(…, { native: true })` 是同一个格子（拆图里头部的读数）。
- `DocPlan = { target, size, fill: { drawn, fill }, ops, encode: { format, quality }, layout, exportScale, shrink, need: { process, adjustments, masks } }`。`size` 是 `latticeOf` 的整数（4.7 第 6 步）。`fill.fill` 是画板自己的底色（文档里的那个对象），`fill.drawn` 就是 `canvasActive({ pad, aspect, mockup })`：没有留白、比例、相机时底色和照片样式都不画（同 R2 之前）。`layout` 是给进来的那份排版，节点的字、logo、颜色、框都从它读。`shrink` 是画布放不下时缩小的倍数（4.5）。
- `ops`：画相机时先是 `{ op: "camera", spec, asset }`，然后按画板 children 的次序：照片 `{ op: "image", … }`（文档合法时在最前，`driver-order`）、画板上的节点 `{ op: "node", id, from: "element" | "placed", node }`。整个在画板外的画板节点（`isOffBoard`）不进计划（C6，问题 8）；附着节点按画出来的四边形投影到画板，整个在外的也不进（`offBoardIds`，要 env 的 `measure`，没给时照旧画；审阅后补的，见第 11 节 R2 落地第 20 条）。组里的一个一个判。R4 起贴纸按画出来的形状算在不在外（env 的 `pictureSize`：编辑器的保存经 `buildSave` 给排版 env 的，拆图的 `stagePlanOf` 也给；手写字按墨迹）；没给时（Agent 的 recipe、语料）照旧，`saveCorpus.calls.json` 不变。图的形状和图层自己的 `natural` 不同的贴纸因此有一处行为变化：它的图整个出了照片（画板）时，附着的会挪到画板上，保存时会被丢掉。
- 照片那一项带 `source: { sid, tier, edit, sharp, lattice, cut, matrix, exactBlit }`、`s1`、`geometry`、`place`、`short`、`k`、`toTarget`、`style`、`adjust`、`children`（附着节点）和 `masks.depth: { feather, matrix, clip }`（执行器不用再算 `frames`）；`imageOf(plan)` 取它。`renderContent` 收计划的 `cut`；内容和输出尺寸不同时 `canvas2d` 先拷到一张那么大的画布上。
- 选执行器看 `need`：先看 `process` 版本，再看 `adjustmentProblem`（`shared/editDocument.mjs`，`normalizeDoc` 和 `selectExecutor` 共用的一个回答：`unknown-adjustment`、`unimplemented-adjustment`、`newer-adjustment`、`no-executor`），再看蒙版；只看启用了的调整。`capabilities` 在 macOS 12 上没有深度，在网页上没有深度和 LUT，那里 `selectExecutor` 会拒绝这样的文档（那些构建做不出这样的文档，碰不到）。
- 导出比例只有一个出处：`render/renderPlan.js` 的 `exportOf(doc, layout, s1)`，给存的比例和 px/R（`{ scale, pxPerR }`）。计划的 `exportScale`、`latticeOf` 的 `scale` 和 `pxPerR`、画板行和头部的像素（`exportPixelsOf`）、保存的参数和「覆盖」灰不灰（`savedScaleOf`，`saveArgs.savedEdit` 的 `exportScale`、`useEditorSave` 的 `exportNative`）都经它。U2 起 `width`、`long-edge` 按整数像素封在原尺寸上限（3.3）：原尺寸是按 `nativePxPerROf` 排的格子（`ownLattice`），界面上灰掉的块按的 `layers/exportSize.js` 的 `exportLimitOf` 是同一个格子的长边。`native`、`factor` 和不知道照片像素时退回 `doc/layout.js`：px/R 是 `exportScaleOf`（`layers/exportSize.js` 算不出整数时也用，带相机的封顶 `nativeScale` 也在里面），存的比例是那里的 `savedScaleOf`（`effectiveScale`，在 R 里封）。
- 画在照片上、画板上的图层由 `render/drawables.js` 的 `drawablesOf(plan, { layout, blobs })` 给成「画出来的节点」（R6 起；`drawnNode`），画法（`drawLayers`、`layerRaster`、舞台的合成器、描边和深度的预览）收的都是它：类型是节点自己的 `text`、`image`、`shape`，只有画它用得着的字段（`DRAWN_FIELDS`），改名、锁定、钉边不会让它变成另一个对象，也就不会重画。样子取自 `doc/seenNodes.js`；图片是 `src`（路径或 `data:` URL）和 `natural`，蒙层是它盖住的框 `rect`，在主体后面的带 `z`。位置经 M(S3 → 目标 px) 投影，尺寸在 `nodeSizes.sizesOnTarget` 里按固定的次序一个一个乘：换个次序末位就不同，`drawLayers` 的 `Math.ceil` 会翻一个像素。每一项是 `{ id, layer, within? }`（U3）。没有计划、要整份文档看得见的图层在输出上的样子时用 `outputNodes(doc, ctx)`（画布的命中框，也含整个在画板外的）。

`saveDocument(doc, env, target)`（`render/saveDocument.js`）存一份文档：
- `env = { layout, sources: { [sid]: { picture, pixelPath, version } }, depth, blobs, pictures, grade, mockupImage, api, capabilities }`。`layout` 由调用方排好给（编辑器给 `layoutRef.current`），没有 `layoutEnv`。
- `target = { savePath, format, quality, originPath, metadataPath, register: "best-effort" | "required", overwrite: { id, restore } | null, tooLargeLabel, slices: { savePaths, onProgress } | null }`。格式取 `target.format` 或保存路径（`exportFormatForTarget`），不读 `doc.encode.format`；质量取 `target.quality ?? doc.encode.quality ?? 92`。
- 返回 `{ assetId, asset, catalog, path, width, height, route: "sharp" | "canvas" | "original", encode, smaller }`。
- 切片（R3，`target.slices`，`saveSlices`）：每片一个路径，从左到右，格式取第一个的；`onProgress(n)` 在第 n 片写完、登记完以后。和 `overwrite` 一起给抛 RangeError；没有图抛「Image not loaded」；窗口不到 1 px（`sliceWindows` 为 null）、路径数和片数不等也抛 RangeError。计划是 `{ kind: "export", native: true }`。能走 sharp（6.5）就交主进程切；失败、源文件换了，和另存为一样退到画布（D9，`console.error("[saveSlices] Native sharp cut failed, falling back to canvas:")`）。画布路画一次，超过画布上限时整张画小、窗口在画小的格子上按同一个区域和片数重算；每片经 `encodeOutput` 的 `rect` 只编那一块，再 `saveImage`（带 RAW 的 `exifPath`）。返回 `{ files: [{ path, width, height, index, assetId, asset }], route, windows, board, smaller, encode }`；sharp 路的 `board`、`windows` 是主进程按它自己的输出算的；`smaller` 是 `{ w, h, panel: { w: [最窄, 最宽], h } }`，图比原图小（降采样或画小了）时才有。
- 走 sharp 的条件见 6.5；sharp 失败照旧退到画布（`console.error` 的文案照旧）。画布路径要的只有 `picture`。覆盖交给主进程（`overwriteOriginal`），画布路径没有退路。`register: "required"`（Agent 的）登记失败就抛错，`"best-effort"`（编辑器的）只警告。
- 编码经 `render/encodeOutput.js`：1 到 100 换成 `encodeCanvas`、`canvasToBlob` 的 0 到 1（PNG 不给，92 正好是原来的 0.92）；有 `processAndSave` 时（`mainEncodes`）桌面的 WebP 在页里编成无损 PNG，交主进程按要的质量编一次（C5，`lastEncode().format` 说页里编成了什么），网页版照旧在页里编。`workspace:save-image` 收 4 个参数，第 4 个是 `{ quality }`，覆盖的两条路也带 `quality`。
- e2e 后门 `traceNextSave` 记它的步骤：start、fonts loaded、decoded、cut、composed、encoded、written（sharp 路只记 start）。

### 6.2 每个图片图层的管线

1. 内容：源经 `source.matrix` 重采样到这个图层的 S3 栅格（`exactBlit` 时整数拷贝；只有 D4 时沿用 `buildTransformedCanvas` 的两步，先转出整幅再整数裁切，保住 e2e 111 的逐像素比较；有角度时单矩阵一次重采样）。
2. 调整：按 3.6 的槽位执行 `adjust`。这时的栅格就是 plain。
3. 子节点：照片上的模板元素（scrim 等）先画，然后按顺序画附着节点，不调色；带 `occlusion` 的节点按投影后的蒙版挖掉被遮的部分（今天只有深度，`destination-out`，5.3），S3 内容框外不挖。子节点超出 S3 时，按 13.3 第 26 项不裁：图片组的栅格扩到 S3 与子节点外接框的并集，plain 画在其中的偏移处（以后加了 `clipChildren` 开关并打开时，栅格就是 S3）。这时的栅格就是图片组的渲染。
4. 合成到父节点：先画阴影（`style.shadow`，在框外），再按 `style.radius` 圆角裁切 plain（圆角只裁照片本身，不裁子节点，同今天：`composeArtboard` 里用 `clipToPhoto` 画照片，`saveImage` 之后才画图层），乘 `opacity`，经 `place` 画上去。`place` 是整数平移且缩放为 1、没有旋转时整数拷贝（`native` 导出的主图就是这样，保住「原样字节」）。

### 6.3 组和实例的合成

- 普通组（U3 做了）：子节点按顺序画；透明度小于 100 时先画进离屏层再整体乘透明度（否则重叠处会更透）。画的次序和开合只有一份，`render/drawInGroups.js` 的 `drawInGroups`，存文件和舞台共用，离屏画布各用各的：存文件时一个组一张和输出一样大的画布，画完就放掉（`canvas2d` 的 `paintLayers`）；舞台上最外层的组的画布留着，组里的东西没变时整组挪动、改组的透明度都只再画它一次（5.8，`layerCompositor` 的 `openGroup`），不算在合成器 96 MiB 的上限里，下一次画里没有这个组就放掉。主体后面的照样先挖掉再画进组。
- clip 组：保存状态、按框和圆角裁切、画子节点、恢复。还没做，计划遇到就抛错（6.1）。
- 实例：它在父节点里的位置决定它的画板元素画在哪一层；解析出来的画板元素按模板的顺序画在那里。挂在插槽图片上的元素进那个图片的 `children` 最前面（6.2 第 3 步）。
- 拼图实例：在实例的位置上按版式的格子顺序，每格按格子框和圆角裁切，画 `slots.cells` 引用的那张图的图片组渲染。被插槽引用的图片不在自己的数组位置上再画一次。
- 机模「屏幕」布局：插槽里的主图不在自己原来的位置画，改画在实例的屏幕 clip 里；顺序是屏幕底色（黑）、主图的图片组渲染（带一点出血）、反光、相机图（屏幕处挖空），与今天 `drawMockup` 相同（读代码报告）。「叠放」布局：主图照常画在画板上，相机图在上方，显示屏里是一个 `ref` 再画一次主图的图片组渲染。
- 屏幕布局里照片上的字画在相机图之上、不裁，长的字可以从屏幕伸出来压在机身上（R2 照今天做；产品负责人 2026-12-07 定，E1，和 13.3 第 26 项一致，159 第 5 条守着）；叠放布局的显示屏里是 plain（不带字）。状态（R4 之后）：叠放的显示屏仍是 plain，上面「`ref` 再画一次图片组渲染」照旧是目标，等 `layer` 目标的 `finished` 档（6.1）。上面「插槽里的主图……画在实例的屏幕 clip 里」只指主图本身，附着节点不裁进屏幕。
- 派生底色：画底色前先渲染 `from` 的 plain（取样尺寸见 5.6）。

示例（3.12）的绘制顺序：底色白 → 照片（内容 → LUT → 附着的 TOKYO（乘深度遮罩）、贴纸）→ 实例的机型文字和 logo → 签名。

### 6.4 执行器（同上一版 5.5）

```js
// render/executors/index.js
Executor = {
  name: "canvas2d" | "gpu",
  supports(need /* { kinds, slots, processes }，从文档推出 */) => { ok: true } | { ok: false, reason },
  run(plan, res, sink) => Promise<Raster | { savePath }>,   // sink = { kind: "raster" } | { kind: "file", savePath, encode }
}
// R4 起（C3）代码里是 { id, supports(need, { capabilities }) → null | reason, prepare, paint, run }：
//   prepare(plan, res, { layers }) → Promise<assets>   // 异步：字体、图层图片、相机图、解码，导出和缩略图再切 contentOf
//   paint(plan, assets, ctx, { layers, picture, strength, palette, camera }) → { fallback }   // 同步
//   run = prepare + 一张自己的画布 + paint + 出口，签名、返回和调用记录都没变
```
- 两半（R4）：`prepare` 按目标取资源：导出、缩略图同 R4 之前 `run` 的开头；`view` 计划只在 `layers: true`（只有拆图）时加载字体和图层图片，`layers: false` 什么都不加载；`layer` 计划什么都不加载。`paint` 同步画：`view`、`layer` 从 `picture`（`pickPicture` 给的档，已经释放了就用下面一档，`fallback` 说一声）经一个矩阵画（`render/drawView.js` 的 `paintPhoto`：`目标的缩放 · image.source.matrix · toS1`）；拆图带 LUT 时，`picture` 是先切好、调好的 `{ content, rect, place }`（#615：`cutPicture` 从预览档、ROI、后台解码的块按它们自己的像素切，`cutContent` 从整张解码的图按原像素切），按导出的画法画进 `place`；`rect` 是内容里裁剪那一块（不拉直、裁剪落在像素分数上时内容是它周围调好的整像素，8.9），不给就是整张，有边框时作 `composeArtboard` 的 `photoRect`；不给 `place` 时用这个计划自己的，所以软图的小计划也画同一张。这时不给 `palette`，取色底色由 `composeArtboard` 从这张内容（`rect` 那一块）取（它在内存里，取色不读 GPU）。`strength` 是 LUT 的强度（默认计划的），`palette` 是显式给的色板（不让 `composeArtboard` 从草稿读，那样每张新画布一次主线程读回），`camera` 是舞台自己加载的相机图。导出和缩略图的画法一笔没改，保存逐字节不变（R6 之后导出也收 `palette`，5.6）。
- 舞台不等 `prepare`（R4）：`PlanCanvas` 在布局 effect 里用手上有的同步画（档的图手上就有；相机图没到先画没相机的，到了再画一次），只有后到的东西（相机图、ROI、取样）触发下一次画；`ready` 只喂 `data-mockup-ready` 和 `getPlanCanvas().settled`，不决定画不画。`PlanCanvas`、拆图、`renderPreviewAt` 直接调 `canvas2d` 的两半，不经 `selectExecutor`（它会在没有深度的网页、macOS 12 上拒掉带深度遮罩的文档）。
- `composeArtboard` 拆成三个节点函数（R4 的 C3）：`drawFill`、`drawCamera`（返回相机是不是遮住照片）、`drawImageNode`（阴影、圆角裁切、照片）；`composeArtboard` 留成按原顺序调这三个的包装，调用记录（`render/testing/composeArtboard.calls.json`）一条没变。舞台、`renderPreviewAt` 有边框时在 backing 的像素里调它（`render/drawView.js` 的 `drawFramed`），不在 `setTransform` 下按原尺寸坐标调：阴影的模糊不随变换缩放。
- 预览的调色仍是 CPU（R4 查过、没改）：`lutPool` 的 worker，编辑器里没有 GPU 调色器，`docs/lut-plan.md` 定了不用 WebGL；也不把屏幕上的画布交给 worker（底图和图层画布要同一帧动）。
- `canvas2d`：R2 的执行器，8 位 sRGB，实现 process 1；调整只支持第 5 槽的 LUT，沿用 `features/lut/renderer/lut/lutPool.js` 的 `gradeCanvas`（主线程按行带 `getImageData`，每带交给一个 Worker，最多 4 个，预览只用 1 个，Worker 起不来时在主线程算，已核对）；文字、贴纸用 `render/drawLayers.js`。R5 起（C2）一个节点分三段画（`render/layerRaster.js`）：`beginLayer(ctx, layer, W, px, py)` 在目标上定位置、转角、贴纸的不透明度、文字的字体和背景，量好字；`rasterLayer(layer, W, head)` 只在自己的画布上画，文字的字形，或带描边的贴纸，再把发光和阴影压在下面；`finishLayer(ctx, raster, layer, px, py)` 回到目标上加文字的不透明度，画上去，还原。文件（`drawLayersOnCanvas`）每个节点三段都调，画完放掉（`release: true`）。发光和阴影只有这一种压法，舞台和文件都在 `rasterLayer` 里压（R6 起，2026-12-15 审查的 CR-1；之前文件在 `finishLayer` 里、不透明度之后压，像素一样）；`press: false` 只有舞台的合成器给它过了上限的块和垫底的整图用，阴影由它自己放到下面。C2 拆成三段时保存的调用一个没变（`render/testing/` 的 `saveCorpus.calls.json`、`composeArtboard.calls.json`、`stickerOutline.calls.json` 没动）。`layerRaster.calls.json` 是 C2 新加的（13 种图层按 C1 的代码记的调用，三段手调也得出同样的）；`saveCorpus.calls.json` 在 C1 重算了画字的条目（42ba4d4b、6bbba98b），C4b 加了一条（a0dfff6a，`edge/4032x3024/pad-text`）；R6 的 CR-1 把它和 `layerRaster.calls.json` 重写了一次，每个带发光或阴影的文字有一次 `globalAlpha` 挪到压完之后，别的调用没动。超过画布上限的文字、贴纸（main 的 #674，合并时移进来，ee493fb8）：文件只画落在目标上的那一块（`render/layerCut.js`；`fileCutOf` 再加上阴影够得着的），连那一块也放不下时抛 `LayerTooLarge`。贴纸的那一块在什么都没画以前算；文字的由 `beginLayer(…, { cutTo })` 在量好字以后、画背景以前算，抛错时先还原目标；那一块是空的就不画（文字只画背景）。`rasterLayer(…, { cut })` 只画那一块，它的阴影也在那里压。放得下的图一个调用都没多。舞台过了上限的块（C6）也是一块，阴影由合成器放在它下面。舞台的合成器在 `rasterLayer` 里压好效果、留下那张图，命中时只调 `beginLayer` 和 `finishLayer`；它和 `PlanCanvas` 一样直接调，不经 `selectExecutor`。字照页面的排法画（甲1 = B，C1）：`textRendering` 是 `"geometricPrecision"`（`TEXT_RENDERING`，屏幕外的画布上没有 macOS 的字体平滑），基线照页面按设备像素取整（`lineBaselines`），不转的字落在整像素上。
- `gpu`：之后的路线，不在本次迁移里。WebGPU 优先、退路 WebGL2（16 位浮点渲染目标要扩展，可用性要实测）；全分辨率导出按瓦片；文字仍用 Canvas 2D 画成位图再作为纹理合成；要在测得的误差上限内复现 process 1。
- 选择：每份文档选一次，看文档里所有图片图层启用的调整的 kind、槽和 `process`，取第一个 `supports` 的执行器。同一份文档的预览和保存用同一个执行器；保存中途失败就报错说明原因，不悄悄换执行器；没有任何执行器支持时文档只读打开（3.11）。

### 6.5 sharp 原生路径（只用于保存，不是执行器）

条件（R2 实现的，`render/sharpRoute.js` 的 `sharpArgsOf`）：有 `processAndSave`、有文件；计划里除照片外没有画出来的节点（不透明度 0 的蒙层也算画出来，107、111 靠它走画布；整个在画板外的画板节点不算，C6）；底色不画（`canvasActive({ pad, aspect, mockup })` 为假：设了比例就走画布；三样都没有时 `style` 不画、也不挡 sharp）；没有调色（`grade`）；导出解析成照片的原生像素（`board.export.scale` 是 native，或 factor 1）、没有相机；`plan.shrink` 为 1；切的框有采样网格（`lattice` 不为 null，框超出照片的走画布，K6）。这正是「打开照片、裁剪转向拉直、保存」的常见情况。这时 sharp 适配器从 `ImagePlan.source.sharp` 推出 `processAndSave` 的 `{ transform: { quarterTurns, freeAngle, flipX, flipY, crop, lattice }, quality, metadataPath }`，主进程执行：`rotate(90q).flop()`（与 EXIF 复合后，方向按 `orientationOf`，4.5），有角度时照旧 raw 往返、`rotate(angle)`、`extract`。
- 带 `lattice: { expected }` 时主进程按文件自己的尺寸调 `sharpLattice`（`electron/ipc/saveFile.js` 的 `latticeOfFile`），和渲染端给的 `expected` 不一致就记 `[process-and-save] lattice mismatch: …` 并用自己的；转过的文件尺寸或外接框和网格对不上时也记 mismatch，退回今天的取整。`expected` 在源不是文件自己的像素（预览档）时为 null。不带 `lattice` 的调用（`crop_assets`、`saveGeometry`）RC1 起也由主进程按文件自己的尺寸算 `sharpLattice`，`lattice` 只是拿来核对的；退回旧取整的只剩拉直时外接框对不上这一种，计数（`register()` 返回的 `oldRoundings`），`AFTERFRAME_TEST_API=1` 时报错（`strictRounding`）。拆图 R3 起带（下面）。覆盖的两条路（`electron/ipc/overwrite.js` 的 `{ transform }`、`{ bytes }`）也带 `lattice` 和 `quality`。
- `metadataPath`：读 EXIF、XMP 的文件和读像素的不是同一个时给（RAW 的渲染件，C7），只读它的 EXIF 并进去；读不到记 `[process-and-save] no EXIF read from …`，照存。
- 16 位、没有色彩配置的 RGB 和灰度照片（sharp 的 `space` 是 `rgb16`、`grey16`）：`buildRegionPipeline` 先 `pipelineColourspace("srgb")`，按 sRGB 转，和编辑器看到的一样（R3 起）。之前 libvips 把 16 位的 RGB 当成别的色彩空间，没拉直的存出来颜色偏；灰度的、拉直过的（先经 PNG 往返）本来就对，存出来不变（12-07 拿合成的 16 位 PNG 直接对 sharp 试过；灰度的没有测试）。带配置的照片和 CMYK 照旧。经 `processAndSave` 的另存为都跟着变，MCP 的 `crop_assets` 也是；切片走同一条管线，也一样。覆盖也经 `buildRegionPipeline`，但 16 位的照片不让覆盖（9.7），不受影响。
- 「导出是 native」这一条留着：U2 的「长边 2048」不走 sharp（只在导出解析成原生、没有相机时给参数）。

切片（R3）在同样的条件下走 `processAndSavePanels`（`sharpArgsOf(plan, { method: "processAndSavePanels", … })`，计划是原尺寸的导出目标）：
- 渲染端交 `sharpArgsOf` 给的 `transform`（含 `lattice.expected`）、画板归一化的 `region`（读时修整过的，3.3）、`count`、`quality`、`metadataPath`；`expected` 有值时再给 `size`（计划的画板整数尺寸）。
- 主进程（`electron/ipc/saveFile.js` 的 `cutSlices`）跑和另存为同一条 `buildRegionPipeline`，`raw()` 一次。`raw()` 之前和另存为的 `encodeRegion` 一样先 `keepMetadata().withMetadata({ orientation: 1 })`，读出来的是另存为编码时的颜色：直接 `raw()` 时，带色彩配置的 16 位照片读出来是另一种颜色。然后在自己的输出尺寸上用共用的 `windowsOf(boxToPx(region, w, h), count)` 算窗口，`windowsTile` 再核一次是不是正好铺满；元数据只读一次（`readSourceParts`，各片共用，2026-11-28 评估的 B6）；每片取成 PNG 交 `writeImageWithSourceMetadata` 按格式编；返回 `{ size, panels: [{ path, width, height, index, window }] }`。两个进程用同一份 `windowsOf`，尺寸相等时窗口就相等，sharp 切的和画布切的是同一批像素（M1：PNG 时和整张另存为的那一块逐像素相等）。
- `expected` 有值（图是文件自己的像素）：`buildRegionPipeline` 以 `strict` 跑，文件的格子和 `expected` 对不上，或输出尺寸不等于 `size`，就抛 `lattice-mismatch`，渲染端退到画布（D9），不像另存为那样记日志、用自己的：用自己的会让文件和面板读数差一个像素。`latticeOfFile` 对另存为照 R2。
- `expected` 为 null（图不是文件自己的像素：解码失败、只拿到预览大小的图）：不核尺寸，在文件的原尺寸上算窗口、切（R3 之前也是 sharp 按原尺寸切）。读数是那张小图的整数，文件是原尺寸，这是 D5「读数就是文件」唯一的例外（13.3 末尾，待产品负责人确认）。
- 不带 `region`、`count` 的调用（R3 之前的拆图）抛「Missing split region or count」；那条旧路删了。改了主进程，拉下来要重启 dev：老的主进程把画板归一化的 `region` 当成 R3 之前的裁剪切，渲染端认得出它的回答不是 `{ size, panels }`，退到画布重写一遍。
- 其余一律走画布执行器（6.1 的 `saveSlices`）。

### 6.6 预览与导出一致

- 同一份计划：预览是 `view` 目标，导出是 `export` 目标，执行器相同。
- 历史：R4 之前没有边框时预览底图是一张照片画布（整张转过的预览，ROI 画布 `canvas[data-roi]` 盖在上面）加 CSS；有边框时是 `components/ArtboardCanvas.jsx` 用 `composeArtboard` 画的一张画布，与保存、模板缩略图、`apply_frame` 同一函数（R1-a 合并了后三者，R1-b 换了预览）。
- R4 起舞台上照片的画只有一张：`components/PlanCanvas.jsx`（换掉了 `ArtboardCanvas.jsx`：改得多，git 认作删一个、加一个，`git log --follow` 只到 9ac8f791，之前的历史在旧路径下；里面有边框的那个组件叫 `FramedCanvas`），画 `state/usePlanView.js` 给的视图（`{ mode, plan, draft, photo, camera, keys, ready, failed }`），两种模式：
  - `artboard`（有边框，和拆图的占位）：文档自己的 `view` 计划，`scale = 1`；R5 的 C5b 起有边框的窗口视图是 W 宽的导出计划（`{ kind: "view", width: W }`，W 是画板在屏幕上的设备像素宽），backing 就是计划的 W × H，画布放在 `stageRect`（角落落在设备像素上，宽高 W/dpr × H/dpr，高度和排版的框可能差一两个设备像素，产品负责人 12-16 拍板）上一比一地画，和存成 W 宽的文件逐像素一样（173 第 14 条、184 第 17 条守）。由 `render/drawView.js` 的 `drawFramed` 在 backing 的像素里画（`composeArtboard` 的三个节点函数，6.4），草稿是 `stageDraft`（5.6），色板显式给（`{ key, ready, get }`）。backing 照 `render/artboardBacking.js`：落在整设备像素上，长边 ≤ 4096、≤ 16 MP。画板过了这个上限（放大以后）时（R5 的 C6b）backing 照旧拉伸，上面在同一个父节点里多一张视口画布 `canvas[data-plan-window]`（在图层画布下面）：`render/stageWindow.js` 的 `windowOf` 定它画画板的哪一块，舞台上看得见的部分加四周的边距（256、128、64、0 设备像素里放得下的最大的，`VIEW_MARGINS`，和过了上限的图层同一条规则 `pieceWithin`），按图层画布的密度画，过 16 MP 时降到放得下的密度；只在比底图密 2% 以上时画（`WINDOW_GAIN`），在格子上过了上限时一直画。画的是舞台的计划在画板整个设备像素里平移过去的那一块（`drawFramed`）：在格子上时是 W 宽的文件，backing 是照片原尺寸的计划（`usePlanView` 的 `under`），在上限以内按它自己的像素画，缩放不重画；超过照片原尺寸时两张都是原尺寸计划，边框的边、角、条和字清楚，照片和相机图照旧是预览档和它自己的图。内容变了当场画，尺寸变了随底图停下画，平移在边距以内只挪它的 CSS 框，过了边距停 150 ms 再画（自己的计时器）。`getPlanCanvas()` 的 `windowDraws`、`lastWindowMs`、`window`，`settled` 等它画好。照片画在计划的 `place × k` 上（R5 的 C3 起，97b7f58b；`drawFramed` 的 `content` 选项和 `artboardBacking` 的 `content`、`contentRect` 删了，44e1fdbf）：照片的裁窗和点击区、轮廓、深度调试图、加载图、平移的热区、图层的命中框和吸附线都按计划的数放（照片的框是 `render/photoOnStage.js` 的 `photoOnStage`），和舞台、文件画的地方一样。R5 之前画在排版的 `contentRect` 上，计划把位置取到文件的整像素，很小的照片上两者差到 13 css px（173-preview-export-parity 第 13 条、184 第 14 到 16 条守）。内容键变了在布局 effect 里同步画（132 逐帧量留白和照片同一帧变）；尺寸键变了先 CSS 拉伸：在导出格子上（有边框的窗口视图，传了 `settled`）等 `state/useStageWidth.js` 定下宽度当场画一次（新宽度带来新计划，由上面的内容键画，尺寸这条不再画第二次），换照片、排版或 DPR 当场定、当场画；没传 `settled`（格子没开：拆图的占位，图层画布的密度低于 DPR）停 150 ms 再画。`data-frame-background`、`data-frame-mockup`、`data-mockup-ready` 只在 `plan.fill.drawn` 时写。
  - `photo`（没边框：窗口视图、裁剪的工作区、贴纸和 AI 的浏览）：整张转过、镜像过的照片（`photoViewOf`，6.1），`drawPhotoBacking` 把 `pickPicture` 给的那一档 1:1 画进 backing，有 LUT 时 `mixInto` 混调过的；CSS 框就是这一档在照片里的那一块（预览档是整张，ROI 档是 `roiRectInS2n(frames, roi.box)`），和 backing 在同一个布局 effect 里换，换档不闪。裁窗和转角照旧走 CSS（窗口视图是 `overflow-hidden` 的裁窗里一层 `rotate(freeAngle)`，工作区是绕裁剪中心转的层），只经合成器一次重采样，清晰度和 R4 之前一样（把转角烤进画布再缩是两次重采样，拉直 7° 时细节只剩 64% 到 77%）；平移、缩放、拖裁剪框、拉直都不画。工作区和浏览里它就是拖照片、双击的热区（`hit`：`onPointerDown`、`onDoubleClick`、`cursor`），别处 `pointer-events-none`。
  - `data-plan-canvas`、`data-plan-tier`（`preview` | `roi`）只在舞台的那一张上；`canvas[data-roi]`、`data-artboard-tier` 没了。
  - 每张 `PlanCanvas` 在自己的 ref 里记它画过什么，不共用「画过了」的守卫：从拆图、文字、边框、贴纸回来时新挂的画布在第一个布局 effect 里就画（173-preview-export-parity 第 12 条守，故意让它跳过第一次画时这条会红）。有边框的画布卸下后在下一个任务里放掉 backing，React StrictMode 的卸了再挂留得住画过的。
  - 计划抛错（照片不在格子里等）不弄垮舞台：留上一份好的计划，没有就用整张照片自己的计划（`photoViewOf(doc)`、`scale = 1`，有边框时画进 `contentRect`、不画底色），只警告一次（「[plan] the stage keeps its last plan: …」或「[plan] the stage draws the photo alone: …」），`getPlanCanvas().failed` 记下。
  - 拆图的舞台图（8.9）和 `renderPreviewAt`（6.8 第 5 条）用同一份计划、同一组画函数。
- 图层（R5 的 C4 起）：一张和舞台一样大的图层画布 `canvas[data-layer-canvas]`（`components/PlanCanvas.jsx` 的 `LayerCanvas`，`pointer-events: none`），在 `EditorOverlay` 的 `isolate` 层里，照片的画上面、`TextCanvas` 的命中框和手柄下面。它画编辑器自己的合成器（`createLayerCompositor({ pictures: stickerImageCache, pieces: true })`，从一个工具留到下一个，编辑器关掉时 `release()`）给的节点：计划的 `drawablesOf` 经 `state/usePlacedLayers.js` 给的 `placed`，加上计划里没有的（拖出画板的，丙3），按存文件的画法、在屏幕的密度上画在输出的框里。命中框和画布读同一组数（`placed`：位置、转角、字号、贴纸的宽），框的大小由透明的 DOM 字自己排（丙4）。画布的角落在屏幕的整像素上；有边框时输出的框角落和大小都在整像素上（和 `FramedCanvas` 一样，`wholePx`），没边框时在排版放照片的地方，带像素的分数（不转的字照样落在整像素上）。在命中框挪动的同一次提交里画（布局 effect）。只在画板的窗口视图里挂（`editorView.js` 的 `isWindowView`：属性的各个面板，和 LUT、边框、贴纸三页；U6 之前是 `editorTools.editsLayers`，LUT 工具里不画图层），切图的舞台图自己画图层，裁剪、抠出主体、AI 重绘里不画。
- 图层画布的预算（`render/stageLattice.js`）：视口按它的 DPR 不超过 24 MP（`LAYER_CANVAS_PIXELS`，C6c 起，之前 16 MP）时按屏幕的密度画，超过时降到放得下的密度（`layerDensityOf`）；合成器的图最多 96 MiB，视口过 16 MP 时按比例多给，最多 144 MiB（`layerCacheBytesOf`，C6d）。
- 目标：所有 DOM 元素的位置都由计划给出的框经同一个 View 矩阵换算。R5 起照片、命中框、吸附线按计划的数放（C3）；画布手势 U3 起按节点写回（3.13 的「手势」），面板、打的字、加图层和粘贴 R6 起也是（3.13）。

### 6.7 必须保留 DOM 的部分（同上一版 5.3）

- 交互叠加层：`CropOverlay`（遮罩、手柄、网格）、`AngleRuler`、`SplitOverlay`、`StickerRegionOverlay`、`SelectionHandles` 与对齐线、几个图层或一个组共同的框（`SelectionBox`，U3，8.4）、图层命中框。
- 正在编辑的那个文字图层的 contentEditable（`[data-text-editor]`）。R5 的 C5 起它是透明的（`TextCanvas.jsx` 的 `EDITOR_LOOK`：`-webkit-text-fill-color: transparent`，C7 起 `color` 也是，f266a71f：Chromium 的拼写检查按 `color` 画拼错的词），只给光标和选区（`rgb(210 160 90 / 0.35)`，`index.css`）；输入法的下划线是 Chromium 自己画的，标记里带颜色的用它的颜色，不带的按编辑框的填充画，所以组字时填充换成那条线的颜色，一个 CSS highlight（`af-composing`）让字照旧透明（第 11 节 R5 的 C7）；打的字由图层画布当场画（合成器的 `setDraft`，`LayerCanvas` 的 `draft()`），带着它的大小写、渐变、背景，在别的图层之间，在主体后面的照样挡。打字时那个文字被拿走再放回（Agent 拿走、删掉再撤销、藏起再显示），画布画文档的字，放回的编辑框照旧挪到画布放字的地方；编辑框开着时字被改了（Agent，或者绑着 EXIF 的字晚到），编辑框留着自己的字（同 main），画布也画编辑框的字（第 11 节 R5 的 C7f）。打字时的 ⌘Z、⇧⌘Z 和「编辑」菜单的撤销、重做（#681）每一步都给编辑框一个 `input`，画布跟着画。编辑框和画布用同一套排法（页面的，甲1 = B）：一个键一个键打的字，页面也照画布的排法排（每次输入把 `font-feature-settings` 切到 `"dlig" 0` 再切回，输入法组字时不切，画出来的不变）。编辑框用 CSS 的 `translate` 挪到画布放字的地方（最多半个屏幕像素），打完挪回去，所以光标落在画布的字形之间（185 第 5、12 条），编辑中和失焦后字的像素相同（185 第 4 条，七种样子）。钉在左边或右边的字从开始编辑时那条边长出去。R5 的 C5c 起（产品负责人 2026-12-16 拍板，照 Sketch）编辑中的那个文字不画阴影、发光和描边，打完字（失焦、Esc）才画上；填充几乎透明的（不透明度 ≤ 10，渐变时两端都 ≤ 10）照 Figma 留着描边。填充、底框、下划线、删除线、不透明度照旧。由合成器的 `view.editing` 和 `render/editedLook.js` 画，只是舞台的显示，文档和存的文件不变。
- `TextCanvas`（R5 起只有交互）。R5 之前所有图层的绘制在 DOM 里（`TextCanvas` 的 `TextLayerEl`、`StickerLayerEl`、`OverlayLayerEl`）；R5 的 C4 起 `TextCanvas` 只留命中框（`[data-editor-layer-wrapper=<id>] > div`，每个文字和贴纸一个按 id 键的包装元素，照片文字换父节点那一帧还是同一个；蒙层没有包装元素）、手柄、吸附线（`data-snap-guide`）、透明的编辑框和定框大小用的透明 DOM 字，没有 `<img>`、画布和 SVG（`TextCanvas.test.jsx` 守）。`OverlayLayerEl`、`TextBgBox`、`getMaskUrl`、CSS 遮罩、`data-text-bg`、`data-editor-layer-type` 删了；贴纸的框高是宽乘以解码出来的图的高宽比（`stickerShape`，丙4）。
  - 命中框的输入是画出来的节点（6.1 的 `outputNodes`：位置是画板的比例，尺寸按画板的宽）；拖动、手柄给的是挪了画板的几分之几、放大几倍、转几度，由 `doc/transformNodes.js` 写进节点（U3）；画布上打的字由 `state/useLayerFields.js` 的 `onWords` 写（`fieldCommands.setWords`，3.13）。
  - 显示的数从文档换算（`doc/nodeSizes.js` 的 `sizeWays`，3.13），不看 2200 px 的预览、缩放、平移、DPR、窗口。记着的文字样式按文档里存的样子认有没有改过，不按面板上的数：裁剪、留白、转向会改面板上的数，不改存的（`text/textStyleMemory.js` 的 `ownLookOf`；换了照片的图、或面板上的数放大的倍数变了，算另一种尺寸，不拿来比）。
  - 贴纸描边在 R4 统一成一个算法（C1，F19）：`render/stickerOutline.js`，把图沿一个和描边一样宽的圆画 24 次（每 15° 一次，`OFFSETS`），有墨的地方涂描边色，图盖在上面；四边留 `outlinePad(px) = ceil(px) + 4`。保存和舞台（R5 起都经 `render/layerRaster.js`）、库的烘焙（`features/sticker/renderer/bakeOutline.js`）、抠图面板的预览（`OutlinePreview`，按真实粗细画，不再是存下来的「长边 / 400」倍）都用它，一个算法三处（F19）；保存和烘焙的调用序列和 R4 之前一字不差（`stickerOutline.test.js` 冻住），同一份文档存出来逐字节不变。
  - R4 时舞台上描边画在贴纸 `<img>` 下面的一张画布上（`components/StickerOutlineCanvas.jsx`，`canvas[data-sticker-outline]`），改大小、缩放时先 CSS 拉伸，停 150 ms 再画。R5 的 C4 删了它和 `<img>`：贴纸由图层画布照文件的画法画，带描边、阴影或发光的贴纸改大小时按住、停 150 ms 再做（乙6，5.8）。e2e 24 改读 `getLayerPicture`，54 改读 `getLayerCanvas()`。
  - 这个算法的洞（文件里本来就有，预览从此和文件一样）：细笔画配很粗的描边时会出条纹（24 个方向之间的缝）；淡墨（不透明度 0.3）上的描边变浓（和文件的约 0.9 一样）。R4 时 `<img>` 和描边画布各自对齐设备像素，1024 × 684 展开图层面板时差一点（123 的 `outline-40-natural-off` 预期失败）；R5 起一张画布画，那一圈没了，预期失败去掉（4489db8b）。

### 6.8 测试

1. `editGeometry` 单测（同上一版）：群律穷举 8×8×8；`d4FromExif` 与 `saveFile.test.js` 的 `previewReference` 对表；`d4Matrix` 与 `buildTransformedCanvas` 在网格点上一致（8 个 EXIF × 4 转向 × 2 × 2 翻转）；`P(a→b) ∘ P(b→a) = I`；`turnGeometry` 四次 = 恒等，`mirrorGeometry` 两次 = 恒等；五种放置矩阵的往返。
2. 排版（vitest，纯函数）：每个内置模板 × 三种照片形状 × {无机模, 屏幕, 叠放}，`resolveInstance` 解析出的元素位置、字号，以及换成 R 之后的留白（3.9），与今天 `buildFrameLayers` 和 `useFrameTool` 的结果相同（固定的 `measure`，误差 1e-6）；用户模板 v1 经组件往返无损；裁进去再裁回来排版逐位相同；覆盖、隐藏、位置覆盖的合并。
3. 计划快照：EXIF {1, 3, 6, 8} × q × flop × angle {0, 12.5} × 附着节点 × 深度；画板 × 留白 × 比例 × 机模屏幕与叠放 × 实例 × 切片；比对尺寸、各节点的框、遮罩矩阵；`adjust` 的排序与数组顺序无关。
4. native 与 canvas：扩展 `saveFile.test.js` 和 e2e 107，覆盖所有 EXIF × D4 × 角度和贴边裁剪，断言标记点位置相同、平均差 ≤ 1 级灰度；切片同样比。
5. 预览与导出：`editorTestApi.renderPreviewAt(scale)` 返回预览在已知分辨率下的像素，把保存的文件缩到同尺寸逐像素比，平均 |Δ| < 2/255。夹具：tag 1/3/6/8、转向、镜像、角度 7°、LUT、深度遮挡的文字（合成深度场）、模糊背景、机模、模板文字。R5 之前图层用 `sampleComposedPixel` 截屏比；R5 起 `renderPreviewAt(scale, { layers: true })` 连图层一起另画（自己的合成器，不设预算和上限，等字体和贴纸到了再画），173 第 9、9b 条要它的图层在 1 倍时和文件差 ≤ 0.1、0.5 倍时 ≤ 1（1caf1327），184 第 3 条用 `at`（没边框时舞台上输出的框和它落在屏幕像素上的零头）和 `width`（有边框时导出格子的宽）把舞台的图层比到 ≤ 1（8.14）。R5 的新 spec：`184-layer-canvas`（计划里的 180，舞台的图层画布）、`185-text-typing`（计划里的 181，打字）、`e2e-web/12-web-layer-canvas`（计划里的 e2e-web 11，网页版）；180、181、e2e-web 11 在 main 上先被别的 spec 占了。
   - R4 做的是 `e2e/173-preview-export-parity.spec.js`（编号和 main 的 `173-missing-remove-checks-first` 重了，命令和文档里一律写全名）。照片都在 spec 里造（低频的图案，`e2e/helpers/parity.js`），只有 HEIC 从 fixtures 拷。`renderPreviewAt` 是把同一份计划、同一组画函数另画一遍（有边框时文档的 `view` 计划按 `scale = 1` 画、拉到 `round(size × scale)`，没边框时按 `scale` 的计划经 `pickPicture`、`canvas2d.paint` 一次画），不读舞台的后备缓冲（backing 的尺寸跟屏幕走）；文件用 lanczos3 缩到同尺寸，在内存里比，绕开屏幕和色彩管理。各条：1 到 5 是 EXIF 1、3、6、8 原样打开，转向镜像拉直 7° 加裁剪，4:5 留白配纯色、取色、虚化底，两种相机（`scale` 0.25），不透明渐变上半强度的 LUT：平均差 ≤ 2（虚化 ≤ 3），圆点位移 < 0.005；6 半透明照片加半强度 LUT，舞台（`sampleVisiblePixel`）和文件都合成到舞台底色上比，每通道 ≤ 4、透明度 ≤ 2（N22，R4 前是预期失败）；7 HEIC；8 清晰的 ROI 栅格；9 主体后面的图层，底图和图层的位置都比文件；10 `bar-id` 模板，底图 ≤ 2，字分两条：字的位置、大小和有没有字每个平台都判（文件挪 ≤ 3 css px、墨迹高差 ≤ 1 css px、两边都有墨迹、墨迹处平均差 < 70；量到挪 0 到 2、高 40 对 41 或一样高、平均差 37.7 到 53.2，屏幕上的字拿掉读 101 到 112），笔画逐像素比（< 9）的那条在 macOS 和 Windows 上预期失败（macOS 上文件里的笔画重，Windows 上文件里的淡、散得宽，R4 时原因没查到，留给 R5。R5 查到了 macOS 的：存字的离屏画布不挂进页面，不继承 `body` 的 `-webkit-font-smoothing: antialiased`（`src/index.css`），走 macOS 的字体平滑，墨迹比页面多 11% 到 58%（R5 的计划甲1 的背景；C1 的 42ba4d4b 因此设 `"geometricPrecision"`，`render/layerRaster.js` 的 `TEXT_RENDERING`）；Windows 的原因没量。R5 的 C4 起舞台的字由图层画布照文件的画法画，预期失败去掉（4489db8b），C5b 起两边画在同一个格子上，门槛收到 < 0.5（3b65410e，量到 0.06 到 0.19））；11a、11b、11c 在三种舞台（有边框；没边框转向镜像拉直裁过，另比锐度；ROI 档，有边框和没边框）截屏对 `renderPreviewAt`，24 格平均 < 1、最大格 < 8，把「另画的」和「看到的」绑住；12 从别的工具回来，舞台的画画了、照片在原处；13 有边框时几个像素大的照片（41 × 27、130 × 87）画在它的命中框上（门槛 1.5 css px，量到 0.9 以内；改之前差 4.4 到 13.2）。每条量到的数写进 annotations，也每条一行写到 stdout（`[173] ...`；CI 的 list 报告不打 annotations，打 stdout）。
   - Windows 开发机连不上，Windows 的数取自 PR #610 的第一轮 CI（windows-latest，没有 GPU，DPR 1；截图 1024 × 720，含 36 px 的标题栏，舞台和 Mac 上 1024 × 684 的一样大）：只有 11b 的锐度比和第 10 条的字没过；两条 LUT 的按 spec 跳过（LUT 工具只在 macOS 上），11b 约 100% 的判断和展开面板的那一半没跑到（拟合先挂了），别的都过了。11b 的锐度比各自的数减 0.1 是门槛：按平台取，Chromium 软件合成时（`getGPUFeatureStatus()` 的 `gpu_compositing` 是 `disabled_software`）不论平台取 `software` 的，没量过的平台用 darwin 的。darwin 拟合 1.009、100% 1.0（C0，开发机 DPR 2，GPU 合成；CI 的 macos-15 在 DPR 1 也过）；`software` 拟合 0.864（那一轮 Windows CI，两次都是 0.8643，读数和软件合成的一致，是不是软件合成下一轮 CI 的 GPU 那行会说）、100% 0.998（这台 Mac 加 `--disable-gpu-compositing` 量的，0.998 / 1.106，CI 那一轮没打出来）。软件合成时合成器在 CPU 上把舞台 1000 × 1600 的画布缩到 0.42、转 7°，比 GPU 软，`renderPreviewAt` 也软但少一些：这台 Mac 1024 × 684 DPR 1 读 0.860 / 0.865，C0 读 0.853 / 0.859，舞台截下来的像素和 R4 的逐字节一样，所以是合成的，不是 R4 的。约 100% 的那块在平滑的渐变里，拉普拉斯 RMS 约 0.55 只是 8 位的台阶，把舞台那块模糊或降到一半密度也还在 0.94 以上，抓不到软的舞台，只有拟合的抓得到；R5 的 C0 加了第 11d 条：有硬边的照片（`writeBlocks` 的 `edge`），约 100% 时舞台不比 `renderPreviewAt` 软一成以上（`EDGE_SHARPNESS`，darwin 0.9；软件合成的数等 CI 给，之前用 darwin 的），C0 起在三个窗口里都过，没有预期失败。R5 另加了 9b（`renderPreviewAt` 的图层对文件：发光、阴影、描边、渐变、主体后面）、14（有边框时舞台就是 W 宽的文件，C5b）、15（过了上限也是，C6b）。11b 另记 GPU 的合成、2D 画布、光栅化是不是软件的，舞台画布的档位、尺寸，和用的是哪组数。
6. 深度：四象限合成场的质心落在预测的输出象限，覆盖 8 个 D4 × 角度 × 裁剪，以及有留白、机模屏幕两种放置；带边框的保存里照片文字照样被遮挡，画板上的文字永远不被遮挡。
7. 图层跟随：彩色标记上的附着文字在转向、镜像、拉直之后仍压在标记上、相对照片大小不变（e2e 138）；画板上的文字在主图转向、改裁剪之后仍在它的留白里。
8. 调整只碰自己的图层：强 LUT 下纯白留白仍是 255，logo、画板文字、照片文字的像素保持原色，机模机身不变，第二个图片图层不变。

## 7. 模板

### 7.1 内置模板和用户模板都是组件

- 内置模板 30 个：`frameTemplates.js` 的 `FRAME_TEMPLATES` 里 26 个（信息条 4、虚化与取色 4、留白 6、杂志 1、图内叠加 6、双标 2、竖排 3），机模图可用时再加 4 个机模模板（已核对，机模的 4 个只在 `mockupsAvailable` 时加入）。
- 用户模板：`frameUserTemplates.js`，`USER_TEMPLATE_VERSION = 1`（已核对），存在 userData（`electron/ipc/frameTemplates.js`）。格式不变、不迁移：`{ id: "user:…", name, kind: "layers", version: 1, canvas { pad, bg, aspect, photo, mockup? }, layers: [text { style, sizeS, pin, tokenSource? } | sticker { style, heightS, pin, logoRef | stickerPath } | overlay] }`（读代码报告）。
- 两者在文档里都是组件快照（3.9）。套用时把模板整份拷进 `doc.components`：以后应用更新了内置模板，或者用户删了自己的模板，已有的文档照样按快照渲染。「更新到新版模板」是显式操作（7.4）。

### 7.2 格式与单位

| format | `def` 是什么 | 元素尺寸单位 | 解析器 |
|---|---|---|---|
| `frame-builtin@1` | `FRAME_TEMPLATES` 里那一项，每个元素有 `key` | `layoutRef = 1.5 × 短边`；带机模的取 `max(1.5 × 短边, 相机图的 layoutRef)` | `resolveBuiltin`（`doc/resolveInstance.js`），移植自 `render/frameRender.js` 的 `buildFrameLayers`；两份并存到 R2，单测逐字段对比 |
| `frame-user@1` | 用户模板 v1 的内容 | 短边（`sizeS`、`heightS`、`pin.d`） | `resolveUser`，移植自 `layersFromTemplate`（T1 起在 `doc/testing/`，只给测试对照） |
| `collage@1`（U5） | 拼图版式：归一化的格子，每格一个稳定的 `key`（今天的版式没有键，按下标生成 `"c<i>"`）；间距、外边距、圆角、边缘融合是实例的 `params.collage` | 画板短边（R） | `resolveCollage`，移植自 `src/components/collage/collageRender.js` 的 `computeCellRects`；解析出格子框，框里放 `slots.cells` 引用的图片（3.9） |

本版不发明一套通用的约束语言：内置模板的「区域锚」（`region` 为 top、bottom、left、right、full，`h`、`v`、`inset`、`dx`、`dy`）、组内居中（`group`）、单 logo 时的 `soloAnchor`、被 logo 说过就不再写的字段（`coveredFieldsFromLogoVariants`）、相机不是照片的厂商时去掉机型文字（`withMockupFor`）都留在模板格式里，由解析器照今天的代码做（已核对：`withMockupFor` 在 `render/mockupRender.js`，其余在 `render/frameRender.js`）。用户拖动过、自己加的东西才是通用的钉边。以后要统一格式，再加一个 format。

### 7.3 套用与解析

- `applyTemplate(doc, component, { exif })`（`doc/frameCommands.js`，经历史的 `applyTemplate` 成一步撤销，D4c）：
  1. 把组件拷进 `doc.components`，用不着的组件快照去掉（`withUsedComponents`，不然套过又拿掉的模板会让「已编辑」不灭）；
  2. 画板上已有的边框实例被替换（本版一个画板最多一个边框实例），旧实例的覆盖和 `hidden` 跟它一起走（把同一个模板再套一次也一样），一次撤销都回来；`detached`（U2）只在再套同一个组件时带着，换成别的模板时清空（3.9）；用户自己加的画板节点、附着节点（包括分离出来的）都保留（上一版 11.2 第 6 项，修 N16）；
  3. 模板给的默认值写进画板：`pad`（内置模板按 `layoutRef / R` 换成 R，带机模时 `layoutRef` 取相机图那一边的较大值；用户模板 v1 不换，3.9）、`aspect`、`fill`（`type: "solid"` 在读入时规范成 `kind: "solid"`，N18）、主图的 `style`，以及实例的 `params.mockup`（`"auto"` 在套用那一刻按照片定下来存具体的 id，7.6）；有机模时 `size.target` 设成这个实例的 id，没有机模时设回主图；
  4. 重排（4.7）。
- 套用之前，没落地的打字先收成自己的一步（历史的 `command` 先 `flushLayerCommit`）。套用要等它排得出来的东西：logo、字体、调过 LUT 的照片，以及照片像素上的文字身后那一块画板（`useLayoutEnv.prepare`），所以颜色第一帧就对。套用、清除以后视图重新适配，选择里模板的元素去掉（撤销、重做跨过换模板时也去掉）。
- 边框面板的「无」和「重置」是 `removeFrame(doc, { keepPlaced: true })`：去掉实例、留白、底色、比例、主图样式和相机，留下用户自己加的边框文字和 logo（13.3 末尾 1a）。`keepPlaced` 必须给，没有默认值。导出尺寸（`board.export.scale`）不碰：它是怎么存，不是边框长什么样，套模板、清除、重置都留着（U2，13.3 末尾 12-06）。
- 解析（`resolveInstance(instance, component, layout, env)`）：按 format 解析出节点（文字、logo 和贴纸图片、`wash`），id 是 `<实例 id>/<键>`，带元素键 `element`，logo 另带 `src`；按键合并覆盖，去掉 `hidden`。内置元素按对齐的那一边钉（纵向总是居中）。内置模板的文字：图内叠加模板（`family: "overlay"`），或者画板底色是派生的、而且模板自己的底色就是派生的（`resolveInstance.isOverPhoto`，D4-env），按取样定黑白、带反色阴影，`autoColor` 为 false，其余为 true；用户自己在边框里选了「照片取色 / 虚化」、模板本来不是的，字照旧是模板的颜色、按可读的规则配，不加阴影（今天也是）。模板自带派生底的，换成纯色底以后字仍有阴影，阴影颜色跟底走。用户模板的文字为 true；用户定过颜色的（覆盖里有 `fillColor`）为 false。用户把一行字删空，那一行仍是一个元素（3.9）。用户模板里手写的 `data:` 贴纸照样是 URL，不让布局抛错（3.2）。没有 `place` 的节点在插槽的照片上。机模不解析成节点，是几何（`layout.mockups`，7.6），由 R1、R2 的画法用。
- 挂在照片上的元素（`region: "full"` 的图内文字、模板画布的 scrim）解析成插槽图片的附着节点，画在用户附着节点之下：scrim 的位置与今天相同（R2 之前编辑器、`frameRender.drawFrameBase`、`saveImage` 都把 scrim 放在照片之上、所有图层之下，上一版已核对；R2 起计划照这个次序画）。D4c 之前图内模板文字与用户照片文字的先后取决于数组里的插入顺序：套模板时模板的层排在留下的图层之后，之后再加的图层排在模板层之后（`setCanvasPreset`：`[scrim, ...kept, ...res.layers]`）。D4c 起统一放在用户的之下（13.3 第 9 项，3.9 的次序）。
- 模板文字的黑白（今天 `sampleLuminance`）取样的是画板合成的底（底色、插槽图片的 plain、模板 scrim，不含文字），用于上一条说的那两种模板文字，由 `env.sampleBase` 给，没有时当白字（5.6；编辑器 R1 起照片部分取自 plain 预览）。取样位置用模板给的位置，拖动过的照片上的元素也不变（D4-env 定）。
- 配色（D4-env，`doc/frameColors.js` 的 `withColors(doc, layout, env)`）：排版之后的纯函数，结果放在排版里（`colors`，模板元素的颜色直接换在 `resolved` 里），不进文档、不成一步。从模板自己的颜色出发，所以底色浅、深、浅换一圈，字回到模板色（D4c 之前停在最后一次）。内置模板在留白里的元素按底色配，拖到照片上也按底色；别的（用户自己的、用户模板的）中心不在照片上时才按底色配，在照片上就是存的颜色。横条里的字只按底色，不看位置。派生底上读 `env.marginLight`，纯色底按底色本身。用户挑过的颜色（覆盖里的 `fillColor`、`tint`，`autoColor: false` 的文字）换底色时留着，读不清也留着（13.3 末尾 12-04 定的）；没挑过颜色的自己的文字跟着底色。颜色不是字符串的底色当白、文字当黑。
- R2 起 `apply_frame` 和模板缩略图走同一份文档（C8、C9），配色就是编辑器的：模板自己底色上读不清的灰字改深（`withColors`；8 个模板第二行的 `#9a9a9a`、border-stack 的 `#a0a0a0` 变 `#6e6e6e`，不带选项也变）；用户模板的字和相机 logo 按背后明暗配。
- 压在照片上的模板 logo（overlay-exif、overlay-stack、overlay-corners、overlay-top、corner-logo）带淡阴影：黑、45%、模糊 10、不偏移（`resolveInstance` 的 `LOGO_ON_PHOTO_SHADOW`），编辑器、缩略图、`apply_frame` 一样；留白里的 logo（blur-card、blur-story、palette-45）照旧按深浅换色、不带阴影（问题 1 (b)，13.3 末尾）。用户自己设过 logo 阴影的照他的。
- 换成取色、虚化底的规则只有一处（`canvasCommands.broughtBy`，经 `setBackground` 写；画板、边框的面板和 `apply_frame` 共用，问题 2 (a)）：新底色用照片、旧的不用时，画板没有留白就加 0.08（模板自带的留白也算留白，所以 30 个内置模板里只有 overlay-exif、overlay-stack、overlay-corners、overlay-top、overlay-min、corner-logo 会加），照片还没有样式就加圆角 15、阴影 45。
- 已知、和今天一样：锁了颜色的品牌（佳能、理光）可能拿到图没变的新着色；另一种颜色的 logo 要图时不带元素的尺寸样式。

### 7.4 覆盖与重排（拍板第 17 项的新写法）

- 重排的时机：主图「完成」裁剪、转向、镜像、改留白、换比例、换机模、换相机（EXIF 或 `params.mockup.id`）、换模板、换水印档案的作者名（D4c 都做了）。不再有「再进入边框阶段」。重排是文档的纯函数，不是一步；拖留白、裁剪会带着钉边的元素和用户自己的节点走（D4c 之前改留白不动图层）。
- 带相机的内置模板：改几何（裁剪、转向、拉直）的那一步里留白按 `unitOf(新) / unitOf(旧)` 换（`withCameraPad`），从 `head` 的留白算，所以拖出去拖回来、撤销都给回原来那个数；比相机屏幕宽的照片，相机和单位都按照片的高算，所以宽裁剪的留白不变；换渲染件带过去时不换。没有相机的模板的留白是用户的长度，不动。同一台相机在裁剪、转向后不换（`params.mockup` 存定下来的 id）。
- 用户改过的文字内容和样式按元素键记进 `overrides`（规则见 3.9），重排时保留；自动配色不算覆盖。改过字的文字保持模板给它的对齐边，从那一边长出去（D4c 之前改字后绕中心不变）。
- 拖动、缩放、旋转过的元素：记成位置覆盖（钉边），内容、样式、绑定照旧随模板；要不跟模板走就用显式的「分离」（13.3 第 5 项），一个元素或整个边框（U3，3.9）。
- 边框的面板对一个实例显示：模板格（当前的带选中态）、边框里的信息和机模、版面（8.6）；改过的元素在图层面板的行上有点（8.2），信息里改过字的那一行也有。选中一个元素时名字前面是回到边框的箭头，检查器顶上「恢复」「分离」（8.3）。语义见 3.9：「恢复」清这一项的改动、删掉的放回，眼睛和锁留着；「恢复模板原样」清所有改动、放回所有删掉的，分离出去的不回来；都是一步。检查器里另有逐字段的「改过」点和单项还原（8.6）。「有新版本」还没做，等第一个内置模板升到 2：今天全是 `version: 1`，用户模板改名不换 id、改内容只能另存，走不到。存下来的编辑照它自己带的快照画。升了以后，快照的 `version` 低于应用里的就显示「有新版本」，点了才换快照；不认识的元素键留着、不生效。
- 「存为模板」把当前画板（留白、比例、底色、主图样式、机模）和画板上的节点（实例元素按解析后的结果、用户节点），连同模板在照片上的元素，存成用户模板 v1（D4d 起走 `doc/userTemplate.js` 的 `userTemplateFromArtboard`，R6 起经 `doc/templateLayers.js` 的 `templateLayersOf` 说成模板文件里的图层，再走 `templateFromLayers`：钉边由 `pinAxis` 求，尺寸 `sizeS = 值 / 1920`，因为 R 就是短边；照片自己的相机存成 `"auto"`）。存什么按树定（画板上除主图的附着节点以外的），不按角色字段；喂给它的是配过色的排版，所以颜色是画出来的颜色（黑底上存的模板，套到别处是浅色字）；隐藏的元素不带。入口是 `useFrameTool.saveTemplate(name, { doc, layout, measure })`。写模板时 `sizeS` 和样式里的原值都写，读时优先 `sizeS`，版本号不升（旧版应用只认自己的 `TEXT_SIZE_FIELDS`，会丢 `glowBlur`，PR0d）。模板的格式不变（库贴纸不另记 sha1），以前存的照样能打开、能套。拖进留白、归了画板的照片文字会带上（13.3 末尾 4a），留在照片上的、整个越过画板边的不带；照片上看得见的文字、贴纸有几个没带，存完提示里说（`border.templateOnPhoto`：「n 个图层在照片上，没有存进模板。先「从照片分离」再存就会留下」，U3；`userTemplateFromArtboard` 给的 `leftOnPhoto`，蒙层不算）；模板格式里没有组，组摊平、组的透明度乘进每一个（U3）；写时去掉 `presetKey`（`cleanTemplates` 会把它写进文件，D1a）。比例把裁过、转过的照片的留白加宽时，存下来的位置和画出来的逐位相同（D4d 之前差一次预览取整，最多短边的 0.2%）。

### 7.5 EXIF 绑定与 logo

- 绑定（`bind`）读 `from` 的 EXIF，默认主图；只有多图时才需要选。`{author}` 来自应用的水印档案（设置 › 水印），没有作者名时模板里的作者行为空并折叠。
- 品牌 logo：`brand-logo` 源，`logoRef` 照旧（`variant`、`kind`、`strict`、`scope`），颜色在图层的 `tint` 里（3.5，`logoRef` 不带），`bind` 指向哪个图片图层的相机（`"driver"` 是主图；覆盖里的 `source.bind` 同样）；用户在「相机 logo」里换的品牌、机型 logo 是应用级偏好（userData，已有），不进文档。我的 logo：`personal-logo` 源，放上去时按身后的明暗挑一次黑白，写进 `tint.color`，之后不再变（`useFramePlacement.placePersonalLogo`）。
- 颜色（`state/useLogoColor.js`、`components/frame/LogoColors.jsx`）：自动、白、黑、任意色，在边框面板的相机 logo 下面和 logo 自己的面板里，是同一个控件。挑过的记 `own: true`，换底色时不再自动配（`frameColors.withColors`）；挑之前自己的颜色记在 `auto`，点「自动」回去。模板的 logo 写在实例的覆盖里（`tint`，一项一项还的「着色」是它自己一组，8.6），选「自动」就是去掉这一项。颜色锁着的标（`logos.json` 的 `colorLocked`）只有标了 `oneColor` 的能换，自动那一格这时叫「默认」，画的是原来的颜色；别的锁着的没有这一行（`frameRender.canTint`）。
- 换成同一台相机的另一个标（`doc/logoCommands.js` 的 `cameraLogoAs`）：边框面板把这台相机的标并排列出来，点一个就换掉现在这个，写进这个 logo 的 `source`，不动应用级偏好；边框里没有相机 logo 时点一下是放进去。高度按这个标自己的（`logos.json` 的 `picked`，没有就用 `markHeight` 的比例），竖向叠两行的标在边框的那一条里能放多高就多高（`doc/resolveInstance.js` 的 `roomFor`），钉的边不变；选回模板自己的那个，这一项覆盖就没了。
- 用户自己的相机 logo（D4a、D4c）：文档里存的是 `bind` 加放上去时的图；此刻是哪张图、多高由布局给（`layout.logos`），不进文档。换了 logo 的选择，图跟着换，高度按 `logoHeightFactor(新) / logoHeightFactor(旧)` 保住光学重量，横向钉的边、竖向的中心不变（和原来的 `swapLogo` 逐数相等）。这台相机没有 logo 时不画、不列、不算改动，节点留在文档里，再选回来还在；图没到时用存的图和尺寸。换过图的 logo 一被挪动、缩放，就按看见的那张存图、自然尺寸和高度（颜色不存，可能是布局配的）。选品牌 logo 不成一步，撤销不还原 logo 的选择。
- 自动摆放（`logoPlacement.placeLogo` 避开已占用的框）留作界面助手：在排版结果的画板框上算，输出钉边（D4c，`useFramePlacement`）。边框面板的「信息」里加的文字和 logo 落在边框真正的留白里：有比例时在比例补出的那一条里（3:2 照片配 1:1 时落在下面那一条，按那一条的大小、没有阴影），有相机时在机身之外（13.3 末尾 12-04 定的）。`logoPlacement.layerBoxes` 还给附着节点用；`swapLogo`、`changeLayers` 只在 `doc/testing/todaysFrame.js` 里（D4c）。

### 7.6 机模

- `params.mockup = { id: "auto" | id, fit: "contain" | "fill", rotation: "auto" | 0 | ±90, layout: "screen" | "stack", reflection, exposure, radius }`，就是今天的 `canvas.mockup`。`"auto"` 按主图 EXIF 找相机（`mockups.js` 的 `resolveMockupSpec`、`mockupOfMaker`，已核对）；`rotation: "auto"` 在照片方向与相机屏幕方向不同时转 −90°。编辑器里存的是定下来的 id（D4c）：套用、换相机那一刻定下来（`frameCommands.setMockup`），裁剪、转向不换相机；`"auto"` 会在别的形状上挑另一台（iPhone 横图 hasselblad-907x、竖图 leica-m11-p），`resolveCanvasPad`、舞台的画布（R4 起 `PlanCanvas`）、`MockupControls` 又只认具体的 id。「存为模板」照旧把照片自己的相机存成 `"auto"`。相机的曝光、反光、圆角滑杆拖的时候实时变，松手成一步（`setMockup` 的 `live`）。
- 机模是排版结果里的几何，不是节点：`layout.mockups[<实例 id>]` 是 `mockupLayout` 在画板上的结果（相机图的框、`screen` 的圆角矩形）加上定下来的 `spec`。「屏幕」布局下屏幕里画插槽的主图，「叠放」布局下画一个 `ref`。相机图的亮度是 `params.mockup.exposure`（今天按 2^stops 调相机图的亮度，显示参考），不是图片管线里的 `exposure` 调整。
- 画板贴合实例（外框含机身），导出尺寸自动乘 `min(1, mockupOutputScale)`（3.3）。
- 预览里的相机由 `composeArtboard`（R4 起是它的 `drawCamera`）画在舞台的画布上（R1 是 `ArtboardCanvas`，R4 起是 `PlanCanvas` 的 `artboard` 模式，6.6），与导出同一函数，显示屏里是调过色、拉直过的照片（R1；以前 `MockupCanvas.jsx` 另画一套，F12）。

### 7.7 派生底色、照片圆角、阴影和内边框

- 「虚化」「照片取色」是画板的 `fill: { kind: "derived", from: 主图 }`，从主图的 plain 取样（5.6）；「改成可编辑」把当时的取色冻成渐变。
- 照片圆角、阴影是主图的 `style`。第一次选照片类底色时自动设留白 0.08、圆角 15、阴影 45（7.4 的 `broughtBy`），和底色是同一步撤销。
- 内边框（2026-12-21，按 #548 重做）：从照片边缘往外、画在留白里的一条线，也是主图 `style` 的字段，不占地方、不改画板大小。`photoStyle.js` 管存法和比较，`frameBackdrop.js` 的 `innerBorderPx`、`grownPhoto`、`drawInnerBorder` 管尺寸和画法。
  - 存法：四边一样宽时是 `innerBorderWidth`，0 到 100，100 是照片短边的 5%；不一样时是 `innerBorderWidths` `{ top, right, bottom, left }`，单位相同；`innerBorderColor` 不写是黑色。`innerBorderSides`（只有这几边有 `innerBorderWidth` 那么宽的线）只读不写：内置模板和 2026-12-27 以前存的编辑这样写，改过一次就换成上面两种。只存和默认不一样的：拖出去再拖回 0 就是原来的 `style`（原来是 `null` 就还是 `null`），不留下一步撤销，也不亮「已编辑」。宽度回到 0 时颜色留着。面板上和边距是同一个控件（`EdgeInputs.jsx`）：四个数字加一个联动。
  - 宽度：每条边不超过那条边的留白；开着但没有留白的边什么都不画。留白由 `composeArtboard` 从画板和照片框算，所以舞台、文件、缩略图、取样底图、Agent 一种算法，不另传参数。边是画板的边，和留白一样不跟着照片转。
  - 角：方角照片外角也是方的；圆角照片外角半径是照片半径加线宽，两边宽度不同时按 CSS 的边框分别加（椭圆），所以只开一部分边时线沿着圆角收到没有，方角时线两头和照片边齐平。
  - 次序：底色、相机、阴影、内边框、照片。有内边框时阴影是照片连同内边框的外形投的。线往照片底下多画 1 px，照片边缘落在半个像素上时不露底色；没开的边不多画。
  - 机模「屏幕」上照片用显示屏的角，没有内边框，面板也不显示这几行；「上下」照画。
- 预览的底色、阴影、内边框、圆角都在舞台的画布上画（R1 是 `ArtboardCanvas`，R4 起是 `PlanCanvas`），取样自调过色、拉直过的 plain（R1；以前 `FrameBackgroundCanvas.jsx` 和 CSS 画，既不调色也不拉直，F12）。「照片取色」的色板跟着 plain，停下 150 ms 后更新（`state/useSettledPalette.js`，R4 起是 `(wanted, palette)`，两份取样没读回来时留着上一次的颜色；色板只读预览档，5.6）。

### 7.8 批量套用

- 画廊多选右键「套边框模板…」（今天右键菜单里只有批量拼图和批量 AI 标注，已核对 `src/components/GalleryContextMenu.jsx`）：选模板（和画板设置），对每张：拿到它的文档（普通资产是贴合画板加一个图片图层；AfterFrame 做出来、带 recipe 的输出用它的 recipe 文档，替换边框实例，不会框套框）→ `applyTemplate` → `saveDocument`，每张读各自的 EXIF。走 MCP `apply_frame` 同一条路径（它已经接受多个 `asset_ids`、逐张读 EXIF 加框，已核对 `electron/mcp/tools/render.js`）。共用一个 `batchId`，「撤销这批」把这批输出移到废纸篓（可恢复），执行前确认数量（RC2）。
- 粘贴编辑也是同一套：把一份文档的某些部分套到别的文档上（9.4）。

## 8. 编辑器界面

界面要把图层显示出来。草图：设计画布 <https://claude.ai/artifact/2zQL1kR4GFuKuEySYovARs> 上有八个画板（2026-12-02 画好，没有做过视觉走查），分三排：第一排是套边框的流程，**Main 打开一张照片** → **FramePick 选边框** → **Frame 套边框模板**；第二排是图片图层的动作，**Crop 裁剪图片图层**、**Depth 深度文字组**、**Repaint 重绘图层**；第三排是图层锁定的 **Split 拆图切片** 和 **Collage 拼图（只排版）**。Main、FramePick、Crop 能在画布的 Play 里点着走：Main 的「边框」「裁剪」「生成场景深度」「重绘」，FramePick 的「白边 · 信息条」，Crop 的「完成」「取消」。

布局（13.3 第 28 项，U6 去掉了原来的右侧工具栏，0.6.0 又重排了一次）：往照片上加东西在画布底边中间的插入栏（文字、贴纸、图片、形状），对照片做事在窗口右边的工具条（裁剪、边框、LUT、抠图、重绘、切图），面板在工具条左边、随选中的和打开的切换，什么都没选就没有（8.3）。画布上的草图是重排以前的：插入栏在右上角，边框在插入栏里，照片的动作是照片面板里的几行；布局以本节为准，尺寸、颜色照画布：图层面板宽 256、离边 8，右边的面板宽 300；灰色说明文字用 `#8E8E94`，今天的 `#7A7A80` 在输入框底色上达不到 4.5:1（画布的调整，没有在 App 里实测）。画布的 Collage、Split 两张按 12-02 的收窄改过：Collage 画的是拼图自己的界面（8.8），Split 画的是图层锁定的拆图（8.9）。

保留今天编辑器的样子（读代码报告：界面调研，基于 `src/index.css` 的 token 与皮肤覆盖）：近黑的舞台 `#060607`，44 px 的 `#0E0E10` 头部、标题居中，浮在舞台上的卡片（圆角 18、`--pop`；右边的面板宽 300，工具条宽 46），单色白作强调色，画布上的选中是金色 `#D2A05A`，面板里分组靠留白、不画分隔线，系统字体（SF Pro / PingFang SC）、控件 11 px。左上角 88 pt 留给红绿灯，任何为它留的空都写成 `N * var(--pt)`；头部不为对齐红绿灯上移。

### 8.1 布局

- **头部**（`components/EditorHeader.jsx`）。中间是标题 `文件名 · 已编辑 · 尺寸`；文件名点开是照片的版本（8.10），只有一张图、这里又做不出别的时只是名字。尺寸是画板的导出像素（U2 做了：裁剪、拆图以外读 `exportSize`，和存出来的文件是同一个数，转向互换、裁剪变小，留白、比例、机模、导出尺寸都会让它变；裁剪模式里照旧是这张图的裁剪像素）。拆图里（R3）写原尺寸的整张画板和切片：`· 6000 × 4000 · 切图 2 × 3000 × 4000`，各片宽度差 1 px 时写 `3000–3001`；导出尺寸不是原尺寸时前面加「原尺寸」（`artboard.exportNative`），因为切片永远按原尺寸切（D5，8.9）；某片不到 1 px 时只写整张。R3 之前拆图里写的是源图的像素（不含裁剪、留白），进出拆图头部本来就会变。「Crop」字样 PR1b 已进 i18n。U2 之前裁剪和拆图之外显示的是载入的图本身的像素（不转、不裁，RAW 是预览）。右侧是撤销、重做、「保存后加入「…」」、导出的菜单、「另存为…」、「覆盖」、关闭（网页版只有一个「保存」，9.7）；头部分三栏，名字长了让给按钮。
  - 撤销、重做只在这里，面板的底栏里没有；用的是同一份历史，快捷键照旧。
  - 导出的菜单（`export-menu`，`components/ExportSize.jsx`）：按钮上写着选的尺寸和导出预设（「原尺寸」「长边 2048 · 预设名」）。里面第一节是导出尺寸，2×2 四个选项块（原尺寸、长边 4096、长边 2048、自定义，`data-export-size`），下面是实际像素（`data-export-pixels`）；比照片原尺寸大的块灰掉，`title` 是「比照片大」，已经选着的块照样亮着、能按；自定义开一个长边像素框（`export-px`，夹在 [min(256, 上限), 上限]）。第二节是导出预设，网页版没有。切图里没有第一节：切片永远按原尺寸切（D5，8.9）。
  - 文件名和导出的两个弹层是同一个 `components/HeaderPopover.jsx`：点别处、Esc、Tab 走过最后一个都关；从键盘打开时焦点在里面第一个控件上，关掉回到按钮。
- **左：图层面板**（U1 已做）。浮动卡片，宽 256，圆角 18，`--pop`，离左边和头部底边各 8（画布的取值）；不进头部，所以不碰红绿灯。只放图层树，新建在底下的插入栏（8.3）。
  - 收起：标题行右边一个收起钮（`PanelLeftClose`）；收起后左上角同一个位置（离左边、头部底边各 8）留一个 32 px 的同材质小方钮（`PanelLeftOpen`，圆角按按钮的 8，`!rounded-md`，不是卡片的 18），点它展开；收起时不画行。头部不动。从键盘按其中一个，焦点交给另一个（`docs/focus-design.md`）。
  - 收起还是展开按用户记住：偏好 `editor.layersPanel`（`"open"` 或 `"collapsed"`，默认展开），每次在一张照片上打开编辑器时读，不进文档、不进撤销。
  - 窄窗口自动收起（U1 计划时定，问题 9）：展开会让舞台不到 280 px（`LAYERS_MIN_STAGE`）时按收起显示，不改偏好。这时点小钮，这张照片临时展开（`forced`），舞台夹到最小的 200，照片伸到右边的面板底下，偏好不改。再点收起回到自动收起，偏好也不改（U6 起在 `state/useLayersPanel.js`，原来是 `EditorOverlay.jsx` 的 `openLayersPanel`、`collapseLayersPanel`；审查前展开会把「收起」改写成「展开」，review 的 N41）。只在界面放大以后出现：页面宽不到 954 css px 才会收起，最小窗口 1080 pt，放大 1.25 时 1080 到 1192 pt 之间的窗口会收起，放大 1.1 时不会。这和 13.3 第 22 项的「一直显示」不同。
- **中：画布**。画板放在图层面板和右边的面板之间的空处居中。数都在 `imageMath.js`：`PANEL_WIDTH = 300`、`RAIL_WIDTH = 46`、`LAYERS_PANEL_WIDTH = 256`、卡片离窗口边和彼此都是 `LAYERS_PANEL_EDGE = 8`（面板、工具条连同中间的 8 是 `RIGHT_CARDS_WIDTH = 354`）、舞台两侧各留 `CANVAS_SIDE_PADDING = 24`。舞台宽 = 窗口宽 − 图层面板占的 − 410，最少 200；高 = 视口高 − 140，最少 200，底下那一截给插入栏和角度尺。右边的面板开着没开都按开着算，所以开关面板画面不动。图层面板展开时舞台左边让出 264（`viewportSize.left`，`layersInsetFor`），`getStageBounds` 减去它，照片围着的中线（`stageCenterX`，角度尺和插入栏也用它）右移 132；平移的左界是 `left + 80`，右界是右边面板的左边减 80（`clampViewPan`）：

  | 窗口宽 | 图层面板收起 | 图层面板展开 |
  |---|---|---|
  | 1440 | 1030 | 766 |
  | 1280 | 870 | 606 |
  | 1080 | 670 | 406 |
  | 1024（CI） | 614 | 350 |

  开合图层面板会重新适配，丢掉缩放和平移（同改窗口大小）。
- 层叠：图层面板、右边的面板、工具条、插入栏都是 z 20。角度尺是 19：在照片和裁剪框（10）、`TextCanvas`（15）之上，在卡片之下，所以窄窗口里尺子两端藏到卡片下面，拖的是中段。每张卡片有自己的滚轮作用域（`data-editor-wheel-scope`：`layers`、`panel`、`rail`、`insert`），在上面滚动不缩放画布（`useViewportWheel` 跳过它们）。
- **右**：最右边是照片的工具条（`components/PhotoRail.jsx`，宽 46，一直在），隔 8 是面板（`components/PanelChrome.jsx`，宽 300），离窗口边和头部底边都是 8。工具条和它的按钮一样高；面板总是占满头部以下的高度，不随内容变，底栏不跳；每个面板的根是一列，上面一行名字、下面的底栏不动，中间那段自己滚。没有面板时卡片藏起来，工具条留着。
- **下**：插入栏（`components/InsertBar.jsx`，高 36），在舞台的中线上，离底边 12。
- **提示和任务卡片**（`src/components/CornerCards.jsx`，「已保存」、导入、标注这些）：编辑器没开着时在窗口右下角，离边 16。编辑器开着时，在「属性」里站在右边面板的左边、插入栏的上面（右边 370，底边 60）；在裁剪、切图里站到面板上、底栏的上面（右边 70，底边 65，宽最多 284）：舞台上的框一直伸到右下角，那里有一个手柄，上一次的「已保存」要留 20 秒，盖在手柄上下一个框就拖不动。面板的列表在它们上面就结束（`CornerRoom`），所以矮窗口里被挡住的那几行能滚上来。重绘的前后对比盖满窗口时，它们回到窗口右下角。位置由编辑器的 `useEditorCorner` 告诉 `CornerCards.jsx`，不写成页面根上的 CSS 变量：那样每按一次「完成」，整个页面都要重算一遍样式。

### 8.2 图层面板

U1 已做，下面写的是做出来的样子（`src/components/editor/layers/`）。

- 第一行是画板（只写「画板」，尺寸在头部）；下面是图层树，最上层在最上面（数据里 `[0]` 在最底，只在显示时倒过来；数据和视图各只用一个方向，拖动排序的代码不容易差一位，`layerTree.layerTreeOf`）。照片是画板最底一行，固定、不能拖，下面一级是它的附着节点；实例是照片上面的兄弟，和用户自己的画板节点排在一起（3.9）。
- 行高 30，每级缩进 14，名字 12 px，14 px 的种类图标（文字 Type、蒙层 Blend、别的形状各有自己的（矩形、椭圆、三角形、多边形、星形、直线、箭头）、照片、logo 和别的图 Image、实例 `PhotoFrame`、画板 RectangleHorizontal、组 `Group`，U3）。每级缩进到第 6 级为止，再深的行从同一处起，名字留得出宽度（U3）。U2 起图标位统一 20 px 宽，14 px 的图标居中放，所有行的名字右移 6 px；照片行在这个位置放一张 20 px 的照片小图（`layers/PhotoThumb.jsx`，`layer-thumb`），是照片看上去的样子（裁过、转过、调过色），第一张画好之前照旧显示图标；只给照片，别的行照旧是图标（做法见 5.7）。这些取的是画布的值，不是原先写的 28、12。实例行和组的行（U3）有展开箭头，默认收起，新编的组也收着；选中了里面的一个时，它的实例、它外面的每一级组展开一次（`useLayerTree`），之后收起来就由着它。照片和画板总是展开。
- 行名：有名字显示名字；没有时，文字是第一行字（空的写「空」），logo「logo」，别的图「图片」，蒙层「蒙层」，别的形状是它的种类（「矩形」「箭头」，`shape.<种类>`），组「编组」（U3），照片「照片」，实例「边框 · 模板名」，有机模再加「 · 机型」（`layerLabels.js`）。内置模板的名字按编辑器的语言（`border.templateNames.<id>`，en 和 zh-CN 各 30 个，`layerLabels.templateName`），英文界面里是「Frame · Bar · Model」；用户模板用它自己的名字。边框面板里模板格子的悬停提示、格子下面的名字也用这个（`builtinTemplateName`，原来总是中文名）。改字不动名字。元素和画板行不能改名。贴纸的名字就是它在贴纸库里的名字（v1 的 `sourceLabel`），从文件放进来的是文件名（不带扩展名）；清空名字连它一起清掉，行回到「图片」。
- 行右侧的标记：照片那一行总有一个「主」字标（`layer-main`，`title` 说画板的大小跟着它、固定在最底下）；照片和加上去的图有 LUT 时一个「LUT」字标，照片有深度时一个深度图标；被深度遮挡的附着节点显示 z 的百分比。U2 起改过的元素在名字右边一个 5 px 的金色点（`instance-override`，`title` 和读屏名是「改过」`layers.marks.changed`）；实例行收起、展开都有一个点（`instance-overridden`），只要它有改过或删掉的元素。改过 = 覆盖里有眼睛、锁以外的字段；改回原样不灭，「恢复」才灭（3.9）。
- 显示、锁定两个按钮：22 × 22，一直显示（默认画得淡，隐藏、锁定时高亮），不进 Tab 顺序，只管自己那一行。读屏的名字固定（`layers.hide`、`layers.lock`，「隐藏某某」「锁定某某」），`aria-pressed` 说它是不是隐藏着、锁着；只有悬停提示跟着点下去要做的事变（`LayerRow.jsx`）。不做悬停才出现：悬停控件在 CONTRIBUTING 的「Easy to break」里，e2e 也不用先悬停（与画布一致）。画板行和照片行没有这两个按钮，空出同样宽的位置，名字对齐；照片和画板不能藏、不能锁（`layerCommands.setShown`、`setLocked` 对它们原样返回）。隐藏的行和它里面的行画得暗。
- 隐藏：不画、不存，在文档里留着（3.13）。隐藏实例：模板的字、logo、相机都不画、不存，画板按没有机身重新贴合，导出尺寸也不再受相机限制；留白、底色、画布比例留着（它们是画板的设置）；隐藏期间边框面板的机模一节不显示。元素的显示、锁定写进实例的覆盖（合并写，`frameCommands.patchOverride`，回到默认值的字段去掉），行留着、变暗；锁实例等于连它的元素一起锁，这时元素行显示锁着（行的 `lockedBy` 是实例的 id），锁按钮按不动。⇧⌘L 和菜单的「锁定」在这样的元素上仍写它自己的覆盖，留着没改。组一样（U3）：锁组等于连里面的一起锁，里面的行显示锁着（`lockedBy` 是外面最近的那个锁着的组），按钮按不动；藏组时里面的行都画得暗，自己的眼睛不变。
- 锁定只挡画布：点不中（指针穿过它点到下面的）、拖不动、方向键不动、不画手柄。面板里选、改名、隐藏、拖动排序、⌘] ⌘[、Delete，右侧面板改字改色都照常。
- 实例展开后列出解析出的元素，先后由模板定，不能在实例里拖动排序。模板的 scrim（`frame/scrim`）也是一行元素。
- 操作：
  - 单击选中（问题 5）；⇧ 单击和 ⌘ 单击（Windows 上 Ctrl 单击）都是切换；⌘ 是 U1 新加的，之前只有 ⇧。画布上 U3 起只有 ⇧ 是切换，⌘ 单击是直接选中组里的那一个（8.4）。选中一个组时不能同时选中它里面的：把组加进来，里面的放掉；把里面的加进来，外面的组放掉（`nodeTree.toggled`，U3）。不做连选。右边的面板就是选中的那个的（8.3）；裁剪、切图里选了哪一行，就离开它们，到那一行的面板。
  - 改名：双击、Return 或 F2，或者右键菜单；清空再回车是去掉名字，回到自动的名字。
  - 拖动排序，也能拖进别的父节点（U3：组、照片、画板，拖出来也是）。落在哪里由 `layerTree.zoneOf`、`dropOf` 定：行的上半、下半是它的上面、下面，画一条插入线，从那一行的缩进处起；组、照片、画板的行中间三分之一是放进去，整行描边，放在里面最上面，展开着的组和照片、画板的下沿也是放进去，因为里面的行就列在下面。拖的那一行是选中的时，选中的一起走，前后次序不变；其中有照片、画板或元素时不动。照片永远在最底，拖不过它；元素行上面、下面都放不下，展开着的实例下面也放不下（没有一个元素时可以）。放不下的地方不画线。照片上、画板上的互相拖就是附着、分离（3.13 的「换父节点」、8.7）。
  - Delete 删除；实例行的 Delete 就是边框面板的「无」（删实例、画板设置恢复默认，用户自己加的边框文字和 logo 留着，13.3 末尾 1a；导出尺寸不碰，它是怎么存、不是边框的样子，U2），先放掉还没落下的边框改动。和眼睛不一样，是因为 Delete 整个去掉边框，眼睛是能撤回、只藏模板那一部分。元素行的 Delete 记进 `hidden`。
  - 右键菜单分七组（U3 之前五组）：改名 | 显示或隐藏、锁定或解锁 | 上移一层、下移一层 | 编组、取消编组 | 附着到照片或从照片分离，实例行上还有分离边框 | 拷贝、粘贴 | 删除，有快捷键的右边写着（8.11）。附着、分离只出一个：选中的都在照片上时是「从照片分离」，否则是「附着到照片」。U3 的这几项做不了时，`title` 说原因（`layers.menu.reason.*`：「照片和画板不能编组」「先分离边框」「先从边框分离」「蒙层只能留在照片上」「这个 logo 还没有图」「相机边框不能编组，也不能分离」「组不能再套了」）；没有原因可说的只灰着。照片那一行在附着、分离之后多一组「存为新版本」（U4，8.10），做不了时 `title` 说原因；网页版没有。做不了的项灰掉：「拷贝」照 ⌘C 拷的规则（`menuStateOf` 收 `canCopy`，8.11），选中的只有实例、照片、画板、藏着的元素或藏着的实例的元素时灰。原来写的「复制」就是「拷贝」，不做「复制一份」（⌘D）。
- 卡片高度随内容，最多到视口底边 8，超出时列表滚动。材质 `--pop` 加阴影：它浮在舞台上面，右边的面板和工具条是窗口的边，没有阴影（8.1）。
- 调整和蒙版不是行：它们是图片图层的属性，用标记表示，在属性面板里改（13.3 第 25 项）。
- 切图里（R3，`locksLayers`）除照片、画板两行（本来就没有眼睛和锁）外所有行显示锁定，眼睛和锁按不动（`aria-disabled`，悬停提示「切图时图层锁定」`layers.lockedInSplit`），不能改名、拖动，没有菜单；点行、⇧ 或 ⌘ 点行、树里方向键照样改选择，跟着就离开切图（`card.pick`，8.3）。舞台上没有图层的 DOM，画布上点不中、拖不动（8.9）。有图层、隐藏图层的照片都能进拆图，切的是画出来的样子。
- 种类图标（U6）：不是 logo 的图都是同一个 `Image`，贴纸、手写字、抠出来的、从文件放进来的图都是：保存以后它们都记成 `asset`，再打开分不出是哪一种，图标会变。
- 图层只有这一个列表。原来文字工具和边框工具各有一个只列自己那一半的 `text/LayerList.jsx`，U1 删了；「留白里有 n 项，在边框工具里」那一行和「边框上的元素」一节也是。

### 8.3 插入栏、工具条与右侧面板

往照片上加的东西在底下的插入栏，对照片做的事在右边的工具条。每样东西只有一个面板：工具条上的按钮开它自己的那一个，新建的图层自动选中，面板就是它的；之后选中什么，面板就是什么的；什么都没选，就没有面板，工具条上也没有亮着的。

右边的状态（`state/useRightCard.js`）是一个「模式」和最多一张「页」：
- 模式是 `properties`（属性，显示选中的那个的面板）、`crop`（裁剪）、`split`（切图）。
- 页开在属性里：照片的 `lut`、`cutout`（抠出主体）、`repaint`（AI 重绘），插入栏的 `stickers`（贴纸）。照片的三页打开时选中照片；LUT 在选中的是一张加上去的图时留着它，就是它的 LUT（`keeps`）。
- 页跟着打开它时选中的东西走：选中的一变（点别的行、点画布、粘贴、撤销掉了那个图层），页就关了，不是藏起来；再选中照片，看到的是照片的面板，不会自己又打开 LUT 列表。离开照片的三页时（「完成」、Esc、再按一次那个按钮，直接去裁剪、切图或者贴纸页），打开它以前选中的又选上。
- 打开一张照片在裁剪，什么都没选；从原图再次编辑的在属性、选中照片；存的时候在切图的，打开就在切图。
- 换模式、开页、关页前先把没落下的都落成自己的一步，次序是图层那 350 ms、横向滚动、缩放滑杆、还按着的滑杆，角度尺，LUT 列表里方向键走到的那一个；再放掉对比和悬停（`EditorOverlay` 的 `switchRef.land`）。深度图在打开模式或页时关，换面板不关。
- 编辑还没开始（第一张能显示的图还没到）、或者正拖着裁剪框、切图区域时，哪里都换不了（`canSwitch`）：编辑没开始时工具条和插入栏灰着；拖动中不变灰，按了没反应。

面板的样子：上面一行名字（`components/PanelHeader.jsx`，高 40），自己的东西在名字右边（LUT 的「添加」，边框的「更多」）；底栏（`components/PanelFooter.jsx`）是重置（有东西可重置的才有）和「完成」（`panel-done`，裁剪、切图是 `crop-done`、`split-done`）。AI 重绘的底栏是它自己的，「完成」在名字那一行。照片、图层、组和多选的面板没有底栏，放掉选中就没了。没有返回：只有模板的一个元素，名字前面有一个箭头（`panel-parent`，「回到边框」），通到边框的面板。舞台上不加「裁剪中」「拆图中」的胶囊（D6）。

**工具条**（`components/PhotoRail.jsx`）。从上到下是裁剪、边框、LUT、抠图、重绘、切图（`tool-<key>`），图标在上、字在下，开着的那个亮（`aria-pressed`）。按一个就到它的面板，不用先关别的；再按亮着的是关掉，同「完成」。从边框的面板进裁剪、切图时边框的选中放掉，「完成」以后看到的是画面，不是又回到边框。这个版本没有的工具按功能清单（`editorTool.unavailable`）不出现（没有 LUT 时），或者锁着，`title` 说要什么（抠不了主体、没有 AI 重绘）。这张照片正在重绘时，「重绘」的图标在转，`title` 是「重绘中…」，Agent 起的也是。

**插入栏**（`components/InsertBar.jsx`，`state/useInsert.js`）。最前面写着「添加」，然后四个按钮，一排，图标带一个小加号、右边是字。做不到时留在原处、灰着（`aria-disabled`），`title` 说要什么。从裁剪、切图里按，先当作按了「完成」，再放东西；按下去到放好是一步，前面没落下的各自先成一步。

| 按钮 | 点下去 |
|---|---|
| 文字 | 在照片留下的那一块中心加一行「文字」（记着的字体和样式），附着在照片上，选中，字全选着，直接打。打字时 Esc、⌘Return、点别处都是打完、字留着；没打字就只有「加了一层」一步，打了再多一步。双击进去改的字，Esc 照旧是不改 |
| 贴纸 | 打开「贴纸」页：贴纸库（搜索、收藏、删除）。点一个放到照片上、选中，出现它自己的面板。再按一次是关掉 |
| 图片 | 系统的选文件窗口（png、jpg、webp、heic、tiff、avif、gif、jxl；macOS 12 和 13 读不了 jxl，不列出来）。选好的图解码完，放在画板中间，不超过画板一半的宽、一半的高，也不比它自己的像素大；是画板上的图层，选中，面板同贴纸。带透明的 TIFF 透明的地方照样透明。读不出来、存不进图库，各有各的提示。图选好时正在拖东西、打字，等手上的做完再放 |
| 形状 | 一个菜单（`components/ShapeMenu.jsx`，`shape-<种类>`）：矩形、椭圆、三角形、多边形、星形；直线、箭头；蒙层。蒙层盖在照片上；别的放在照片留下的那一块的中心，宽是输出的四分之一，附着在照片上。都是一步、选中 |

- 选的图先复制一份进图库的 `edit-assets`（`electron/ipc/editAssets.js` 的 `pickLayerImage`），图层指着这一份：原来的文件以后改了、删了，存出来的、再次编辑的还是选的那一张。网页版没有图库，用浏览器自己的（关编辑器时放掉）。带方向标签的 JPEG 舞台上、文件里都是正的。
- 贴纸库只有一份（`features/sticker/renderer/StickerLibrary.jsx`），在「贴纸」页和抠出主体的下面，收藏和删除一直看得见，不用悬停。这个版本没有贴纸库时，插入栏的「贴纸」锁着。
- AI 手写字从文字的面板进：最上面一行「AI 手写字」（`text-handwriting`，用户自己加的文字才有，模板的没有；这个版本做不了时锁着，`title` 说要什么）。弹窗打开时写着这行字的内容（刚加的、还没改过的「文字」不算，是空的）。做好的字没改过内容，或者那行字还没写过，就换掉那行字：同一个位置、同样转着、一样在主体后面（那行字在留白里的，放到照片中间）；改过内容的是另外加一个。
- 贴纸和手写字也落在照片留下的那一块的中心，同文字。
- 从访达拖 logo 进来：照旧是我的 logo，放在画板上、选中；从裁剪里拖先离开裁剪；切图里不接（8.9）。正拖着裁剪框时等松手。

**选中以后**（`inspect/panelOf.js` 的 `panelFor` 按选中的种类定；每个面板的根有 `data-editor-panel`）：

| 选中 | 面板 | 内容 |
|---|---|---|
| 什么都没选 | 没有 | |
| 画板 | `artboard`（`components/frame/ArtboardSection.jsx`） | 比例、边距、底色（白、黑、浅灰、任意色和渐变，照片取色、虚化）；底栏只有「完成」 |
| 边框（模板实例；没套模板时是工具条的「边框」） | `frame`（`inspect/FramePanel.jsx`） | 照片外面的一切，8.6 |
| 照片 | `photo`（`inspect/PhotoStyleSection.jsx`），叫「主照片」 | 圆角、阴影、内边框 |
| 文字、贴纸、图片、形状、logo，或模板的一个元素 | `layer`（`text/LayerInspector.jsx`） | 它的检查器；附着在照片上的文字、图和形状有场景深度一节（8.7）；logo 有颜色（7.5）；加上去的图有圆角；一行文字最上面是「AI 手写字」和文字样式。元素最上面一行是「恢复」「分离」（3.9） |
| 组（U3） | `group` | 透明度 |
| 多选 | `multi` | 对齐、分布、共同的透明度 |

- 画板和边框是两个面板：画板的在图层面板的「画板」一行，边框的在工具条和图层面板的边框一行。比例、边距、底色两处都有，是同一个 `ArtboardSection`。
- 照片的面板：圆角总是有（照片外面什么都没有时，角的后面是画板的底色）；阴影在有圆角或者有边距时才有，内边框在有边距时才有，用不上的不出现，不是灰着（`inspect/PhotoStyleSection.jsx`）。照片在相机屏幕里显示时（`mockupHidesPhoto`）这几样都是屏幕的，选中照片没有面板。边框的「重置」「无」、选一种由照片做的底色，会改这几样。裁剪、LUT、抠出主体、AI 重绘在工具条，版本在头部的文件名里，深度在各个图层自己的面板里（8.7）；没有主图的透明度（今天没人画，不做）。
- 加上去的图（贴纸、抠出来的主体、从文件放进来的）选中时，工具条的「裁剪」「LUT」是它的：裁剪的舞台上只有它自己，LUT 列表的预览、强度也是它的（`doc/pictureEdits.js` 的 `pictureOfSelection`）；「完成」以后选中的还是它。抠图、重绘、切图总是照片的。logo 和手写字不能裁剪、套 LUT，选中它们时这两个是照片的。
- 形状的面板（`text/ShapeLayerInspector.jsx`）：填充（纯色、渐变）、描边、圆角、多边形的边数、星形的角数和内径，不透明度、场景深度、阴影；直线、箭头只有描边，关不掉。蒙层是它自己的那一个（`text/OverlayLayerInspector.jsx`）。
- 四个数字加一个联动（`components/frame/EdgeInputs.jsx`）是边距和内边框共用的：0 到 100，联动时改一个四个都变。
- 照片的三页：
  - **LUT**（`features/lut/renderer/LutPanel.jsx`）：列表、搜索、分组、强度，标题行右边是「添加」。边框和图层在挑 LUT 时照样画着，看到的就是文件的样子。方向键在列表里走，停 700 ms、或者接着做了别的事，走到的那一个成一步，LUT 是它自己的一步，不和后面的事并在一起（`editHistory.browse`、`endBrowse`）。按下照片以外的地方会关掉这一页，再打开时搜索、展开的组、滚到哪里都还在。RAW 换成苹果的渲染，只在打开这一页、或者把强度从 0 拉起来时，选中照片不会换（`useLutSource`；从原图再次编辑、存的时候就用着那张渲染的照旧一打开就要）。
  - **抠出主体**（`features/sticker/renderer/StickerPanel.jsx`）：检测、「放到照片上」、描边和存为贴纸，下面是贴纸库，5.4。
  - **AI 重绘**：第一次打开以后留着、藏起来，写的提示词和正在等的那张都在；换照片才没有。最上面一行是版本（8.10）。
  - 抠出主体和 AI 重绘的舞台是整张照片（`viewKind` 的 `browse`），进出会重新适配，缩放和平移不留；LUT、贴纸两页的舞台不变。
- 组和多选（U3，`inspect/SelectionSection.jsx`）。别的属性不列，选中一个再改。
  - 对齐条：两个以上能对齐的才有，字、贴纸、logo、元素都算，组算一个（框是里面看得见的那些的外接框）。左、中、右按各自的边和中线对齐，对到选中的这些的外接框；原来对的是各自的中心，大小不一的左对齐以后左边参差不齐。分布是中间留出一样的空，三个以上才能按，两头的不动；原来是中心等距。拖出照片的规则照 U3 之前的（3.13 的「换父节点」）。每按一次一步。
  - 透明度：一个组，或者选中的里有两个以上有透明度的（蒙层也算，照片、画板、实例没有）。组写自己的 `opacity`；多选写每个自己的，已经是那个数的不写，所以元素不会平白多一个「改过」。不一样时输入框写「混合」（`text.mixed`），滑杆一动就都成那个数。拖一次是一步。
- 面板里不重复列同一样东西：文字的检查器没有图层列表。没有缩略图加名字的头部（「面板紧凑」）。
- 没有一次删掉照片上全部文字和贴纸的「重置」：选中了按 Delete。文字样式只改选中的那一行字，新的一行从插入栏加。

**跟随**：属性里面板就是选中的那个的，谁选的都一样：图层面板、画布、粘贴、撤销。图层面板里选一行（点、⇧ 或 ⌘ 点、树里的方向键、右键）会离开页、裁剪和切图，到那一行的面板（`card.pick`），先把没落下的落成自己的一步；撤销只改了选中的东西时，裁剪、切图留着。

右边面板里键盘的焦点（`state/usePanelFocus.js`，`docs/focus-design.md` 规则 1 的表）：
- 从键盘打开一页或一个模式，焦点留在按的那个按钮上（工具条、插入栏），它还在，再按就是关。用面板里的「完成」、Esc 关掉时，焦点交给打开它的那个按钮：`tool-<key>`，贴纸是 `insert-sticker`；画板的面板交给图层面板的「画板」一行。用鼠标点的不拿焦点。
- 手写字的弹窗不在右边的面板里，焦点跟着它一起没了，`state/useInsert.js` 自己交：加上了交给新图层的面板，关掉了交给「AI 手写字」那一行。从键盘加的文字，打完用键盘结束时焦点回到插入栏的「文字」。
- 键盘所在的控件随它做的事不见了（边框面板的「重置」、信息一行的 ✕），或者面板被别的选中换掉了（撤销撤掉了在看的图层，Esc 取消选中），焦点交给此刻面板里当前的模板格（`aria-current`），没有就第一个模板格，再没有就第一个能用的控件，不掉到页面上。藏着的 AI 重绘面板里的控件算不在。
- 只在那个控件真的不在了才交。字段按回车是有意交出焦点（规则 3），焦点留在页面上，鼠标点进去的、从键盘进去的都一样，空格接着是抓手、方向键接着是微移。重画时看那个控件还连着没有；回车没改东西时不重画，所以 `focusout` 另等一个微任务，失焦的控件那时还连着，就当它是自己交出的，之后的 Esc、撤销换掉面板也不交（Chromium 删掉控件时先在它还连着的时候让它失焦，要等删完再看）。
- 指针按下、焦点离开右边的面板，都不交。面板自己的交接（`LayerInspector`、`FrameInfo`，8.6）在它前面。
- 按住回车只算一次（U6）：Chromium 对按着的回车每次重复都点一下按钮，从键盘打开的页会被同一个按钮关掉，新加的字会被换行写没。只在按下时所在的输入框里才接着重复。按住 Esc 同样只算一次（8.11）。
- 右边的面板里每个控件都有给读屏的名字，Tab 走到的控件不会被底栏盖住（U6）。

### 8.4 画布与画板

- 画板直接画在舞台上，没有边框、没有投影。没有留白、没有底色时就是今天的样子：照片独自在黑底上。透明的地方（PNG、没有底色）才铺棋盘格 `.bg-checker`。画板的边就是导出的边。状态（R4 之后）：舞台还不铺棋盘格，透明的地方露舞台底色（`--app-bg`）；`.bg-checker` 只在面板里用。
- 选中：文字、图（非主图）、形状是金色的虚线框、方手柄、旋转钮、吸附线。框就在图层看得见的边上，不留空，最小 16 px，再小的图层手柄也不叠在一起（`SelectionHandles.jsx`）。形状有八个手柄，拖哪边改哪边，⇧ 保持形状，⌥ 绕中心；直线、箭头两头各一个，⇧ 吸 45°（`data-editor-shape`）。蒙层没有框。悬停的图层（指针在画布上或在它的行上）描一圈半透明金线，帮人认出图层，选中的不描（U1）；悬停在组的行上描里面每一个，指针在画布上时描的是点下去会选中的那些（U3，`stageSelection.hoveredOf`）。照片、边框和画板在画布上没有自己的框，选中时什么都不画，不围着正在看的画面；指针在它们的行上时描一圈半透明的（`data-stage-outline`，z 16），裁剪、切图、抠出主体、AI 重绘里没有。画布上点一下照片（按下、没挪动就松手）是选中照片，按住拖是平移，选中的不变（U6，照 Figma、Sketch）；双击照片照旧是适配，适配完照片是选中的。点照片外面的留白是选中边框，没套模板时是画板；点画板外面是放掉选择（`EditorOverlay` 的 `pressBeside`）。打开照片照旧什么都不选。
- 在画布上点：选中最上面被点中的节点；点到实例的元素时选中那个元素（面板里它的实例展开，元素高亮）；锁定的节点点不中，指针穿过它点到下面的（`data-layer-locked`），选中了也不画手柄；隐藏的不画，也就点不中。⇧ 单击是切换。⌘ 单击（Windows 上 Ctrl 单击）是不管外面有几层组，直接选中点到的那一个（照 Figma、Sketch）；要切换组里的一个用 ⇧⌘。
- 画布上按下去（U3，`TextCanvas.jsx` 的 `takeFocus`）：先让正在打的东西（右边面板的数字和文字、图层面板里正在改的名字、画布上另一个文字）落成自己的一步，写给原来那个图层，再选中或者开始拖；之后按键归画布。
- 组（U3，`layers/picking.js`，照 Figma、Sketch）：单击组里的图层先选中最外面的组；双击进去一级，选中的是更里面的那一个，到了图层自己，是文字就开始改字；选中的已经在组里时，单击同一个组里的另一个直接选中它；点组外面的就出来了。没有另存「哪个组开着」，按选中的东西在哪个组里算。
- 选中好几个，或者一个组（U3，`layers/stageSelection.js`、`components/SelectionBox.jsx`）：外面一个共同的框，四个角、一个旋转钮，框里每个图层只描一圈细金线，没有自己的手柄。
  - 拖角是整体按比例缩放，对角不动，按住 ⌥ 是绕中心；字号、贴纸大小、描边、阴影、发光和彼此的距离一起变，不能只拉宽或拉高。大小的上下限按里面先到头的那个算，一起停。旋转绕框的中心，吸 0°、90° 这些。单个图层的手柄照旧绕自己的中心（U3 修了一处：原来绕的是中心往上一个头部高的地方）。
  - 按住选中的一个拖，选中的一起走；没拖动就松手，才只留下那一个。吸附按共同的框对别的图层和画板的边。
  - 选中的里有照片或画板时没有框和手柄：它们不动，只动另外那些不是用户要的；拖和方向键仍然挪能挪的那些。隐藏的、锁定的不动，整个组一起动时里面的都跟着，不然会被落下。
- 滚轮、捏合缩放，空格拖动，双击画布适配：同今天，都只改视图、不进撤销（拍板第 7 项）。在照片上双击是适配（`EditorOverlay.jsx` 的 `onPhotoDoubleClick`，裁剪、切图之外）；空白处双击没有响应；双击文字进入文字编辑。

### 8.5 裁剪模式（画板 Crop）

- 进入：打开一张照片就在裁剪；以后从工具条的「裁剪」进（`tool-crop`）。作用在主图上；选中的是一张加上去的图时是它的（8.3）。不用双击进入：在照片上双击是适配视图（8.4），没有留白时照片铺满整个画板，改成双击进裁剪就等于拿掉了双击适配。
- 只显示这张图的工作区 W：画板上的其他节点和它自己的附着节点都不画；裁的是加上去的图时，舞台上只有它（`components/CropPicture.jsx`，`crop-picture`）。裁剪框、手柄、三分线、65% 的遮罩、角度尺、比例、转向镜像四个按钮（一次性，从不亮，4.6）、缩放滑杆：同今天。
- 比例是一排格子，每个都直接看得见（`src/components/AspectChoice.jsx`，`data-aspect`）：自由、原始、1:1、2.35:1，和 4:5、3:4、2:3、9:16 横竖各一格。裁剪、画板、切图、拼图、AI 重绘都是这一个控件，只是各有各的几格；切图多两个自己填的数。比例是自定义的一对数时，一格都不亮。
- 「完成」（`crop-done` 或 Enter；再按一次工具条的「裁剪」、点一下裁剪框外面也是）不烘焙（PR1b）：回到属性，选中的不变，什么都没选时就没有面板；画板重新贴合，边框按约束重排。离框不到 16 px 的地方是手柄的，按住拖是平移，都不算点外面。编辑还没开始时灰着，这时退出用 Esc 或关闭；图还在解码、解不出来时都能按（U6）。
- Esc 就是「完成」，什么都不撤，打开照片直接在里面的也是；再按一次才是放掉选中、关编辑器（8.11）。按插入栏、在图层面板里选别的行见 8.3。撤销撤掉了正在裁的那张加上去的图时，离开裁剪，不会变成裁照片。

### 8.6 套边框模板（画板 FramePick、Frame）

- 流程：点工具条的「边框」，右边是边框的面板；点一个模板就套上，画板加上留白，图层面板多一行实例，面板还是它，能接着改。套模板、去掉模板、撤销，它都不关（没套模板时选中的是边框的 id，`useLayerSelection`）。点图层面板里实例那一行、点照片外面的留白，到的是同一个面板。
- 边框的面板（`inspect/FramePanel.jsx`）是照片外面的一切，从上到下：
  - 标题右边是「更多」（`frame-more`）：存为模板（在模板一节里打名字）、恢复模板原样（`instance-restore-all`，有改过或删掉的元素才有）、分离边框（套着模板才有，不能分离时灰着，`title` 说原因：相机边框）。
  - **模板**（`components/frame/TemplateSection.jsx`）：一排 76 px 的方格，横着滚，下面是名字；照片的比例变了格子也不变，整张缩略图放在格子里。第一格是「无」，就是去掉边框，没套时亮；然后是我的模板；再是内置的，前五个各是一种（`PICKS`），余下的在后面。「全部」（`frame-all-templates`）在原处展开成三列。当前的格子 `aria-current="true"`、强调色内描边，打开时滚到看得见；它不是开关，点了是重新套。我的模板的格子有一个「更多」`data-frame-template-more`，改名、复制、删除。
  - **信息**（`components/frame/FrameInfo.jsx`，`doc/frameInfo.js`）：边框里的每一行字和每一个 logo 一行。字在这里直接改，改过的模板文字有一个点还回去；点名字到它自己的面板；✕ 是去掉。相机 logo 总在最前面，这台相机的品牌标、机型标一个个并排，在用的亮着，点别的就换掉它，边框里没有时是放进去，最后一格换成我的 logo（品牌的或这个机型的）；下面是它的颜色（7.5）。再下面是还没有的，各是一个按钮：机型、镜头、参数、日期、作者、随便一行字、我的 logo；模板里删掉的那一行，点了是把模板的那个放回来。照片没有那一项信息时说一句。加进来的由编辑器挑地方和颜色，落在边框的留白里（7.5），新的一行字接着就能打；面板不换。
  - **机模**：只在实例有机模、没隐藏时出现。
  - **版面**（`components/frame/ArtboardSection.jsx`，和画板的面板同一个）：比例、边距、底色。底色的取色器和滑杆一样，拖的时候实时显示，松手成一步，渐变的色标、角度、不透明度也是。
  - 底栏：重置和「完成」。重置就是「无」：删实例、画板设置恢复默认，用户自己加的边框文字和 logo 留着（13.3 末尾 1a）；导出尺寸不碰，它在头部（8.1）。没有「应用」（PR1b 去掉）。
- 我的 logo 每个格子有「更多」（改名、删除）；相机 logo 选择器里的删除常驻（设置页的 logo 列表用同一个组件）。
- 图层面板里实例是一行，用户自己加的边框内容是画板上的普通行，实例和用户自己的行之间也能排（3.9）。
- 「存为模板」里的图（U6）：贴纸库里的留着，存过又打开的（已经是 `edit-assets` 里的一份）认回贴纸库的原件；手写字和从文件放进来的图不存进模板，提示里说有几个没存（`frameUserTemplates.lastingPath`）。
- 隐藏实例期间边框面板的机模一节不显示（它读的是画出来的那台相机，`layout.camera`），显示回来就回来。
- 在画布上选中一个模板元素：面板显示它的样式，名字前面的箭头回到边框的面板。检查器顶上一行是「恢复」（没改过时灰，`title` 是「没改过」）和「分离」（不能分离时灰，`title` 说原因：蒙层、照片上的 logo、还没排好；不加 `pointer-events-none`，不然 `title` 出不来）。U6 起改过的每一项旁边有一个金色的点（`text/RestoreDot.jsx`，`restore-<组>`，`title` 是「恢复字号」这样的一句），点一下只把这一项还给模板，一步；最后一个还掉，行上的点和「恢复」也灭。哪些字段算一项在 `doc/overrides.js` 的 `RESTORE_GROUPS`：字、字体、字重、字形和对齐、字号、字距、行高、填充、不透明度、描边、背景、阴影、发光，圆角（模板里的形状、图）、边数、内径，logo 的高度、颜色和换过的图；位置没有字段，没有点，「恢复」才把它一起还回去。还掉哪一项都把记着的文字样式名一起去掉，不然用过样式的元素永远是「改过」。从键盘按「恢复」「分离」和这些点，焦点交给检查器里第一个能按的控件，分离以后是新节点的检查器（`docs/focus-design.md` 规则 1；把面板换掉的那几个由右边的面板接着交，8.3）。三个菜单（边框、我的模板、我的 logo 的「更多」；`components/frame/MoreMenu.jsx`）和形状的菜单从键盘打开时第一项拿焦点，↑↓ 绕着走，Home、End 到头尾，Tab 关菜单；Esc 或 Tab 关掉以后焦点回到菜单的按钮。鼠标打开的不拿焦点（`docs/focus-design.md` 规则 5）。

### 8.7 深度组（画板 Depth）

- 深度是照片的，在要放到后面去的那个图层的面板里做：照片上的文字、图和形状（蒙层除外）的检查器有「场景深度」一节（`text/DepthSection.jsx`）。生成、正在推断、重新生成是同一个按钮（`depth-make`），有深度时多一个「清除」（`depth-clear`）和三样：位置（`depth-position`，这个图层自己的）、柔和（`depth-feather`，0 到 30%）、显示深度图，后两样是照片的，哪个图层里改都一样。生成过、出错或者用着自定义模型时，最下面一行说用的是内置还是自定义模型，点了到「设置 › 照片分析」（`depth-model-settings`），在那里换；自定义的 `title` 是路径。这个版本算不了深度时按钮灰着，`title` 说要什么。深度图只在有这一节的面板开着时显示，进裁剪、切图或打开哪一页就关掉。
- 图层面板里照片行有深度标记；附着节点行显示 z；把一个文字行（图、形状一样）拖进照片（或右键「附着到照片」）它就能被遮挡，拖出去（或「从照片分离」）就失去遮挡，这次打开期间再放回照片，深度照旧（U3；可撤销，3.13 的「换父节点」）。新附着上去的没有深度，在检查器的「场景深度」里给。组没有自己的深度，里面的图层各有各的。
- 照片转向、镜像、拉直时，附着节点跟着照片走，遮在同一块主体后面（D3c，e2e 138）；蒙层铺满内容，不跟着转。
- 位置写的是 `occlusion.z`（`commands.setOcclusion`，经 `commandCoalesced` 按 `<id>|zPosition` 合并），拖一次是一步，松手就落下；存出来的文档不变。这台电脑算不了深度、照片却有深度时（测试给的，或者再次编辑带来的）滑杆照样出。画板上的节点没有这一节，也不被遮挡。照片文字整个拖进留白归了画板，深度也就没了；这次打开期间再拖回照片，回到离开时的深度（3.13 的「换父节点」）。用户自己放在画板上的字、贴纸整个拖到照片上也归照片（U3），绑了照片信息的字和 logo 不归，除非用菜单或面板附着。

### 8.8 拼图（画板 Collage；只排版，保留自己的界面）

- 拼图只排版、图层锁定，不并进编辑器（13.3 第 10 项）。界面是今天的 `src/components/CollageOverlay.jsx`，单张和批量两种模式都保留；能做的照旧是选布局（版式，今天约 80 个，`src/components/collage/collageTemplates.js`，读代码报告）、长宽比、间距、内边距、圆角、边缘融合、背景、导出宽度（用今天界面的叫法，`src/i18n/locales/zh-CN/collage.json`），以及每格换照片、拖动缩放取景、交换格子。格子里的照片不能单独调色、加字、加深度，拼图上也不能套边框模板、加文字。
- 变化只在数据：U5 起拼图保存时写一份固定画板的文档（3.12 示例二：画板、拼图实例、格子里的图片图层，取景存成 `crop`），存 recipe，每个源都能查到这份输出（9.2）；在拼图输出上「从原图再次编辑」打开的是拼图界面，不是编辑器。

### 8.9 拆图切片（画板 Split）

R3 做了，下面写的是做出来的样子。
- 拆图面板（比例、片数、覆盖、预览、输出）编辑 `artboard.slices`（3.3）：比例、片数、底栏的重置各是一步（`history.command`），拖区域实时改文档、松手成一步（`applyDoc` 加 `commitCurrent`）；没松手被打断的也成一步；按住时撤销、重做照算，拖动不成一步；关掉编辑器什么都不记（8.13 切片一条）；切片是文档的一部分，撤销照常带回来，再次编辑这张照片时（RC1 持久化以后）能恢复。比例五个预设（都是竖的和 1:1）加自己填的两个数，在片数前面；区域是白框、L 形手柄、框外暗幕（D6）。白框和手柄外面有一圈深色细线，白色边框上也看得见；手柄和裁剪共用（`resizeHandles.jsx`），裁剪框和它的手柄也有这圈线。界面名「切图」。
- 舞台（`state/useSplitPicture.js`，`SplitPicture.jsx`）：进拆图时整张画板适配舞台，不能缩放、平移，滚轮不动（D7；拆图不是窗口视图）。舞台上是渲染计划画的整张画板，就是切出来的文件的样子：裁剪、拉直、LUT、留白、底色、模板、机模、图层、深度遮挡都在，隐藏的图层不画；不是 R3 之前那张没裁剪、绕区域转的照片，裁剪框外的照片在拆图里看不见了。
  - 画法：R4 起（C5）是计划的 `view` 目标（`stagePlanOf`：原尺寸 × `long / native`，`long` 是舞台框的长边 × 设备像素比，源永远给 S1），`canvas2d` 的 `prepare`、`paint` 带图层画（6.4）；R3 是原尺寸的导出计划（`{ kind: "export", native: true }`）加 `shrink`，先按原像素切再缩，R4 改成按一个矩阵从档直接画：低频的内容差 ≤ 1 级，细节多或拉直的照片少一次重采样、略锐一点。从预览图画；照片裁过、而且预览画出来的画板长边不到那个数的一半时，才要清晰图（R3 的门槛，R4 没改，不然大窗口里裁得很小的照片会糊）。清晰图按这个次序取：这张照片的仓库里已经有的（`viewStore`，5.2）；窗口视图做好的 ROI 栅格，只在它盖住裁剪、而且密度不低于 R3 那条路（`roiDense`）时用，所以拆图不会比 R3 软；后台解码的那一块（只在给了解码器时，现在哪个平台都没给，6.1）；最后才是整张解码的图（同 R3）。带 LUT（强度大于 0）时每一张都是先切、拉直，再调色，再缩，和每片文件的次序一样（#615；R4 的 C5 到 0cdc8e44 是先调后切：预览档画的是调好的整张预览，ROI、块整块调色后再经矩阵画，LUT 不是线性的又拉直时色调和文件差得多，原地换过的 LUT 文件也和文件对不上）。预览档、ROI、后台解码的块由 `canvas2d.cutPicture` 按那张图自己的像素切出裁剪、按角度转（计划的 `cut` 经 `toS1` 的逆和转向的 `d4Matrix` 换进那张图转过的像素里，`renderContent` 切）；不拉直时裁剪在那张图上多半落在像素的分数上，直切只拷整像素（`cutRotatedCrop`），所以切、调的是它周围的整像素，调好的整像素就是内容，裁剪是其中的一块（`cutPicture` 给的 `rect`）：画进 `place` 时只画这一块（`paint` 的 `{ content, rect }`；有边框时经 `drawFramed` 的 `draftRect` 交给 `composeArtboard` 的 `photoRect`，照片、相机屏幕上的照片、模糊底色和取色都只取这一块），缩到舞台是唯一的一次重采样，在 GPU 上、调色之后，位置就是计划的裁切，不差半个像素，主线程也不为它重采样（#615 的审阅；26e29fdf 先在内存里把这一块高质量取出来，最终审阅量到 490 万像素一次 29 到 65 ms）。整张解码的图由 `cutContent` 按原像素切；切好的在 worker 里读回（`inMemoryCopy`），交保存的调色器（`lutTool.grader`，LUT 的 worker）调，画进 `place`（`paint` 的 `{ content, rect }`，6.4）。软图同样，用预览切好、调好的那张。切好、调好的按图、编辑和裁切、LUT 的 id、文件的版本、强度放进仓库：换舞台框、撤销回来不重调；后台解码的块本身也按原样留着，同一块里换个裁剪（撤销、挪一点）从它切、调，不再从文件解（#615 的审阅）；文件的版本是 LUT 的修订号（`useLutTool` 的 `versionOf`；`fix/lut-revision` 之前是库上次读到的字节数），原地换了文件、库重读以后键就变。`useLutTool` 调的整张预览切图不用、也不等。取色底色这时不用窗口视图的色板（它也是先调后切的），由 `composeArtboard` 从切好、调好的内容取，次序同文件（取样的密度不同：两种色相差不多强时可能取成另一种，见第 11 节 R4 的「已知」；没 LUT 时舞台和每片都用窗口视图的色板，R6 之后不会了）；模糊底色也从这张画。拆图里主线程不读回 GPU，带 LUT 也是（164 的读回监视有 LUT 的一条）。`getSplitState().picture.from` 说舞台图是从哪一张画的（`preview`、`roi`、`block`、`whole`、`stored`）。网格线是画板格子上的窗口按比例缩到舞台框，看到的线就是文件的边。
  - 先软后清（R4 的 C5，E2）：要清晰图而它不在手边时，先用预览画一张软图（文字、贴纸都在），按舞台长边的一半画（`SOFT_SCALE` 0.5）、CSS 放大显示，`flushSync` 先上台，整张图的那次画等它下一帧再开始；软图有自己的 `data-split-soft-gen`（`components/SplitPicture.jsx` 的 `SplitSoft`），`getSplitState().picture` 给 `soft`、`softMs`。`ready`、`data-split-picture-gen` 和缩略图只认清晰图。清晰图在手边（仓库里有、窗口的 ROI 够用）时不先软。软图只换掉占位：裁剪改成同样形状的另一个时，旧的清晰图留着直到新的好（同 R3）。
  - 文档变了（撤销也算，切片除外）、排版、深度、LUT、源图变了重画；舞台框变了停 150 ms 再画（`RESIZE_WAIT_MS`）；拖区域、改比例和片数不重画。画好的一张在编辑器开着时留着，再进拆图时直接显示。旧画布等新的一张显示出来以后才放掉。
  - 第一次进、撤销改了画板形状、换了源图时，舞台图和画板的形状对不上，先放占位：看到的照片画在排版给它的框里（`splitPhotoRectOf`），框外是画板的底色，有机模时机身也画，图层不画；画好再换上。占位是 `EditorOverlay` 在舞台图下面放的一张 `PlanCanvas`（R4 之前是 `ArtboardCanvas`；`data-split-placeholder`，`artboard` 模式、预览档），同属性里那张的画法；有软图时它在占位那个容器里换掉占位。不按 CSS 拉伸旧图，也不先露白。
  - `data-split-picture="ready|drawing|failed"`、`data-split-picture-gen`（每画好一张加一）给 e2e 等。
  - 缩略图从舞台图切，不另画（N13）：带字、边框、调色、拉直、深度遮挡。
  - M2（R3 量的）：默认窗口（舞台框 844 × 666，DPR 2）里第一次进拆图到舞台图画好，2400 万像素中位 35 ms、p95 49 ms，1 亿像素中位 33 ms、p95 42 ms；改片数后缩略图 12 到 16 ms。2560 × 1440 的窗口里没裁过的照片 p95 不到 12 ms；裁到 30% 时 2400 万像素 p95 约 70 ms，1 亿像素约 290 ms（门槛 250 ms），超出的只有第一次进（一个 273 ms 的长任务），先在窗口视图里看过这张裁过的照片就没有；换整张解码的图的门槛没有收紧。
  - M2（R4 之后，C5 的提交上量、和 C0 同一天 ABBA）：1 亿像素裁到 30%、2560 × 1440 窗口，先软后清：软图约 14 到 16 ms 上台（p95 ≤ 20 ms，那一次画 0.1 到 0.5 ms）；清晰图到 `ready` 照旧约 310 ms（p95 322 / 331 ms，同一天的 C0 334 / 347 ms），主线程那一下约 290 ms 的长任务照旧在（后台解码没开，6.1），记成已知；渲染进程、GPU 进程的峰值和 C0 量不出差别（各 20 次合起来，GPU 中位 197 对 179 MB、平均 184 对 216 MB，秩和 z 0.83）。先在文字工具里看过再进拆图的那一种：`ready` p95 约 28 ms，舞台图的拉普拉斯 RMS 是 C0 的 0.998 倍。C8 在当时最后一个代码提交 `1c6e63df` 的 `dist/` 上又量了一遍，数在梳理文档的 R4 记录里；之后的 d78fbba4（拆图画完把仓库赶回上限）、3a643cac 和合并 main（770704fc）没再量。
- 默认区域、0.5% 规则、区域出不了画板见 3.3（D4、D8）。「区域 %」相对整张画板。
- 读数（D6）：头部写原尺寸的整张画板和每片（8.1）；面板「覆盖」一节写区域 `宽% × 高%` 和每片 `w × h`（各片宽度差 1 px 时 `w–w+1`），全部来自画板格子上的窗口，和文件逐个相等；某片不到 1 px（只在裁剪极小时）写「–」，「导出」灰掉，Enter 不动（`canExportSplit({ windows, exporting })`）。一处例外：整张解码失败、只拿到预览大小图的超大照片，读数是那张小图的整数（同另存为的头部），文件照旧按原尺寸切（6.5；D5 的例外，13.3 末尾）。
- 切片永远按画板的原尺寸切（D5）：U2 的导出尺寸（原尺寸、长边 2048、4096、自定义）只管整张图的另存为；2026-09-15 的「不做长边上限」（`docs/split-carousel-plan.md`）照旧。没选导出预设时格式跟原图，质量是计划的（默认 92）；选了预设（#594）时格式和 JPEG 质量按预设，文件名不和已有的重（`exportOptions(preset, true)` 的 `unique`）；RAW 的切片带 RAW 的 EXIF。
- 导出（`state/useSplitExport.js`，经 `useEditorSave` 的 `writeSlices`）：「导出 N 张」、拆图里的 Enter 和 ⇧⌘E（#596 的 `app.export`）导出切片（`canExportSplit` 守卫，按钮、Enter、⇧⌘E、测试后门共用）；⌘S、⇧⌘S 保存整张图（13.3 第 12、29 项，#473 起已经这样）。导出前和另存为一样等 logo、字体、EXIF 加载完（`ready`，最多 10 秒，超时提示「还有资源没加载完，没有导出」`split.notReady`）；导出开始后关掉编辑器照样做完，用按下时那份文档。只改几何的照片交主进程切（6.5），别的、和 sharp 失败或源文件换了的，在画布上切（D9）；图比原图小（降采样、超过画布上限）时存小并提示「已导出 N 张，每张 w × h」（`split.doneSmaller`）。
- 永远不因为图层、留白、模板禁用（R3 之前有图层时拦着，`split.layersBlocked` 和 `splitBlockedBy` 删了）。
- 切图里图层锁定（13.3 第 11 项，D1 到 D3），一个闸 `locksLayers(mode)`（`state/useRightCard.js`，只有 `split`；U6 之前是 `editorTools.locksLayers(tool)`）：
  - 舞台上没有图层的 DOM（`TextCanvas` 只在画板的窗口视图里挂，6.6），画布上点不中、拖不动、双击不改字，不画选中框和悬停的光晕。
  - 图层面板：行显示锁定，眼睛和锁按不动，悬停提示「切图时图层锁定」；不能改名、拖动，没有菜单（8.2）。点行、⇧ 或 ⌘ 点行、树里方向键照样改选择，跟着就离开切图，到那一行的面板。
  - Delete、⌘C、⌘V、⌘] ⌘[、⇧⌘H、⇧⌘L 不响应（`onLayers` 为假，8.11；方向键微移只在画板的窗口视图里）；⌘Z、⇧⌘Z 和头部的撤销、重做照常，走同一份历史，进拆图前做的图层步骤也能撤（D1：锁只拦新的图层编辑，不拦撤销；进拆图不设边界）。
  - 从访达拖 logo 或任何文件进来不接：光标显示不能放，切图不退出（D3，`useFramePlacement` 的 `locked` 让 `canImportLogo` 为假，交给 App 的全局拦截设 `dropEffect = "none"`）。
  - 进切图（工具条的「切图」，`card.openMode`；后门的 `openTool`、`setTool` 也走它）时先落下攒着的 350 ms 图层步骤（`flushLayerCommit`），舞台画的就是那时的文档，撤销也从这一步数。「完成」（`split-done`，底栏里「导出 N 张」旁边）、Esc 回到属性，不导出。
  - 插入栏在切图里照样能按：先离开切图，再把东西放进去（8.3）。
  - 不做：「拆图中 · 图层已锁定」胶囊和 ×、格式、质量、倍率控件，把「导出 N 张」挪到标题栏（D6）。

### 8.10 照片的版本：重绘、存为新版本（画板 Repaint，U4）

U4 已做，下面写的是做出来的样子。照片能从几张图里挑一张来画：原图、它的 AI 重绘、连同上面的东西存成的新版本（3.2、3.5）。边框、画板上的东西、LUT 不属于哪一张，换了图还在。只有照片有版本，贴纸、logo、手写字没有。

**版本在哪**。头部的文件名（`versions-menu`）点开是「版本」（`inspect/VersionsSection.jsx`）：第一行是「原图」，后面不分重绘还是新版本，最新做出来的在前。名字是「重绘 1」「新版本 1」这样（`inspect/versionNames.js` 的 `versionNameOf`，各数各的，按进这份编辑的先后，1 是第一张，以后不变）。每一行右边写尺寸，不能直接用时写状态：加载中…、缺失、未连接、不在图库、换过。按一行就用那一张，再按在用的那一行，是不要正在路上的那一张。每个版本有一个「和原图对比」按钮，用今天的 `BeforeAfterCompare`；原图或者那个版本的文件不在时灰掉。标题旁边是「存为新版本」，网页版没有它，所以网页版只有一张图时文件名点不开。AI 重绘面板最上面的「版本」（`features/repaint/renderer/RepaintVersions.jsx`、`versionRows.js`）列得更全：多了图库里这张照片别的重绘，就是照着这张照片、照着这份编辑里的某一张、或者照着列表里的某一张重绘出来的，隔几层都算；图库把另存出来的副本和它的重绘也归在这张照片名下，但副本已经是另一张照片，它的重绘不列，副本移出图库了也一样。一张重绘照着哪张做的，先听做它的那个任务，再看图库把它归在哪张名下（`resource_sets.py` 的 `repaint_origin`）：按编号认，照片改名、移动都不影响；移出图库又加回来、换了编号的，按任务记的路径认回来；中间那张重绘移出了图库，就往上找到照片。只有没有任务可查时（图库重新建过）才看文件名，所以 RAW 的重绘不会跑到另一张同名照片名下。旧版本的任务只记了路径，那张又已经不在图库里的，照样列。它是横着的一排小图，每张 76 px，下面是名字，不跟着面板往下滚；次序是同一个：原图在前，别的混在一起，最新做出来的在前。也是按一下就用，在用的有一圈强调色；正在生成的那一张在原图后面占一格。小图下面一行是在用的那一张的名字和尺寸，右边两个对比按钮（左右、上下）和「详情」（提示词、文件名、服务商、温度、分辨率、比例、时间）；原图没有这些按钮。那里做过、这份编辑没用过的重绘叫「重绘」加做出来的日期和时间（用户的时区和语言；不是今年的写年月日，不写时间，不然名字放不下；不知道时间的写文件名），那一格的提示是完整的日期、时间和文件名，对比时图上写的也是这个名字；用上以后才有「重绘 N」，还在原来那一格。它的文件读不出来时，按了说一次，那一格在这次打开里就是「缺失」，不能再按。先后（`photoSources.js` 的 `newestFirst`）比的是做出来的时间：编辑里的是 `at`，图库里的是那个任务结束的时间（`finished_at`；UTC，不写时区，只到秒，所以都按秒比，同一秒的，后进编辑的在前）；用上图库里的一张时，`at` 记的是它做出来的时间，不是用上的时间。不知道时间的排在最后。

**怎么换**（`state/usePhotoSources.js`）。都是一步，一次撤销回去，右边开着的和选中的不变：
- 用户按的（`use`）：以最后按的为准；按完又做了别的（撤销、重做、改了什么、关了照片）就不换了。
- 自己来的（`take`，重绘做完、存为新版本）：不会丢，一个一个来；用户手上有事时等着：正在拖、拉滑块、打字、保存、导出切图，或者开着菜单、确认框、设置。
- 换上去之前先备好（`state/photoLook.js`）：那张图解码，LUT 调好，有图层在主体后面时算好它自己的深度（哪一张的深度都不拿去给另一张用），要照片取色时取好；然后在一次提交里换文档和画面。所以不会先闪一下空白、没调色的图，或者文字从主体后面跳到前面。留着的图里有的（最多 4 张，4.5），撤销、重做、换回去下一帧就是。深度算不出来的照样换，图层画在前面，同今天。
- 撤销、重做到放掉过的一张，要重新读。读到、而且它要配的 LUT、照片取色的底色、景深都算好之前（算不出来的不等），舞台留着上一张画好的样子，中间没有别的画面；只能看，不能拖上面的东西，也不能移动画面（`components/HeldStage.jsx`；读到和配好是一个状态，`state/usePhotoPictures.js` 的 `loadState`，配好的由 `photoPictures.js` 的 `dressed()` 记在那张图上，留着的图因此不再等）。过了 0.2 秒还没好，照片正中写「加载中…」，和「版本」里那一行一样。这时要有图才能做的变灰：裁剪面板里除了「完成」的全部，裁剪的角度尺，边框面板里「信息」一节，插入栏。文件不在了，舞台上写「这张图的文件缺失。」，再重做回来还是原来的位置。头部、面板和图层面板里的尺寸直接是要去的那一张的（打开以来读过，记着），不会先空着再回来。打开照片时还是「正在加载编辑器…」。
- 一张图读不出来：什么都不变，提示「这张图读不出来，照片保持原样。」。换过的文件照样能用，按它现在的形状，提示一次。
- 画板的形状没变（差 0.5% 以内）时，缩放和平移的位置留着；变了就重新适配，在显示那张图的那一帧（`state/useArtboardFit.js`）。要重新读的也一样，按读到的那张比；读的时候窗口或图层面板改了大小、换了别种视图，读到时重新适配。
- RAW：只有原图有中性渲染，画在重绘上时 LUT 调的是重绘。回到原图先显示那些步所在的那一份，需要另一份时好了再换，不成步（4.5）。

**裁剪和照片上的图层怎么换过去**（`doc/photoSources.js` 的 `carriedOver`；原来写的「否则 `constrainCrop`」不够：它只把框往里推，4:3 照片上的 1:1 到了 3:2 的图上会变成 1.125:1）：
- 形状差 0.5% 以内：什么都不动。
- 没裁过（比例是「自由」），或者比例选的是「原始」：还是整张，照片上的图层留在同样的比例位置上。没裁过的照片重绘完，看到的就是整张重绘。
- 别的，不管是选了比例还是自由裁的、拉直过没有：框和照片上的图层都留在画面里的同一个地方，按两张图中心对中心、照片整张落在做出来的图里来换算，比例不变，1:1 还是 1:1。4:3 的照片上选了 4:3 也算，因为 4:3 是用户要的。
- 框超出新图的，挪进去，放不下就按比例缩小；Agent 的可以出界的裁剪（`overflow`）不管。蒙层铺满照片，不用换。
- 每一张都和原图比，从一张换到另一张等于经过原图，所以怎么绕都不会越差越多；框和图层回到当初定它们的那张图上，逐位是原来的数；挪过、缩小过的框，换到放得下的图上又是原来那么大。这些只在一次打开里记着；中间又裁过，哪怕只是换了比例、框没动，就从在那张图上定下的框算起。在一张图上裁的一部分，到了另一张上刚好是整张的，换回去还是那一部分。

**AI 重绘**（`features/repaint/renderer/`）：服务商、参数、参考图、风格不变。
- 送出去的是在用的那张图的像素文件（13.3 第 13 项）：原图时同以前（RAW 是编辑器手里的那份，覆盖过的是覆盖前的副本），所以能在一张重绘上再重绘，要从头来先在列表里点「原图」。不含裁剪、LUT 和照片上的图层。名字、文件夹、归在哪张照片名下，都按原图。
- 做完就用上，是一步。只认这次打开时在这个面板里按出来的那一个任务（按任务编号）；别的（打开之前就在跑的、Agent 起的、已经关掉或者换了照片的）只登记成图库里的版本，做完了在列表里，面板一直开着也是。
- 等它的时候又把照片存成了新版本：重绘是照旧的样子画的，直接换上会把刚压进去的字弄没，所以不换，编辑一点不动：不成一步，头部的「版本」里也没有它，撤销撤的还是用户最后做的那件事，能重做的还能重做。只提示「重绘好了」「照片已经换成后来存的新版本。」，带一个「用这张重绘」；AI 重绘面板里它和图库里别的重绘一样列着，按了才进这份编辑（`state/useRepaintResults.js`）。
- 同时只有一个重绘在跑。这张照片的在跑，不管是谁、什么时候起的，按钮都是「正在生成…」，不是在这里按出来的，下面写「这张照片正在重绘」；别的照片的在跑，按「生成」时写「另一张照片正在重绘」，不会跟着那一个走。
- 失败了面板里说；面板没开着时 App 弹提示。App 先知道的，面板在前面就马上交给它说，不等它自己下一次去问（那之前编辑器可能就关了）。不是在这里按出来的，App 说过了，回到面板不再说一遍。面板上说着的失败，接着又跑一张时还留着，等那张做完或者自己再按「生成」才换掉。服务商答的错误是 JSON 时，只说里面的那句话（`error` 只是状态的名字、旁边另有 `message` 的，说 `message`）。
- 编辑器开着时，任务栏里没有重绘的卡片，哪张照片的都没有：它会盖住面板下面的按钮，由 AI 重绘面板像上面那样说。没开时有卡片，但没有「取消」，后台活动里也没有：请求发出去就停不下来。Agent 的 `cancel_job`、`pause_job` 也照实说停不了。
- 服务商答的不是能读的图：算失败，不留文件，不登记。照片的文件夹不在或者写不进时，先说，不发给服务商。
- 重绘的文件先用一个临时名字写在照片旁边（`.afterframe-<uuid>.tmp`，导入和同步文件夹都不收），写完整了才改成自己的名字。写到一半磁盘满了，什么都不留。有的文件夹能写、不能改名（共享盘、ACL），就直接写到自己的名字上：图是付过钱的；删不掉的临时文件清成空的。

**存为新版本**（`doc/flattened.js`、`state/useEditorSave.js` 的 `handleNewVersion`；13.3 第 17 项）：把照片现在的样子（裁剪、转向、LUT）连同照片上的图层存成一张新图，照片从此画这一张，边框和画板上的东西照旧是活的。入口是头部「版本」标题旁边的按钮和图层面板照片行的右键菜单。
- 不弹对话框：存在照片旁边（照片的文件夹不在时存在打开的那个文件旁边，还是用照片的名字），名字是 `<照片名>_version`，有了就是 `_version 2`，这份编辑用过的文件名也绕开（`copyName.js`）；不叫 `_edited`，那是「另存为」给的名字，同名的话下次另存为会劝人把它换掉。照片自己就叫 `X_version` 的，出来的是 `X_version 2`，不会叠成两遍。新图库里没有别的线索时，也按这个名字认回照片名下，它的重绘（`X_version_ai-repaint_…`）认在它名下（`resource_sets.py` 的 `_infer_origin_stem`）；JPEG、PNG、WebP 照原来的格式，别的写 JPEG，质量 100；登记成照片的一个版本，勾着「保存后加入」时也加进那个合集。这张新图自己也存着它那份编辑，单独打开它，还能把压进去的字找回来。
- 哪些不压进去：有留白、比例或者相机时，从最低的一个伸出照片边的图层起，它和它上面的都留在照片上，还是活的，不然伸进留白的一半就没了（13.3 第 26 项）。藏着的图层不画进去，也不留在编辑里：在新图自己的那份编辑里，撤销也回得来。
- 存的几秒里不锁编辑，但别的保存都不开始：另存为、覆盖、⌘S 和拆图的导出要等编辑换到新图上，或者说了没换成，才放开（文件比编辑先到，这中间存到它上面，编辑随后就站在一张已经没了的图上）。最多等一分钟，还没换成就当没换成。换到下一张照片的，文件写完就能存，不等这一张。
- 边框和画板上改的留着；照片或者照片上的东西动过，就只存成文件，提示「已存为 {{name}}，当前编辑没有改用它。」。有贴纸没画上、没登记进图库、recipe 没存下，也是这样，而且这张图不进「版本」。
- 做不了时灰着说原因：「照片上没有可存的改动」「照片太大，没法按原尺寸保存」（手里只有缩小解码的图，又有要画的东西）。照片的文件夹不能写入时，说「这个文件夹不能写入，请用另存为换个地方。」（`notWritable.js`）：它是唯一不问存到哪的保存。
- 回到「原图」，是没裁、没字的原图加上现在的东西，不是回到存之前；回到存之前用撤销。
- 画面有几处没法和存之前一样：
  - 照片的圆角现在也切掉压进去的字；模板压在照片上的字和蒙层，原来在用户的图层下面，现在在上面。
  - 虚化和照片取色的底色、按像素定的边框字色和 logo，算的是带着字的照片。
  - 新图的边是整像素：有相机时，相机按照片原尺寸算最多差 2 px（`edge`、`strip` 的 `camera-far-text` 4 px）；没有相机时照片的位置和大小一样，画板上的东西差不到 1 px。
  - 8 位 sRGB；JPEG 会再压一次。留在主体后面的图层，要新图自己的深度。

**没做、以后再说的**：「按显示的样子」重绘；重绘别的图层；停掉正在跑的重绘；清理没用上的重绘文件；快捷键。

### 8.11 键盘与选择

U1 做的，U6 去掉工具栏以后改过，下面写的是现在的样子。

- 同今天：⌘Z / ⇧⌘Z（一条历史）；⌘S 覆盖，原图不能写回时另存为；⇧⌘S 另存为（桌面端；都在快捷键设置里，9.7）；⇧⌘E 导出：切图里导出切片，别处另存为（#596，全局的 `app.export`）；空格拖动；滚轮缩放；双击画布适配。
- Esc 一次退一级（U6）：先关菜单、对话框；开着一页、在裁剪或切图里时是「完成」，什么都不撤，打开照片直接在里面的也是；再是选中的，组里的先退到外面那一级（`escaped`），照片、边框、画板选中着也算；都没有了才关编辑器。LUT 和贴纸的搜索框里按 Esc 是关掉那一页。按住不放只算一次，不会一路退到关掉（`src/ui/layers.js`）；这时还按着的滑杆先成一步。
- Delete、⌘C、⌘V（U1 改）：切图以外都生效，裁剪里也是（按 `locksLayers` 判，切图里图层锁定，8.9），作用在选择上。Delete 删掉选择里能删的（附着节点、画板节点、实例、元素，`layerCommands.deletable`），照片和画板留着、仍选中；什么都删不了时不成一步。键盘焦点在一行上时按 Delete 删掉它，焦点和选择交给下面一行，没有就是上面一行（`docs/focus-design.md`）。
- Enter（`keys.js` 的 `enterAction`）：裁剪里是「完成」，切图里导出切片（`canExportSplit({ windows, exporting, isMakingVersion })` 守卫：有窗口、每片至少 1 px、不在导出中、没有新版本正在存；R3 起有图层时也导出），其他地方不响应（PR1b）。按住不放只算一次（U6）。
- 新（U1）：⌘] 上移一层、⌘[ 下移一层、⇧⌘H 显示或隐藏、⇧⌘L 锁定或解锁（`editor.bringForward`、`editor.sendBackward`、`editor.toggleVisible`、`editor.toggleLock`）。
  - 都登记在应用统一的快捷键注册表 `shared/shortcuts.mjs`（`scope: "editor"`，`yields: true`：用户以前给全局动作配过同一个键时让给它），设置页里能改，按作用域的冲突检查也看得到；不直接写在编辑器的按键处理里。
  - 切图以外都作用在选择上；按下总是 `preventDefault`，没有选中、在切图里也是（网页里 ⌘[ 是后退）。
  - ⇧⌘H：选中的有一个显示着就全藏，否则全显示；⇧⌘L 同理。照片和画板跳过，只有它们时不成一步。
  - ⌘] ⌘[ 在兄弟之间挪一格，隐藏的兄弟也算一格，所以画面上可能看不出变化；到头的不动。键盘焦点在被挪的那一行上时，挪完焦点还在这一行（Chromium 本来就留着；丢了的话 `LayersPanel` 的 `refocusOf` 放回去）。
- ⌘G 编组、⇧⌘G 取消编组（U3，`editor.group`、`editor.ungroup`，登记和让位同下一条；按住不放只算一次）。编好的组选中着，取消编组以后选中里面那些；撤销 ⌘G 以后什么都不选。
- 方向键微移（U1）：选中的挪 1 个屏幕像素，⇧ 时 10 个，和在画布上拖一样写进文档（附着节点的锚点、画板节点的钉边）。
  - 是固定键 `fixed.nudge`：四个裸方向键本来就在 `RESERVED_EVERYWHERE`，⇧方向键跟着它们。设置页里是一行只读的「微移（⇧ 时 10 倍）」，显示四个方向键；原来写的「设置页里能改」不成立。用户以前给编辑器或全局动作配过的 ⇧方向键，读回来时被丢掉，没有提示。
  - 只在画布上看得见、能拖它们的地方：属性的各个面板和贴纸、LUT 两页（`isWindowView`）；焦点在滑杆上时方向键是滑杆的。锁定的、隐藏的、蒙层（铺满照片，没有自己的位置）、照片、画板、实例不动；选中的一个都动不了时，方向键照常传下去。
  - 按住连挪是一步，分开按每下一步：松开方向键、窗口失去焦点，或者接着做的别的事结束这一步，没有计时（`editHistory.nudge` 按 `nudge:<ids>` 合并，`endNudge`；U3 前叫 `nudgeLayers`）。选中好几个或一个组时一起挪；一次按住里挪到了照片外面、或者从画板挪进照片，和拖过去一样换边（3.13 的「换父节点」），再挪回来次序也照旧（U3）。
  - 滑杆、输入框、字体列表的方向键照旧是它们的。LUT 那一页开着时裸方向键在列表里走，选中的是照片，没有东西可挪（U6）。
  - 图层树里，Tab 进来的行上裸方向键在树里走（`docs/focus-design.md`），⇧方向键仍是微移；鼠标点过、拖过的行交出焦点，方向键是微移。
- 拷贝（U1 改）：按种类拷，文字、贴纸、手写字、logo、形状、蒙层都能拷；隐藏的也能拷，贴出来是显示的；模板里显示着的元素也能拷；实例、照片、画板不拷。拷什么只有一条规则（`doc/clipboard.js` 的 `copiedOf`）：`copyOf` 按它拷，什么都拷不出时剪贴板留着原来的；右键菜单的「拷贝」亮不亮也按它（`canCopy`）。贴出来是新节点，按各自的种类做（`doc/newNodes.js` 的 `newText`、`newPicture`、`newShape`、`newWash`）；蒙层铺满照片，贴的时候不偏移，从画板拷的（模板的 scrim）也贴到照片上。剪贴板在历史里（`copyNodes`、`paste`；`prune` 留着剪贴板用到的像素），是 `{ items, trees }`：每一项记着节点说的样子、原来在哪一侧（`side`）、拷的那一刻看见的位置和尺寸（`seen`），附着在照片上的另带文档里的那个节点（`attached`）。同一张照片上按节点贴：拷完再转向、裁剪，贴出来和原来那个在照片上一样大，落在它旁边（那里不在画面里时落在中间）；换一张照片、或者拷的是画板上的，贴的是拷那一刻的数。贴到哪里看原来那个在哪一侧（D4d），不看角色；模板的一行贴出来是用户自己的画板文字，和模板再没关系，绑定照留，所以贴到别的照片上显示那张的值。挑过颜色的副本留着那个颜色，换底色也不变（D4e）。选中的有组时另记它们原来怎么编的组（`trees`，`doc/copiedTrees.js`），贴出来编成同样的组，名字、透明度、里面的眼睛和锁都在，选中的是组（U3）。
- 粘贴落点：U1 照 D4d，贴回原来那一边，不看选中（问题 13）。原设计的「复制的是附着节点、当前选中一张图片时，贴成这张图的附着节点；否则贴到画板上」等文档能放几张图再做：U1 只有一张照片，什么都没选时（Esc、点画布、换照片之后都常见）照片上的字会贴到画板上，没了深度，不再跟着裁剪和转向。
- 选择（U1）：编辑器只有一个选择（`state/useLayerSelection.js`），图层面板和画布共用，换模式、开页都留着（照片的三页会选中照片）。图层面板的任何一行都能选：隐藏的节点、照片、画板、实例、元素。指向已经没有的东西的 id（撤销掉的新建、拿掉的模板）在文档变了时放掉，布局还没出来的空档里不放（不然选着的元素会丢）。放掉的那一下按这一次渲染的文档算（U6；之前按上一次的，刚编好的组偶尔会丢选中）。选中好几个、或者一个组时只有对齐条和共同的透明度（8.3）。
- 右边的面板就是选中的那个的，谁选的都一样（U6，8.3）；裁剪、切图里在图层面板选别的行，就离开它们。
- 选中的隐藏图层（U2）：单独选中一个隐藏图层时它有检查器，能改，改完仍隐藏、不画、不存。读和写跟看得见的是同一条路（`state/useLayerFields.js`：`shownNode` 读，`setLook` 写，3.13），`visible` 原样不动；EXIF、字体、logo 后到时检查器读到的是新的。和看得见的图层同一个签名经 `commandCoalesced` 合并，350 ms 一步。画布上正在打的字例外：打到一半那行字被藏起来或拿掉了，这一次不写（`onWords`）。
- 选择（D4d，2026-12-04 产品负责人定，13.3 末尾）：不按角色锁，照片上的、画板上的、模板的都能点、能选、能拖。从照片上盖着的贴纸开始的拖动，拖的是贴纸，不是视图。
- 键盘焦点按 `docs/focus-design.md` 的层栈规则。图层树是一个 Tab 位（`role="tree"`，行是 `treeitem`），↑↓ 在行之间走、选择跟着，← → 收起、展开实例和组（U3）或去父行、子行，Enter 或 F2 改名，空格在树里不做事；树只认键盘给的焦点。右键菜单是浮层，开着时编辑器的键和树的键都让开（树先问 `useOwnsKeys`），Esc 只关它。

### 8.12 不碰图层的默认情况（画板 Main）

- 打开照片：在裁剪，画板贴合照片；图层面板两行（画板、照片），可以收起（13.3 第 22 项）。裁剪、转向、保存的步骤不变；按「完成」（或者点一下裁剪框外面）看到的是整个画面，右边没有面板；LUT 在工具条上点一下「LUT」进列表，点一个就套上，从裁剪里直接点也行。只裁剪、转向、保存的人，编辑器不去载入 LUT 列表、扫 LUT 文件夹、读 logo 和模板、画模板缩略图、问重绘服务商，也不列系统字体（记着的字体不是 app 自带的那几种时，按完「完成」空闲下来才列一次；e2e `230`）；只改了几何时保存照旧走 sharp。
- 加文字：落在照片留下的那一块的中心，就是裁剪框心，留白左右、上下不一样也是（D3d；现在是 `state/useInsert.js` 的 `putInMiddle`，节点由 `newNodes.attachInMiddle` 附着上去，3.13）；大小按输出。自动附着在照片上，照片行多一个子行；不需要先「建组」。贴纸和手写字也落在那里（U6）；粘贴的见 8.11，边框面板「信息」里加的文字落在边框的留白里（7.5）。
- 套边框：工具条的「边框」，点一个模板，一步。

### 8.13 视图状态与撤销

```js
EditorView = {                                 // 不进文档、不进撤销
  card: { mode, page },                         // 右边的面板（8.3，state/useRightCard.js）
  selection: Set<id>, editingLayerId, hoverId, activeInteraction,
  viewport: { w, h },
  cropView: { layerId, zoom, center: { x, y } /* 屏幕中心对着的 S2n 点 */ },   // 今天只有 { zoom }：屏幕中心就是裁剪框的中心，layerId 等文档能放几张图时再加（U1、U2 都没加）
  artboardView: { scale, x, y },               // 画布的平移缩放；这两个在 state/useEditorView.js，其余还在各自的 useState 里
  depthMapVisible, compare, sticker: { region, drag }, split: { drag }, panelUi,
  layersPanel: { open, forced },              // U1：收起还是展开是偏好 editor.layersPanel（8.1），forced 是窄窗口里这张照片临时展开
}
// 图层面板里哪些实例和组展开着是面板自己的状态（layers/useLayerTree.js），不在这里，也不进撤销。
viewMatrix(view, layout, stageSize) => Affine  // fit(stage, A 或 W) ∘ zoom/pan，每次渲染重算
```

- 屏幕上的裁剪框、图片矩形、尺寸标签都是推导出来的（`cropGestures.screenCrop`），不存；窗口大小变了，裁剪、历史、「已编辑」都不变，拖到一半也是（F10，D2b）。
- 手势到文档（同上一版 6.2，D2b 已做）：手势在 `{ crop, zoom, angle }` 上算（`state/cropGestures.js` 的纯函数），只有指针位置是像素。拖裁剪手柄改 `crop`（框已经最大时再往外拖只放大视图，不是一步）；框下拖图改框心；裁剪缩放滑杆绕框心改 `crop.w, h`，屏幕上的框不动，拉出去再拉回来不留一步；拖角度尺改 `angle`。竖向滚轮、捏合只改视图：裁剪里是它的缩放；属性里（开着哪一页都是）是画板视图（从适配的 20 倍到图的短边 48 px），带不回裁剪。属性的画板视图总按缩放 1 摆裁剪结果，看不到裁剪的缩放；抠出主体和 AI 重绘两页显示整张照片（`browse`），在裁剪的缩放上再套画板视图，20 倍把它算在内。横向触控板滚动在裁剪模式里平移框下的图（记一步，160 ms 防抖），在裁剪、切图之外只平移视图；拖动也是（N10，PR1b）。拆图里滚轮不起作用（N30，#477；R3 的 D7：整张画板适配舞台，不缩放、不平移）。
  - 手感和原来按屏幕像素算的对得上：角度为 0 时相差 4.4e-12 px；拉直过的照片上四边各留 `edgeOf` 像素（预览的 1.5 px，小图是短边的 1%），所以和原来有差别，中位数 0 到 1.5 px，个别手势到 67 px（预览像素；拉直、换比例、平移、转向、缩放滑杆的最小值）；拉直后停在 20 倍上限时差得更多（换比例到 1157 px、拉直到 284 px），是有意的：框让位，原来存出来的角是透明的。拉直后的手感（平移方向、手柄拖动时哪条边不动、缩放滑杆的中心、角度尺从哪里起算、最小缩放 0.72）另开一个小 PR 统一（D2f）；对照用的旧手势留在 `state/testing/cropPixels.reference.js`（RC1 前在 `state/`），那时删。
  - RAW 换渲染件（机内 JPEG 换成渲染）时，裁剪、每一步和基线的裁剪都按同一块画面带过去（`state/useCarriedCrop.js`），照片上的图层也是（`carriedNodes`，D3c），不是一步；U4 起只动画在原图上的那些步，画在重绘、新版本上的不动；画板上的不换算：用户自己的节点和覆盖在 R 里，按钉边重排，带相机的模板留白也不换（历史 `apply` 的 `carried`，D4c）；形状差不到 0.5% 的比例不变（拉直过的再夹一次，免得伸出照片）；拖到一半的接着拖；拆图里正在拖的区域，画板在舞台上的框变了、或换来另一种形状的渲染件就放开，拖到的地方成一步（下面切片一条）；R3 起区域是画板坐标，换渲染件不换算（N5），形状变了时拖过的区域照读到的样子写回（3.3）。打开一份存在 RAW 渲染（`raw-neutral`）上的编辑、这台电脑上的图是另一种形状时也这样带过去（`cropGestures.carriedFromRender`，比例按两边的完整尺寸算，来回多少次都在原处；伸出这边照片的裁剪会先缩进照片里，存了就是缩过的，整张照片的裁剪也是）。拖过的切图区域照这边的画板读，文档里一直是原来拖的那个，0.5% 按原来拖的和打开时读到的各算一次，有一个没超过就留着（`slices.keepSlices` 的 `openedAs`）。
  - 转向、镜像（D3a）：四个按钮经 `useCropTool.commitTurn`，对按下那一刻的几何用 `turnGeometry`、`mirrorGeometry`，再由 `cropGestures.turnEdit` 把框夹进照片、定缩放（框躺倒时重新放进舞台），`recordGeometry` 记一步；还没落地的横向滚动、缩放滑杆先各自成一步。D4c 起有边框的照片也一样保住裁剪和角度，边框按模板重排（`centredTurnEdit` 删了，4.6）。上下镜像存成转 180° 加左右镜像，所以转向、镜像只在横竖换了的时候让画板重新适配（`state/useArtboardFit.js` 的 `turned`）。
- 一条历史（`doc/editHistory.js`，不带 React 和定时器；`state/useEditDocument.js` 是它的壳）：条目是 `{ doc, cropView: { zoom } }`；文档不变（`docEquals`）就不是一步；上限 80，合并提交（350 ms 内同一类图层编辑是一步；羽化的一次拖动是一步，不看时间，见下）、拖动中的提交照旧。转向、镜像每按一下都改了文档，是一步；同一个朝向换一种写法（上下镜像，或者转 180° 加左右镜像）是同一份文档，不是一步。重新排版不是一步。边框的命令（`applyTemplate`、`removeFrame`、`setMockup`）经历史的 `command` 做，先把没落地的打字收成自己的一步（`flushLayerCommit`，D4c；之前 350 ms 内的打字会并进套模板那一步）。
  - `cropView.zoom` 是停在这一步的裁剪上时最后的缩放：不是编辑，也不产生一步，只在撤销、重做跨过朝向、角度或裁剪框时恢复。每次写之前、离开这一步之前，朝向、角度、裁剪框和当前条目一样就把现在的缩放写回它（`stashView`、`sameView`）；拖动只在第一次写之前记，路过的缩放不记（`apply` 的 `{ zoom, stash }`）。
  - 切片（R3）：比例、片数、重置经 `command` 各是一步；拖区域经 `applyDoc(make)` 实时改文档、不成步，松手 `commitCurrent` 成一步，拖回原处不成步。`push` 在 `docEquals` 之后跑 `keepSlices`（3.3 的 0.5% 规则），改画板形状的那一步把拖过的区域换回默认，一次撤销连它一起回来；`step`、`mapHistory` 不跑。拖动记着按下时历史在哪一步（`history.index()`）和自己最后写下的文档；两样都没变，才还是它的拖动（`useSplitTool` 的 `stillOwn`）：
    - 没松手就被打断：画板在舞台上挪了或变了形状（窗口、图层面板），换来另一种形状的渲染件，别的东西实时写了文档。历史还在按下时那一步上，拖到的地方就成一步（`commitCutOff`），和松手一样。
    - 按住时撤销或重做：撤销、重做照算，拖动就此结束，自己不成一步；落到的那一步文档和拖着的一模一样也是。
    - 关掉编辑器什么都不记：`end()` 以后历史不在任何一步上，打开的下一张照片里也没有它。
  - 代码：编辑在舞台上的位置和缩放是 `state/editorView.js` 的 `placeEdit`、`zoomFor`、`maxScaleFor`、`movesView`（拆图的画板框是 `splitBoxOf`）；撤销重做之后的画板视图是 `useEditorView` 的 `stepWithView`；手势的起点是 `cropGestures.editOf`（和给主进程的 `render/editOf.js` 是两件事）；换渲染件时改写每一步的是 `mapHistory`。
  - 基线 `{ doc }` 是打开时的样子，「已编辑」和它的文档比。从原图再次编辑时（9.3）它就是存着的那份文档：第 0 步是它，刚打开不算「已编辑」。裁剪面板的「重置」不取基线，取整张照片（`editHistory` 的 `untouched`，U4 起是在用的那张图的整张），所以再次编辑时也能放回没裁过的样子。
  - 载入的文档里已经有编号，新图层的编号从它没用过的开始（`skipIdsOf`）。
  - 换渲染件用 `setPhoto`（U4 起只管 `s1`；换来源是 `changeSource`，是一步，3.13）：只把每一步、基线和此刻的 `sources` 换掉（打开照片时 `photo` 带 `slices` 键，切片写进空白文档和此刻的；换渲染件不带，切片不动，只是形状变了时拖过的区域照读到的样子写回，3.3、3.13），画板的名字第一次有了就记下、以后不换；节点、蒙版都不动。形状变了排版另起一套（`boardLayout.createBoardLayout`）；裁剪（`carryCrop`）和附着节点（`carriedNodes`）由 `useCarriedCrop` 经 `mapHistory` 带过去：裁剪是每一步和基线的（此刻的由它自己 `apply`），附着节点是每一步、基线、此刻的和剪贴板里的；同一个节点只换算一次，几步共用的仍然共用；蒙层铺满照片，不换算。
  - 历史里只有文档，文档里的像素只是键（N8）。每写一步查一遍文档的不变量（`validateDoc`），查出来的问题记下来给测试看（`getDocumentProblems`，最多 20 条，换照片时清掉），不抛错，也不拦编辑。
  - `useEditDocument` 的 ref 只读、写的那一刻就是新的；渲染里的值晚一次渲染。它给的（3.13）：
    - 读：`edit`（`{ doc }`）、`layout`、`layoutOf`、`contextOf`（命令要的排版、环境、照片的几何和 `crossings`）、`offBoard`（整个出了画板的）、`edited`、`onItsWay`、`depthFeather`、`history`、`historyIndex`，和同名的 ref（`editRef`、`geometryRef`、`layoutRef`、`offBoardRef`、`depthFeatherRef`、`historyRef`、`historyIndexRef`、`hasBegunRef`、`untouchedGeometryRef`）；保存一次要的全部由 `partsNow()` 一起给。
    - 写：照片和画板的设置用 `apply`（拖动途中，不成步）、`record`（一步）、`recordGeometry`；图层和别的命令用 `applyDoc`（途中）、`command`（一步）、`commandCoalesced`（同一个签名 350 ms 内是一步）；`applyTemplate`、`removeFrame`、`setMockup`、`setDepthFeather`；`nudge`、`endNudge`（方向键微移：按住连挪是一步，松开方向键或窗口失去焦点时结束，8.11）；`browse`、`endBrowse`（方向键在 LUT 列表里走过的是一步，接着做的随便哪件事都先让它成自己的一步，8.3）；`commitCurrent`、`flushLayerCommit`、`undo`、`redo`。
    - 剪贴板 `copyNodes`、`canCopy`、`hasCopied`、`paste`（8.11）；打开和换图 `seed`、`reopen`、`setPhoto`、`mapHistory`、`end`；照片的来源 `changeSource`、`newSid`、`knowSource`、`knownSources`、`sourceFiles`（U4，3.13）；测试看的 `getProblems` 和像素仓库 `blobs`。
    - 它收 `{ envRef, measureRef, fontsRef }`（`useLayoutEnv` 的 env，没排的时候是 null；量字；字体载过几次），历史用它们排版（`createEditHistory(cropView, { env })`；没排的时候历史拿到的只有页面的量字）；每个编辑器一条历史，放在 ref 里，StrictMode 的第二次渲染也是同一条（D4e）。
- 图层带的 `data:` 像素（手写字上过色的图、着过色的 logo）放内存 blob 仓库（`doc/blobStore.js`，按会话里的计数键），条目里只有引用，撤销到不了的像素随时清掉（`prune` 收整张画板用到的键，不只主图的附着节点，D4a）；手写字的原图是磁盘上的文件（`file` 源）。
- 羽化（「场景深度」里的「柔和」，D2d 已做，N4）：在主图的深度蒙版里（3.13），是这张照片的编辑。打开照片时是 8%，下一张也是（原来跟着应用走）；从原图再次编辑时是存着的那个数。滑杆拖一次是一步，中间停多久都是：签名 `"feather"`，没有计时，松手时结束（`onDepthFeatherCommit`，就是 `flushLayerCommit`；在照片上的文字、图、形状的面板，`text/DepthSection.jsx`），或者由接下来做的事结束，撤销、重做也是；`setDepthFeather` 另外停掉图层那 350 ms 的计时，免得它在拖动中途记一步。拖出去再拖回来不是一步。键盘上每按一次是一步，和裁剪的缩放滑杆一样。
- 「已编辑」（`editHistory.isEdited`，D2d 已做）：文档与基线的文档不同（`docEquals`）就亮，图层、边框、羽化、照片画的是哪一张（U4，只做了一次重绘也算）都算（13.3 末尾），撤销或删掉就灭。转向、镜像绕回原样不亮，每一下仍是能撤销的一步。RAW 等图的时候，这张照片的编辑还没开始，不显示上一张的标记（`state/useOpening.js` 给的 `editBegun`）。
- 一次打开（`state/useOpening.js`，RC1）：编辑在每次打开时开始一次，等到第一张能显示的图为止；同一张照片后来换了图（RAW 的 HD 预览晚到、为 LUT 换成苹果的渲染）不再清掉编辑（N27），只由 `useCarriedCrop` 把它带过去。哪一次打开由输出和源一起定（`openingOf`）：同一个文件，从原图打开和打开文件自己是两次。
  - 「覆盖」亮不亮另有规则，看写进文件的东西（9.7）。平常打开的编辑，两边不一样的（从原图再次编辑的，存着的画板改了哪一样都亮）：

    | 情形 | 「已编辑」 | 「覆盖」 |
    |---|---|---|
    | 改了羽化，没有图层在主体后面（场景深度「清除」之后、滑杆不在了也一样） | 亮 | 灰 |
    | 裁剪框没变、只换了比例名；强度为 0 的 LUT；没有留白、画布比例和机模、照片也没有圆角时的底色、阴影和内边框；拆图的片数、比例、区域（切片不写进覆盖的文件，`savedOutput.outputOf` 不看它，只改切片不重编，R3 照旧）；裁剪挪动不到 1e-5 | 亮 | 灰 |
    | 导出尺寸不是原尺寸（U2） | 亮 | 灰：覆盖不把原片写小，`title` 说用另存为，⌘S 走另存为；渲染层也拒绝（`OverwriteRefused("size")`） |
    | 选的长边到了原尺寸上限或更大（封到原尺寸，3.3）、没有别的改动（U2） | 亮 | 灰：写进文件的和原图一样 |
    | 覆盖之后 | 亮（和打开时的照片比） | 灰 |
    | 覆盖之后全部撤销 | 灭 | 能点（还原文件） |
    | 只换了来源：做了一次重绘，别的都没改（U4） | 亮 | 灰：覆盖会毁掉原图，`title` 是「照片现在用的是另一个版本，请用另存为。」，⌘S 走另存为（9.7）；从原图再次编辑的，写的是输出，能点 |

- 重置：裁剪面板的重置只恢复选中图片的几何（比例、角度、转向、镜像、裁剪；缩放回到 1，D2e 已做，N12）：留白、背景、画布比例、圆角、阴影、内边框、机模、拆图和 LUT 都留着，已经是整张照片就不是一步（按钮一直可用），还没落地的横向滚动、缩放滑杆先各自成一步。边框面板的重置就是「无」（`clearFramePreset`）：删实例、画板设置恢复默认（`size.target` 恢复为主图），用户自己加的边框文字和 logo 留着（13.3 末尾 1a，D4c）；导出尺寸不碰（U2，它是怎么存、不是边框的样子）。先丢掉还在等的边框改动（`dropFrameChanges`）。拆图的重置是底栏的重置钮（`split-reset`，`title`、`aria-label`「重置区域」）：`resetSliceRegion`，一步，区域回到默认，比例、片数不变；R3 删了同一件事的「重置为全高」链接（D10）。
  - 羽化不跟着图层走：删掉全部图层、清掉深度场，改过的「柔和」都留着，「已编辑」照旧亮（上面「覆盖」那张表的第一行）；要回到 8% 就拖回去或者撤销。深度一节的「清除」是 `useSceneDepth` 的 `clear`。
- 选择（U1）：`state/useLayerSelection.js`，编辑器一个，不进撤销；文档变了时放掉指向已经没有的东西的 id（`keepable`、`kept`，幂等，StrictMode 跑两遍也一样），布局还没出来的空档里不放（8.11）。图层面板里 ⇧、⌘、Ctrl 单击是切换（`togglesSelection`）；画布上 U3 起只有 ⇧ 是（`layers/picking.js`，8.4）。组和它里面的不会同时在选择里（`nodeTree.toggled`、`topmost`）。
- 换照片：清历史（D2c 的 `end()`，也清掉这次打开期间谁从照片上出去过、多深、怎么出去的记录，`doc/crossings.js`，U3；D4e 时是 `fromPhoto`）、清派生缓存、放掉照片的几张图（U4，`state/usePhotoPictures.js`）；`presetCanvasRef` 这种跨照片残留的状态 D4c 删了（N14）。

### 8.14 测试钩子与文案

- 保留：`data-layer-row`、`data-editor-section=<label>`、`data-frame-*`、`lut-*`、`split-*`，以及舞台画布（R4 起 `PlanCanvas`，有边框时才写）上的 `data-frame-background`、`data-frame-mockup`、`data-mockup-ready`（R4 之前的 `data-artboard-tier` 换成了 `data-plan-tier`），照片窗口上的 `data-frame-photo`。
- 后门只在 e2e 里装（T1）：
  - 标志：`launchApp`（`e2e/helpers/app.js`，`scripts/bench-editor/` 也用它）给环境变量 `AFTERFRAME_TEST_API=1`，`electron/preload.js` 交给页面（`api.testApi`）；网页版读 localStorage 的 `afterframe.testApi`（`playwright.web.config.js` 的 `dev` 项目给）。`launchApp({ testApi: false })` 照用户的样子启动。
  - 有标志时 `main.jsx`、`web-main.jsx` 先经 `src/loadTestApi.js` 载入 `src/testing/testApi.js` 再渲染，它在 `dist/` 里是单独的一块（`testApi-*.js`）；没有标志时不请求这一块，直接渲染，`window.__afterframeTest` 不存在。打包的 app 也带着这一块，给了标志照样装。
  - 编辑器的方法表（`editorTestApi.js` 的 `createEditorTestApi`）只建一次，每次调用读此刻那次渲染的东西；`App` 的几个方法在 `testApi.js`，LUT 的两个在 `features/lut/renderer/lutTestApi.js`。
  - 只有测试会开的开关和只有测试读的计数在一个对象里（`src/testing/createTestHooks.js`），产品代码经 `src/testHooks.js` 的 `testHooks()` 问它，没有标志时是 null，照自己的走：深度引擎（编辑器关上就复位）、解码失败、两个画布上限、资源晚到、保存的步骤、拆图的块解码、合成的记录，和编码、worker 读、舞台的画、缩略图、合成器的计数。新的开关和计数只加在这里。
  - 编码和 worker 读按谁要的分开数：`getLastEncode(by)`（`save`、`sticker`）、`getWorkerReads(by)`（`frame-thumbs`、`layer-thumb`、`layout-samples`、`palette`、`other`），不给 `by` 是全部。
  - 地图的后门（`src/components/map/PhotoMap.jsx` 的 `window.__afterframeMapTest`）不在标志下。
- 后门的方法（`editorTestApi.js`）：`getLayerMask(id)`（图层的遮罩，PR2b；R5 起读合成器，见下）、`getStickerSelection()`（PR3）、`getArtboard()`（画板画布的键、档位、尺寸、是否停稳，R1）；有边框时 `getRoi` 说的是画板上的照片取自哪张栅格，`sampleVisiblePixel` 取画板上那一点（机模「屏幕」布局下可能是相机），`sampleDisplayPixel` 为 null。D2 加的：`getDocument()`（深拷贝）、`getDocumentProblems()`、`getView()`、`getFrames("preview" | "full")`、`setView({ zoom })`；`getState()` 的 `cropRect`、`imageZoom`、偏移由裁剪和视图推出，是裁剪工具里的；`cropRectRendered`、`imageRect` 是画出来的，画板视图里按缩放 1；`waitForRender` 按编辑和视图的对象是不是同一个来等，有边框要排时另等 `layoutEnv.settle()`（D4-env）。e2e 的 `expectSoundDocument`（`e2e/helpers/app.js`）查每一步的文档没有问题。
- D4 加的后门：`getState()` 另给 `attachedLayers`（主图附着节点的 id）和 `artboardLayers`（画板上画出来的东西，按画的次序：模板元素 `kind: "element"` 带 `element` 键，用户自己的 `kind: "own"`；`box` 是画板归一化的外接框；这台相机没有的 logo 不画也不在里面）。D4-env 的：`layoutOfTemplate(id, { board, wait, ink })`（像点模板那样套一个，给出文档的排版；`board` 是用户自己的留白和底色 `{ pad, fill }`；返回的见下面 R6 一条）、`layOutTheEdit()`、`holdResource(kind, how)`（让某种资源晚到或失败）、`getLayoutEnv()`。
- `TextCanvas` 不再有 `data-locked`（D4d：不按角色锁）。U1 起锁定的图层带 `data-layer-locked="true"`（换了名字，免得和 D4d 删掉的那个混）。
- 保存的参数取自一个时刻（`useEditDocument` 的 `partsNow()`，`render/saveArgs.js` 的 `savedEdit`）：文档、排版和羽化读编辑此刻的值，不用渲染里可能晚一步的（F21）；「覆盖」比的是同一份文档说的东西，`savedEdit` 从节点里取（9.7）；照片和深度场是渲染时的。贴纸的图没解码完就等，最多 10 秒（`render/stickerPictures.js`，`drawLayers.layerDrawer`）。拆图导出（R3）用按下那一刻 `buildSave()` 取的文档、排版和图（等 `ready` 完了重新取一次；编辑器关了就用按下时那份），区域和片数由 `saveDocument` 自己 `resolveSlices`，和面板读数同一个出处；原来的 `useSplitTool.panelsOf` 删了。
- U1 加的（已做）：
  - 面板：`layers-panel`（带 `data-editor-wheel-scope="layers"`）、收起钮 `layers-panel-collapse`、收起后的小钮 `layers-panel-open`；行是 `role="treeitem"`，带 `data-layer-row`、`data-layer-id`、`data-layer-kind`（`artboard`、节点的 `type`、`element`）、`data-layer-depth`、`data-layer-parent`，画板行另有 `artboard-row`；行上的两个按钮 `layer-visibility`、`layer-lock`（`aria-pressed`），主照片行的「主」`layer-main`；拖动时的插入线 `data-layer-drop-line="above|below"`；右键菜单 `layer-menu`，每项 `data-menu-item=<键>`。
  - 画布：锁定的图层 `data-layer-locked`；指针在照片、边框、画板的行上时的描边 `data-stage-outline="photo|frame"`。
  - 去掉的：`data-frame-layers-hint`（「留白里有 n 项」那一行）；文字工具那一节的 `data-editor-section` 从 `Layers` 变成 `Add`。
  - 后门：`getState()` 另给 `layersPanel: { open, shown }`（`open` 是记住的偏好，`shown` 是此刻实际的样子，窄窗口里可能是收起的）；`stageBounds` 多一个 `left`（舞台从哪里起，面板展开时是 264）；`artboardLayers` 也列隐藏的，每项带 `shown`，没画的 `box` 是 null；`attachedLayers` 照旧列全部附着节点的 id，隐藏的也在。新加 `setLayerFields(ids, { visible, locked, name })`、`stepLayers(ids, by)`、`deleteLayers(ids)`（都是图层面板的命令，一步，什么都没改就不成一步）、`getLayerTree()`（面板的行，实例都展开）、`setLayersPanel(open)`。原有的 `deleteLayer(id)` 现在是 `deleteLayers([id])`，两个都和面板的 Delete 走同一个 `deleteRows`；`selectLayers(ids)` 收面板任何一行的 id。
  - 经后门选中（`selectLayers`）不在任何事件里，React 晚一个任务才画出来，紧接着按的键可能先到（dev 的构建里 `150` 的 Delete 一条三次挂三次，e7f69125）。spec 先等那一行在屏幕上是选中的（`aria-selected="true"`）再按键；`tabindex="0"` 不算数：什么都没选时第一行（画板）本来就是树的 Tab 位。用户用鼠标、键盘选的在下一个输入之前就画好了，不受影响。
  - e2e 帮手：`launchApp({ layersPanel })` 默认把面板预置成收起（`"collapsed"`），这样写在面板之前的 spec 舞台和原来一样；`"open"` 预置展开；`null` 什么都不写（第一次启动、要看记住的值的重启）。环境变量 `AFTERFRAME_E2E_LAYERS_PANEL=open` 把默认换成展开，`AFTERFRAME_E2E_WINDOW=1024x684` 让每次启动的窗口就是这么大（也是最小尺寸），本地照 CI 的窗口跑。`atCiWindow(ctx, check)` 在 CI 的窗口里跑一段再还原；`e2e/helpers/stage.js` 的 `stageBox(window)` 给舞台在页面上的位置和面板右边的空处 `clear`。
- U2 加的（已做）：
  - 面板：每个面板的根 `data-editor-panel="<面板>"`，名字见下面布局重排那一条。AI 重绘的面板第一次打开时挂上（#587），之后到换照片一直挂着，只在显示时带这个属性。
  - 导出尺寸（在头部的 `export-menu` 里）：`data-export`、选项块 `data-export-size="native|2048|4096|custom"`（`aria-pressed`）、实际像素 `data-export-pixels`、自定义框 `export-px`。
  - 模板一节：当前格 `aria-current="true"`；我的模板、我的 logo 的「更多」`data-frame-template-more=<id>`、`data-my-logo-more=<id>`，菜单 `data-frame-more-menu`（`role="menu"`，每项 `role="menuitem"`、`data-menu-item=<键>`）；边框的「更多」`frame-more` 里的 `instance-restore-all`、`instance-detach-all`。
  - 检查器：外面一层 `data-layer-inspector=<id>`；元素的 `instance-restore`、`instance-detach`；场景深度 `depth-make`、`depth-clear`、`depth-position`、`depth-feather`、`depth-model-settings`。
  - 图层面板：元素行的点 `instance-override`、实例行的点 `instance-overridden`（`title` 是 `layers.marks.changed`），照片行的小图 `layer-thumb`。
  - 后门：`openTool(key)`（key 见下面布局重排那一条）。`getState().panel` 给此刻的面板；`getLayout()` 给排版的 `size`、`pad`、`bands`、照片框和每个节点的框（R 单位）；`getLayerThumbsMade()` 数照片行画过几张小图。
  - e2e 帮手：`e2e/helpers/app.js` 的 `openTool(window, key)`、`panelOf(window)`。
  - 文案：`overlay.overwriteRefused.size`、`artboard.*`（导出尺寸）、`instance.*`（恢复模板原样、恢复、灰着的「恢复」的 `title`「没改过」/ Not changed（`instance.restoreNone`）、分离和三个不能分离的原因）、`layers.marks.changed`、`border.more`、`text.depth.modelBundled`、`text.depth.modelCustom`；去掉没人用的 `text.position`、`text.depth.useBundled`、`default`、`custom`、`bundled`。分段控件的格子不折行（`text/controls.jsx` 的 `SegGroup`，`whitespace-nowrap`，哪种语言都是）。
- R3 加的（已做）：
  - 后门 `getSplitState()` 改成 `{ aspectKey, count, isAutoCount, auto, rect, rectPx, boardRect, board, windows, picture, custom, outputDir, subfolder, resolvedOutputDir, exporting }`：`rect` 照旧 `{ x, y, width, height }`，现在是画板归一化、读时修整过的（3.3），所以留白改了一点时它也跟着变一点，断言「区域没变」要比 `getDocument()` 里存的切片和 `auto`；`auto` 说区域是不是默认的；`board` 是原尺寸的画板整数尺寸，`windows` 是每片在它上面的 `{ left, top, width, height }`（面板、头部读的就是它）；`boardRect` 是画板在舞台上的框；`picture` 是舞台图的 `{ status, generation }`；`custom` 照旧 `{ width, height }`。`splitImageRect` 删了。
  - 新后门 `lastSplitExport()`：上一次导出的 `{ route: "sharp" | "canvas", paths, windows, board, smaller }`，`windows` 和 `board` 是文件切在上面的那一套格子（sharp 路是主进程的）；导出中和导出前是 null。`getState()` 多一个 `layersLocked`（`locksLayers(mode)`）。
  - testid：底栏的重置 `split-reset`（「重置为全高」链接和它的 testid 删了）；舞台图 `data-split-picture="ready|drawing|failed"`、`data-split-picture-gen`；舞台图画好之前的占位 `data-split-placeholder`（8.9）。`split-blocked` 和拦截提示删了。
  - 文案（en、zh-CN）：`split.resetRegion` 改成「重置区域」/ "Reset region"；新加 `split.doneSmaller`「已导出 {{count}} 张，每张 {{size}}」、`split.notReady`「还有资源没加载完，没有导出。请稍后再试。」、`layers.lockedInSplit`「切图时图层锁定」；删 `split.layersBlocked`。
  - e2e：新 spec `164-split-artboard`（21 条：C5 时 19 条，审阅后的修复加了占位和手柄、16 位两条）；33、128、129、136 和网页 03 改过或加了用例（第 11 节 R3）。
- R4 加的（已做）：
  - 属性：`data-plan-canvas`（舞台上画照片的那张 `PlanCanvas`，拆图里没有）、`data-plan-tier="preview|roi"`（它画的档）；`canvas[data-roi]` 和 `data-artboard-tier` 没了。贴纸描边画布 `canvas[data-sticker-outline]`（6.7；R5 的 C4 删了）。拆图的软图 `data-split-soft-gen`（8.9）。`data-frame-background`、`data-frame-mockup`、`data-mockup-ready` 只在有边框时写，取色底色的两份取样没读回来时不写 `data-frame-background`。
  - 后门：`getPlanCanvas()` → `{ draws, lastDrawMs, tier, key, settled, width, height, failed }`（`draws` 是舞台上每张 `PlanCanvas` 画过几次的总数，`key` 有边框时是草稿的键、没边框时是档的键，`settled` 说画的是不是此刻要的，`failed` 说计划抛过错、画的是上一份好的，6.6）；`getState().planTier`（`"preview"`、`"roi"`，拆图里和照片还没画时是 null）；`renderPreviewAt(scale, { tier = "auto", raw = false })` → `{ width, height, png }`（base64 的 PNG）：舞台的画另画一遍（6.8 第 5 条），不带图层；`tier` 给 `"preview"` 或 `"roi"` 时画那一档（没有那一档时抛错），`raw: true` 是没边框时预览自己的像素（内容框，不平滑）；编码不算进保存的编码计数。`getSplitState().picture` 多 `from`（舞台图从哪一张画的）、`soft`（`{ generation }` 或 null）、`softMs`（软图那一次画的毫秒）。`getRoi().shown` 说舞台画的是不是 ROI 档，`gradedId` 是画上去的 LUT；`sampleVisiblePixel` 按 S3n → S2n → 画出来的框取；`sampleDisplayPixel(fx, fy)` 是整张转过的照片的比例，取预览档或 ROI 档盖住那一点的像素（出了 ROI 那一块是 null，有边框时是 null）。`getArtboard()` 的形状没变。第二轮审阅后：`renderPreviewAt` 在底色是照片取色时先等两份取样读回再画（5 秒没等到抛错）；`setSplitBlockDecode(on)` 让拆图第一块紧裁剪从文件后台解码，哪个平台都开，`false` 回到平台的设定（现在哪儿都不开），给是不是开着（这里解不了块时是 `false`；T1 起从编辑器下一次渲染算起，自己不再让它渲染一次），换照片也留着，直到再给 `false`。
  - `render/encodeCanvas.js` 的 `encodeCanvas(canvas, type, quality, rect, { by = "save" })`：第四个参数照旧是 `rect`，第五个说是给谁编的（T1 起；原来是 `{ count }`），只给测试计数用。
  - e2e 帮手：`e2e/helpers/parity.js`（173-preview-export-parity 的造图、读图、比较）；环境变量 `AFTERFRAME_E2E_DPR=N` 让每次启动都带 `--force-device-scale-factor=N`（CI 的窗口在 Retina 的 Mac 上：`AFTERFRAME_E2E_WINDOW=1024x684 AFTERFRAME_E2E_DPR=1`）。
  - 没有新文案。
- R5 加的（已做）：
  - 属性：图层画布 `canvas[data-layer-canvas]`（6.6）；有边框、画板过了上限时的视口画布 `canvas[data-plan-window]`（6.6）；吸附线 `data-snap-guide="x|y"`；编辑框 `[data-text-editor]`（6.7）。删了：`canvas[data-sticker-outline]`、贴纸的 `<img>`、`data-text-bg`、`data-editor-layer-type`。命中框照旧是 `[data-editor-layer-wrapper=<id>] > div`，里面只有透明的字。
  - 后门：
    - `renderPreviewAt(scale, { tier = "auto", raw = false, layers = false, at = null, width = null })`：`layers: true` 时连计划的节点一起照保存的画法画，用自己的合成器（预算、字节、长边、像素都不设限），等字体和贴纸的图到了再画（最多 15 秒）；`raw` 不收 `layers`。`at` 只在没边框时收：`{ x, y, width, height }`，输出在舞台上的框，`x`、`y` 是角落落在屏幕像素上的零头（[0, 1)），宽高是屏幕的像素；画布照它的远边那么大，照片拉到这个框上，图层照舞台的图层画布给输出画的那样画（舞台自己的节点，原尺寸的计划）；`width` 只在有边框、`scale` 为 null 时收，画导出格子上那个宽的舞台，等于或超过照片原宽时是原尺寸计划拉伸（C5b）。
    - `getLayerMask(id)` 照旧给 `{ url, width, height }`，改读合成器：舞台挡这个图层用的遮挡量（`occlusionOf`），按它的矩阵和 clip 放到输出上，舞台的像素，图层露出来的地方是白的；整个落在输出外的也给；不在主体后面、不在舞台上或舞台不是画板的窗口视图时是 null。同一个深度、照片不动、输出一样大时，平移到哪里 URL 都一样（131、184 第 12 条）。
    - `getLayerCanvas()`：`{ draws, rasters, occlusionBuilds, settled, view, target, width, height, dpr, density, bytes, overBudget, drafts, provisional, transformed, nodes, failed }`，过了上限另有 `pieces`、`pieceBytes`、`standIns`、`standInBytes`、`margin`、`stillIn`、`pieceRasters`、`standInRasters`。`draws` 是画过几个节点，`rasters` 是做过几张图，`occlusionBuilds` 是做过几张主体后面遮好的图；`settled` 是看得见的都按此刻的密度和内容画了、什么都没按住；`provisional` 是字体没载好时做的图有几张；`nodes` 按画的次序给 `{ id, box, drawn, density, occluded, piece, cut, covered, standIn, fits }`（`box` 是页面上的 css px）；`target` 是上次合成时输出在画布上的框（画布的像素）；`failed` 说计划给不出节点（`drawablesOf` 抛错，图层按排版放）。舞台不是画板的窗口视图时是 null。
    - `getLayerPicture(id)`：图层画布画这个贴纸用的图（画出来的节点的 `src`）的 URL，24 用它代替原来读 `<img>`。
    - `traceLayerCanvas(on)`：`true` 起记下每次合成，给此刻各节点的大小；`false` 停下，给 `[{ rasters, held, sizes, texts, time }]`。最多记 `LAYER_TRACE_MOST`（512）次，多了抛错。
    - `renderStageLayers(area, { id, capped })`：舞台上一个图层在图层画布 `area` 那一块按舞台的密度另画一遍，不设上限（`capped` 时按舞台的上限，C6 之前的画法），不挡、不画草稿。
    - `getPlanCanvas()` 多 `windowDraws`、`lastWindowMs`、`window`（视口画布，C6b）；`getState()` 多 `stageRect`（舞台上输出画在哪里，有边框时在导出格子上，`exact`、`windowed`）和 `stageLattice`（`{ W, H, density, exact, windowed, settled, width }`，格子没开时 null）。
    - 删了：`setLayerCanvasFallbacks`（b4245f0a，`zoomTransform`、`holdTextResize` 固定打开）。
  - e2e 帮手：每次启动在 macOS 上带 `--force-color-profile=srgb`（68e91c08、9252948d：屏幕是广色域时 Chromium 每次启动未必用同一个配置，画布的抗锯齿边跟着变；Windows 上不带：带着它跑的那一次 CI，一个分片跑了 55 分钟，或者到 75 分钟被取消）；环境变量 `AFTERFRAME_E2E_GPU=software` 让每次启动都不用 GPU 合成，本地读软件合成的数（CI 的 Windows 就是这样，只是替身，Windows 的数以 CI 为准）。`e2e/helpers/pixels.js` 的 `inkApart`、`nearOnTheRight`。`e2e/helpers/screenshot.js` 的 `captureElement` main 上就有，R5 给它加了 `captured`（截完屏马上调的回调，之后才编码），`captureComposed` 加了有边框时格子和视口画布的检查。
  - 没有新文案。
- RC1 加的（已做）：
  - testid：Inspector 的一行 `inspector-edited-from`，里面有原图名 `inspector-edited-from-original`、状态的词 `inspector-edited-from-word`、按钮 `inspector-edit-file`、`inspector-edit-original`、`inspector-relink-original`（主按钮带 `data-primary="true"`）。
  - 后门：`openEditor(照片或路径, { from })` 给了第二个参数就和用户打开一样，按 recipe 决定开哪个，`from` 是 `"original"`、`"file"` 或不写，返回 `{ opened, editing, reason }`；不给第二个参数照旧直接打开那个文件。`loadRecipe` 照旧只收 `edit_asset` 的简写。
  - 提示：一次打开说的话各有一个 `key`（`openRecipe.js` 的 `OPENING_TOASTS`），关掉编辑器时按它收走。
  - e2e：`218-edit-recipe`、`219-mcp-layer-document`、`220-edit-recipe-raw`、`221-edited-from`。
  - 文案：编辑器 `overlay.reedit.*`、`overlay.openedFile.*`、`overlay.notStored.*`、`overlay.savedWithoutRecipe`、`savedNotInLibrary`、`savedMissing`、`pickedOriginal`、`pickedOutput`、`reeditConfirmMessage`、`overwriteRefused` 的 `outputChanged`、`sourceChanged`、`missing`、`slice`；Inspector `editedFrom.*`；移除的确认 `deleteDetailEdited`。
- U3 加的（已做）：
  - testid 和属性：组和多选的面板 `data-editor-panel="group"`、`"multi"`；对齐的按钮 `data-align="left|centerH|right|top|centerV|bottom|distributeH|distributeV"`；共同的透明度 `selection-opacity`、输入框 `selection-opacity-input`；「分离边框」`instance-detach-all`；画布上共同的框 `data-selection-box`，手柄 `data-selection-box-handle="nw|ne|sw|se|rotate"`。图层面板：`data-layer-drop-line` 多一个 `into`，组的行 `data-layer-kind="group"`，菜单项 `group`、`ungroup`、`attach`、`detach`、`detachFrame`。
  - 后门：`groupLayers(ids)`、`attachLayers(ids)`、`detachFrame()`，和用户点菜单是同一条路（`useTreeEdits`），返回成不成；别的（取消编组、分离、拖行）e2e 都走菜单、按键和鼠标。`getSelectionBox()` 给共同的框在窗口里的位置；`getNodes()` 按画的次序给文档里每个节点（组和照片上的也在）的 `parentId`、`opacity`、`visible`、`locked` 和四个角（画板的比例）。
  - 改了的后门：`getLayerTree()` 把组也展开；`getState()` 的 `artboardLayers` 每项多 `parent`（在哪个组里），它和 `attachedLayers` 列的都是组里的图层，不列组；`getLayerCanvas()` 多 `groupComposes`（半透明的组合成过几次），`stillIn` 没过上限时也给。
  - e2e：`222-groups-and-reparent`、`223-several-layers-transform`、`224-detach-frame`、`225-groups-recipe`。
  - 文案：编辑器 `layers.names.group`、`layers.menu.*` 的五项和 `layers.menu.reason.*`、`text.mixed`、`border.templateOnPhoto`；设置页的快捷键 `shortcuts.actions.editor.group`、`editor.ungroup`。
- U4 加的（已做）：
  - testid 和属性：头部的「版本」`versions-menu`，里面的 `image-new-version`，版本的一行 `data-version="s1|s2|…"` 和 `data-version-state="ready|preparing|missing|offline|notInLibrary|changed"`，行里的 `version-use`（`aria-pressed` 是在用）和 `version-compare`；菜单项 `newVersion`；AI 重绘面板的一排 `repaint-versions`，一格 `repaint-version`（`aria-pressed` 是在用，字里带状态），正在生成的那一格 `repaint-making`；贴纸面板 `place-cutout`。按不了的写 `aria-disabled`，不写 `disabled`（菜单项照旧 `disabled`）：Playwright 的 `click` 会一直等到超时，`toBeDisabled()` 照样过。
  - 后门没有新方法。`openEditor` 的返回多一个 `via`（9.3）；要看画的是哪一张，读 `getDocument()` 里照片的 `source`。
  - e2e：`229-repaint-source-version`、`227-cutout-layer`、`228-save-as-new-version`，网页版 `e2e-web/14-web-repaint`。重绘的假服务商在 `e2e/helpers/repaint.js`：答什么图、什么时候答、答错误，由 spec 定，不联网。
  - 文案：编辑器 `image.cutOut`、`image.unavailable`、`image.repainting`、`image.newVersion`、`image.versions.*`、`newVersion.*`、`layers.menu.newVersion`、`overlay.version.*`、`overlay.savedNotUsed`、`overlay.savedWithoutCameraData`、`overlay.pickedVersion`、`overlay.overwriteRefused.version`，`overlay.openedFile.*`、`overlay.reedit.*` 里带 `_repaint`、`_flatten` 的（i18next 的 `context`）；Inspector `editedFrom` 同样；移除的确认 `deleteDetailOnVersion`；重绘自己的 `useVersion`、`versionState.inUse`（别的状态用编辑器的 `image.versions.state.*`）、`versionDetails`、`compareSideOf`、`compareTopBottomOf`、`photoRepainting`、`otherRepainting`、`failed`（去掉 `results`）；贴纸自己的 `placeOnPhoto`、`placing`、`placeFailed`、`cutoutName`、`saveAsSticker`、`startOver`、`saveFailed`（去掉 `preview`、`name`）；编辑器的 `compare.before`、`compare.after` 去掉，对比时两边都写版本的名字。
- U6 加的（已做）：
  - testid 和属性：插入栏 `data-insert-bar`；贴纸页 `sticker-item`、`sticker-star`、`sticker-delete`；文字样式 `text-presets`、`data-text-preset=<名字>`；单项还原 `restore-<组>`；LUT 页的 `lut-strength`、`lut-clear`、`lut-selected-error`、「添加」`lut-add`；照片样式 `data-frame-photo-style`（`frame-photo-radius`、`frame-photo-shadow`）；提示和任务卡片那一摞 `corner-cards`。
  - 后门：`openTool(key)`、`setTool(key)`（key 见下一条）。`getState()` 的 `tool` 换成 `mode`、`page`，`getTool` 删了，`getView()` 同样。新加 `getLutThumbCount()`：LUT 列表手里有几张缩略图。
  - e2e 帮手（`e2e/helpers/app.js`）：`openTool`、`openEditorOn`、`panelOf`，照用户那样点的 `pickTool(window, key)`、`insert(window, what, kind)`、`insertText`。`captureElement` 截图时藏起 `corner-cards`。
  - e2e：`230-editor-layout`（当时叫 `230-no-rail`）。
  - 文案：编辑器 `insert.*`、`instance.restoreField`、`text.weight`、`text.decoration`、`layers.names.image`；主进程 `dialog.layerImageTitle`。提到「贴纸工具」「边框工具」「LUT 工具」的几句改了（`text.noStickers`、`border.templateSkipped`、设置页 logo 和 LUT 的说明、贴纸库的空状态）。
- 布局重排加的（已做）：
  - 按钮：工具条 `data-photo-rail`，`tool-crop`、`tool-frame`、`tool-lut`、`tool-cutout`、`tool-repaint`、`tool-split`（`aria-pressed` 是开着）；插入栏 `insert-text`、`insert-sticker`、`insert-image`、`insert-shape`（贴纸有 `aria-pressed`，做不到的是 `aria-disabled`），形状的菜单 `data-shape-menu`，`shape-rect`、`shape-ellipse`、`shape-triangle`、`shape-polygon`、`shape-star`、`shape-line`、`shape-arrow`、`shape-wash`；头部 `editor-undo`、`editor-redo`、`versions-menu`、`export-menu`。
  - 面板：`[data-editor-panel]` 是 `crop`、`split`、`lut`、`cutout`、`repaint`、`stickers`、`frame`、`artboard`、`photo`、`layer`、`group`、`multi` 之一，同时最多一个，什么都没选时没有；底栏 `panel-reset`、`panel-done`、`crop-done`、`split-done`；元素回到边框的箭头 `panel-parent`；文字面板的 `text-handwriting`；图的圆角 `picture-radius`；舞台上裁着的那张加上去的图 `crop-picture`；比例的一格 `data-aspect=<键>`，切图自己填的 `split-custom-width`、`split-custom-height`。
  - 边框的面板：模板 `data-frame-templates`、`data-frame-strip`、`data-frame-none`、`data-frame-template=<id>`、`frame-all-templates`；「更多」`frame-more`，存为模板的名字 `data-frame-template-name`；信息的一行 `data-frame-info-row=<id>`、去掉它 `data-frame-info-remove`，还没有的 `data-token=<键>`、`data-frame-text`、`data-frame-my-logos`；相机 logo `data-camera-logo-row`、`data-place-camera-logo`、`data-change-camera-logo`；logo 的颜色 `data-logo-colors`、`data-logo-color="auto|white|black|custom"`；版面 `data-frame-canvas`、`data-frame-aspect`、`data-bg-mode`、`data-bg-color`。
  - 画布：形状的手柄 `data-editor-shape`；编辑器的对比 `compare-preview`（原图解码完之前的小图）、`compare-image`。
  - 后门：`openTool(key)` 收两个模式（`crop`、`split`）、四页（`lut`、`cutout`、`repaint`、`stickers`）和五个面板（`inspect` 是属性、选中的不变，`photo`、`artboard`、`frame` 选中它，`frame` 没套模板时也行，`none` 什么都不选），走的是用户按钮的同一条路，等编辑开始、那个面板在页面上以后给 `{ mode, page, panel }`；`setTool(key)` 同样，但不等。`text`、`frames`、`image`、`sticker`、`ai` 抛错并说用什么；不认识的 key、这个构建没有的页、编辑没开始或正在拖动时也抛错。`getState().panel` 什么都没选时是 null。
  - e2e：`231-shapes`；`162-artboard-inspector`、`230-editor-layout` 按新布局改过。
  - 文案：编辑器 `rail.*`、`shape.*`、`insert.label`（「添加」）、`frame.*`、`layers.mainPhoto`、`layers.mainPhotoHint`、`layers.marks.main`、`layers.selected`、`text.addHandwriting`、`text.depth.*`。
- R6 加的（已做；后门改成说文档自己的节点）：
  - `getState()`：`photo`（照片节点）和 `board`（画板），都不带 `children`；`frame` 是存着的模板实例，隐藏的也给，没有时是 null；`leaves` 是上一次渲染看得见的图层，最底下的在前，每一项是看见的节点，另带 `kind`（`"element"` 模板的、`"own"` 用户放在画板上的、`"attached"` 附着在照片上的）、`element`、`template`、`picture`（画它的图是 `"data"` 还是 `"path"`，没有是 null）和 `box`（画板的比例）。`data:` URL 不在里面。`displayLayers`、`attachedLayers`、`artboardLayers` 照旧。
  - 去掉的字段：`layers`、`hasCrop`、`crop`、`aspectKey`、`quarterTurns`、`freeAngle`、`flipX`、`flipY`、`canvasPad`、`canvasBg`、`canvasAspect`、`canvasPhoto`、`canvasMockup`。几何读 `photo.geometry`，边距和比例读 `board.size`，底色 `board.fill`，照片样式 `photo.style`，相机 `frame.params.mockup`（实例显示着时）。
  - 写：`putLayers(nodes, { add })` 把这些节点放上去（`doc/testing/givenNodes.js`），一步，不给 `add` 时代替用户原来看得见的；`command(name, …args)` 按名字调一个文档命令（`setNodeFields`、`setOcclusion`、`orderSiblings`、`deleteNodes`），返回是不是一步；`commandInRun` 是滑杆那样还没成步的；`addTextLayer(text)` 返回 `{ id, count }`。`loadDocument(doc)` 照旧一次换整份。
  - `layoutOfTemplate` 返回 `{ settled, version, measured, leaves, photo, board, frame }`；`inksOf(ids)` 给这些图层画的图的平均颜色（看 logo 配了什么色用）。
  - 去掉的方法：`setTestLayers`、`moveLayer`、`getLayerCount`、`getFrameLayers`。`src/components/editor/backdoorNames.test.js` 守着：spec 和性能脚本里再出现这些名字、或按去掉的字段读，单测就红。
  - e2e 帮手 `e2e/helpers/document.js`：读（`photoIn`、`boardIn`、`nodeIn`、`leafOf`、`mockupOf`、`onPhoto` …）和写（`putLayers`、`command`、`clearLayers`、`selectLayers`、`addTextLayer`、`layOut`，返回时已经渲染好）。
  - e2e：`235-hidden-and-waiting`（隐藏的图层能改；攒着没成步的时候放 logo、放抠图）。
  - 没有新文案。
- 所有新文案进 `src/i18n/locales/en/` 和 `zh-CN/`（功能自己的文案在 `features/*/renderer/locales/`）；中文不用破折号；`.afcatalog` 说「文件夹」。

## 9. 持久化与再次编辑

### 9.1 文档就是 recipe

每次保存都把文档写进 `asset_links`（`relation_type = 'edit_source'`）：每个输出一行，parent 是输出，child 是原图，照片画的是重绘或者新版本时也是（U4）。表和唯一键 (parent, child, relation_type) 是现成的，不改表结构。规则都在 `shared/editRecipe.mjs`：建、查、读信封，算两个文件是不是同一个；sidecar 只当文字存。

recipe 只存在目录里（13.3 第 19 项）：不写进导出的图片（不加 XMP、不加 JPEG 的 APP 段），也不在图片旁边放 JSON；导出的文件就是一张普通图片，用户的文件夹里不多出别的文件。文档引用的源照片和素材都按目录里的 id 找，离开目录本来就重放不了；图片拷到目录外、或在别的软件里另存之后，就只能当普通图片「编辑这个文件」（Lightroom Classic 默认也把编辑存在目录里）。

```json
{
  "kind": "afterframe.edit-recipe", "v": 1,
  "doc": { "schema": "afterframe.edit", "version": 2, "...": "..." },
  "file": { "format": "jpeg", "quality": 92, "width": 6000, "height": 4732,
            "slice": null, "fingerprint": { "size": 0, "mtimeMs": 0, "quick": "<sha1>" } },
  "render": { "route": "canvas", "app": "0.5.x", "maskKeys": null },
  "provenance": { "via": "editor", "batchId": null, "derivedFrom": null, "at": "2026-12-22T00:00:00Z" },
  "assets": ["<sha1>.png"]
}
```

- `file` 说的是写出来的那个文件。`slice` 是切图里的哪一片 `{ index, count }`：每片一行，文档都是整张的那一份。
- 指纹：`mtimeMs` 是整毫秒，往下取；`quick` 是文件大小、头 64 KiB 和尾 64 KiB 的 sha1。大小和时间都一样就是同一个文件；只有时间不一样时才读 `quick`，同步盘和 exFAT 会改时间、不改内容。每个源的指纹在 `doc.sources[sid].fingerprint`（U4 起不止原图）；保存时载入的那一版已经不在磁盘上了，写 `gone: true`，以后永远算换过。
- `render.route` 是 `sharp` 或 `canvas`；`maskKeys` 在有图层画在主体后面、而且有景深时是 `{ [sid]: { renditionKey, modelKey } }`，否则是 null；`sid` 是保存时照片用的那一张，只有这一个键。`maskKeys` 为 null 却有这种图层，说明保存时没有景深，再次编辑照样画在前面。
- `provenance.via` 是 `editor`、`agent`、`crop`（`crop_assets`）；`derivedFrom` 是 Agent 从哪个输出的编辑出发重画的；`batchId` 还没有人写。
- `assets` 是文档用到的文件名，清理时只看它，不读文档。

保存的步骤：

1. 按下保存时先把内存里的像素拿住（`holdBlobs`），历史之后放掉也不要紧。
2. 一边画图，一边准备（`render/saveRecipe.js` 的 `prepareRecipe` → 主进程 `electron/ipc/editAssets.js` 的 `prepareEditRecipe`）：把图片收进 `edit-assets`，补上每个源的指纹和方向（U4：`sources: { [sid]: … }` 说这次打开里知道的；没读过的那几张，文档里原来有的指纹照旧留着；在用的那张不知道就不存）、每个 LUT 的哈希（照片的和加上去的图的，调色时用的那个文件的；`lutHash`、`lutHashes`）。
3. 文件写好，主进程随结果带回它的指纹和宽高，`createRecipe` 凑成信封。
4. `api.quickRegister(path, originPath, { collageSourceIds, editRecipe })`。信封写成 `<userData>/edit-recipes/<pid>/` 里的临时文件，经 `quick-register --edit-recipe-file` 交给 sidecar，用完就删。`editRecipe` 有三种给法：

   | 给什么 | 意思 | 谁 |
   |---|---|---|
   | 一份信封 | 换掉这个输出原来的 | 编辑器的另存为和切图、Agent 的 `edit_asset`、`add_text`、`apply_frame`、`crop_assets` |
   | `null` | 这个文件现在是另一张图，去掉原来的（`--drop-edit-recipe`） | 拼图 |
   | 不给 | 不碰 | AI 重绘、别的登记 |

5. sidecar 登记文件，在做预览之前写这一行（`services/sidecar/src/media_workspace/db/edit_recipes.py` 的 `store_edit_recipe`），自成一个事务，锁住图库以后才看文件：文件的大小和时间和信封对不上，就是后来又写过，这一行不动。所以同一个文件连存两次，留下的是后一次的。child 按文档里的 `assetId` 找，没有就按这次登记的原图，再没有就按文档里的路径。哪个源就是输出自己的（存到了它的一张源图上），不存，算 `invalid`（U4）。存不下时去掉原来的那一份，除非它说的就是现在这个文件。

不存的：覆盖原图自己（没有原图可回）、拼图（U5）、AI 重绘。网页版没有图库，也不存。

存不下不影响保存：文件照样写好、照样登记，提示「已保存，但以后不能从原图再次编辑。」并带一句原因（`NOT_STORED`）：信封超过 256 KiB（`too_large`）、有图片没能留下来（`assets`）、原图不在图库里（`source_not_in_library`）、没有打开图库（`no_library`）、文件刚存好就被改过（`file_changed`）、其他（`invalid`）。一次保存只说一件事（`state/saveNotice.js`）：有贴纸没画上，其次没能加入图库，再次存不下 recipe。

**edit-assets**：图片在 `<catalog>/edit-assets/<sha1 前两位>/<sha1>.<png|jpg|webp>`，名字是内容的 sha1，同一张只存一份。

- 收什么：手写字的原图和墨迹、贴纸库和磁盘上的贴纸、我的 logo、照片上的品牌 logo 上过色的像素、用户模板快照里的贴纸。不收：手写字的参考图、画板上的品牌 logo 和机模图（随应用发布，只存引用）、字体（只存名字）、景深（打开时重算）、LUT（只存 id、名字和哈希；文件挪过、换了 id 时按哈希在用户自己的 LUT 库里找，照片的和加上去的图的一样，`electron/editRecipes.js` 的 `findLuts`）。
- 存成什么：PNG、JPEG、WebP 原样；HEIC 一类存它在编辑器里显示的那份 JPEG；GIF、SVG、AVIF 转成 PNG（SVG 按它自己写的尺寸，再打开会软一点）；BMP 读不了，那次编辑不存。
- 只收图库允许显示的文件（和 `media://` 同一个检查）：Agent 写的文档里什么路径都可能有。先写临时文件再改名；已经有的要核对内容才算有，每次用到都更新它的时间。
- 清理：`gc-edit-assets` 在图库打开之后跑，不挡启动。没有哪份 recipe 用到、又七天没人碰的才删；有一份 recipe 读不懂或者是更新的版本写的，就什么都不删。
- 导入、扫描和监视文件夹跳过 `.afcatalog` 里的 `edit-assets`、`previews`、`previews-hd`。

从再次编辑的画板「存为模板」时，指向 edit-assets 的贴纸换成贴纸库里内容相同的那一张，库里没有就不带。

### 9.2 多源文档

分两种，说的不是一回事：

- **一张照片的几张图**（U4）：`sources` 是原图加从它做出来的版本（3.2）。照样是每个输出一行、child 是原图；做出来的那些只写在文档里（按 `assetId` 找，没有就按路径），不各占一行，不写引用行。U4 之前的程序读到第二个源算「更新的 AfterFrame 存的」（3.11），打开文件自己，recipe 不动，所以 `version` 和信封的 `v` 都没有升。
- **几张照片拼成一张**：现在没有人写。要到 U5（暂缓）拼图存 recipe 时才有，那时的存法：每个源资产一行 `edit_source`，完整的 recipe 放在主图那一行，固定画板没有主图时放在图层树里第一个源那一行；其他行存 `{ "kind": "afterframe.edit-recipe-ref", "v": 1, "docOn": "<childAssetId>" }`。拼图今天的 `collage_source` 行（recipe 是 `{ sort_order }`）不动。

### 9.3 再次编辑

有 recipe 的文件，默认从原图打开那份编辑；画的是一张重绘或者新版本时，打开就在那一张上（U4）。要用的图或者这个文件后来换过，就打开文件自己，并说一句为什么。规则只有一处，`src/components/editor/openRecipe.js`，App、编辑器、Inspector 和 `show_in_app` 都问它；`state/useEditorOpening.js` 在编辑器打开之前就问好，所以不会先开一个再换另一个。

打开的是哪一个，按下面的次序，先碰到哪条算哪条。「在用的那张图」是文档里照片画的那一张：原图、重绘或者新版本。只有「在不在图库里」还要问原图，因为输出挂在它下面；原图缺失、没有连接或者换过，而用的是别的那张时，照样打开（U4）。

| 情况 | 打开 | 说什么 |
|---|---|---|
| recipe 读不懂、这台电脑画不了、更新的 AfterFrame 存的（3.11） | 文件 | 说 |
| 原图不在图库里 | 文件 | 说 |
| 在用的那张图不在图库里，或者缺失 | 文件 | 说，讲明是原图、重绘还是新版本；缺失的，Inspector 里可以重新定位那一张 |
| 在用的那张图没有连接（外接盘，或者 2 秒没有回应） | 文件 | 说 |
| 在用的那张图换过 | 文件；用户点「从原图再次编辑」就开原图 | 说；从原图开时只能另存为 |
| 这个文件后来又改过 | 文件；同上 | 默认打开时不说；从原图开时说明后来的改动不在这次编辑里，只能另存为 |
| 都没有 | 原图 | |

「换过」在代码里是 `sourceChanged`；`source_changed` 是图库里已有的另一件事，两个不要混。

从原图打开以后：

- 在用的那张图换过，比例和当时差过 0.5% 时，转向和裁剪重置，图层和调整留着，边框重排。没换过、只是 RAW 在这台电脑上的渲染形状不一样的，不重置，见下面 RAW 那条。
- 有图片找不到了：照样打开，说几张；那几张还在文档里时不能覆盖，删掉就能。不认识的机模相机也算一张。
- 照片的 LUT 找不到了，或者景深算不出来：删掉 LUT、清除景深之前什么都不存。加上去的图的 LUT 找不到了也一样，说的是同一句；藏着的、强度是 0 的、整个在画板外的不算。舞台上都画没调色的。LUT 的文件换过只提一句。几个 LUT 只说一个：先说找不到的，再说换过的。
- 字体没有：提示字体名，用后备字体画，能存。
- 景深自己重新算，不用点「生成」。
- 切图里的一片打开的是拆图工具，不能覆盖；再导出写另一组，名字照原图。别的打开在「属性」，选中照片。普通照片照旧打开在「裁剪」。
- RAW 在当时那份渲染上打开（3.2）。在另一个系统上存的，画在这台电脑自己的渲染上，明暗可能不同：打开时说一句是在哪个系统上存的，LUT 页底图那一行下面也写着（`openRecipe.js` 的 `savedOnOther`）。这台电脑做不出那份渲染的，画在相机的 JPEG 上，也说一句。两种都不算有改动：不显示「已编辑」，「覆盖」是灰的，关掉以后文件和存着的编辑都不变；改了再存，才是这台电脑上的样子。形状和当时那份渲染不一样的，裁剪和照片上的图层换算到同一块画面上（`cropGestures.carriedFromRender`），算打开时的样子，不是一步；「重置」回到这台电脑上的整张。相机的 JPEG 总是在渲染里面；两份渲染不知道谁包着谁，按更方的那份包着更长的算（一样长、一横一竖时算横的在里面），这样在两台电脑之间来回存，裁剪不会越走越偏。中间在一台做不出渲染的电脑上画在相机的 JPEG 上存过的，不再是那份渲染上的编辑，没有这一层换算。
- 照片画在重绘或者新版本上时（U4）：「版本」里几张都在，能换。没在用的那些现在不见了、没连接或者不在图库里，照样打开，列在那里点不了，`title` 说是哪一种；换过的能用，按它现在的形状。原图的几何按 recipe 里存的形状算，要用到原图时再读它。

**Inspector 和灯箱**：看图详情里有一行「编辑自 X」，点 X 到原图，旁边一个词说明状态，下面两个按钮「从原图再次编辑」「编辑这个文件」，只要文件还在就看得见，位置不变；默认会打开的那个是主按钮。在用的那张图缺失时前一个换成重新连接，找的是那一张；状态的词会说是「重绘缺失」还是「新版本缺失」（U4）。灯箱的铅笔按打开的是哪一个换名字。

**编辑这个文件，再覆盖**：原来那份 recipe 留着，只是和文件对不上了：之后再打开的是文件自己，点「从原图再次编辑」还能回到那份编辑，只能另存为。以前存的文件没有 recipe，不补。

一次打开的提示在关掉编辑器时一起收走。正在查的时候用户去了别处，这次打开就算了。

**移除原图**：输出的 recipe 不跟着没，那一行改成指向输出自己（`keep_recipes_of`）；原图加回图库就又能从它编辑。先按文档里的 `assetId` 找；编号里有文件内容的一份，内容没变时加回来还是同一个编号，变过就按路径找（`original_of`）。0.5.31 和更早的版本移除原图时照旧删掉整行，那就恢复不了。移除之前的确认会说有几个编辑过的版本受影响；移除的是编辑正在用的重绘或者新版本时也说（U4：`list-edit-outputs` 每条多一个 `made_from`，`original` 或 `version`；那几份 recipe 不动，加回图库就恢复）。删除合集时连照片一起移除、删除排除的照片，这两个确认框还不说。移除输出自己，它的 recipe 一起没。

版本栈也看它：`repair_resource_sets` 把输出放在 recipe 说的原图下面，不再只按文件名猜。

拼图的输出要等 U5。

### 9.4 粘贴编辑与批量

- 剪贴板 `{ doc, include }`，`include` 是这几样的子集：几何（`orient`、`angle`、`crop`）、调整、蒙版参数、附着节点、画板设置、边框实例、画板上的节点。来源可以是编辑器里的选择，也可以是网格里任一有 recipe 的资产（「拷贝编辑」）。只读的来源不能拷贝。
- 对每个目标 `adaptDocument(doc, target, include)`（新 `doc/adaptDocument.js`）：沿用 #89 `pasteEdits.js` 的裁剪规则（转向后宽高比相差在 0.01 内用同一个归一化框，否则保持比例居中再 `constrainCrop`）；附着节点保持 (u, v)；边框实例按目标的 EXIF 和尺寸重新解析；切片区域保持画板坐标。调整整个替换目标的列表；派生蒙版在目标上按目标的渲染件懒计算，参数蒙版保持 S1n，画笔蒙版不复制，用到它的调整也不粘贴；id 撞了重新编号，引用一并改写。
- 渲染用 `saveDocument`，顺序执行并让出主线程；只改几何的目标走 sharp；HEIC、RAW 按 `editSourceFor` 取渲染件。每个输出写 recipe，`provenance = { via: "paste" | "batch-frame", batchId }`；「撤销这批」把这批输出移到废纸篓（可恢复），执行前确认数量。
- 批量加边框就是只粘贴「画板设置加边框实例」（7.8）。

### 9.5 MCP

RC1 起 Agent 能读出一次保存的编辑、改了再交回来。每个工具怎么用、拒绝什么、返回什么，写在 [agent-native-mcp.md](agent-native-mcp.md) 的「已保存的编辑，读回来再改」，这里只记实现在哪。

- `get_edit_recipe(asset_id)`（`electron/mcp/tools/browse.js`）：给存着的整个信封；`get_asset` 多了 `edit_source`。U4 起另给 `sources`：每张图的 `sid`、是怎么做的、在用的是哪张、现在怎样。
- `edit_asset`：简写照旧（`docFromAgentRecipe`，3.13），外部 Agent 的提示词不失效（拍板第 13 项）。`recipe` 参数收 `get_edit_recipe` 给的信封，或只是其中的文档。它是外来的，只过 `normalizeDoc` 不够：主进程在读照片之前查一遍（`electron/mcp/givenRecipe.js`，画不出来的由 `undrawnRecipe.js`，报错的话在 `recipeWords.js`），颜色和机模要页面才知道，由 `src/agent/checkDocument.js` 查；`src/agent/layerDocument.js` 配齐资源再存。U3 起配方里能有组，照片上和画板上都行（之前组在画板上时拒绝）；空的组、会裁切的组、放进组里的边框和蒙层、组上写了它没有的东西（位置、大小、深度），还有搬到另一侧却留着原来那侧的 `place` 或 `anchor` 的图层，都拒绝并说明白。简写还是没有组。U4 起照片有几张图的配方，只有 `asset_id` 就是存着它的那个文件时收：可以换到另一张、可以去掉一张，不能加，也不能改成别的文件，路径和指纹以图库的为准（`givenRecipe.js`）；从在用的那张图重画。`asset_id` 是输出、配方是它原图的，从原图重画，结果带 `rebased: true`；给别的照片就是把这次编辑套过去，比例要一样。`format`、`quality` 不给时用配方自己的。`quality` R2 已加：`edit_asset`、`apply_frame` 都有，1 到 100 的整数，缺省 92，JPEG、WebP 用，PNG 不管，越界或不是整数报错、不夹（两个工具共用 `qualityOf`，在问渲染端之前查）。R2 起 `edit_asset` 经 `docFromAgentRecipe` 建文档、走 `saveDocument`（3.13 末尾：留白里的图层在上、非整数 `quarter_turns` 报错、越界裁剪保持尺寸）；文件写了却登记不进目录时报错，不再返回 `new_asset_id` 为空的成功。在 AfterFrame 做出来的版本上调 `edit_asset` 是链式的：坐标是那个文件的像素，源就是那个文件。
- 配方里的形状和加上去的图（0.6.0）：形状要写宽和高（直线、箭头只写宽，就是长度），单位同别的尺寸。照片上、画板上加的图能有自己的裁剪、一个 LUT 和圆角，字段和照片的一样（`geometry`、`adjustments`、`style.radius`；`shared/editDocument.mjs` 的 `isAddedPicture`）；logo、手写字和边框里的元素没有 LUT，写了就拒绝。每个 LUT 都在用户的 LUT 库里找，按 id，找不到再按哈希，还没有就报错；文件换过的写进 `note`，是哪张图说它的 id。`process` 由 `src/agent/layerDocument.js` 写，Agent 不用管；画法同编辑器（`render/editedPicture.js`）。简写没有这些。
- `apply_frame`：输入是这个资产的文档。R2 已做的（C8，`src/agent/applyFrame.js` 的 `frameTemplateOf`、`saveFrame`）：底稿是空配方的文档（贴合画板加一个图片图层）；读像素的路径按主进程的 `editSourceFor` 取（`electron/rawEditSource.js`，和编辑器同一个源：照片是原件，RAW 的 HD 预览是原尺寸时用它，否则全尺寸渲染并缓存，失败退回 HD、原因写进 `source_error`），登记和 EXIF 按原件（`originPath`、`metadataPath`，RAW 就是 RAW 本身），所以 RAW 出的图和 RAW 配对、自己一个版本栈；结果带 `source`（`"original"`、`"hd"`、`"full-render"`）。然后 `envFor(...)`（`state/frameEnv.js`：`envOf` 凑 env 的各部分，和 `useLayoutEnv` 共用；`envFor` 给 `{ exif, env, pictures, settle(doc, { limit }) }`；加载器在 `state/frameLoaders.js`）、`framedDocument(base, template, { options, exif })`（`doc/frameDocument.js`：先 `applyTemplate`，再 `frameOptionsToCommands`；另有 `componentOfTemplate`，和给缩略图的 `frameDocument`）、`settle`（字体、logo、贴纸、相机图、读的像素最多等 `SETTLE_LIMIT_MS` = 10 秒，没齐就报错、写明缺哪样、不写文件；R2 之前字体 5 秒后用替代字体照画，logo、相机图一直等）、`saveDocument`（`register: "required"`、JPEG、`quality`）。RAW 第一次约 1 秒（45 MP 合成 DNG，M3 Pro），缓存后约 0.13 秒。RC1 起，用在有 recipe 的输出上是换边框（`electron/mcp/editAgain.js` 的 `toReframe` 判能不能，`src/agent/reframe.js` 换）：从原图重画，照片画的是哪张图就用哪张（U4），去掉旧边框换上新的，用户自己的文字和贴纸留着，没给的选项按新模板的，不会框套框，结果挂在原图的版本下，带 `rebased: true`；不能重放时照旧把文件当照片加框，带 `rebased: false` 和原因；切图里的一片报错。选项（背景、比例、照片圆角与阴影、机模）是作用在文档上的命令，按编辑器的规则配色，不改模板元素的样式：先相机，再底色（`canvasCommands.setBackground`，照片做的底色带来的留白、圆角和阴影也由它给，7.4），再比例，最后是显式的圆角和阴影，以给的为准；每一步和边框面板的命令相同（在面板上存着虚化值的纯色底上点虚化，也用那个值）；颜色写成 `{ kind: "solid", color }`（N18）；用户模板照旧拒收选项。
- `render_collage`：U5 之前不变；U5 起建一份固定画板的文档（同拼图界面，只排版）。
- `crop_assets`：R2 只换了源（C7）：读像素走 `editSourceFor`，RAW 可用，结果带 `source`、`source_error`（退到转码件时 `source` 是 `"transcode"`），读像素的文件和原件不同时传 `metadataPath`；几何是 `processAndSave` 的归一化参数。RC1 起三种模式（`rect`、`ratio`、只转向）一条路，都在主进程：`electron/mcp/cropGeometry.js` 先查参数（读照片之前），再按每张照片的尺寸算框，切的是 `sharpLattice`；sidecar 的 `create-derived` 删了。不转角度的框越界照旧收进照片，整个在外面的报错（以前左边、上边的切成别的地方）；拉直时框不按照片的边截，收进转过的照片的外接框（超出的移回来，比它大的截到它那么大），照片盖不到的地方是空的。比例模式因此也能切 RAW、HEIC、PSD，TIFF、GIF、BMP 出 JPEG，带方向标签的 WebP 按编辑器看到的方向。每行结果都带 `width`、`height`、`source`。每个文件存一份只有几何的 recipe（`electron/mcp/cropRecipe.js`），写的是真正切下来的那些像素；拉直时裁到照片外面的框，再打开可能差不到 1 px。
- `add_text` 是单层文字配方（#524 F5）。有窗口时在 `src/agent/editRecipe.js` 读取解码后的图片尺寸，把按高度算的字号和像素描边换算为 `edit_asset` 的单位，共用排版和保存，也存 recipe。没有窗口时报错（RC1；以前由 sidecar 的 Pillow 画），详见 [MCP 单段文字](agent-native-mcp.md#mcp-单段文字524-f5)。`repaint_asset` 照旧是整张重绘、登记成照片的一个版本，不碰任何编辑；U4 起 RAW 送的是编辑器编辑它用的那张图（`editSourceFor`，参考图里的 RAW 也是），之前把 RAW 文件原样送出去。任务的状态带 `origin`，说是哪张照片的。
- 这几个工具存不下 recipe 时文件照样存，结果带 `recipe_error`（`NOT_STORED` 里的词）。
- `show_in_app` 的 `editor` 说打开了什么：`opened`、`editing`（`original` 或 `file`）、`reason`，一句话，编辑画在重绘或者新版本上时说的是那一张（U4）。
- 一共 41 个工具（e2e `08-mcp-http` 断言）。工具的增减要一起改 `docs/agent-native-mcp.md`、`docs/README.md` 和两份 README 里的数、`electron/mcp/server.js` 的 `SERVER_INSTRUCTIONS`、`electron/mcp/skill/SKILL.md`。
- 模板解析和文字排版要量文字（DOM），所以 `apply_frame`、带文字的 recipe 渲染照旧在渲染端做（`askRenderer`）。MCP 拆图暂不做。

### 9.6 只读

按 3.11：打开的是文件自己，提示说是哪一种（更新的 AfterFrame 存的、这台电脑不支持其中的效果、编辑记录读不出来），Inspector 里「从原图再次编辑」按不了；`apply_frame` 退回直接加框，`edit_asset` 的 `recipe` 报错。存着的 recipe 不改写，直到这个文件被重新保存。只读的文档以后也不能拷贝编辑（9.4）。

### 9.7 另存为与覆盖（已做，#473）

这一节说的「原图」是打开的那个文件。从原图再次编辑一个存过的输出时，要写的是那个输出，不一样的地方在本节末尾。

编辑器头部两个按钮（13.3 第 29 项）：「另存为…」选路径写一个新文件，默认名字是原图旁的 `<名>_edited`，名字已经是这样的给 `<名>_edited 2`；那个文件上有存过的编辑（图库的 `listEditOutputs` 说的，半秒没答也算有），或者这份编辑用着它，也给下一个号（`copyName.js`）；「覆盖」把编辑写回打开的那个文件，原图也一样，不备份，一张照片打开期间只在第一次覆盖前问一次（「覆盖 {{name}}？原来的照片会被替换，不能恢复。」）。⌘S 是覆盖，不能写回时是另存为，⇧⌘S 是另存为（`shared/shortcuts.mjs` 的 `editor.save`、`editor.saveAs`，后者的默认键已被占用时让出来）；都不看当前工具，拆图里也存整张图。网页版只有一个「保存」。能覆盖的是 JPEG、PNG、WebP；TIFF、HEIC、RAW、视频的「覆盖」灰掉，悬停写明原因，它们只有「另存为」。没有要写的改动时「覆盖」也灰掉；一次只有一个保存在做。

- **文件的版本**：载入照片之前记下文件的身份（`workspace:file-version`），复制副本前后各比一次，改名替换前再比一次（`replaceFile` 的 `beforeRename`），两次覆盖之间被别的程序改过也算换了一版。不是这一版就不写，提示重新打开再覆盖，或者用「另存为」；这时「另存为」存的是屏幕上的样子：`render/saveDocument.js` 的 `isAsLoaded` 对不上就走画布，不读换过的文件。
- **原图的副本**（`electron/heldOriginals.js`，`workspace:hold-original`、`release-original`）：第一次覆盖前把原图复制到 `<userData>/edit-originals/<pid>/<id>/<文件名>`。之后读像素的都读副本（深度、保存、拆图导出、重绘的输入、对比）。一次打开有三个路径（`state/useOpening.js` 的 `filesOf`）：`pixelPath` 是读像素的，有副本就是副本；`originPath` 是源，EXIF 和版本归属按它；`outputPath` 是覆盖要写的、也是副本取名用的。副本的 `renditionKey` 是原图的（`identityOf`）。副本等读它的保存和导出做完才删，关编辑器、换照片、退出应用时都删，崩溃留下的下次启动删；重绘用过的副本留到下次启动（`pin`）。
- **写**（`electron/ipc/overwrite.js`、`electron/atomicReplace.js`）：`{ transform }` 只改了几何时走 sharp（`keepSource`，质量 92，EXIF、XMP、ICC 留着，灰度 ICC 换成 sRGB，方向改成 1）；`{ bytes }` 是画布渲染的结果，元数据从副本带过来，颜色是 sRGB，增益图不保留；`{ original: true }` 是全部撤销之后，把原图逐字节写回。sharp 出错不退到画布；照片太大、只能画出缩小的图时不覆盖。写入是临时文件（`.afterframe-<uuid>.tmp`）改名，一步换掉（Mac 上先 `cp -pc`，保留创建时间和 Finder 标签），权限保留，链接还是链接；「另存为」也这样写。
- **拒绝的**：扩展名和实际格式不符、动图或多页、CMYK、16 位，各有提示。「另存为」面板里选中原图（`workspace:is-same-file`，比设备和 inode）就是覆盖，同样问一次；不能写回的格式提示，不写。U2 起导出尺寸不是原尺寸时也不覆盖（13.3 末尾 12-06 问题 2 (a)，同 R2「覆盖不缩小」）：「覆盖」灰掉，`title` 是「这次导出比原图小，覆盖会把照片变小。请用另存为。」（`overlay.overwriteRefused.size`），⌘S 走另存为，「另存为」面板里选中原图也拒绝（`useEditorSave` 的 `overwriteReason`）；渲染层在分 sharp 和画布两条路之前就拒绝（`saveDocument` 抛 `OverwriteRefused("size")`）。选的长边到了原尺寸上限或更大、封到了原尺寸的（3.3，按整数像素判），按原尺寸算，能覆盖、能走 sharp。HEIC 这类本来就不能覆盖的格式照旧说它自己的原因。照片画的是重绘或者新版本时不能覆盖原图（U4，见本节末尾）。
- **目录**：写完由 sidecar 的 `refresh-overwritten`（`watched.refresh_overwritten`）更新这张照片的记录和预览，编号不变，不在目录里的不加（`not_in_catalog`）。失败在 2、10、30 秒后重试，用 `--patient` 的一次性进程，不占常驻 sidecar 的时限；窗口最多等 20 秒，等不到就提示「照片已覆盖，图库暂时没能更新，可能还会显示原来的样子。」。从写文件到目录读完，监视器和网格不动这个文件（`isTakingIn`）。渲染端 `src/utils/replacedFiles.js` 记着换过几次，图片地址带上它，编辑器、网格、灯箱都重新载入；照片被覆盖后离开了当前筛选，编辑器留着，灯箱收起。
- **「改没改」**（`state/savedOutput.js`）：比的是写进文件的东西（几何、LUT、画布、图层、深度，U2 起还有导出尺寸：`outputOf` 多一个 `scale`，原尺寸时为 null，所以没改过的照片照旧是 `UNEDITED`；U2 之前只改尺寸时「覆盖」当没改），D4c 起是停稳以后画出来的东西（`outputOf` 收 `render/saveArgs.js` 的 `savedEdit` 给的，每个图层是画它的那个节点，投影到转好的整张照片上），不是文档：换一张相机 logo、档案里换了作者名都算新东西，重排自己不算；画出来一样、另外也算的有四样：字绑的是哪个字段、用的是哪个样式、是哪一个 logo、手写字是怎么写的；整个落在画板外、看不见的不算（`offBoard`，按框量）；图内叠加模板的元素全删了等于没编辑。组只有半透明的才算（U3，`saveArgs.savedGroups`）：编个组、改组的名字，画出来的一样，不算；从原图再次编辑的那一份和文件一起存着，关掉就只剩存下来的，所以除了画出来的，存着的整个画板都算（组的 id 除外）：藏着的图层里的字、图层的名字和锁、怎么编组、哪些在照片上、拆开了没有字的边框、怎么切图、画板外的图层，改了哪一样「覆盖」都亮（8.13 的表说的是平常打开的编辑）。RC1 起还算两样：LUT 的文件换过（照片的；0.6.0 起也有看得见的每张加上去的图的，记在它那个图层上），和 RAW 的图换成了另一份。转两圈，没有留白、画布比例和机模时的底色、圆角、阴影、内边框都不算，羽化只在有深度场、有图层在主体后面时算；裁剪按 1e-5 容差比，别的数差不到 1e-9（大于 1 的按比例）的不算改（图层的数转过去再转回来，可能差最后一位）。和「已编辑」不一样的地方见 8.13 的表。照片画的是哪一张也算（U4：`photo.source`），只做了一次重绘就是改了。改回上次写的样子，「覆盖」灰掉。按钮亮不亮按显示出来的编辑，动手那一刻按编辑本身判断（「另存为」选中原图时也是）。
- **保存的门**（D4c，`state/useEditorSave.js`）：保存先等画这张图要的东西到齐：照片在用的那张图（U4）、logo、字体、EXIF、取样（`useLayoutEnv.settle`，经 `doc/frameResources.js`），最多 10 秒（`SETTLE_LIMIT_MS`）。失败的资源算到齐了，照样存，只是没有它（同今天）。等的时候换了照片或关了编辑器，就什么都不写。等完重新取保存的参数。到 10 秒还没齐就提示「还有资源没加载完，没有保存。请稍后再试。」（`overlay.saveNotReady`），不写。「覆盖」在问之前和问之后各等一次，等的时候显示「保存中」。D4c 之前只等贴纸，最多 10 秒。
- **不登记、不存 recipe**：覆盖原图自己以后，没有原图可回，所以不存。MCP 不覆盖。`state/useEditorSave.js` 和 `state/useHeldOriginal.js` 是编辑器的一侧；新代码读像素用 `pixelPath`，说源是谁用 `originPath`，说写哪个文件用 `outputPath`。
- **没测、没做**：Windows、外接盘、网络盘没有人手工走过；拉直过的覆盖丢 IPTC-IIM；在链接文件夹里的照片，显式刷新可能再登记一份（N29）；深度算到一半时覆盖，要再点一次生成；第一次覆盖前开始的拆图导出，和覆盖之间不排队；Inspector 的刷新只有一条测试碰到（137），退回去不一定抓得到；窗口等不到、之后才刷新成的目录，图片地址不再换一次，网格和灯箱靠文件时间跟上；只改了元数据的写也算换了一版；重绘一开始就把副本留到下次启动，没开成的也留；照片被别的程序改过之后的「另存为」走画布，颜色是 sRGB，太大的照片可能变小，元数据是文件现在的。
- **从原图再次编辑，再覆盖**（RC1）：写的是输出，读的是原图，所以和上面不同：
  - 像素和元数据都从原图读（交给主进程的 `from: { path, version, metadataPath, metadataVersion }`；U4 起像素从在用的那张图读，元数据从原图读，各按各的版本比），写出来和「另存为」同一份编辑逐字节一样；从输出读就会在裁过的图上再裁一遍。两个里哪一个不是打开时那一版都不写。
  - 走 sharp 还是画布同「另存为」，不走逐字节写回：写回的会是旧的输出。
  - 不管尺寸：输出本来就可能比原图小。质量用它原来的，另存为照旧用默认的。
  - 不能覆盖时「覆盖」灰掉并写明原因（9.3）：切图里的一片、在用的那张图换过、文件后来改过、有图片找不到。照片画的是重绘或者新版本时照样能覆盖输出（U4）。
  - 输出要还是打开时那一版（`hold-original` 比的是 recipe 读出来时的版本，不是按下那一刻的）；别的程序刚改过就不写。
  - 确认那一句是「这个版本会换成现在的样子，原图不变。」
  - 新的 recipe 跟着 `refresh-overwritten --edit-recipe-file` 走，后台重试也带着；每个文件只留一份等着的刷新，新的顶掉旧的。新的存不下时旧的留着，和文件对不上，等于「编辑这个文件」再覆盖。
  - 「另存为」面板里选中原图：不写，请用户换个名字；选中一个现在不能覆盖的输出也是。
- **照片画的是重绘或者新版本时**（U4，`state/useEditorSave.js`）：
  - 「覆盖」灰掉，原因是「照片现在用的是另一个版本，请用另存为。」（`overlay.overwriteRefused.version`），⌘S 走另存为：写回去会毁掉唯一的原图。`saveDocument` 自己也拒绝（`OverwriteRefused("version")`）。确认框开着时照片换了来源，点了覆盖以后再判一次。
  - 「另存为」和切图导出：像素从在用的那张图读，相机信息从原图读（重绘的 PNG 里没有）。原图不在时，从打开的那个存过的文件读；都没有，新版本自己那个文件有它做的时候带过去的。一个都读不到时照样存，提示「已保存，但没有相机信息」（`overlay.savedWithoutCameraData`）。
  - 这份编辑用过的文件（每一步的，撤销掉的也算）都不能当输出：选中了就说「这张照片正在用那个文件，请换个名字。」（`overlay.pickedVersion`），切图选「替换」也一样，看的都是按下时那张照片用过的文件，回答之前换了照片也是；默认给的名字绕开它们，它们已经被删掉也绕开。
  - 按下保存以后这次保存就只看那时的编辑和那几张图；照片这时要换来源的，等保存完。撤销到一张要重新读的图、马上就存时，先等它读完，和 logo、字体一起最多等 10 秒，不到就不写（提示同上面「保存的门」）。
  - 「存为新版本」也走这条路，规则在 8.10。
- **发版时要改的话**（#473 时记下的，网站和 MCP 的说明那次没动）。0.5.30（#525，tag `v0.5.30`）改了这些：
  - 不再成立的两句：`site/guide-zh.html` 改成「“另存为”写成新文件，原片不动；“覆盖”把编辑写回 JPEG、PNG 或 WebP 原片」，`site/guide.html` 同样改成 Save As 和 Overwrite 两句。
  - MCP 的说法限定了范围：`electron/mcp/server.js` 的 `SERVER_INSTRUCTIONS` 里 RESOURCE SET 那句改成没有工具会写原图，用户能用编辑器的「覆盖」写，照片留着 asset_id；"crops/exports are non-destructive" 改成裁剪、渲染、导出写新文件，`delete_assets` 不动原图，但目录里 AfterFrame 做的文件进废纸篓。`electron/mcp/skill/SKILL.md` 两处同样改了。
  - `site/guide-zh.html`「原片始终留在原来的地方」改成「不用把原片挪到别处」。
  - 发布说明 `docs/releases/v0.5.30.md` 有「Frames reflow with the photo」一条，两份 README 的边框一条也加了「边框跟着照片重排」。官网的使用指南没写重排。
  - 还没改的，只是说法不准：`site/workspace-zh.html`「原片仍留在原来的位置」（描述和正文）、`site/index.html` 的 "The originals stay where they are."（同上）、`src/i18n/locales/en/app.json` 的 "Your original files stay where they are; nothing is moved or uploaded."、`src/i18n/locales/zh-CN/app.json` 的「原始文件留在原处，不会被移动或上传」。

## 10. 问题与 PR 的对应

31 条问题（F1 到 F31）、新发现（N1 到 N43）和查漏补上的缺口，各自的核实结论、范围和归属哪个 PR，统一记在 [review/2026-12-01-编辑管线梳理.md](review/2026-12-01-编辑管线梳理.md)，修完在那里勾选。本文只讲怎么修。归属按第 11 节的新 PR 列表改过一遍。

## 11. 迁移步骤

通用要求（AGENTS.md）：每个 PR 在前一个合并后从 main 切出，不堆叠，一个分支一件事；在自己的 `.claude/worktrees/<名字>` 里做（不放 scratchpad），先链接 `node_modules`、`native/bin`、`native/exiftool`、深度模型；完成前跑 `npm run check` 和列出的 e2e（渲染端改动后先 `cd apps/desktop && npm run build`），PR 描述写明跑了哪些命令、输出是什么；新的用户可见行为都有 e2e；现有 spec 因有意的行为变化而改时在 PR 里说明，绝不为变绿放宽；改默认值或既有行为要在 PR 里明说；所有新文案进 `src/i18n/locales/en/` 和 `zh-CN/`；改了 Swift 工具要 `npm run build:native`（用 Xcode 工具链），改了主进程或 sidecar 要提醒重启 dev。

新 e2e spec 写成 `NNN-名字.spec.js`，动手时取 main 上下一个空号（main 到 #549 最大的是 160（`160-import-refresh-window`）；U2 加 `161-instance-overrides`、`162-artboard-inspector`（U2 的计划写的 160 被 #549 先占了），它合并以后下一个是 163，#555 又先占了 163（`163-video-share-hover`），R3 加的是 `164-split-artboard`，下一个是 165；R4 动手时 165 到 172 已被 main 占了，加的是 `173-preview-export-parity`，R4 合并 main（770704fc）时 main 最大的是 `178-audio`，再合并 main（ce001412，main 在 b59080e5）时最大的是 `183-editor-steady-animations`（179 到 183 都是 main 加的）；RC1 加的是 218 到 221；U3 加的是 `222-groups-and-reparent`、`223-several-layers-transform`、`224-detach-frame`、`225-groups-recipe`，main 在那期间也加了 `222-catalog-history` 和 `223-catalog-sources`，下一个是 226；U4 加的是 `229-repaint-source-version`、`227-cutout-layer`、`228-save-as-new-version`，下一个是 229；U6 加的是 `230-no-rail`（布局重排以后叫 `230-editor-layout`）；R6 加的是 `235-hidden-and-waiting`（231 到 234 是 main 在那期间加的），下一个是 236；编号有重的，78、80、103、115、123、139、173、177、184、185、222、223、224、230 都不止一份，取号只看最大的；web 端最大的是 `e2e-web/15-web-picture`，下一个 16）。

做完的步骤（动手前要知道的、文件、测试、和原设计不同的）说的是做那一步时的样子。里面有些模块、测试和后门的字段后来没有了，大多是 R6 去掉的（过渡层、v1 图层的读写、`getState()` 里从 v1 推出来的字段、冻结的旧保存），去处见 R6 一节；现在的样子以第 3 到第 9 节为准。

### 11.1 列表与依赖

| 阶段 | PR | 一句话 | 依赖 |
|---|---|---|---|
| 0 独立小修（已做完） | PR0a | 拆图 Enter 守卫 `canExportSplit`（F16） | 无；要在 PR1b 之前 |
| | PR0b | 机模叠放布局的圆角与阴影用 `outShort`（F15） | 无；要在 R1 之前 |
| | PR0c | 深度缓存键（F29） | 无；要在 PR2 之前 |
| | PR0d | 发光与贴纸阴影的尺寸换算，加 `sampleComposedPixel`（F13） | 无；要在 PR2、R1 之前 |
| 1 核心与用户报告的问题（已做完） | PR1 | 共享几何模块与 `workspace:rendition-info`（纯重构） | 无 |
| | PR1b | 不烘焙的「完成」、裁剪结果视图、ROI（#461） | PR1、PR0a |
| | PR2 | 深度跟随编辑（#295），有无边框都修（2a #458、2b #463；可选的 2c 没做） | PR1b、PR0c、PR0d |
| | PR3 | 贴纸从渲染像素检测（#462） | PR1b |
| | R1 | 边框预览与导出同一套画法（画板合成函数；R1-a #459、R1-b #465） | PR1b、PR0b、PR0d |
| 2 文档 | D1 | 文档模块、模板组件与适配器（界面不变；D1a #460、D1b #467，已做完） | PR1b |
| | D2 | 一份文档、一条撤销历史，视图移出（D2a #474、D2b #469、D2c #475、D2d #476、D2e #470，已做完） | D1、PR2、PR3 |
| | D3 | 附着节点与 D4 命令（D3a #481、D3b #483、D3c #484、D3d #485，已做完） | D2 |
| | D4 | 画板节点与模板实例：约束重排、覆盖、去掉角色字段（D4-ref #490、D4a #492、D4b #489、D4-env #494、D4c #496、D4d #498、D4e #507，另有 #493、#513，已做完） | D3、R1 |
| 清单之外（已做完） | 另存为与覆盖 | 编辑器的两个保存按钮（#473，9.7） | 无 |
| 3 渲染 | R2 | 渲染计划走图层树，所有保存与 Agent 输出走 `saveDocument`（#547，已合并） | D4 |
| | R3 | 拆图变成画板切片（`feat/r3-slices`，已做完） | R2 |
| | R4 | 预览底图走计划（`feat/r4-plan-canvas`，已做完） | R2 |
| | R5 | 图层改为画布绘制（必做；#625，已合并，随 0.5.31 发布） | R4 |
| 审查留下的小步（2026-12-15） | T1 | 测试后门只在 e2e 里装（已做完） | R5 |
| | T2 | 对照与模糊测试的失败种子（#693，已做完） | R5 |
| 4 持久化 | RC1 | recipe 持久化、再次编辑与 MCP（两个 PR：几何收口 #697，recipe #699；已合并） | R2；2026-12-15 审查的几项在 R5、T1 之后 |
| | RC2 | 粘贴编辑与批量加边框（暂缓，产品负责人 2026-12-20 定；#89 照旧是搁着的草稿） | RC1 |
| 5 图层界面 | U1 | 图层面板（`feat/layers-panel`，#527，已合并） | D4 |
| | U2 | 面板随选中切换、画板与实例的界面（#553，已做完） | U1、R2（导出尺寸要新的保存路径） |
| | U3 | 编组、多选变换、附着与分离（#721，已做完） | U1、R5 |
| | U4 | 照片的版本：重绘、存为新版本；抠出的主体放到照片上（#744，已做完） | U1、RC1 |
| | U5 | 拼图存 recipe、能再次编辑（拼图界面不并进编辑器；暂缓，产品负责人 2026-12-20 定） | R2、RC1 |
| | U6 | 去掉右侧工具栏，加插入栏（#755，已做完） | U2、U4、R3 |
| 6 收尾 | R6 | 工具、面板和渲染器直接读写节点，去掉过渡层（已做完） | T2、U3、U4、U6（最后一步；不等 U5） |
| 之后 | 布局重排 | 加东西在画布下面，对照片做的事在右边；形状；加上去的图能裁剪、套 LUT、加圆角（`feat/add-bar`，已做完，随 0.6.0 发布） | R6 |

上一版的 PR 在本版的去处：

| 上一版 | 本版 |
|---|---|
| PR0a 到 PR0d、PR1、PR1b、PR3 | 同名保留（PR1b 少了「存为新版本并继续编辑」，挪到 U4） |
| PR2 | 同名保留，提前到 PR1b 之后 |
| PR1c 两阶段与单向边框 | 阶段外壳、两条历史、`enterOutput`/`backToPhoto` 不做；渲染抽取和边框预览取样进 R1；「换模板保留用户内容」、`presetCanvasRef`、文字面板重置（N14、N15、N16）进 D4 |
| PR1d 拆图切成品照片 | R3（切画板） |
| PR4、PR10 | 已取消、已并入 PR1b（同上一版） |
| PR5 编辑文档模块 | D1 |
| PR6 文档化撤销历史 | D2（一条历史） |
| PR7 图层锚点与 D4 命令 | D3（附着节点）加 D4（画板节点与实例） |
| PR8 两遍渲染计划 | R2（计划走树） |
| PR9 预览走计划 | R4 |
| PR11 recipe 持久化 | RC1 |
| PR12 粘贴编辑 | RC2（加批量加边框） |
| PR13 图层改为画布绘制 | R5 |
| 新的 | U1 到 U4、U6（图层界面），U5（拼图存 recipe），T1、T2、R6（2026-12-15 的审查） |

建议的合并顺序（不堆叠，所以是一条线）：PR0a 到 PR0d 随时 → PR1 → PR1b → PR2 → PR3 → R1 → D1 → D2 → D3 → D4 → U1 → R2 → U2 → R3 → R4 → R5 → T1 → T2 → RC1 → U3 → U4 → U6 → R6 → 布局重排。RC2、U5 暂缓（产品负责人 2026-12-20 定：「这两个我觉得可以暂时不做」，「好，标成暂缓」），不在这条线上；R6 没有等 U5，理由见下面「为什么是这个顺序」。D2f、D2g 照 D2 一节是两个小修，不在这条线上。U1 紧跟 D4，是图层界面最早能看到的一步，不提前出只读版（13.3 末尾）。U1 在 R2 之前合并，保存还走旧路径，所以 U1 对排序和隐藏有限制（见 U1）。到 U2 都已合并（R2 是 #547，U2 是 #553）；R3、R4、R5 也合并了（#560、#610、#625），T1（#691）、T2（#693）、RC1（#697、#699）也合并了，U3（#721）、U4（#744）、U6（#755）、R6 做完了：**这条线走完了**，还没做的只有暂缓的 RC2 和 U5。

2026-12-15 查了一遍重构里的权宜做法和重复实现（[review/2026-12-15-editor-hacks-and-duplicates.md](review/2026-12-15-editor-hacks-and-duplicates.md)），产品负责人当天定照推荐排进计划：T1、T2、R6 是为它新加的，RC1、U3 各多了几项（见这两步），U4、U6 也写了落在它们身上的几条，别的条目落在哪一步、随手还是不改，见那份记录的「去处」表。每一步动手前看一眼落在自己身上的几条。

内衬边框（#548）2026-12-06 搁置、2026-12-21 按 #548 在图层文档上重做（#690，已合并，存在照片的样式里，7.7）：带它的两个预设，每条边可以单独开关；#548 藏起用户模板名字的改动没有带。

为什么是这个顺序：
- PR1b 在 PR2、PR3 之前：「完成」先删掉整团烘焙代码，深度和贴纸永远不用处理烘焙过的源（F4、F23）。
- PR2 紧跟 PR1b：#295 是 GitHub 上唯一一条真实用户报的编辑问题（上一版已核对 issue 列表），也是营销主推的「做封面」功能。有留白的合成视图里那段遮罩投影就是主图的放置矩阵 `M(S3→A)`，在图层模型里是永久代码，PR2 写一次两种视图都对。
- R1 在 D 阶段之前：F12（边框预览用的是没调色、没拉直的照片）是高严重度问题，修法（一个画板合成函数，预览和导出共用）在 R2 里直接变成节点画法，不是过渡代码。
- D1 到 D4 在 R2 到 R5 之前：先让数据对，渲染才有东西可走；D1 到 D4 期间界面经适配器照常工作（D2、D3 用过渡形态 `legacyFrame`，D4 起工具经一层过渡的读写吃最终形态的文档；这一层 R6 去掉了，3.13）。
- R5 在 U3 之前：编组、裁切、多选变换要预览和导出用同一套画法才可信。
- T1、T2 紧跟 R5、在 RC1 之前：R5 往测试后门里又加了不少（`getLayerCanvas`、`renderPreviewAt` 的 `layers`、合成器的计数），在它之后收一次；T2 查的失败种子在 main 和 R5 上是同一批，R5 重写过调用哈希，在它之后查才不白查。两步都小，不拖住 RC1。
- 裁剪取整、没有窗口的 `add_text`、手写字的形状放进 RC1：RC1 本来就要改 `crop_assets` 和 MCP 的工具；手写字的形状要在 recipe 开始存之前定下来，不然要迁移（见 RC1）。
- R6 在最后：工具、面板和渲染器从 v1 换到节点都在 R6 里做（U3 只换了画布手势、微移和对齐），U4、U6 先把图片面板的动作和工具栏的去留定下来，面板和渲染器的输入就只换了一次，过渡层也才能整个去掉。R6 没有等 U5（2026-12-20 起 U5 暂缓）：拼图用自己的 `src/components/collage/collageRender.js` 画，它不 import 编辑器的代码；拼图用到的编辑器代码只有两处，都不读图层也不读 v1：取色器 `src/components/collage/ColorPickerPopover.jsx` 用 `render/canvasHelpers.js` 的 `gradientStops`、`gradientWithStops`、`gradientColorAt`、`hexToRgba`（只算渐变和颜色的值），拼图界面 `CollageOverlay.jsx` 用 `editor/keys.js` 的 `shouldIgnoreKey`（反过来编辑器的面板用拼图的取色器，传的也只是值），所以拼图存不存成文档都不影响 R6。

### PR0a 拆图 Enter 守卫（F16）
- 文件：`state/useSplitExport.js` 导出 `canExportSplit(ctx)`，条件今天等于按钮的禁用条件（`splitBlockedReason` 为空、有区域、分片数 ≥ 2、不在导出中）；`exportSplit` 入口、`EditorOverlay.jsx` 的 Enter、`components/SplitPanel.jsx` 的按钮都用它。
- 测试：e2e `33-split` 新用例：有文字图层时按 Enter 不写文件、显示原因。
- 行为：仅修 bug。函数和接线在 R3 保留，只去掉「有图层、留白」的条件，那时这个用例改成「有文字图层时 Enter 导出带文字的切片」（有意的行为变化，R3 里说明；R3 的 C4 照做了）。

### PR0b 机模叠放布局的圆角与阴影（F15）
- 文件：`render/saveImage.js` 的 `drawPhotoShadow`、`clipToPhoto` 传 `outShort`（R1 把这段搬进 `composeArtboard` 时原样带过去）。
- 测试：e2e `100-frame-mockup` 新用例：大图、「机模 · 上下」模板、照片圆角，导出的照片角点像素等于背景色、阴影宽度与预览比例一致。
- 行为：仅修 bug。

### PR0c 深度缓存键（F29）
- 文件：`electron/ipc/depth.js` 的 `depthCachePath`：内置模型的键保持今天的文件名（缓存不失效）；自选模型改用 realpath 加包内文件 (相对路径, size, mtime) 摘要，加前缀区分。PR2 升管线版本时统一换成 5.1 的格式。
- 测试：`electron/ipc/depth.test.js`：同名的两个自选模型键不同；与内置同名的自选模型键不同；原地替换后键变化；内置模型键不随应用路径和 mtime 变。
- 行为：自选模型的缓存失效一次。

### PR0d 发光与贴纸阴影的尺寸换算（F13）
- 文件：新 `layerSizeFields.js`（D1b 起字段表在 `shared/editDocument.mjs` 的 `LAYER_SIZE_FIELDS`，这个文件从那里读）；`imageMath.js` 的 `rescaleLayerSize`、`render/saveImage.js` 的 `mapLayer`、`state/useFrameTool.js` 的 `placeLayers`、`frameUserTemplates.js` 的 `TEXT_SIZE_FIELDS` 都改用它（文字加 `glowBlur`，贴纸加 `shadowX/Y/Blur`、`glowBlur`）。旧模板 `sizeS` 里没有 `glowBlur` 时保留样式原值。`templateFromLayers` 的贴纸分支把阴影、发光改成相对 `heightS`；写模板时 `sizeS` 和样式原值都写（7.4）。`e2e/helpers/screenshot.js` 加 `sampleComposedPixel(app, page, fx, fy)`（基于 `captureElement`，经 BrowserWindow 的 `webContents.capturePage()`；它不能放进 `editorTestApi.js`：后门在渲染端，渲染端唯一的截图通道 `annotate:capture` 只在 `devServerUrl` 存在时注册，已核对 `electron/main.js`）。
- 测试：`frameUserTemplates.test.js`（旧模板的发光不变）；新 `imageMath.test.js`；e2e `19-editor-layers` 新用例：无留白、开发光，`sampleComposedPixel` 与保存像素在发光边缘一致；`54-frame-user-templates` 新用例：带发光和贴纸阴影的模板套到另一张尺寸不同的照片上，发光和阴影按比例变化。
- 行为（拍板第 9 项）：发光和贴纸阴影随照片缩放，与字号同一基准。

### PR1 共享几何模块（纯重构，无像素变化）
- 文件：新 `shared/editGeometry.mjs`、`shared/editGeometry.test.mjs`（加进 `test:electron`）；`electron/ipc/saveFile.js` 改为 import D4 与 `rotatedBounds`；`render/canvasHelpers.js` 的 `buildTransformedCanvas`、`cutRotatedCrop` 用模块的矩阵实现，取整保持今天的样子；`Frames` 留出放置矩阵（这时不用，D1 的 `doc/layout.js` 起用）；新增平台无关的 `workspace:rendition-info`（`electron/ipc/` 新文件、`shared/ipcChannels.mjs`、`src/api` 与 web 垫片），返回 `{ renditionKey, orientation, W0, H0, decodedPath }`；MCP `crop_assets` 经 `processAndSave` 用模块求几何（参数形状不变；`electron/mcp/saveGeometry.js`、`tools/assets.js` 里没有几何计算，只加注释，读代码确认）。
- 测试：6.8 第 1 条；`rendition-info` 单测（JPEG tag 6、HEIC irot、RAW 渲染件、转码缓存重生成后键不变）；`crop_assets` 带 free_angle 和不给裁剪的单测；`electron/ipc/saveFile.test.js` 不改且通过；`render/canvasHelpers.test.js`、`render/bakeCrop.test.js` 通过；e2e `06-save`、`18-editor-transform`、`107-straighten-save`、`108-mcp-crop-heic`、`111-canvas-save-worker`、`33-split`。
- 行为：无。

### PR1b 不烘焙的「完成」（F4、F7、F8 的裁剪一半、F14、F23、F28、N10，F2 的裁切，F11 的 `bakeCrop`，F22 的无留白情形，N2 的横向一半）
已做完（#461）。下面是落地的样子，和原设计不同的地方列在「更正」里。
- 依赖：PR1、PR0a，和四个独立的前置小修：拉直后的长裁剪（#440）、LUT 缩略图补画（#441）、拆图撤销保住区域（#443）、数字框与文字编辑不改值（#442）。
- 文件：
  - `components/CropPanel.jsx`：「应用」改「完成」（`crop-done`）。`TextPanel.jsx`：去掉「应用」（文字、边框两种模式）。
  - `EditorOverlay.jsx`：删除烘焙代码（`promoteBakedSource`、`handleApply`、`handleTextApply`、`frozenSourceRef`、`bakedItem` 与 `sourceBaked`、`carryLutRef`、`nativeSaveSourcePathRef`）；`finishCrop()` 先让没落地的滚轮、滑杆、角度尺各成一步（正在拖裁剪框或照片时不响应），再回到 `state/useLastTool.js` 记的上一个非裁剪工具（这张照片还没用过别的工具时是文字）；焦点原来来自键盘时移到工具栏上回到的那个工具。Enter 由 `keys.js` 的 `enterAction` 定：裁剪里是「完成」，拆图里导出（`canExportSplit`），其他不响应，长按的重复键不算；所有工具照旧 `preventDefault`，免得再点一次指针留下焦点的控件。
  - 新 `state/editorView.js`：每个工具显示什么（`workspace` 裁剪，`split` 拆图，`browse` 贴纸和 AI，`artboard` 文字、边框、LUT；当时另有 `content`，只给机模「屏幕」布局下的 LUT，R1 删了）、怎么适配、拖动和滚动时视图怎么动。文字、边框、LUT 走一个裁剪窗口（没有留白时留白为零），CSS 旋转在窗口内绕窗口中心，F28 从构造上消失，深度调试图挂在窗口里。
  - 删除 `render/bakeCrop.js`、`render/bakeCrop.test.js`、`canvasHelpers.js` 的 `buildDepthMaskCanvas`；`imageMath.js` 删 `hasPad` 捷径（`getOutputDimensions`、`layerFractionToPhoto`、`photoToLayerFraction`、`basisWidth`、`getOutputView` 里的）与 `bakeLayersIntoCrop`，`getBasePlacement` 去掉没人传的参数，适配去掉 1 倍封顶（小裁剪放大到撑满舞台）。
  - `state/useFrameTool.js` 的 `placeLayers` 换算抽成 `state/placeOnPhoto.js`，`padZero` 分支和 `hasPad` 捷径在同一个提交里删。
  - `features/lut/renderer/useLutSource.js` 去掉 `"baked"`；`useLutTool.js` 的缩略图按裁剪、拉直、转向画（`lut/lutThumb.js`），高清栅格在预览的调色落地后另调一份。
  - 新 `render/roiRaster.js`（纯函数和 LRU）、`state/useRoiRaster.js`：ROI 栅格。
  - `state/useSplitTool.js`、`splitMath.js`：拆图的默认区域取裁剪结果。`state/useSplitExport.js`、`render/saveImage.js`：原生路径永远从 `sourcePath` 切。
  - 新 `state/transformCrop.js`：转向、镜像保住裁剪框（D2b 起在 `state/cropGestures.js` 里，D3a 起是 `turnEdit`、`centredTurnEdit`）。
  - `state/useTextTool.js`：`addTextLayer` 落在裁剪结果中心，粘贴落到画面外时改落在中心。`editorTestApi.js`：去掉 `applyText`，加 `getRoi`、`sampleVisiblePixel`。
- 测试：新 e2e `128-done-keeps-history`、`129-split-starts-at-crop`、`130-turn-keeps-crop`、`e2e-web/05-web-done`；重写（意图变化在 PR 里说明）：`19-editor-layers` 的「Overlay layers」Apply 用例、`18-editor-transform` 的「pad=0 时 outputRect === imageRect」、`40-crop-mouse` 的两个用例（翻转现在保住裁剪和缩放：一个靠翻转造出「没记录的缩放」，改用缩小窗口；一个靠翻转把缩放清回 1，改成和翻转后的缩放比）；`114-text-apply-frame-font` 的第 1 个用例随文字「应用」删掉，「没有任何东西载过字体就保存」由 `112-text-save-font` 守着；更新：`03-editor`、`04-sticker`、`33-split`、`41-text-layer-panel` 的辅助函数、`67-lut`、`68-remembered-choices`、`69-flags-tags-shortcuts`、`80-repaint-reference`。`21-canvas-pad` 不改。
- 行为（拍板第 1、8 项）：「应用」不再烘焙、不清历史，改名「完成」；文字、边框面板的「应用」去掉；没有留白时文字、边框、LUT 工具显示裁剪结果；LUT 缩略图显示裁剪后的内容；新文字落在裁剪结果中心；文字面板的数值按裁剪结果的宽度显示（半宽裁剪下 72 显示成 144，存的值不变）；Enter 在裁剪工具里是「完成」，在拆图里导出，其他工具里不响应；裁剪之外拖动、横向滚动只平移视图；拆图的默认区域是裁剪结果；没有图层的照片转向、镜像保住裁剪框。上一版放在这里的「存为新版本并继续编辑」挪到 U4（它在图层模型里是压平一个图片图层，13.3 第 17 项）。
- 更正（和原设计对不上、按代码改的）：
  1. 有留白时不是「保持今天的合成视图」：LUT 工具原来在有留白时显示工作区，现在也显示画板（13.1 第 8 项）；机模「屏幕」布局当时退成只显示裁剪后的照片，R1 起也是画板。有留白的小裁剪同样放大到撑满舞台。
  2. 改裁剪时不重新适配。重新适配的时机：换一种视图、换图、窗口变了、照片横竖换了（D3a 起，原来是转向角度变了）、留白的形状变了、撤销重做跨过输出形状、双击。
  3. N10 的入口有三个：LUT、AI、贴纸里拖照片，空格拖动，拉直后贴纸选区外的照片角；贴纸和 AI 因此也套视图变换。横向滚动在裁剪之外只平移视图（N2 的横向一半，原来在 D2）：不然去掉封顶以后，位移会被视图缩放放大，48 px 的小框到十几倍。竖向滚轮当时不变，D2b 起只改视图（8.13）。
  4. `padZero` 原计划在 D4 删，提前到这里：捷径一删，它会让零留白时的边框层换算两次。`resolveCanvasPad` 另加一条：裁剪结果和画布比例只差一个像素的取整时不补边（6000×4000 的 1:1 裁剪是 4001×4000，补半个像素是文件边上一条浅线）。F14 到这里全部修好。
  5. 深度遮罩当时只裁到内容（`depthMaskGeometry`），转向、镜像、拉直不对；PR2b 解决，`depthMaskGeometry` 已删。`buildDepthMaskCanvas` 只有文字「应用」在用，已删。
  6. ROI 是小版本：内容长边 2200 px（和原来「应用」之后重建的预览一样清晰），比预览清晰 1.1 倍以上才做，整张照片不做。它是 S1 里一块不转、不镜像、不拉直、不调色的照片，所以一张给所有转向和 LUT 用，键只有源、框、倍率；裁剪和视图静止 150 ms 后才做，拖着的时候不做。单条上限 96 MB、边长 8192，LRU 256 MB。`downsampled` 的源不做；机模的显示屏当时也不做，R1-b（#465）起做。按设备像素出图的完整版另开 PR。
  7. 拆图的默认区域提前做（13.1 第 14b 项，原来在 R3；产品负责人 2026-12-02 定）：没按「完成」、只是裁剪过也取裁剪结果；自动的区域跟着裁剪重算，拖过的不动、片数不变，仍能拖出裁剪。切文字、切边框等 R3。
  8. 转向、镜像保住裁剪的最小版提前做（13.1 第 5 项，原来在 D3；产品负责人 2026-12-02 定）：当时只在照片上没有任何图层时保住，有文字、贴纸、蒙层或边框图层时重置成居中裁剪，因为图层还不跟着转，保住裁剪会让图层落到框外、保存的文件里就没有它，裁剪工具又不画图层，当场看不出来。D3c 起照片上的图层跟着转，也保住，只剩边框图层，D4c 起也保住。镜像语义当时不动（在 S1 轴上、不取反角度），D3a 改（N1、N3）。
  9. RAW 裁剪后「完成」再进 LUT，会换成中性渲染（原来「应用」过就停在内嵌 JPEG）。换渲染件时裁剪按同一块画面带过去（D2b）；之前按屏幕像素，机内比例和 RAW 不同、窗口又宽时会偏。
- 有意接受、后面恢复的：不能在编辑器里压平图层后继续拆图（U4、R3；R3 起拆图直接切带图层的画板，不用压平）；图层不跟转向（F9，照片上的 D3c 已做，边框的 D4c 已做）；改裁剪后边框文字不重排（D4c 已改）；边框预览的模糊背景、机模屏幕、模板缩略图没调色没拉直（R1 已改）；LUT 工具的画板上不画图层（原来也不画；图层界面）；裁剪之外标题只显示原图尺寸（U1）；在裁剪里改过的文字样式，记住的数值随那次裁剪（定了照旧，撤销、改裁剪、转向不会写它，13.3 末尾）；同一照片上多次「应用」的累积裁剪没有了，拉直总范围 ±45°。

### PR2 深度跟随编辑（#295：F1、F2、F3、F24、F25，N6）
已做完，分成 PR2a（主进程，#458，不依赖 PR1b）和 PR2b（渲染端，#463）。可选的 PR2c 没做：把 ROI 栅格的缓存并进 `derived/derivedStore.js`。
- 依赖：PR1b、PR0c、PR0d。
- PR2a 的文件：
  - `native/compute-depth.swift`：收 `decodedPath` 和 `--orientation`，多打一行 `AFDEPTH`（4.5）。
  - `electron/ipc/depth.js`、`pngText.js`：键、元数据、同键只跑一次、返回的字段（5.1、5.3）。没有 `AFDEPTH` 行的旧二进制报错并提示重新编译，不写缓存。
- PR2b 的文件：
  - 新 `derived/derivedStore.js`（5.2）、`state/sceneDepthModel.js`、`state/useRendition.js`（U4 并进 `state/loadPicture.js`）、`render/depthProjection.js`；`state/useSceneDepth.js` 按键走仓库，计算前先 `checkOnly` 问主进程用的是哪个模型，给出 `modelKey`（D1 的 `docFromLegacy` 要用）；羽化当时仍在这里，D2d 移进文档。
  - `render/saveImage.js` 的 `hideBehindPhoto` 取代 `buildOutputDepthMask`；`TextCanvas.jsx` 的 `depthMask { width, height, matrix, clip, placement, key }` 由 `depthMaskForView` 给，两种视图一个写法；`buildDepthAlphaMask`、`depthMaskGeometry` 删除。
  - `EditorOverlay.jsx`：深度调试图、渲染件切换的查找。`editorTestApi.js`：`getLayerMask(id)`。测试工具 `src/testing/softCanvas.js`、`effectHost.js`、`photoPoint.js`。
  - 所有矩阵来自 `makeFrames(geometryFromLegacy(editorState), …)`，不需要文档。
- 和原设计不同的：方向不由工具自己找（4.5）；遮挡用 `destination-out` 从图层上挖，不先填白再画 alpha，保存不再多要一张输出大小的画布（5.3）；ROI 缓存没并进来。
- 测试：`electron/ipc/depth.test.js`、`pngText.test.js`、`render/depthProjection.test.js`、`derived/derivedStore.test.js`、`state/sceneDepthModel.test.js`、`TextCanvas.depth.test.jsx` 等；e2e `131-depth-follows-geometry`（遮罩、屏幕、保存的文件对同一份独立算出来的参照；慢的深度、打开期间换文件），`07-depth` 加真模型的方向、重开和 RAW 进 LUT。
- 行为（拍板第 12 项）：深度遮挡跟随旋转、镜像、拉直、裁剪，有边框时也对；升级后每张照片的深度重算一次；推断没完成时关掉编辑器，回来要再按「生成」（接上还在跑的那次）；文字面板重置后还没算完的深度不再冒出来（D4b 起不成立了：重置不碰深度，算完就出来）。
- 没测：45 MP、多个带遮挡图层的保存内存。

### PR3 贴纸从渲染像素检测（F5、F6、F26、F27）
已做完（#462）。落地的规则写在 5.4。
- 依赖：PR1b（不依赖 PR2，Windows 上也成立）。
- 文件：`features/sticker/electron/stickers.js`（`workspace:sticker-detect` 收 `{ pngBytes }`，写 scratch `input.png`，按 PNG 头查最小尺寸）；新 `render/renderPhotoRegion.js`（R2 时变成计划的 `layer` 目标）；`features/sticker/renderer/` 的 `StickerPanel.jsx`（先渲染输入）、`StickerRegionOverlay.jsx`（在工作区上画，props 仍是 `{ imageRect, tool }`，`frames` 由 `useTool` 给）、`useStickerTool.js` 与新 `selection.js`（选区和它的键）。`state/useCropTool.js` 在舞台大小变化后的重映射改成 layout effect，`EditorOverlay` 的重新适配跟在后面，没裁剪的照片不会闪一帧裁剪态。
- 测试：`stickers.test.js`、`renderPhotoRegion.test.js`、`selection.test.js` 等；e2e `04-sticker`（tag、转向、镜像、拉直加选区，裁剪，尺寸，LUT，过小，什么会清掉选区，真工具的抠图），`37-heic-import` 加一张 HEIC，`43-sticker-library` 通过；`128-done-keeps-history` 的 13c 手势不变，面板的句子换成裁剪过的那句。
- 行为（拍板第 10 项）：没有选区时检测裁剪后的内容，裁剪框外压暗（产品负责人 2026-12-02 定，没有框线和手柄）；抠图跟随转向、镜像、拉直；选区不能拖出照片；输入长边上限 4096；不含 LUT；浏览器解不开的大图用编辑器手上的 2200 px 图。
- 和原设计不同的：选区的键是 (itemKey, 解码的图, orient 加 angle)，不看 `renditionKey` 和整个 `geometryKey`，改裁剪不清选区。

### R1 边框预览与导出同一套画法（F12 的边框部分）
已做完，分成 R1-a（抽出合成函数，不改行为，#459）和 R1-b（预览改用它，#465）；取色先平均再取样由 #454 先做（5.6）。
- 依赖：PR1b、PR0b、PR0d。
- R1-a 的文件：
  - `render/renderContent.js`：`renderContent({ sourceImage, quarterTurns, flipX, flipY, freeAngle, normalizedCrop, gradeContent, trace })` 是保存里的几何加 LUT，不画图层；解码由调用方做。
  - `render/composeArtboard.js`：底色（含模糊、取色）、机模、照片阴影、圆角裁切、照片；不画 scrim，由调用方画（保存画在相机显示屏上，模板不画）。保存、内置和用户模板（缩略图、`apply_frame`）共用它。
  - `render/frameBackdrop.js`：`drawCanvasBackground` 可以直接收取好的颜色，`mixedPalette` 按 LUT 强度混两份取样，不再读像素。
- R1-b 的文件：
  - `render/plainPreview.js`、`state/usePlainPreview.js`：预览用的 plain（裁过、拉直过、调过色），有清晰的 ROI 栅格时从栅格切，否则从预览切；缓存是 64 MB 的裁好的图加一张混好的。裁的框落在整像素、夹在图内、从千分之一像素取整（`src/utils/math.js` 的 `steady`）；`getContentDims` 同样，只有导出的 `contentRect` 还带半像素的浮点误差（R2、N9）。
  - `components/ArtboardCanvas.jsx`、`render/artboardBacking.js`：一张画布，落在整设备像素上，上限长边 4096、16 MP；滚轮缩放或窗口改大小时先拉伸，停 150 ms 后按新尺寸重画一次（几何键取到约 1/7 万，`LAYOUT_STEPS`；R5 的 C5b 起有边框时停下是换到新宽度的导出格子上，backing 是那份计划的 W × H）；取代 `FrameBackgroundCanvas.jsx`、`MockupCanvas.jsx`、CSS 的阴影和圆角和 `state/editorView.js` 的 `content`；图层仍由 DOM 的 `TextCanvas` 画在上面。
  - `state/useFrameTool.js`：模板缩略图从 plain 画（键 `layoutKey`，等 LUT 调好）；自动配色的明暗取自 plain（`layoutPlain`），只在用到照片像素的地方等。`state/useSettledPalette.js`：面板取色板停 150 ms 后更新。`state/useTurns.js`：要等资源的边框改动按请求的顺序执行，前面一项卡住，后面的跟着等；留白、圆角、阴影的滑杆，机模的曝光、反光、圆角和保存不排队。
- 测试：单测比较的是画布调用序列和冻结的旧代码（vitest 没有真画布），R1-a 另在浏览器里比过一次像素（1602 张全同）；新 e2e `132-frame-preview-edited`、`e2e-web/06-web-frame-preview`；`128-done-keeps-history` 里圆角和阴影改按画板像素查、LUT 工具显示相机。
- 行为：边框预览（模糊、取色、机模、模板缩略图、自动配色）看到的是调过色、拉直过的照片，与导出一致；自动配色按调过色的照片算，结果可能和以前不同，贴着照片边或裁剪边的取样只看画框里有的部分；LUT 工具在机模「屏幕」布局下也显示相机；机模显示屏上的小裁剪也用清晰的 ROI 栅格。还在等的边框改动会被撤销、重做、清除、重置、换工具、换照片、关闭丢掉；还在等的模糊强度在撤销重做、清除、重置、换工具时成为单独的一步。等的时候另记了一步不排队的改动（圆角、留白），一次撤销会把模糊强度和它一起退回（D2 的单一历史没有改这一点，照旧）。
- 还没有一致的：照片取色在两种色相差不多强时预览和文件可能不同（5.6；R6 之后保存用舞台的颜色，只剩带 LUT 的拆图）；模板缩略图不画照片上的字，拆图的缩略图仍切自未调色、未拉直的预览（N13，R3 已改：从舞台图切）；图层仍由 DOM 画（R5 已改：图层画布照文件的画法画）。没量：帧间隔、内存。
- 原来写在这里的 `renderFrame`、`renderUserTemplate` 的 `sample` 参数没加，D4 之前没有人传它。

### D1 文档模块、模板组件与适配器（界面不变）
已做完，分成 D1a（模板元素的身份，#460）和 D1b（文档模块、排版、适配器，#467）。当时编辑器还没有用它们，只有 `layerSizeFields.js` 从 `editDocument.mjs` 读尺寸字段表；D2c 起编辑器用过渡形态（3.13）。
- 依赖：PR1b（用到 PR1 的 `editGeometry`）。
- D1a 的文件：`frameTemplates.js` 每个元素有 `key`、每个模板有 `version`，排版冻结在 `fixtures/frameTemplates.json`（`id@version`，单测逐项比）；生成图层的纯函数移到 `state/presetLayers.js`；套用时图层记 `presetKey`（内置是元素键，用户模板是 `"l<i>"`，内置的 scrim 是 `"scrim"`，scrim 另记 `presetId`）。两处守卫：`currentPreset` 跳过 scrim（3.13）；`templateFromLayers` 去掉 `presetKey`，不进模板文件。
- D1b 的文件：`shared/editDocument.mjs` 和第 3 节列的 `doc/` 模块；`frameUserTemplates.js` 多导出四个函数，`buildFrameLayers` 加一条注释。夹具 `shared/fixtures/edit-document.json` 不打进应用包。
- 和原设计不同的：
  1. 模块比原来分得细（第 3 节的列表）；`userTemplateFromArtboard` 在 `doc/userTemplate.js`，`applyTemplate` 这些命令不在 D1。
  2. 照片的形状取 `s1Aspect`，比例规则按 2000 px 算（4.7），`env`、Layout 的形状以代码为准。
  3. 机模是排版里的几何，不是解析出的节点；只解析主图的边框，拼图版式（U5）、别的照片的边框解析成空。
  4. 只读的原因多了 `unsupported`、`unimplemented-mask`、`newer-mask`、`too-deep`（3.11），不变量比原来多查了一批（3.10）。
  5. logo 的颜色在 `tint`（3.5）；手写字的源是原图文件，已着色的像素另放在只在会话里的 `pixels`。
  6. 侧边竖条的 `edgeInsetY` 只有 0.015·L，没有今天的 2 px 下限。
  7. 排版时会调用 `createDefaultLayer`、`createStickerLayer`，用掉 `textState` 的 id 计数（同 `generatePresetLayers`），接线后断言 `text-1` 的测试要知道。
- 测试：第 3 节的每条规则；三十个模板 × 照片形状 × 机模 × EXIF 与今天的 `buildFrameLayers → builtinPresetLayers → placeOnPhoto` 逐字段对比；图层逐种往返（误差 ≤ 1e-9）；三十个模板套上不动，迁移不记任何覆盖；MCP 简写与今天的处理器对比；`validateDoc` 喂乱数据不抛错、`layout.test.js` 的单成员模糊测试。没比像素，没用真的 DOM 量字、字体和 logo 图。
- 行为：无。已有的单测期望没有改。

### D2 一份文档、一条撤销历史，视图移出（F10、F21、N2、N4、N8、N12）
已做完，分成五个 PR：D2b（#469）、D2e（#470）、D2a（#474）、D2c（#475）、D2d（#476）。做法写在 3.13、8.13、8.14。之后还有两个小的：D2f（拉直后的裁剪手感，8.13）、D2g（拖动没松手时的撤销和记步，review 的 N26）。
- 依赖：D1、PR2、PR3。
- D2b（裁剪存比例，视图移出，#469）的文件：
  - `state.crop` 取代 `cropRect`、`imageZoom`、`imageOffsetX/Y`（`state/editorStateModel.js`、`imageMath.js`、`shared/editGeometry.mjs`），`getNormalizedCrop` 直接从它算；历史的条目和基线也存它。
  - 新 `state/cropGestures.js`（裁剪手势，PR1b 的 `transformCrop.js` 并进来，拆出的两种转向 D3a 起是 `turnEdit`、`centredTurnEdit`）、`state/useEditorView.js`（`cropView`、`artboardView`）、`state/useArtboardFit.js`（画板的适配）、`state/useCarriedCrop.js`（换渲染件时带裁剪）；`state/useCropTool.js`、`state/useViewportWheel.js`、`state/editorView.js` 按它们改。原来按屏幕像素算的手势留在 `state/testing/cropPixels.reference.js`，只给单测对照。
  - 删除 `state/rebaseViewport.js`、`useCropTool` 里的重映射 effect、`ArtboardCanvas` 的 `hold`、`cropPlaced`。
- D2e（裁剪面板的重置，#470）的文件：`state/editorStateModel.js` 的 `withGeometryOf`，`EditorOverlay.jsx` 的 `handleReset`。
- D2a（命令、过渡的读写、历史；没接到界面，#474）的文件：新 `doc/commands.js`、`doc/blobStore.js`、`doc/transition.js`、`doc/editHistory.js`；`shared/editDocument.mjs` 的 `valueEquals`、`slotTargets`、`LEGACY_REGION_SLACK`。
- D2c（编辑器的编辑就是文档，#475）的文件：新 `state/useEditDocument.js`（取代并删除 `state/useEditorHistory.js`）、`render/saveArgs.js`、`render/stickerPictures.js`；`EditorOverlay.jsx`（`editedPhoto()` 给历史的 `setPhoto`，种子和重置用 `seed`、`end`）、`useSplitTool`（`panelsOf`）、`useSplitExport`、`useLutTool`（`grader(lut)`）；`editorTestApi.js`（8.14）；`docFromLegacy`、`legacyFromDoc` 不在热路径上。
- D2d（羽化进文档，「已编辑」算图层，#476）的文件：`doc/commands.js`（`featherOf`、`patchFeather`，取代 `doc/transition.js` 的 `withDepthMask`）、`doc/editHistory.js`（`feather`、`setFeather`、`clearLayers`、`isEdited`，`setPhoto` 当时带 `masks`，D3c 起不用）、`state/useEditDocument.js`、`render/saveArgs.js`（`savedEdit` 收羽化）、`EditorOverlay.jsx`（`layerReset`、头部的标记）、`TextPanel.jsx`（`onDepthFeatherCommit`）；`state/useSceneDepth.js` 去掉 `feather`、`setFeather`（深度图显示与否不是编辑，留在那里）。
- 和原设计不同的：
  1. 历史条目当时另带 `turns`（照片怎么转成现在这样），裁剪面板的按钮要看；D3a 起没有，就是 `{ doc, cropView: { zoom } }`。
  2. 换渲染件在历史里是 `setPhoto`。当时形状不同的要把每一步重写一遍；D3c 起它只换 `sources` 和第一次的名字，裁剪和附着节点由 `useCarriedCrop` 带过去（8.13）。
  3. 裁剪的缩放不在文档里，只在条目里记着，撤销跨过裁剪时恢复。
  4. 「重置」是把打开时的几何写回（`withGeometryOf`），不是单独的文档命令；N15 没做，D4b（#489）做了。
  5. 图层比较不是 `layersEqual`：按字段、按值（`valueEquals`），字段先后不一样也没关系。
  6. `useLutTool` 那时还读 `state.lut`，不读主图的 `adjustments`（R6 换了）；`grader(lut)` 收 LUT。
  7. 保存参数取自同一刻的状态、图层和羽化（从文档读出来的），那时不直接读文档（R2 起读）；贴纸的图从 `render/stickerPictures.js` 取，保存最多等 10 秒。
  8. 后门写图层走 `commitLayers`，不经 `docFromLegacy`（D3b 起给的是函数；R6 起是 `putLayers`，8.14）。
  9. 文字、边框面板的「重置」把羽化放回 8%（原计划留着），理由见 8.13。D4b（#489）改成：文字面板只在没有深度场时放回，边框面板不动羽化；`clearLayers`、`layerReset` 换成 `resetPhotoLayers`、`resetText`。
  10. 羽化的拖动由松手结束，没有计时（原计划和图层一样 350 ms，拖到一半停一下就成了两步）。
- 测试：
  - 单测：手势数学、换渲染件、视图、画板适配（`cropGestures.test.js`、`useCarriedCrop.test.jsx`、`useArtboardFit.test.jsx`、`useEditorViewport.test.jsx`、`useCropTool.test.jsx`、`useViewportWheel.test.js`、`cropTurns.test.js`），命令、读写、历史（`doc/commands.test.js`、`blobStore.test.js`、`transition.test.js`、`editHistory.test.js`），历史当时对原来的历史逐步对照（含改一半、改完再改回、拉直过的照片；D3c 起那份对照没有了，同一批随机操作由 `editHistory.sequences.test.js` 跑），费用用次数、不用时间（`transitionCost.test.js`），真实的钩子和乱序操作（`useEditDocument.test.jsx`，`EDIT_FUZZ_RUNS` 改轮数），保存参数（`saveArgs.test.jsx`）。D2d 的在同几个文件里：深度蒙版的写法，羽化的步骤和松手、换渲染件、换照片、重置，什么点亮「已编辑」（`saveArgs.test.jsx` 另和「覆盖」逐条对照），逐步对照和乱序操作里加了羽化。改了期望的：`useSceneDepth.test.js`（原来说羽化从一张带到下一张）、`useSplitTool.test.js`（原来抄了标记的旧规则，现在问钩子）。
  - 新 e2e：`133-editor-resize-history`（窗口变了裁剪、历史、「重置」、保存都不变，拖到一半也是）、`134-edit-document`（每一步是一份文档，撤销重做在它们之间，换照片是新的，保存等刚放上的贴纸）、`135-feather-undo`（羽化撤销后遮罩、屏幕、保存的文件都回来，拖到一半停住，重置（D4b 起分三种：有深度场、没有深度场、边框面板的），换照片，只改了羽化的再次覆盖；图层、边框、转向与「已编辑」，RAW 等图时）、`136-crop-reset`（D4b 起另有两条比保存的文件：文字、边框面板的重置）；`19`、`21`、`40`、`41`、`67`、`128`、`132`、`134`、`135` 用 `expectSoundDocument` 查历史里的文档都没有问题。
  - 因意图变化改的 spec：`21`、`40`（滚轮不再加一步）、`109`（滚轮缩放不进撤销，复位改为设视图）、`128`、`130`、`132`（`18` 只有注释，`131` 是注释和一处轮询读的值，`67`、`04` 加了断言）。D2d 没有改 e2e 的期望。
  - D2b 合并时：`npm run check`（lint、Python 690、Electron 940、渲染端 2538）、e2e 286 通过 1 跳过、web 3 通过；D2e：渲染端 2544、e2e 110 通过；D2a：渲染端 2902；D2c 合并时：Python 712、Electron 端 1036、渲染端 3058（150 个文件）、e2e 419 通过 1 跳过、web 14 通过；D2d（PR 里跑的）：Python 712、Electron 端 1036、渲染端 3191、e2e 18 个 spec 245 通过 1 跳过、web 14 通过，`135`、`134` 另在 1024×684 的窗口里跑过。
- 行为（拍板第 7 项，D2 的变化）：竖向滚轮、捏合只改视图，不进撤销，也不让「已编辑」亮；窗口大小不再改裁剪、历史和「已编辑」；裁剪面板的「重置」只恢复几何（13.3 末尾）；撤销恢复裁剪时的缩放；拉直过的照片上的裁剪手感和原来差一点（8.13，D2f）；保存的文件在半像素处可能差 1 px；RAW 换渲染件时裁剪按同一块画面带过去；文字、边框、LUT 里裁剪工具的缩放不再起作用，贴纸和 AI 里的滚轮带不回裁剪工具（8.13）；画板视图最多到适配的 20 倍；放到 20 倍再拉直时框让位（原来文件里有透明角）；有图层的照片转向、镜像当场夹进照片，和图层一起是一步；没有可撤销、可重做的就不动画板视图（原来会丢掉刚套模板的适配）。D2a、D2c 不改行为，角落里的不同：背景是单色的留白保持 `mode: "solid"`；再选同一个 LUT 而名字不同时留着第一个名字；不合法或重复的图层 id 改成 `legacy-N`；从别的工具里开始的拆图导出，没拖过的区域按现在的裁剪重新算（原来切的是上次在拆图里排好的），拖过的照旧，没有区域时不导出（界面上的按钮和 Enter 都在拆图里，只有测试后门到得了）；保存最多等贴纸 10 秒。D2d：羽化能撤销，每张照片从 8% 开始；文字、边框面板的「重置」把羽化放回 8%；「已编辑」算图层、边框和羽化，转向、镜像绕回原样不亮，RAW 等图时不显示上一张的。
- 没测、没做：没有单测装整个 `EditorOverlay`；拖动没松手时撤销、另记一步和 350 ms 的计时（会丢拖动、留半路一步或路过的缩放；D3b 起下一次移动不再把撤销掉的别的图层带回来），160 ms 内按下，那次平移没有自己的一步（D2g，review 的 N26）；场景深度的「清除」不动羽化（和图层的「位置」一样），再生成时都还在，在那之前滑杆不在，「已编辑」亮到撤销或「重置」为止；RAW 的渲染件迟到会清掉编辑（N27）；拉直后的裁剪手感（D2f）；文字面板的重置和 `presetCanvasRef`（N15、N14，D4b、D4c 已做）；`cropView`、`artboardView` 以外的 `EditorView` 成员（U1、U2）。

### D3 附着节点与 D4 命令（F9 的照片部分、F13 存下来的尺寸、F22、N1、N3）
已做完，分成四个 PR：D3a（#481）、D3b（#483）、D3c（#484）、D3d（#485）。做法写在 3.13、4.2、4.6、8.11 到 8.13。
- 依赖：D2。
- D3a（转向、镜像是文档命令，#481）的文件：
  - `components/CropPanel.jsx`（`onTurn`、`onMirror`，按钮从不亮）、`EditorOverlay.jsx`（`turnPhoto`）、`state/useCropTool.js`（`commitTurn` 取代 `commitTransform`）、`state/cropGestures.js`（`turnEdit`、`centredTurnEdit` 取代 `keepTurn`、`centreTurn`）、`state/useArtboardFit.js`（`turned`）。
  - `doc/editHistory.js`（`recordGeometry`；步和基线没有 `turns`）、`doc/transition.js`（`state(doc)` 一个参数）。
  - 自定义比例：`state/editorStateModel.js`（`customAspect`）、`cropMath.js` 的 `getAspectRatio`、`shared/editGeometry.mjs` 的 `geometryFromLegacy`、`legacyFromGeometry`。
- D3b（图层按 id 写，#483）的文件：新 `layerEdits.js`；`state/useEditDocument.js`（三个写图层的函数只收函数）、`doc/editHistory.js`（`headLayers`）；画布和面板（`TextCanvas.jsx`、`TextPanel.jsx`、`text/LayerList.jsx`、`text/controls.jsx`、`text/StickerLayerInspector.jsx`）按图层 id 给字段（或算字段的函数）、新图层或次序，由 `EditorOverlay.jsx`（`patchLayersLive`、`commitPatch`、`coalescePatch`、`addShownLayers`）包成函数；`state/useTextTool.js`、`state/useFramePlacement.js`、`editorTestApi.js` 直接给函数。删除 `imageMath.js` 的 `foldDisplayEdits`、`text/textPanelLogic.js` 的 `mergeOwnLayers`、`layerStack.js` 的 `removeLayerById`。
- D3c（照片上的图层跟着照片走，#484）的文件：`doc/transition.js`（节点在任何几何上读成 v1 的数；`read`、`sizeBasis`；没有 `setGeometry`）、`doc/editHistory.js`（`setPhoto`、`mapHistory`、剪贴板）、`doc/commands.js`（`setGeometry` 只有两个参数，`mapAttached`）、`state/cropGestures.js` 和 `state/useCarriedCrop.js`（`carriedNodes`）、`state/useCropTool.js`（按 `isFrameLayer` 选哪一种转向）、`state/useTextTool.js`（拷贝、粘贴）、`imageMath.js` 的 `styleBasisOf`、`state/savedOutput.js`（裁剪之外的数按 1e-9 比）。删除 `doc/legacyLayers.js` 的 `rebaseAttached`、`basisOf`，`doc/legacyHistory.reference.js`，`doc/historyEquivalence.test.js`。
- D3d（新文字落在照片中间，#485）的文件：`state/useTextTool.js`（`addText`）、`layerEdits.js` 的 `addLayers`（可以另给位置）、`TextPanel.jsx`（`onAddText`）、`EditorOverlay.jsx`（`contentCentre`）。
- 和原设计不同的：
  1. 工具和保存那时还不直接吃附着节点：读的仍是 v1 的数，每次按此刻的几何从节点算出来。所以 `layersToDisplay`、`layersFromDisplay`、`convertLayersBasis`、`rescaleLayerSize`、`saveImage` 的 `mapLayer` 都留着，`projectAttached` 在产品代码里只有 `doc/layout.js` 用（`mapLayer` R2 删了，另外四个 R4 的 C2 删了；R6 起工具直接读写节点，3.13）。存下来的尺寸不再换算（F13）。
  2. 加了 D3b：图层按 id 写。整个数组写回去会带着它读那一刻的几何，转向以后就挪了别的图层。
  3. 有边框图层的照片转向、镜像到 D4 仍取居中裁剪（4.6，13.3 末尾），原设计是有没有图层都保住。照片上的附着节点照样跟着走。
  4. 换形状的渲染件：附着节点和裁剪一样按同一块画面带过去（`carriedNodes`），不是保持 S1n 锚点。
  5. 加字的位置是裁剪框心（`useTextTool.addText`，`crop.cx`、`crop.cy` 就是 v1 的 x、y），尺寸照旧按输出，没有单独的换算函数。
  6. `TextPanel.jsx` 的 `TEXT_STYLE_PREF` 不换键、不换单位：记住的文字样式照旧相对输出，转向、撤销转向不写它（13.3 末尾）。
  7. 深度滑杆写的还是 `zPosition`，写进文档时变成 `occlusion.z`，到 1 就是 null（D2 起就这样；U2 起直接写 `occlusion.z`）。
  8. 历史没有对照用的旧模型了：随机操作由 `editHistory.sequences.test.js` 跑（操作在 `doc/testing/editOperations.js`），原来只由旧模型管的规则（缩放记在步里、等着的一串编辑、改过字的边框文字）在 `editHistory.test.js` 里各有测试。
- 测试：
  - 单测：新 `layerEdits.test.js`、`TextPanel.test.jsx`、`components/CropPanel.test.jsx`、`doc/editHistory.sequences.test.js`（很长的随机编辑，`EDIT_FUZZ_RUNS`、`EDIT_FUZZ_SEED`，`doc/testing/editOperations.js` 给操作）；`doc/transition.test.js`（任何几何上读、写、来回）、`doc/transitionCost.test.js`（一次转向、换渲染件各算几次）、`doc/projectLayers.test.js`（读出来的 v1 数经保存的换算，和 `projectAttached` 差不到 1e-9）、`render/saveImage.test.js`（转过的照片上画的位置和大小）、`state/cropTurns.test.js`、`state/cropGestures.test.js`、`state/useCropTool.test.jsx`、`state/useCarriedCrop.test.jsx`、`state/useEditDocument.test.jsx`（`EDIT_FUZZ_RUNS`）、`state/useFramePlacement.test.jsx`、`state/useTextTool.test.js`。
  - 新 e2e：`138-layers-follow-turns`（在画面上、屏幕上和保存的文件里量：文字、贴纸在转向、镜像、拉直、拉直后的平移之后还在照片的同一处、一样大、正立；裁剪保住、一步一步撤销；边框照片；「重置」；点一下、看一眼、拖出去再拖回来不是一步；撤销转向不改记住的样式；拷贝粘贴；深度）。加用例的：`130`、`18`（屏幕轴、角度、2.35:1 转过来），`24`（换颜色等着读生成图时，挪别的图层、删这张贴纸；有留白的手写字还在输出中间），`41`（拖到一半撤销；行内编辑时改字号），`80-frame-backgrounds`（选背景之前打的字是自己的一步），`128`（有留白的新文字三条）。`expectSoundDocument` 另在 `24`、`138` 里用。
  - 因意图变化改的 spec：`130`（D3a：转过和拉直过的照片上的镜像、转向后的角度、2.35:1 转过来；D3c：有图层的三条转向、镜像，裁剪和角度现在保住、比例互换，原来的说法改由带边框图层的三条守着，D4c 又反过来），`131`、`135`、`136`（怎么读朝向、上下镜像等什么），`06` 只改注释。`33`（#477，拆图里滚轮，N30）不属于 D3。D3d 有一条单测的期望改了（新文字的位置）。
  - PR 里跑的：D3a `npm run check`（Python 712、Electron 端 1037、渲染端 3247）、e2e 241 通过 1 跳过、web 48；D3b Python 712（1 跳过）、Electron 端 1036、渲染端 3232（并上 #481 是 3289）、e2e 258 通过、web 48；D3c 渲染端 3355、Electron 端 1037、e2e 427 通过 1 跳过、web 48（并上 #482、#483 之后 `41`、`130`、`138` 48 通过、web `08` 15 通过）；D3d 渲染端 3241（并上 #481、#483 是 3304）、e2e 108 通过。
  - 和原来逐位比：没转过的照片上 36,000 次随机编辑，图层、状态、保存参数和 110 万次绘制调用都一样；D3b 同样的随机编辑 3 × 12,000 次一样，但拖动开始时正有一步在合并的除外：拖回原处的数可能差最后一位（贴纸尺寸 150 轮里 44 轮），步数相同；位置和 `projectAttached` 差不超过 5.8e-12 px。变异测试 154 处，151 处有测试红，另三处改了也没有看得见的变化。
- 行为（拍板第 3、4、5、6、15 项）：
  - 裁剪面板的四个按钮按屏幕轴，是一次性动作，从不亮；镜像取反拉直角，转向留着它；2.35:1 转过来是自己的比例 1:2.35，裁剪面板的比例格一个都不亮，拖手柄仍按它，再转回来是 2.35:1。上下镜像存成转 180° 加左右镜像；同一个朝向换一种写法不是一步。
  - 照片上的文字、贴纸跟着转向、镜像、拉直、拉直后的平移和「重置」走，字形正立，和照片一样大；有这些图层的照片转向、镜像也保住裁剪，转向留着拉直角、比例互换，镜像取反拉直角。有边框图层的照片照旧取居中裁剪，转向角度归零、镜像取反。
  - 面板上的「大小」按输出宽度算，照片竖着时数会变（整张 3:2 转 90°，120 显示成 180）；蒙层不跟着转；靠边的宽文字转过之后可能伸出输出、被切掉一块；拖进留白的照片文字也跟着照片上的点走，可能落到画板外（见下面「没测、没做」）。
  - 换形状的 RAW 渲染件，图层在同一块画面上（原来挪 93 到 154 px，16:9 换 3:2）。转过奇数次的照片、拉直后框顶着边的照片，面板的「大小」可能动一点：预览的宽高取整，框再夹一次（按代码算 16:9 与 3:2 互换，120 成 120.01 或 119.99，144.17 成 144.23）。
  - 拷贝之后转向、裁剪再粘贴，在同一张照片上跟着照片；换到别的照片照旧。
  - 图层按 id 写（D3b）：手写字等新颜色时，挪、删别的图层或删它，颜色到了不会被带回来；边框工具等 logo 或重新配色时，粘贴、改边框文字不丢，相机 logo 落在它换掉的那个现在的位置；拖动中撤销或另做一件事，下一次移动不再把它带回去；文字在画布上编辑时从面板改的东西，编辑结束不丢；选背景之前刚打的边框文字，或者等重新配色时打的，是自己的一步，撤销背景留着字；什么都没改的写不结束正在合并的一步，也不丢重做。
  - 新文字（「+ 文字」、没有正好选中一个图层时点文字样式）落在照片留下的那一块的中间；留白左右、上下不一样时才看得出差别，挪差的一半（F22）。
- 没测、没做：
  - 没有单测装整个 `EditorOverlay`；等 logo 时粘贴、改边框文字只有单测；库贴纸选择器在有留白时落哪只有单测（只在 macOS 有），相机边框没有自己的 e2e。
  - 等着的重新配色写字的颜色，会盖掉用户这时给那段文字挑的颜色（和原来一样，现在只盖颜色）。D4-env、D4c 起配色是排版后的 `withColors`，不写进文档，挑过的颜色留着，这条已不成立。
  - 打完字 350 ms 之内套模板、清掉模板，或者换比例、换相机让模板重排，仍和打字是一步（`setCanvasPreset` 在 `applyState` 之前没有 `flushLayerCommit()`；D4c 的命令先收尾，已修）。
  - 留白里的照片文字还是附着节点，照片转向时跟着照片上的点走，会转到别的边上；那一边没有留白时落到画板外，存出来的图里没有它，或者只剩一截（D3c 之前转向以后还在同一边）。D4e 起整个拖进留白的归画板，之后钉在画板上；半压在边上的仍是照片的，照旧跟着照片走。这个没有 e2e；边框照片保住裁剪以后边框怎么排，D4c 的 140、138 测了；蒙层只有单测。
  - 文字面板的「重置」（N15，D4b 做了）、拉直后的裁剪手感（D2f）、拖动中的撤销（D2g）没动。
- 后面的 PR 要知道的，写在 R2、R4、U2 的「做之前要知道」和 U1 说剪贴板的那一句里（U1 做完后在 8.11）；D4 用掉的那些写在 D4 一条里。

### D4 画板节点与模板实例（F8 收尾、F9 的边框部分、N14、N15、N16；拍板第 17 项）
已做完，分成七个 PR：D4-ref（#490）、D4a（#492）、D4b（#489）、D4-env（#494）、D4c（#496）、D4d（#498）、D4e（#507）；另有两个：#493 给 e2e `28` 加像素检查（R2 的守卫），#513 修量字缓存（D4d 合并后 `142` 在 CI 上偶发红）。做法写在 3.9、3.10、3.13、4.7、5.6、7.3 到 7.6、8.6、8.7、8.11、8.13、8.14、9.7。F13 的面板部分没做，留给 U2。
- 依赖：D3、R1。
- 各 PR 的文件：
  - D4-ref（#490）：只加 e2e `139-frame-reference`，在 main 上动手之前记下参照。
  - D4a（文档这一侧，#492，没有调用方）：新 `doc/frameCommands.js`、`doc/boardLayers.js`、`doc/boardTransition.js`、`doc/frameResources.js`、`doc/measure.js`、`doc/testing/boardEdit.js`；`shared/editDocument.mjs`（`isSoundPart` 放行单轴的覆盖位置，`checkAttached` 的锚点只判数，`HANDWRITING_MATTE` 合成一份）；`doc/layout.js`（`logos`）、`doc/resolveInstance.js`（用户删空的行）、`doc/legacyLayers.js`（`legacyFromNode` 读布局给的字、logo、颜色）、`doc/legacy.js`、`doc/pictures.js`（`pictureFromTemplate`）、`doc/commands.js`、`doc/editHistory.js`（`prune` 收整张画板）、`render/handwritingMatte.js`。
  - D4b（文字面板的重置，N15，#489）：`doc/editHistory.js`（`resetPhotoLayers({ keepFeather })` 取代 `clearLayers`）、`state/useEditDocument.js`、`EditorOverlay.jsx`（`resetText`；边框面板的重置就是 `clearFramePreset`）、`state/useSceneDepth.js`（两个清深度的函数合成 `clear`）、`doc/testing/editOperations.js`。
  - D4-env（排版的环境和颜色，只读，#494）：新 `state/useFrameResources.js`（`useFrameTool` 原来自己读的东西挪过来，另加边框的图、字体、机模图）、`state/useLayoutEnv.js`、`state/layoutEnv.js`、`doc/frameColors.js`、`doc/sampledBoard.js`、`render/sampleBase.js`；`state/useFrameTool.js`、`state/useFramePlacement.js`、`doc/legacyFrame.js`、`doc/resolveInstance.js`（`isOverPhoto`）、`editorTestApi.js`（5 个后门，8.14）、`src/agent/renderBridge.js`；新 e2e `142-layout-env`。
  - D4c（接线，#496）：`EditorOverlay.jsx`（边框的命令是历史的 `applyTemplate`、`removeFrame`、`setMockup`，`changeFrame`、`changeMockup`、`frameCommand`；整份编辑排一次，输出视图、相机、画板、保存的留白都读它；`setCanvasPreset`、`relayoutCanvas` 删了）、`doc/editHistory.js`（`createEditHistory(cropView, { env })`，`command`、`layoutOf`，`blankOf` 建最终形态）、`doc/transition.js`（画板交给 `boardTransition`，`writeState` 的 `carried`）、`doc/legacy.js`（`{ frame }` 选项和过渡形态删了）、`doc/commands.js`（`legacyFrame` 那一半删了）、`shared/editDocument.mjs`（`legacy-frame` 检查删了，`transition` 只放行切片）、`state/useEditDocument.js`（`envRef`，给 `layout`、`layoutRef`、`command`）、`state/useLayoutEnv.js`（`prepare`、`readPhoto`、`measure`、等 logo）、`state/useEditorSave.js`（保存的门）、`state/savedOutput.js`（按画出来的比）、`render/saveArgs.js`（`layoutPad`、`offBoard`）、`render/saveImage.js`、`render/sampleBase.js`（`readPhoto`、`readPicture`）、`state/useFramePlacement.js`（新东西放在 `layout.bands` 里）、`state/useCropTool.js`、`state/cropGestures.js`、`TextCanvas.jsx`、`TextPanel.jsx`、`logoPlacement.js`、`layerEdits.js`、`imageMath.js`、`editorTestApi.js`；`doc/testing/editOperations.js` 是随机编辑的参照模型，`doc/testing/todaysFrame.js` 留着今天的边框（`todaysFrameColors` 和 v1 的辅助）。删了 `state/presetLayers.js`、`state/placeOnPhoto.js`（连同它们的单测和 `fixtures/presetLayers.json`），`cropGestures.centredTurnEdit`、`useFramePlacement.showCameraLogo`、`adaptFrameColors`（`doc/legacyFrame.js` 认 v1 颜色时自己推出它会给的颜色，测试里的对照是 `todaysFrame.todaysFrameColors`）；`swapLogo`、`changeLayers` 挪进 `doc/testing/todaysFrame.js`。新 helper：`resolveInstance.cameraLogoKeys`、`frameCommands.hasCameraLogo`、`logoPlacement.bandEdge`、`legacyLayers.placedAt`（边框面板加的文字和 logo 按落下的中心变成钉边的节点）。新 e2e `140-frame-relayout`。
  - D4d（去掉角色字段，#498）：`TextPanel.jsx`、`text/LayerList.jsx`、`TextCanvas.jsx`（`isLocked`、`data-locked` 没了）、`layerStack.js`（`isFrameLayer` 删了）、`EditorOverlay.jsx`（切工具不再按角色过滤选择）、`doc/boardTransition.js`（`owns(…, onBoard)`、`TEMPLATES` 符号）、`doc/editHistory.js`（`copiedOnBoard`）、`state/useTextTool.js`（要 `getCopiedOnBoard`）、`doc/userTemplate.js` 和 `state/useFrameTool.js`（`saveTemplate(name, { doc, layout, measure })`）、`state/useFramePlacement.js`、`textState.js`、`frameTemplates.js`、`editorTestApi.js`（`rolesIn`、`asWritten`）、en 和 zh-CN 的 `frame.inFrameTool`。`isOfFrame` 只剩 v1 转换在用。
  - D4e（照片文字拖进留白，#507）：`doc/boardTransition.js`（`parentsOf`）、`doc/boardLayers.js`（`within`、`quadOfBox`、`quadOfLayer`）、`doc/transition.js`（换父节点、深度回来、次序、`travelled`）、`doc/editHistory.js`（`fromPhoto`）、`doc/testing/editOperations.js`（拖出、拖进、来回）；新 e2e `141-text-into-margin`。
  - #513：`doc/measure.js`（`isLoaded`）、新 `fontFaces.js`、`state/layoutEnv.js`、`state/useLayoutEnv.js`；`142` 在每个模板的第二次排版里加载一个没有字用的字体。
- 和原设计（或拍板）不同的，按 D4 计划第 2 节的 23 条：
  1. 3.13 说删掉 `validateDoc` 的过渡例外。例外原来放行三件：`legacyFrame`、照片外的锚点、旧切片。切片到 R3 还是今天的拆图，全拿掉会让每份文档都报 `slices-legacy`。所以 `transition` 只留给切片，锚点改成只判数（D4a），`legacyFrame` 和它的检查 D4c 删（3.10）。
  2. 设计没说自动配色写在哪。写成 `fillColor` 覆盖会让它再也不跟着变，原来的 `adaptFrameColors` 从当前颜色改起，浅、深、浅回不到模板色。做成排版之后的纯函数 `frameColors.withColors`，从模板自己的颜色出发，不进文档、不成一步（D4-env，7.3）。
  3. 7.3 说派生底色时模板文字按取样定黑白、带反色阴影。照字面做，用户选了虚化底那一刻字会突然变白加阴影。按取样定黑白的只有图内叠加，以及派生底而且模板自带派生底的（`resolveInstance.isOverPhoto`）；模板自带派生底的换成纯色底以后仍有阴影，阴影颜色跟底走，今天也是（D4-env）。
  4. 拖动过的照片上文字按哪里取样，设计说要定。定成模板给的位置，拖过也不变（D4-env）。
  5. 3.10 的锚点范围（[0, 1]，余量 1e-3）和 13.3 第 8、26 项打架：半压在边上的大标题锚点已出界，仍是附着。范围检查删了，只剩「是数」（D4a）。
  6. 「在照片上 / 在留白里」有两种判断。迁移（v1 数据，RC1）按中心；拖动按画出来的四边形和分离轴（D4e）。3.13 两条都写了。
  7. 7.6 说 `params.mockup.id` 可以是 `"auto"`。可 `resolveCanvasPad`、`ArtboardCanvas`、`MockupControls` 只认具体的 id，`"auto"` 还会在裁剪、转向后换一台相机。改成套用那一刻定下来存具体的 id，裁剪、转向不换；「存为模板」照旧存 `"auto"`（D4c）。
  8. 原来 D4 这一条只说换相机时留白按两个单位的比例换。单位随内容的形状变（camera-screen 在 3:2 是 3.364 R、1:1 是 2.243 R），只在换相机时换的话，裁剪后字变大、留白不变，字压到照片上。改成带相机的内置模板凡是改几何的那一步都换（`withCameraPad`），从 `head` 的留白算；比相机屏幕宽的照片按高算，宽裁剪的留白不变；换渲染件不换（D4a 写命令，D4c 接上并加了后两条）。
  9. 第 11 节 D4 原来说画板节点在兼容字段里带 `fromPreset: true`。另外还要 `presetId`、`presetKey`，照片上的元素也要，不然几条老 spec 会变。D4c 起图层自己带这三个字段（`boardLayers.layersOnBoard`），D4d 起编辑器的图层不带，`getState().layers` 由 `rolesIn` 补，到 R6 一起去掉。
  10. 拖出照片到画板以外没有回来的规则。按问题 2 的答案 2a 做了 `parentsOf` 和 `fromPhoto`（D4e；现在的规则是 3.13 的「换父节点」）。
  11. 3.10 没说照片的文字和边框的文字谁压谁。次序固定为：照片上的元素 < 附着 < 画板（实例元素，再是用户自己的），伸进横条的大标题因此被横条里的字压住，今天在上面（D4c）。D4e 起拖进留白归了画板的照片文字画在模板的字之上。
  12. 元素之间不能换次序，列表里拖元素无效，用户自己的之间可以（`orderPlaced`；D4c 写入，D4d 列表）。
  13. 7.5 的我的 logo `tint: { auto: true }` 没有一处代码读。照旧：放上去时按身后明暗定一次，写进 `tint.color`，没加 `auto`。
  14. 「没有元素在画板外」不成立，没修，记进行为变化。没改过的元素里只有这些会出去：blur-story 的 EXIF 行在裁成 4:5、比例 1:1 或 4:5 时 0.055 R；留白拖到一半时 palette-45 的机型 0.020 R、border-stack 的镜头 0.018 R、margin-logo 的 EXIF 0.017 R、mag-cover 的 EXIF 0.008 R、dual-stack 的字标和 corner-vert 的 logo 0.006 R、blur-card 的 EXIF 0.002 R、margin-tb 的 logo 0.001 R（原型里 21,126 格有 92 格）。改过大小、转过角度、只沿一轴拖过的会多一些，最多 0.29 R（camera-screen 叠放）。blur-story 今天重排后一样（模板定死 9:16）；留白减半是用户自己拖小的，今天不动图层，半截字被切（review 的 N31）。
  15. 「重排后元素在模板要它们在的位置」：14,928 个比较里 36 个不同，全是另一台相机：重新套一次时 `"auto"` 按新形状挑别的相机，留着的是定下来的那台。接受，同第 7 条。
  16. 8.13 没说清除边框时用户自己的节点怎么办。按问题 1 的答案 1a 留下；清除后留白归 0，它们压在照片边上（原型 576 格里 4 个 logo、6 个文字整个落到画板外，其余最多压进 0.150 R），落到画板外的看不见，不算改动（D4c）。
  17. D4 说 `dropEditedSources` 变成写 `bind`。v1 那一侧照旧丢 `tokenSource`；写进文档时，元素的覆盖给了 `text` 就清掉 `bind`，自己的节点改字把 `bind` 置 null（D4a 在 `boardLayers.wordsOf`，R6 起在 `fieldCommands.setWords`）。
  18. 文字样式记忆照旧相对输出（12-03 定的）。`TextPanel.styleSource` 原来按 `isFrameLayer` 排除边框文字，D4d 改成「照片上的文字」，在哪个工具里改的样式都算。
  19. D4 原文要删 `placeLayers` 的 S2 换算和 `mergeOwnLayers`。`mergeOwnLayers` D3b 起就不在了（`layerEdits.orderLayers`）；`placeLayers` 那时只剩 `placeOnPhoto` 加 `presetId`，D4c 连 `generatePresetLayers`、`placeLayers` 和 `state/placeOnPhoto.js`、`state/presetLayers.js` 一起删了。
  20. 第 11 节 D4 原来（D2 留下的）说清掉实例先 `patchBoard(size.target)` 再 `removeNode`。另有两件：用不着的组件快照让「已编辑」不灭（`withUsedComponents` 收掉）；`bind.resolved` 不同也算不同，只在一步里写（D4a）。
  21. 3.9、4.7 说位置覆盖两轴一起写。内置元素的竖直钉边都是「离中线多远」，两轴一起写的话改个大小就钉死在那时的画板高度上，下次裁剪掉到照片上（原型 588 格里 117 格）。改成覆盖的 `place` 可以只有一轴，只写变了的那一轴；改大小、转角度只更新钉在边上的那一轴，钉在中线的不写（D4a，3.9）。
  22. 3.3 只说模板里的空行折叠（解析器做，7.3），没分出用户删空的字。用户把一行删光再打字，字一空元素就没了，接着打的字写进别的行。改成用户给的空字仍是一个元素，占着位置和键；模板或绑定自己没有字的照旧没有（D4a）。
  23. 设计没说用户自己的相机 logo 跟不跟偏好走。做成布局给出此刻是哪张图、多高（`layout.logos`），不进文档，和原来的 `swapLogo` 逐数相等（D4a，7.5）。
- 计划之外、做的时候定的：
  - D4-env：字宽只在字体真加载了以后才忘（#513 又收窄成只忘后备字体里量的）；试套的模板跟着那次访问走；后门比计划多（8.14）；`142` 按 `presetKey` 配对图层，浅色照片上不比图内叠加，读回按源的尺寸数，拉留白一步最多重读一次；logo 进 `stickerImageCache`、保存等排版挪到 D4c；`settle` 用 `Promise.race`；编辑的文档只在编辑器开着、画板上不止照片时才排（`useLayoutEnv` 的 `own = open && …`），关着时文档不动、不排。`142` 第一次真跑就和今天的边框没有差别（已知差别的表是空的）。
  - D4c：`useLayoutEnv` 等 logo：重读的 logo 表等它的图到了才用，从读的那一刻起最多 10 秒，`settle` 和 `prepare` 都等它。命令之前 `prepare` 读调过 LUT 的照片，以及照片像素上的文字身后那一块画板（`sampleBase.readPicture`），所以颜色第一帧就对（整套 e2e 抓到 `132` 两条第一帧的颜色不对，这样修的）。套用、清除重新适配视图，撤销、重做跨过换模板时也去掉选择里的元素；整份编辑只排一次（审阅发现原来排两次）；「覆盖」等的时候显示「保存中」；换渲染件带过去时相机留白不换。产品负责人在审阅时定了两件（13.3 末尾）：边框面板加的文字和 logo 落在真正的留白里，用户挑的颜色换底色时留着。排版的次数由 `doc/transitionCost.test.js` 的「a gesture on a frame」按次数守着（bar-full 的 4 个元素、20 段自己的文字、5 段照片文字）：拖照片上的字不排版，拉留白、拖元素、裁剪、转向、换模板各排一次，拖自己的最多一次，调 LUT 不排；量字不超过表里的上限。每次排版都对整个画板算一次 `layoutKey`（`stableHash`），所以同一个文件里「makes no text of anything」只管照片上的图层；这份费用没量毫秒。
  - D4d：哪个工具都不按角色锁，选择在工具之间留着，边框工具里也能点照片上的图层（产品负责人 12-04 定）；模板的一行带着它读自哪个模板（`TEMPLATES` 符号），取代原来的 `presetId` 检查；`logoPlacement.layerBoxes` 还给附着节点用（`swapLogo`、`changeLayers` D4c 起只在测试辅助里），`effectiveCanvasPad` 在 `imageMath.js` 之外没有产品调用方了；存模板的钉边和画出来的逐位相同。
  - D4e：落到画板的条件是画出来的和按打的字（不带大小写）的四边形都碰到画板；整个越过画板边的仍是照片的（产品负责人 12-04 定，审阅时发现分支上会归画板）；同一次拖动按松手的位置定；`fromPhoto` 记 id 到深度；拖出照片的文字 `autoColor: false`，挑过颜色的标记 `PICKED` 跟着副本走（补上 D4d 留下的缺口：挑过颜色的自己的画板文字的副本，换底色时会被重新配色）；去过画板的节点按画出来的样子、1e-9 和 `head` 比；`TextCanvas` 没改，由单测和 `141` 守着。
- 测试：
  - 单测：新 `doc/frameCommands.test.js`、`doc/boardLayers.test.js`、`doc/boardTransition.test.js`、`doc/frameResources.test.js`、`doc/measure.test.js`、`doc/frameColors.test.js`、`doc/textIntoMargin.test.js`（52 条换父节点的规则）、`render/sampleBase.test.js`、`render/handwritingMatte.test.js`、`state/layoutEnv.test.js`、`state/useLayoutEnv.test.jsx`、`state/useFrameResources.test.jsx`、`fontFaces.test.js`。加了用例的：`state/useEditorSave.test.js`（保存的门）、`editorTestApi.test.js`（`rolesIn` 补的三个字段、`asWritten`、`artboardLayersOf`）。随机编辑（`doc/editHistory.sequences.test.js`，参照模型在 `doc/testing/editOperations.js`）在套件里照旧 20 段 × 200 步；D4c、D4e 各在套件外跑过 200,000 步。变异：D4a 约 310 处，除 4 处改了布局读不到的地方，都有单测红；D4c 47 处全红；D4e 50 处 49 处红，剩下那处去掉的是「没有留白」那一行，画板边的规则已经包含它。
  - 新 e2e：`139-frame-reference`（6 条：保存的 PNG 里 overlay-exif 的蒙层只盖照片、四边留白纯白、用户的文字框颜色不变；overlay-exif、overlay-corners 的字在模板说的位置，横竖各一张，位置和字高差不到 0.1 em；没有参考图，按模板、照片尺寸和内置字体的轮廓算）、`142-layout-env`（40 条：每个内置模板、四个照片派生的在浅色照片上再来一遍、一个用户模板，像边框工具那样套，和文档的排版比，位置差不到 2 px、尺寸 1%、颜色、logo 的墨迹、画布；量字有上限，晚到 2 秒的 logo 不成一步，像素在 worker 里每次改动读一次）、`140-frame-relayout`（13 条：重排时覆盖和自己的节点留着，换模板和清除，删空再打字，图内叠加加留白，改 LUT、裁剪后立刻保存，钉右边的编辑框，两种重置，logo 晚到、超时、失败时保存的门，面板加的东西落在留白带里，挑过的颜色换底色时留着）、`141-text-into-margin`（11 条）。`28` 加 6 条像素检查（#493）。加用例的：`56`（Default 以后再选回来只有一个相机 logo；从面板放的自己的相机 logo 跟着选择）、`137`（换了作者名算新东西）、`100`（camera-screen 裁到约 3:1 再换相机，签名在画板上、不压照片，留白不变）、`54`（D4d 5 条）。
  - 因意图变化改的 spec：D4b `135` 的重置（原来断言重置删深度）。D4c `100:340–352`（id 固定成 `frame/<键>`，改等位置）、`130:555`、`130:564`、`130:579`、`138:580`、`138:596`（边框照片转向、镜像保住裁剪和角度，边框按模板重排）、`131:328`（画板上的贴纸不再被遮挡，改用照片的贴纸）、`132:596`（自己的 logo 换模板时不再被换掉，`marks` 多一个）、`134:130`、`134:176–178`（没有 `legacyFrame`，换成实例）。D4d `54:101`、`54:103`、`54:104`（提示的新文案、没有 `data-locked`），`131:328` 再改一次（边框工具不再让指针穿过照片上的图层）。D4e `140` 三处步数等 350 ms 的计时先落地。#513 `142` 加了一条检查，期望不变。
  - PR 里跑的：D4-ref `npm run check`（Python 712、Electron 端 1037、渲染端 3304）、`139` 6 通过；D4a Python 712、Electron 端 1040、渲染端 3868，e2e 15 个 spec 164 通过；#493 渲染端 3868，`28` 17 通过；D4b 渲染端 3370、Electron 端 1037、Python 712，e2e `135 136 19 21 24` 48 通过；D4-env 渲染端 4089、Electron 端 1040，`142` 40 通过，打开编辑器的 47 个 spec 加 `28` 504 通过 1 跳过（`07-depth` 本地的 `compute-depth` 早于 #458，重编以后 6/6）；D4c 渲染端 4138、Electron 端 1039、Python 712，整套 e2e 1059 条（1026 通过、27 跳过、4 失败、2 没跑，失败的都改了），之后 `100 132 140` 54 通过、另 19 个边框和编辑器的 spec 262 通过，`npm run e2e:web` 78 通过；D4d 渲染端 4202、Electron 端 1039、Python 712，e2e 25 个 spec 342 通过，web `04 06` 27 通过；D4e 渲染端 4261、Electron 端 1039（`npm run check` 只因本机 Python 3.14 下 #497 的一条单测失败，#509 已修），e2e 17 个 spec 加一份 1024×684 窗口的 `141` 285 条 281 通过，失败的 4 条是 `141` 自己的错，改后 22 通过，web `04 06` 27 通过；#513 Python 721、Electron 端 1039、渲染端 4217，e2e 249 通过。
- 行为（D4 计划 9.1 定了的，9.2 跟着来的，各 PR 的说明里逐条列了）：
  - 裁剪「完成」、转向、镜像、改留白、换比例、换机模、换相机、换作者名后，边框按模板重排；带相机的留白按相机的单位变。套了边框的照片转向、镜像保住裁剪和角度。
  - 裁剪、转向、留白、比例、换相机：改过的字、颜色、拖过的位置和自己加的内容都留着。换模板（包括把同一个再套一次）：自己的留着，覆盖和删掉的元素跟旧模板走，一次撤销都回来。清除、边框面板的「重置」留下自己加的边框文字和 logo。
  - 下一张照片不沿用上一张模板的默认值。文字面板的「重置」不清边框和深度。
  - 元素和自己的内容不再被深度遮挡，没有「深度位置」滑杆。模板的 scrim 在用户的照片文字之下。半压在照片边上的照片文字照常画在留白上；整个拖进留白的归画板，一次撤销回去，这次打开期间拖回照片又归照片；整个越过画板边的仍归照片。
  - 拖留白、裁剪会带着钉边的元素和自己的节点走。底色浅、深、浅之后颜色回到模板色。字体、EXIF 详情、品牌 logo、作者变了，布局和颜色跟着变，不成一步，撤销不还原 logo 的选择。图内叠加的白、黑字跟着裁剪、LUT、底色变，落在留白上时按底色。自动配色的字中心越过照片边时颜色当场变，横条里的字不受影响。
  - 用户挑的颜色换底色时留着；边框面板加的东西落在真正的留白里（1:1 比例的 3:2 照片落在下面那一条，按那一条的大小、没有阴影）。
  - 只沿一轴拖只改那一轴；改字从钉的边长出去。模板的一行删空以后那一行还在。元素之间不能换次序；Delete 删的元素进 `hidden`。粘贴模板的一行成为自己的文字，绑定保留，贴到别的照片上显示那张的值。
  - 文字工具里也能点边框的字，边框工具里也能点照片上的图层，选择在两个工具之间留着；文字工具里那一行提示改成「留白里有 n 项，在边框工具里」。「存为模板」按画出来的颜色存，带上拖进留白的照片文字。
  - 保存等 logo、字体、EXIF、取样到齐，最多 10 秒；超时提示、不写。「覆盖」按画出来的东西判断，换 logo、换作者名会让它亮。预览和文件的留白用同一个数。
  - 有些元素会出画板（第 14 条）。
- 没测、没做：
  - 本机：整套 e2e 只在 D4c 的最后两个提交之前跑过一次，D4d、D4e 本机只跑了列出的 spec 和 web 的 `04 06`。CI 上每个 D4 PR 合并前都跑了整套 e2e，macOS 四片、Windows 三片（`electron-e2e`、`windows-e2e` 都绿）；Windows 上没有人手工走过；开发版的 app 只经 `e2e:web` 的 StrictMode 跑过。
  - 带相机的边框转向、贴纸检查器里那一半「没有深度滑杆」只有单测；文字拖到画板以后保存文件的像素没有测。
  - F13 的面板部分（`TextPanel` 吃解析后的图层）没做，留给 U2；模板元素的「恢复这一项」「分离」没做（U2、U3），删掉的元素面板里列不出来，只能撤销或重套。
  - 随机编辑里有一类老失败没修：绑定 `{camera_model}` 的字用另一台相机的字写到照片上，读出来和 `legacyFromDoc` 的不一样（200,000 步里 main 5 处，D4e 4 处，大概从界面走不到；R6 去掉了两种读法中的 v1 那一种，这种不一样也就没有了）。详情和别的遗留在 review 文档。
- 后面的 PR 要知道的，当时写在 R2、R4、U1、U2、U3 的「做之前要知道」里（U3 的做完时并进了它那一节）。

### R2 渲染计划走图层树（F11、F13 的保存部分、F17、F18、F20、F31、N9、N18）
已做完（2026-12-05），#547：12 个提交 C0 到 C11（C8 是两个提交），加 N23；审阅以后又三个提交：修复（fd803560、2bb5e5f1）和它们的文档。计划、六份代码地图、C0 的 e2e 基线和语料前后对照的记录在 `.claude/edit-doc-state/plans.local/r2/`（不提交，基线跟机器走，第 12 节）。产品负责人 12-05 的四个回答和照推荐做的 11 条在 13.3 末尾。做法写在 4.5、4.7、5.7、6.1、6.3、6.5、7.3、3.13 末尾和 9.5。
- 依赖：D4（也用到 PR2、PR3）。
- 做之前要知道、要定的（R1、D1 留下的；动手前写的，怎么落地的见下面「落地与设计不同处」）：
  - 4.7 第 6 步的「各边留白先各自取整再加照片」不在 `resolveArtboard` 里，它只算到 `pxPerR`；导出的 `contentRect` 还带半像素的浮点误差（N9，预览那边 R1 已去掉）。
  - 没有留白却有底色要不要画（迁移照留，今天不画）。
  - 照片上的模板 logo：编辑器里没有阴影，缩略图和 `apply_frame` 有，要选一边。
  - `composeArtboard` 不画 scrim，调用方各画各的，走计划后归到节点画法里。
  - `buildFrameLayers` 和 `resolveBuiltin` 是两份，收成一份；侧边竖条的 `edgeInsetY` 见 D1 第 6 条。
  - 模板缩略图还不画照片上的字；水印档案和模板每次读回来都是新对象，重进边框工具会重做缩略图（N23）。
  - 图层（D3 留下的）：`saveImage` 的 `mapLayer` 换成 `projectAttached`。它给出的还是文档节点，画法认的 `type`（`sticker`、`overlay`）、`stickerPath`、`zPosition` 要还回去；`drawLayers` 要认 `wash` 的 `rotation`（照片不能做图层旋转之前恒为 0，13.3 第 24 项）。这是 F13 的保存部分。
  - 另存为、覆盖、保存参数（#473、#475 留下的）：`render/saveArgs.js`（`savedEdit`、`saveArgs`）、`state/savedOutput.js`（改没改，走计划后按文档比）、`saveImage` 的 `isAsLoaded` 和 `restoreOriginal`、sharp 一路的 `keepSource`、读像素的 `pixelPath`、`electron/ipc/overwrite.js` 自己的 `{ transform }` 和 `{ bytes }` 两条路，走计划时一起接上；覆盖的几何也用计划的整数。
  - 保存（D4 留下的）：编辑器保存还走 `saveImage`，图层是 `doc/transition.js` 读出来的 v1 图层，留白是排版的（`savedEdit` 收 `layout`，给 `layoutPad` 和整个在画板外的 `offBoard`）。D4c 起「改没改」比的是停稳后画出来的东西（`outputOf` 收保存的参数，9.7），换成按文档比时，换 logo、换作者名要仍算新东西（排版的环境不在文档里）。保存的门（`useEditorSave`，等 `useLayoutEnv.settle`，最多 10 秒，失败的算到齐）要留着。
  - MCP（#493 留下的）：e2e `28` 现在比保存文件的像素：`edit_asset` 的裁剪（差不到 1 级）、留白纯白、说明文字的位置和大小（位置是整张照片裁剪之前的比例）、`canvas.scrim` 只盖它那一块；`apply_frame` 的 bar-id 在黑底 1:1 上的机型字（#f4f4f4，最亮的像素要 ≥ 225，好和第二行的 #b8b8b8 分开；竖图的画布比排版单位宽，按画布宽算字号会红）。R2 若改了 `apply_frame` 的配色，这条要跟着改（R2 改了，这条照旧过：黑底上机型字两边都是 `#f4f4f4`，注释改成按文档排版）。
  - 两份边框画法：`frameRender.buildFrameLayers` 还给边框工具的模板缩略图和 `doc/testing/todaysFrame.js` 用，`resolveBuiltin` 给文档；`142` 逐模板比着这两份，收成一份时 `142` 和 `todaysFrame.js` 一起改。
  - `renderFrame`、`renderUserTemplate` 的 `sample` 参数（取样用的图，缺省等于 `photo`）D4 也没加（编辑器的配色走 `withColors`），需要时再加。
  - 图层面板（U1 留下的）：按文档判「改没改」时不算名字和 `locked`（今天 `savedOutput` 不比 `sourceLabel`，锁定不进 v1 图层）；覆盖里 `visible: false` 的元素不画；隐藏的实例连相机一起不画（`layout.camera` 只取显示的实例，`cameraOf` 读它），导出尺寸的相机限制也只在相机画出来时算；编辑器用的相机原来照旧是存下来的那台，#583 起实例隐藏时是 null（视图按没有机身贴合，撤销、重做隐藏时重新适配；R6 起只从排版取，`cameraOf(layout)`）。`validateDoc` 的 `driver-order`（主图在 `artboard.children[0]`）是为旧保存路径加的，原想随旧路径一起删；R2 没删（U1 定了照片固定在画板最底，注释改成引 U1），U3 定了留着：照片永远在画板最底，面板的 `dropOf` 给不出它下面的位置。盖在照片上的模板元素永远在附着节点下面、相机永远最底（3.9），这里再看要不要跟着实例的次序走。
- 提交（审阅次序）：
  - C0（e23323e7）冻结旧保存（`render/testing/legacySave.js`：`saveEditedImage`、`savedEdit`、`saveArgs` 和 `handleEdit` 给它的参数）、语料（`render/testing/saveCorpus.js`）、对照测试（`render/saveDocument.parity.test.js`）、`recordingContext` 补齐、e2e 后门 `loadDocument`、`e2e/helpers/pixels.js`、159 的参照用例、缩略图的两个打点、`scripts/bench-editor/deep.js` 的 `FORMAT` 开关。
  - C1（e0d1e82a）计划（`planDocument`，当时用 R2 之前的整数）、`drawables`、执行器的接口、`exportScaleOf`、`adjustmentProblem`。C2（cf83fdaa）`canvas2d` 执行器、sharp 适配器、`encodeOutput`、`saveDocument`。两步都没有调用方。
  - C3（8e95ad17）编辑器的另存为、覆盖、⌘S、网页的保存、后门的 `saveAs` 换到 `saveDocument`（看不见，检查点）。
  - C4（8a464aba）计划的整数（`latticeOf` 的七步，4.7），主进程收 `lattice`，WebP 的方向，画板行的标签等于文件。C5（deb0b79d）`quality` 打通，`save-image` 4 个参数，桌面的 WebP 只编一次。C6（711c25f4）画板外的节点不画，超过画布上限的另存为缩小、覆盖拒绝，后门 `failNextDecode`、`setCanvasAreaLimit`。
  - C7（4fb5d99e）`edit_asset` 走文档，主进程的 `editSourceFor`，三个 Agent 工具的 RAW，`metadataPath`，`edit_asset` 的 `quality`，后门 `loadRecipe`。C8（6fc3d229、4cf6c874）照片上的 logo 阴影，`photoBgPatch`；`frameEnv`、`frameDocument`、`frameOptionsToCommands`，`apply_frame` 走文档，`apply_frame` 的 `quality`。C9（2ef72ef3）模板缩略图走计划，N23，后门 `getFrameThumbsMade`。
  - C10（0d503f67）删旧画法（`render/saveImage.js`、`saveArgs()` 和 `canvasScrim`、`frameRender` 和 `frameUserTemplates` 的画法、`latticeOf` 的旧规则、`src/frame-lab.js`），N18，`wash` 的 `rotation`，`site/scripts/film/frames.cjs` 改调新画法。C11 文档。
  - 审阅后（fd803560）：24 条里 23 条照改、第 9 条驳回一半（review 的「R2 的记录」）。照片自己超过画布上限时一次画进去；附着在照片上的节点整个在画板外（拖出去或裁掉）也不画，没排版时用页面的量字；超过 24 MP 的 WebP 照旧在页里编；RAW 的另存为 EXIF 取 RAW 的（`save-image` 的 `exifPath`）；拉直的另存为留 EXIF、XMP；`edit_asset`、`apply_frame` 的 `smaller`、`transcode`、读照片之前的检查、登记不进就删文件；RAW 渲染件缓存留十分钟内用过的，RAW 不在盘上用 HD 预览。2bb5e5f1：判画板外的结果按排版也记着，字体、logo 来了重新排版时跟着重判（fd803560 只按文档和量字记，量字的函数一直是同一个）。这一段的文档是它们后面的那个提交。
  - 复核后（117cfbb3）：照片取色、模糊的底，那张加了边的拷贝也守画布上限（缩小存时模糊值 0、1 的留白原来发黑；`drawBlurredCover` 收 `CANVAS_LIMIT`，由 `canvas2d` 经 `composeArtboard`、`drawCanvasBackground` 传下去）；`canvas2d` 一次画的变换在单测里按整份语料对着 `renderContent` 的管线钉住（缩放 1 和 0.37），再按像素比一遍；没排版时字体后到也重判画板外（`layoutEnv` 记字体到了几次，`boardTransition.offBoardOf` 按它记）。159 第 13 条的长条换成红色渐变，加了白留白和模糊值 0 的底两段。之后合进 main（c392457f），spec 从 158 改号 159（main 的 #545 占了 158）。
- C0 到 C3 看不见，三层证明：对照测试里冻结的旧保存和 `saveDocument` 对整份语料的画布调用、主进程调用逐条相同（KNOWN 为空；每份先断言照片、相机、贴纸、logo 和每行字都画了，两边都没画不算相同）；本机同一个语料 spec 在 C0 和 C3 的 `dist/` 上各存一遍（302 个文件：282 个另存为、4 个覆盖、16 个 MCP 输出），路一样、尺寸一样，最大差 0（三次里有一次一张带字的差 1 级，是字的栅格跟着会话走，C0 也这样，见 review 的「R2 的记录」）；C0 记的 e2e 基线和 C3 逐条相同（默认窗口 464、1024 × 684 211、网页 14）。Windows 没补上（`ssh afterframe-win` 连不上）。
- C4 起每个看得见的变化一个提交，各有 KNOWN 的行（对照测试里的谓词，每行一个提交、一份见证文档，见证上没对上差别的行算红）：K-lattice、K1（拉直，1.5 px 以内）、K2（半像素的边）、K3（留白里的整数原点）、K4（相机，2 px 以内）、K4-blur（虚化底上的相机，C10 时看到）、K-ratio（C4）；K-quality、K-webp（C5）；K8（画板外的节点，C6）；K5、K6、K7（`edit_asset`，C7）。C8 没有 KNOWN 行（照片上的 logo 阴影改的是文档，两边一样画；冻结那一边的 16 个哈希跟着改了）。语料前后对照：C4 起 84 个文件不同，都归在 KNOWN 行里，282 个另存为都是计划的尺寸，路都没变；C6 没多一个；C7 多一个（`edit_asset` 的拉直，K1）。
- 落地与设计不同处：
  1. `editSourceFor` 不在渲染端的新 `editSource.js`，在主进程的 `electron/rawEditSource.js`（`createRawEditSource` 给 `{ rawEditSource, editSourceFor }`），IPC 的 `workspace:raw-edit-source` 和 MCP 共用；编辑器选源的那几个 hook 没动。
  2. 降采样的源：只改几何的照旧 sharp 全尺寸；画布路径按问题 4，有画布上限（面积，另有单边 65535，C6 的探针），见 4.5。照片自己的像素就超过上限时（66000 px 长的全景），先按原尺寸裁、或整张转的那张中间画布什么都不画：这时执行器跳过中间画布，带变换一次 `drawImage` 画进目标大小的画布（`canvas2d.js` 的 `contentOf`，审阅后补的；Electron 43.2.0 的探针：太大的图一次画进放得下的画布是对的），文件照样全分辨率或按上限缩小。
  3. sharp 的条件照今天的 `canvasActive`，加「导出解析成原生、没有相机、没缩小、有采样网格」；「v1 数组为空」换成「计划里除照片外没有画出来的节点」（6.5）。
  4. 主进程不只校验：带 `lattice` 时按文件自己算，不一致用自己的并记日志（6.5）。
  5. N9 的两件（有留白时照片在浮点位置、裁到右下边的半像素越界）都在 C4 修了；挪回照片里只管取整造成的越界，Agent 故意出界的框不挪（C4 另外把没有 `overflow` 的出界框挪回照片里，同预览；深度遮罩没跟着挪，裁剪工具做不出这样的框，没测）。
  6. 4.7 第 6 步不是「各边留白先各自取整再加照片」（那样方图不方，e2e 28 的 1:1 会红），是七步（4.7）。
  7. 6.3 的机模照今天：照片上的字在相机图之上、不裁，叠放显示屏里是 plain（问题 9，留给 R4 问）。
  8. `driver-order` 没删（问题 10），注释改成引 U1 的决定；U3 定了留着。`canvas2d` 遇到排在照片之前的节点抛错（`driver-order` 让它碰不到）。
  9. 142 没改：它比的两边都是 `resolveBuiltin`；真在比两份的是 `doc/testing/todaysFrame.js`，改从冻结的 `doc/testing/frozenFrameRender.js` 引。
  10. `buildFrameLayers` 还有 `apply_frame`、`frame-lab` 和官网的 `site/scripts/film/frames.cjs` 在用：`apply_frame` C8 走文档；`frame-lab` 删了，`frame-lab.html` 只留一个空的宿主页，引仓库自带的字体（`src/fonts.js`、`src/index.css`），不再引 Google Fonts；`frames.cjs` 改调新画法，画之前断言 Outfit 有一个 face 已载（只看 `document.fonts.check` 不够，没声明这个字体时它也说有）。
  11. `processAndSave` 早就收 quality，是调用方写死 92；`workspace:save-image` 从 3 个参数改成 4 个（`{ quality }`）。
  12. `outputOf` 不改成按计划比：它比的是画出来的东西，已经满足；只删了恒为 null 的 `scrim`（C10）。
  13. 拼图没动（`handleCollage` 本来就是无损 PNG 交主进程编一次）；`renderPhotoRegion` 没并进 `layer` 目标（R4）。
  14. `crop_assets` 只换源，几何照旧 `processAndSave`（108 的 `free_angle: 6` 要保持原尺寸）。
  15. `edit_asset` 的图层先后、非整数 `quarter_turns` 在 R2 定了（3.13 末尾），不等 RC1。
  16. `renderContent`、`composeArtboard` 没拆成节点画法：执行器调它们，参数只从计划来；预览、取样还用 `composeArtboard`，拆分归 R4。
  17. 测试单里的 09、27 没跑（09 不渲染；27 要真模型，CI 全跳过）；新 spec 是 159，不是 152（152 到 158 已被别的 PR 占了）。
  18. 63 加了一条画布路径的 WebP（原来的 WebP 用例是原生存档）；107 改存 PNG、加标记点，门槛按 C4 的代码量（M4：平均差 0.347，门槛 1 级；只在 Mac 上量过）。
  19. 4.5 的加载时取景检查不加（4.5）。#517 已补了 `edit_asset` 的位置说明和 `canvas.scrim` 的 schema。
  20. 画板外的节点：画板上的按排版的框；附着在照片上的，排版里没有它们的框，投影到画板上再量（`doc/boardLayers.js` 的 `offBoardIds`、`isAttachedOffBoard`，要量字的 `measure`，大小写两种字形都在画板外才算），整个在画板外也不画（审阅后补的，K8 的见证换成 `layers/off-board-attached`）。判「有没有新东西」的规则用同一份（`boardLayout.offBoardOf`，`useEditDocument` 的 `offBoard`、`partsNow()` 给 `savedEdit`）：整个拖过边、没有留白的文字仍归照片（141），但不再进文件，只剩它时保存走原生、覆盖没有可写的。画板上除了照片什么都没摆时排版环境是空的（那时历史用的 `NO_ENV` 量字为 0；U3 起历史也用页面的量法，85db8d1e），这时量字用页面的 `useLayoutEnv().measure`（`useEditDocument` 的 `measureRef`、`buildSave` 的 `env.measure`），e2e 159 第 11 条在审阅后跑出来的。裁掉的部分也是画板外：图层的位置按整张照片算，裁剪留下的才是画板，159 第 8 条原来那个字在裁掉的左半（x 0.15），审阅后不画了、保存走了原生，改放到留下的右半（x 0.6），它查的最后一列没变。计划没给 `measure` 时（缩略图、`apply_frame`）附着的照旧画。
  21. `saveDocument` 的 env 加了 `blobs`、`capabilities`，没有 `layoutEnv`（调用方给排好的 `layout`）；DocPlan 带 `layout`、`exportScale`、`shrink`、`masks.depth` 的矩阵和裁切（6.1）。
  22. 图层的尺寸照旧的次序乘、不投影，位置投影（6.1）。
  23. WebP 的 `keepSource` 没关 `autoOrient`（sharp 0.35.5 的 `withExifMerge` 改不了标签，`withMetadata` 会转色），自动转以后用 `d4Invert` 撤掉、标签写回 1。
  24. C5 的 M3：页里多了一个约 98 ms 的任务（把 83 到 116 MB 的 PNG 经 IPC 结构化克隆），总时间 15.6 s → 14.1 s；没换成原始 RGBA（170 MB，更长）。审阅后定：超过 24 MP 的 WebP 照旧在页里编（`encodeOutput` 的 `MAIN_ENCODES_MAX_PIXELS`；24 MP 时没有这样的长任务），24 MP 以内交主进程编一次。
  25. `apply_frame` 的字体也在 10 秒里；`frameDocument` 拆成 `framedDocument`（只建文档）和 `frameDocument`（排版加计划），中间要 `settle`；`apply_frame` 的文档里源的 `assetId` 是 null（`exifItem` 不带），不存 recipe 时无害。
  26. 缩略图没有深度遮罩；`settle` 每一轮只排一次（C9，`apply_frame` 结果一样）。
  27. 旧编辑读进来时照片上的模板 logo 也加阴影（7.3），不然旧编辑和新套的模板不一样。
  28. `render/testing/legacySave.test.js`（冻结的 `handleEdit` 参数对活的）C7 删了：活的 `handleEdit` 不再调 `saveEditedImage`；冻结的拷贝照旧由调用哈希守着（R6 去掉了冻结的拷贝，留着调用哈希）。C10 把 `composeArtboard.test.js` 里对着 `saveEditedImage` 比的留白保存挪进对照语料（`marginGroups()`，67 份），K4-blur 就是这样看到的。
- 文件（实际的）：`render/renderPlan.js`（`planDocument`、`latticeOf`、`imageOf`）、`render/drawables.js`、`render/executors/`（`index.js` 的 `selectExecutor`，`canvas2d.js`）、`render/sharpRoute.js`、`render/saveDocument.js`、`render/encodeOutput.js`、`render/canvasLimit.js`、`render/encodeCanvas.js`、`render/canvasHelpers.js`（quality、`inMemory`）、`render/renderContent.js`（`cut`）、`render/sampleBase.js`、`render/drawLayers.js`（`wash` 的 `rotation`）；`doc/layout.js`（`exportScaleOf`、`nativeScale`）、`doc/frameDocument.js`、`doc/thumbnailDoc.js`、`doc/frameCommands.js`（`photoBgPatch`、`ownCanvas`）、`doc/resolveInstance.js`、`doc/legacyFrame.js`；`state/useEditorSave.js`（`buildSave`、`savedEdit`、`smaller` 的提示）、`state/useEditorImage.js`（`failNextDecode`；U4 换成 `state/loadPicture.js`）、`state/frameEnv.js`、`state/frameLoaders.js`、`state/frameThumbnails.js`、`state/useFrameTool.js`、`state/useFrameResources.js`（`useTracked`）、`state/useLayoutEnv.js`、`layers/exportSize.js`；`EditorOverlay.jsx`、`editorTestApi.js`、`src/App.jsx`（两个后门）；`src/agent/editRecipe.js`、`src/agent/applyFrame.js`、`src/agent/frameOptions.js`、`src/agent/renderBridge.js`、`src/api/browser/files.js`；`shared/editDocument.mjs`（`adjustmentProblem`、N18）、`shared/ipcChannels.mjs`；`electron/ipc/saveFile.js`、`electron/ipc/overwrite.js`、`electron/ipc/renditionInfo.js`（`orientationOf`）、`electron/rawEditSource.js`、`electron/exif.js`（`readSourceExif`）、`electron/ipc/assets.js`、`electron/mcp/server.js`、`electron/mcp/tools/index.js`、`assets.js`、`render.js`、`electron/mcp/saveGeometry.js`；`site/scripts/film/frames.cjs`、`frame-lab.html`；文案 `overlay.savedSmaller`、`overlay.savedSmallerMsg`。只给测试的冻结拷贝：`render/testing/legacySave.js`（连同旧的整数规则 `legacyLattice`）、`doc/testing/frozenFrameRender.js`。改了主进程（C4、C5、C7、C8），拉下来后要重启 dev。
- 测试（实际的）：
  - 对照测试 `render/saveDocument.parity.test.js`（R6 换成 `render/saveDocument.calls.test.js`：语料照旧，不再有冻结的旧保存和 KNOWN 表，见第 12 节）：语料 382 份（审阅后多一份附着节点在画板外的 `layers/off-board-attached`，K8 的见证；固定矩阵：内置模板 × 三种照片形状、相机的两种布局、用户模板；EXIF 方向 1、3、6、8 上的转向、镜像、角度、裁剪；比例、留白、奇数宽、长条全景这些边上的情形；照片上和画板上的图层、隐藏的、深度、LUT；各种源和六种覆盖；留白的保存 67 份；11 个 `edit_asset` 配方），冻结那一边的调用记录哈希存在 `testing/saveCorpus.calls.json`，`R2_PARITY_UPDATE=1` 重写，`R2_PARITY_RUNS` 放大随机编辑（CI 上用缺省的份数；超过 518 会跑到种子 519、548，它们在随机编辑本身就红，main 上也一样，和保存无关，见 review 的「R2 的记录」）；KNOWN 表 13 行。
  - 别的单测：`renderPlan.test.js`、`drawables.test.js`、`saveDocument.test.js`（编辑器保存的用例从 `saveImage.test.js` 挪来）、`sharpRoute.test.js`、`encodeOutput.test.js`、`canvasLimit.test.js`、`executors/index.test.js`、`executors/canvas2d.test.js`、`frameEnv.test.js`、`frameDocument.test.js`、`thumbnailDoc.test.js`、`frameThumbnails.test.js`、`src/agent/frameOptions.test.js`（重写，和面板逐条比）、`src/agent/renderBridge.test.js`、`useEditorSave.test.js`（照新的调用逐条改）、`saveArgs.test.jsx`；主进程 `saveFile.test.js`（角度 × 转向 × 贴边、居中和半像素的框、标记点和计划差 ≤ 0.25 px、mismatch 日志、带标签的 WebP、`metadataPath`）、`renditionInfo.test.js`、`ipcChannels.test.js`（处理函数收的参数不多于通道转的）、`overwrite.test.js`、`rawEditSource.test.js`、`electron/mcp/editAssetSource.test.js`、`toolSchemas.test.js`。审阅后补的：`saveDocument.test.js`（照片自己超过上限时一次画进去，没有超过上限的画布；另存为的 `exifPath`）、`encodeOutput.test.js`（24 MP 的门槛）、`boardLayers.test.js`、`renderPlan.test.js`、`sharpRoute.test.js`、`useEditDocument.test.jsx`、`saveArgs.test.jsx`（附着节点在画板外、裁掉的也算，只剩它时走原生，没排版时用页面的量字；`renderPlan.test.js` 另有两行只在近侧有留白的比例，奇数的那个像素给近侧）、`useEditorSave.test.js`、`imageMetadata.test.js`（RAW 的另存为 EXIF 取 RAW 的、XMP 取像素文件的）、`saveFile.test.js`（拉直的另存为留 EXIF、XMP，P3 的照片颜色和不拉直的一样）、`rawEditSource.test.js`（十分钟内用过的渲染件留着、同时给出的都在、RAW 不在盘上用 HD 预览）、`editAssetSource.test.js`、`renderBridge.test.js`（配方和模板读照片之前先查、`smaller`、`transcode`、没进图库的文件删掉）。
  - e2e：新 `159-save-document`（30 条，按文件里的次序）：1、2、4、5、6 是 C0 的参照（透明 PNG 有底色没留白、overlay-exif 蒙层上的白字（也查蒙层在）、相机上的贴纸、一半压出显示屏的字、只改几何的 HEIC），3 是 C8 的照片上的 logo 阴影，7 到 10 是 C4（叠放机模最后一行是照片、奇数宽裁右半、画板行标签等于文件、照片左列不是混出来的），11 到 13 是 C6（照片上的字整个拖出画板，文件只有照片、走原生；超过上限的另存为缩小并提示、覆盖拒绝；照片自己 66000 px 长，缩小存和转 90° 裁到画得下都有照片，13 是审阅后补的），14 到 16 是 C7（`edit_asset` 等于编辑器载入同一份配方存的、留白里的字在照片上的字之上；超过上限说 `smaller`、HEIC 在画布上画说 `transcode`，16 是审阅后补的），17 到 28 是「`apply_frame` 画的就是编辑器画的」12 条（C8），29、30 是 C9（缩略图有照片上的字、按画板比例；重进不重做、换作者重做一次）。改了的：107（PNG、四个标记点 ≤ 0.5 px、尺寸相等、平均差 ≤ 1 级）、63（画布路径的 WebP）、28（`quality`、只给 `free_angle`、RAW 的 `edit_asset` 和 `apply_frame`；比例画布正好方，不再放 2 行）、35（编辑器存 RAW 的另存为 EXIF 是 RAW 的，渲染件的 EXIF 改成别的相机也一样）、108（RAW 的 `crop_assets`）、20（照片上的 logo 有阴影、留白里的没有）、54（`apply_frame` 和编辑器的文件一样）。照旧绿的守卫：06、111、112、114、125、132、137、139、140、141、142、150、151 等。
  - 合并前的门（117cfbb3，1024×684）：`npm run check` 绿（渲染端 195 个文件 4810 条，Electron 端 1132 条 1 跳过，Python 762 条 1 跳过）；整套 Mac e2e 1143 通过、12 失败、18 跳过（30.5 分钟）。`17` 的 2 条、`23` 的 8 条、`60` 的 1 条是 CI 本来就跳过的，默认窗口重跑都过；`90` 的 1 条在 C0 的构建上一样挂（这台 Mac 的窗口焦点）。C0 就有的用例，结果和 C0 逐条一样。默认窗口 `159`、`150` 55 条过；网页版 80 条过，和 C0 逐条一样；语料 302 个文件路由全同，106 个有差别，都归到 KNOWN 的行（照片上的 logo 阴影 16 个，`apply_frame` 5 个）；按 17.7 用脚本手走 7 项都过。Windows 没跑。
- 行为（都写进 PR 说明）：带留白时照片放在整数位置；比例画布正好（补的一边差 1 到 3 px，长条全景 9:16 约 10 px）；相机模板尺寸差 ≤ 2 px；画板行标签等于文件；拉直最多挪约 1 px；边缘裁剪不再少一列；带方向标签的 WebP 走原生时按编辑器看到的方向切；画板外的节点不画；超过画布上限的另存为缩小并提示、覆盖拒绝；桌面的 WebP 只编一次；照片上的模板 logo 有淡阴影；模板缩略图画整个编辑，重进边框工具不重做；`edit_asset`、`apply_frame` 有 `quality`，RAW 可用，登记失败报错；`edit_asset` 留白里的图层在上、非整数 `quarter_turns` 报错、越界裁剪保持尺寸；`apply_frame` 按编辑器配色，换取色、虚化底时照面板加留白、圆角、阴影，资源 10 秒没齐报错、不写文件；`frame-lab` 开发页没了。审阅后补的：照片上的字整个拖出画板也不画；照片自己的像素超过画布上限也画得进文件；超过 24 MP 的 WebP 在页里编；RAW 的另存为（编辑器和 Agent）EXIF 取 RAW 的、XMP 取画的那张图的；拉直的另存为保留 EXIF、XMP，颜色按原图的色彩配置转 sRGB（以前都丢、P3 的数值当 sRGB）；`edit_asset`、`apply_frame` 超过上限说 `smaller`（`edit_asset` 也给尺寸），HEIC、PSD、TIFF 在画布上画时 `source` 是 `transcode`，登记失败删掉写出来的文件，模板、选项、`quarter_turns`、图层类型在渲染 RAW 之前查；RAW 不在盘上用 HD 预览；RAW 的渲染缓存 10 分钟内用过的都留着。

### R3 拆图变成画板切片（`feat/r3-slices`，已做完；F16 收尾、F12 的拆图缩略图、N5、N11、N13、N17，F17、F18、N9 的拆图部分）
- 依赖：R2。
- 产品负责人 2026-12-06 对计划说「按建议写进去」（D1 到 D7，D5 答「按原尺寸」），12-07 答了另三问，都是推荐项（D8 到 D10）；十件见 13.3 末尾。D5 有一处例外待他确认（解码失败的超大照片，读数不是文件的整数，下面第 7 条）。
- 落地：一个 PR，C0 到 C5 六个提交，加审阅后的两个修复提交和它们的文档；代码 90 个文件（不算文档，C0 到 C4 是 88 个），主进程改了，拉下来要重启 dev。
  - C0（6e6d174f）参照和帮手，用户看不见：新 spec `164-split-artboard` 的第一条（裸照片切出的片拼起来就是另存为那一块，逐字节，读文件不读导出的描述）；`e2e/helpers/slices.js`；后门 `getSplitState()` 加 `board`、`windows`，新 `lastSplitExport()`。计划写的 163 在 #555 合并时被 `163-video-share-hover` 占了，所以是 164。
  - C1（1dd06cf3）文档的纯函数，还没有调用者：`doc/slices.js`（`initialSlices`、`resolveSlices`、`sliceWindows`、`keepSlices`、四个命令）；`shared/splitGeometry.mjs` 加 `windowsOf`、`windowsTile`；`checkSlices` 查新形状，新代码 `slices-count`；`SLICE_ASPECT_KEYS` 挪进 `shared/editDocument.mjs`；历史的 `applyDoc`；`isWholeCrop` 从 `doc/legacy.js` 挪到 `doc/slices.js`。
  - C2（5f20e7af）引擎，还没有调用者：计划的导出目标加 `native`，删 `LATER.slice`；`sharpArgsOf` 收 `method`；`encodeOutput`、`encodeCanvas` 收 `rect`；`saveDocument` 的 `target.slices`（`saveSlices`）；主进程 `processAndSavePanels` 带 `count` 时走新的 `cutSlices`，元数据读一次（`readSourceParts`，`host.js` 加这个键）。
  - C3（07bc65a7）切换：拆图写文档的切片，舞台是渲染计划画的整张画板（`useSplitPicture`、`SplitPicture.jsx`），缩略图从它切，导出经 `saveDocument`；头部、面板读文件的整数；`push` 接上 0.5% 规则；删 v1 的 `split` 槽、`docFromLegacy` 的旧切片、`validateDoc` 的 `transition`、主进程旧的只按区域切的分支、「重置为全高」链接；改写 33、128、129、136；164 加两条路切同一批窗口、奇数宽的片、长边 2048 时照样原尺寸（裸照片）、留白改 0.27% 和过 0.5%、拖出画板边、画布上限、缩略图、解码失败、RAW 加 LUT 换渲染件。
  - C4（c2c63ad9）解锁和锁定：`editorTools.locksLayers`、`editsLayers` 一个闸；进拆图先 `flushLayerCommit`；行能选、眼睛和锁按不动；拖文件进来不接；删拦截（`split.layersBlocked`、`splitBlockedBy`、`split-blocked`）；`getState().layersLocked`。164 加锁、带模板和文字的 Enter 导出、拖进来、模板加长边 2048、LUT 和文字贴纸蒙层深度、⌘S 和 ⇧⌘S、解码失败加文字、等 logo、主线程不读回；33 的 Enter 用例改成带文字导出、HEIC 带一行字；网页 03 查下载的片里有字。
  - C5 文档：本文的状态段、3.3、3.10、3.13、6.1、6.5、8.1、8.2、8.9、8.11、8.13、8.14、第 11 节、13.3；review 的 F12、F16、F17、F18、N5、N9、N11、N13、N17 和几处结论；性能评估的 B6；`docs/split-carousel-plan.md`、`docs/lut-plan.md` 过时的说法；`docs/developer-setup.md` 的后门表。
  - 审阅后的修复（f7ec4a35、c40ff3ff）：16 位照片的颜色（`buildRegionPipeline` 的 `pipelineColourspace("srgb")`，`cutSlices` 在 `raw()` 前 `withMetadata`，6.5）；按住区域时撤销、重做照算，没松手被打断的拖动成一步（`useSplitTool` 的 `stillOwn`、`commitCutOff`，8.13）；换来另一种形状的渲染件时拖过的区域照读到的样子写回（`slicesAsRead`，3.3）；舞台图画好之前的占位（8.9）；区域框、裁剪框和共用的手柄加深色细线（`resizeHandles.jsx`）；导出等完 `ready` 用那时渲染的 `buildSave`。164 加占位和手柄、16 位两条，RAW 那条加查画板换了尺寸、片带 RAW 的 EXIF；129 拉直那条加查默认框居中，底栏的重置按名字点；单测在 `useSplitTool.test.js`、`editHistory.slices.test.js`、`slices.test.js`、`editorView.test.js`、`useSplitExport.test.js`、`saveFile.test.js`。
- 和这一条原来写的不同的地方：
  1. 舞台是一张渲染计划画的图（导出目标加 `native`、缩到舞台框的设备像素），不是 DOM 的图层；锁是构造出来的：舞台上没有图层的 DOM，不用给画布加闸。R4 有了 `view` 目标以后换 `state/useSplitPicture.js` 里这一个调用就行（R4 条目）。
  2. 比例里没有「自由」：五个预设加自定义（D6）。「有模板实例或留白时默认整张画板」照 D8 读成「取框的范围是整张画板」，框照比例取最大居中的，边框可能切掉一点（3.3）。
  3. 0.5% 规则在改画板的那一步做（`push` 里的 `keepSlices`），比的是拖过的区域自己的形状对 p×k，读的时候修成正好 p×k；原来写的没说什么时候做，R3 之前是打开拆图时做，留下 D2e 的「已编辑」毛病。原来「做之前要知道的」那一条就此不存在，删了。
  4. 没有逐片的计划目标（6.1 原来的 `{ kind: "slice", index }`，这一条原来的「画布路径每片一个计划目标」）：导出目标画一次、按窗口切；执行器没有只画一个窗口的入口，拉直时逐片切和整张另存为也对不上。峰值和另存为相当（M3）。
  5. 主进程的约定：不是「`{ orient, angle, bounds, extract }` 整数」，也不是 R2 留下的「不一致时用自己的并记日志」。渲染端交 `transform`（含 `lattice.expected`）、`region`、`count`，有 `expected` 时加 `size`；两个进程用同一个 `windowsOf(boxToPx(…))`，主进程在自己的输出上算；`expected` 有值时格子或尺寸不等就抛 `lattice-mismatch`，退到画布（D9），保证读数就是文件；`expected` 为 null 时按文件自己的尺寸切（6.5）。`shared/splitGeometry.mjs` 加了 `windowsOf`、`windowsTile`（原来写「不动」），`panelBoundaries` 没动。
  6. 拆图里选择照常变（D2），不是原来写的「选择、拖动、插入、图层面板都不响应」：图层面板的行能选，眼睛、锁、改名、拖行、菜单不响应（8.9）。
  7. `canExportSplit` 没加「画板已渲染」：导出和另存为一样等 `ready()`（logo、字体、EXIF，最多 10 秒），守住 137 的「导出开始了，关掉编辑器也照样做完」。`canExportSplit` 现在是 `{ windows, exporting }`，图层、留白不再挡。
  8. 切片永远按原尺寸切（D5，这一条和 8.9 原来没说）：U2 的导出尺寸只管整张。不能只把文档的导出尺寸换成原尺寸再规划（画板上有第二个节点时排版带着照片的像素，`exportOf` 取排版里存的），所以计划目标加了 `native`。一处例外：整张解码失败、只拿到预览大小图的超大照片，只改几何时 sharp 照旧按文件原尺寸切，读数是那张小图的整数（同另存为的头部），不是文件的；渲染层拿不到文件的像素尺寸（没有这样的 IPC）。待产品负责人确认（13.3 末尾）。
  9. 原生切失败（不只 HEIC、PSD）、源文件不在了，和另存为一样退到画布（D9）；删了 `canvasFallbackAllowed`、`SHARP_UNREADABLE_FAMILIES`。33:380 的意图跟着改成「原件挪走了照样切出 N 张」。
  10. 测试的对照：`lastPath` 记的是 worker 还是主线程编码，换成新后门 `lastSplitExport().route`。sharp 对另存为逐像素相等（比原来写的「平均差 ≤ 1 级」严）；画布对 sharp 照 107：同一批窗口、每片标记质心 ≤ 0.5 px、平均差 ≤ 1 级（164 的「turned, mirrored, straightened and cropped」）；33 改写的那条（真编辑器的转向、镜像、拉直、裁剪）比另存为那一块，门槛 3 级、量到 0.55。`state/splitFallback.test.js` 删了（画布路径只剩 `saveDocument` 一条），由 `saveDocument.test.js` 接；58、68 只读 `aspectKey` 和导出结果，只跑不改；网页 03 加的那条测的是网页的下载那一步。
  11. 原来的测试清单落在：HEIC 加文字是 33 的「a HEIC splits too」加一行字；降采样加文字是 164 的「a photo not decoded whole, with a text」；N5 是 `doc/editHistory.slices.test.js`（`mapHistory` 不碰切片）和 164 的「a region dragged on a RAW stays as the LUT tool renders it anew」（只在 Mac 上跑：换渲染件要 LUT 工具的渲染）；Enter 是 164 的「with a template and a text … Enter exports them」和 33 的 Enter 用例，⌘S、⇧⌘S 是 164 的「in Split ⇧⌘S asks where to save …」；贴纸、蒙层加 LUT 是 164 的「a LUT, a text in front and one behind, a sticker and a wash」；tag 6 夹具的转 90°、翻转、拉直 7°、裁剪是 33 改写的那条。
  12. 文件清单比原来写的多：`doc/slices.js`、`doc/editHistory.js`、`doc/transition.js`、`doc/legacy.js`、`state/editorStateModel.js`、`shared/editDocument.mjs`、`render/renderPlan.js`、`render/saveDocument.js`、`render/sharpRoute.js`、`render/encodeCanvas.js`、`render/encodeOutput.js`、`state/useSplitPicture.js`、`components/SplitPicture.jsx`、`state/editorView.js`（`splitBoxOf`）、`electron/imageMetadata.js`、`electron/host.js`、`electron/main.js`、`state/useFramePlacement.js`（D3）、`layers/LayerRow.jsx`、`layers/LayersPanel.jsx`、`editorTools.js`、`editorTestApi.js`、两份 i18n。`splitMath.js` 去掉了角度和 `splitCropBox`、`createDefaultSplitRect`、`reshapeSplitRect`、`regionToPixels`、`splitRectToPanels`（默认框和换形状在 `doc/slices.js`，窗口在 `shared/splitGeometry.mjs`）。
- 和 R3 计划不同的地方（实施时）：
  1. `shared/splitGeometry.test.mjs` 单独一个文件（加进 `test:electron`）；`isWholeCrop` 挪进 `doc/slices.js` 以后有一个导入环（`legacy.js` → `slices.js` → `commands.js` → `legacy.js`），都只在函数里用，模块载入时不碰，没问题；`SPLIT_ASPECT_KEYS` 冻住了；`setSliceRegion` 不夹进画板（拖动的那一侧已经夹好，`validateDoc` 查出界）。
  2. `exportOf` 收 `{ atOwn }`，`native` 的计划经它；`saveSlices` 的返回多了每个文件的 `index`、`asset` 和 `encode`；`smaller` 是 `{ w, h, panel: { w: [最窄, 最宽], h } }`；`strict` 也管 `buildRegionPipeline` 里原来「退回今天的取整」的几处；渲染端认得出老主进程的回答（不是 `{ size, panels }`），退到画布重写。
  3. `getSplitState()` 多一个 `auto`；`useSplitTool` 收的 `history` 多一个 `live()`（拆图的命令要此刻文档的排版）；`cropGestures.test` 里查文件不透明的那组改走新的 `processAndSavePanels`（整个裁剪当一片切）；164 两条路对照的那条逐个比标记；拖出画板边的那条按 `≤ 1 + 1e-9` 比；129 第 4 条换成 9:16 重新设计；136 加了一条；33 新那条的门槛是 3 级（量到 0.55）；随机编辑（`doc/testing/editOperations.js`）的种子重抽了，切片命令换掉了旧的拆图操作；舞台图放画布的修正（新的一张显示以后才放旧的，每张只放一次；没有图在屏幕上时立刻画）并进了 C3。
  4. 164 锁的那条用后门 `setLayersPanel` 展开面板，进拆图前攒着的那一步用打字造；眼睛和锁是 `aria-disabled`，spec 用强制点击查它不响应；拖文件进来的那条查是谁处理了 `dragover`；等 logo 的那条照 140:873 的做法拦住 logo 再放开（logo 的暗度 0.757、平均差 0.011）；⌘S、⇧⌘S 那条换掉 `showSaveDialog` 查 ⇧⌘S 问的是存哪；33 的 HEIC 那条只比上面 30% 的行（字在下面）。
  5. M2 的大窗口：2560 × 1440 里裁到 30% 的 1 亿像素照片第一次进拆图 p95 约 290 ms（门槛 250 ms），只有第一次进那一下；换整张解码的图的门槛（预览画出来不到一半）没收紧，交给产品负责人看（8.9）。
- 测试（C5 时）：单测 Python 787、`test:electron` 1181（跳过 1）、vitest 221 个文件 5233 条；本地 e2e 见 PR 说明（基线 29 个 spec 385 过、1 个已知偶发；C3、C4 各跑受影响的 spec，默认窗口、1024 × 684、展开图层面板、网页 dev）。Windows 交给 CI（M1 的 Windows 一半看 `windows-checks` 的 `test:electron`，33、129、164 看 `windows-e2e` 的分片）。
- 行为：拆图切整张画板（裁剪、拉直、LUT、留白、模板、机模、图层、深度都在），永远按原尺寸；不再因图层、留白禁用，有图层时 Enter 也导出；拆图里图层锁定（D1 到 D3）；区域出不了画板，边缘的片可能往里挪 1 px（N9：R3 之前截短 1 px，现在宽度不变）；头部和面板读文件的整数；RAW 的切片带 RAW 的 EXIF；走画布的切片在 worker 里编码，WebP 不超过 24 MP 只编一次；变小了提示；拖过的区域按 0.5% 规则在那一步换回默认；RAW 换渲染件后拖过的区域不再被换回默认（N5）。审阅后的修复：舞台图画好之前先放照片在画板上的占位；按住区域时撤销、重做照算，没松手被打断的拖动成一步；区域框、裁剪框和手柄加深色细线；16 位、没有色彩配置的 RGB 照片没拉直的另存为不再偏色，经 `processAndSave` 的都是，MCP 的 `crop_assets` 也是（6.5）。

### R4 预览底图走计划（`feat/r4-plan-canvas`，已做完；F13 的画布部分、F19 的描边和尺寸、F31 的预览侧、N22、N36）
- 依赖：R2。
- 计划（2026-12-07 定，12-11 复核过）：产品负责人 12-07 答了三问（E1 到 E3，13.3 末尾），乙十五条照推荐做；计划和它的证据在 `.claude/edit-doc-state/plans.local/r4/`（不提交）。把 main 合进来两次：中途的 7dc1963d（#581 到 #589，带 #583 对编辑器的修复），第三轮的门之后的 770704fc（main 的 20 个提交，#586 到 #607，带 #594 的导出预设、#591 让有窗口时的 `add_text` 走编辑器的保存、#596 的导出键）。C2 后、C4 后的备用切口没用。
- 落地：一个 PR，C0 到 C8，加两个改量具的提交、第一轮审阅后的两个修复（1be959bf、3702f03b）、第二轮审阅的两个（d78fbba4 代码，71d1e180 文档）和复核的一个（3a643cac）；不算文档 142 个文件，产品代码 59 个，其余是测试、spec 和量具；`features/sticker/electron/stickers.js` 是主进程，拉下来 dev 要重启。
  - C0（050a8ff5）参照和量具，用户看不见：新 spec `173-preview-export-parity`（6.8 第 5 条，那时 20 条，第 6 条预期失败）和 `e2e/helpers/parity.js`；后门 `renderPreviewAt`、`getPlanCanvas`、`getState().planTier`，`encodeCanvas` 的第五个参数；128、132、网页 05 改读 `planTier`、`[data-plan-canvas]`（换画布以后旧的「数量 0」会空过）；131 加「留白和深度图」一条；123 加贴纸描边两条（预期失败）；`render/testing/composeArtboard.calls.json`；语料加三份带深度的，`depthProjection.test.js` 记下今天深度和照片差多少；`scripts/bench-editor/` 的新段。0049f96e、861435eb 只改量具，「之前」的数靠它们量对。
  - C1（9b3ab542）贴纸：一个描边算法 `render/stickerOutline.js`，舞台的描边画布 `StickerOutlineCanvas`，形状按解码的图（`pictureShapeOf`、`placedAt`、`sizeOf` 收 `pictureSize`），库条目记加描边后的尺寸（`stickers.js`），抠图面板按真实粗细预览；123 的两条描边转绿，43 加一条。
  - C2（49eacb79）文字、贴纸的数从文档换（方案甲，6.7）：`doc/shownBasis.js`，删四个换算，`doc/testing/todaysFrame.js` 留一份冻结的 `layersFromDisplay`，单测用 `doc/testing/shownView.js`。
  - C3（bda6f856）计划的 `view`、`layer` 目标（6.1），`pickPicture`、`photoViewOf`、`viewStore`、`drawView`，执行器分 `prepare`、`paint`（6.4），`composeArtboard` 拆成三个节点函数，`mixInto`；没有调用者，舞台和保存都不变。
  - C4（9ac8f791、7d62fa85）`PlanCanvas` 一次换上所有工具的舞台（6.6）、`state/usePlanView.js`；`canvas[data-roi]` 没了；舞台的 LUT 用保存的混法（N22，173-preview-export-parity 第 6 条转绿，加第 12 条：从别的工具回来舞台画好）；色板只读预览档。7d62fa85 让 123 的 `outline-40-natural-off` 只在 1024 × 684 展开图层面板时预期失败。
  - 审阅后的修复（1be959bf、3702f03b）：有边框时照片画在排版的 `contentRect` 上（173-preview-export-parity 加第 13 条）；计划抛错时退到整张照片自己的计划；`photoViewOf` 的记忆键；`paint` 的 `layer` 档不调色、`plain` 档查尺寸；贴纸按画出来的形状判在不在画板外，手写字按墨迹；123 按屏幕的像素采样文件；173-preview-export-parity 第 11 条的门槛收紧（平均 < 1、格 < 8）；`AFTERFRAME_E2E_DPR`。
  - C5（a6505411，标题里没写「C5」）拆图走 `view`，先软后清（8.9），`render/blockDecode.js`（做了没开）；164 加八个 EXIF 方向的紧裁剪对另存为、先软后清两条。
  - C6（bcb109df）`layer` 目标的读者：贴纸检测（`geometry`），照片行小图、模板缩略图、排版取样（`plain`：`render/plainLayer.js`、`state/usePlainLayer.js`），色板的两份取样，`photoLight` 进 worker（N36），LUT 缩略图（`before-lut`，`lutThumb.js`），有边框舞台的草稿（`render/stageDraft.js`、`state/useStageDraft.js`）；删 `usePlainPreview`、`plainPreview`、`roiDisplayMatrix`、`paintRoi` 的 LUT 参数。
  - C7（1c6e63df）深度遮罩按照片的像素格（`masks.depth.matrix` 就是 `image.source.matrix`），预览的 CSS 遮罩用同一个（`depthMaskForView`）；模板缩略图画深度（`thumbnailDepth`）；131 加一条。
  - 第二轮审阅的修复（d78fbba4，文档的在 71d1e180）：拆图画完就把仓库赶回上限（LUT 下整张解码的大图调过色的内容不再留到关图）；色板的两份取样按图、裁切和 LUT 记，对比、强度 0 再回来不重读，拖裁剪框、拉直时停 150 ms 再读；`renderPreviewAt` 等取色底色的取样；后门 `setSplitBlockDecode`，164 在 macOS 上把八个方向按后台解码再跑一遍，加 LUT 50% 下的清晰图对另存为（平、拉直 7°、黑边）一条；单测补拆图的仓库和取色底色、色板的两条、`renderPreviewAt` 的等、放字和 logo 时读照片中途被丢弃的三种和照片读不出时、深度遮罩的 `setTransform` 按计划逐位对（`K-depth-lattice` 之外）。
  - 复核的修复（3a643cac）：色板取样的「裁切变得快」一直不过期，拖过裁剪框、拉直、缩放以后，那个裁切再要颜色总晚 150 ms（先裁剪、再开边框工具，边框面板的色块和取色底色都晚）；改成只等最近 150 ms 里变过的裁切（5.6），加了单测。
  - 合并 main（770704fc，第三轮的门之后）：没有文本冲突。两边都改的 `EditorOverlay.jsx`、`render/saveDocument.js`、`e2e/helpers/app.js` 和 main 在编辑器里改的（#594 的导出预设经 `useEditorSave`、`useSplitExport` 给 `saveDocument` 的 `unique`、`quality`；#591 的 `add_text` 经 `src/agent/editRecipe.js` 走 `saveDocument`；#596 的 ⇧⌘E；#587 的 AI 面板用到才挂；`useHeldOriginal`、`DepthSection`、`HandwritingModal`）对着 R4 的舞台、计划和拆图读过：没有调到 R4 删掉或改名的东西，保存都走计划，main 加的没有读 `usePlainPreview`、`plainPreview`、`roiDisplayMatrix` 的；#602 让 `launchApp` 先查 `dist/` 新不新，R4 的 `AFTERFRAME_E2E_DPR` 照旧；#605 让 `npm run check` 先查原生小工具，合并以后要重跑一次 `npm run build:native`。
  - C8 文档：本文的状态段、3.7、4.x 的画板外、5.1 到 5.8、6.1、6.3、6.4、6.6 到 6.8、7.6、7.7、8.4、8.9、8.14、第 11 节；review 的 F13、F19、F31、N22、N36、R3 的 M2、「R4 的记录」；`docs/developer-setup.md`、`scripts/bench-editor/README.md`、`docs/lut-plan.md`；`render/drawables.js` 的注释。
  - #615 的修复（0cdc8e44 之后）：拆图带 LUT 时每一张（预览档、ROI、块、整张、软图）先按那张图的像素切、拉直，再用保存的调色器调，再缩（8.9）；取色底色从调过的内容取；仓库的键带编辑和裁切、LUT 文件的版本（`useLutTool` 的 `versionOf`）；新的 `canvas2d.cutPicture`、`gradingInMemory`，`EditorOverlay` 不再把 LUT 工具调的预览交给拆图。164 加四条（条纹的色调、取色和模糊底色的留白、原地换 LUT 文件后每一行和文件同一张表、带 LUT 的读回监视），`useSplitPicture.test.jsx` 改了按旧次序写的几条，`canvas2d.test.js` 加 `cutPicture` 两条，`scripts/bench-editor/` 加 `split-lut` 段。下面第 15 条。审阅以后（d612481d、c41849b0、a5cb2557、8a4ada3f、26e29fdf）：不拉直时 `cutPicture` 切裁剪周围的整像素再调色（以前直切把预览上落在像素分数上的裁剪取整，默认窗口里离文件 0.58 到 0.72 个舞台像素）；带 LUT 时后台解码的块按原样在手边，同一块里换裁剪不再从文件解；`gradingInMemory` 不放掉调色步骤原样交回的那张。164 加一条（预览档转了、镜像、拉直和不拉直的裁剪，圆点和另存为的位置、平均差 ≤ 3），带 LUT 的读回监视加整张、后台解码的块和照片色背景上不拉直的预览档三条；`split-lut` 段加整张那种、软图的时间和内存峰值。26e29fdf 在内存里用高质量缩放从调过色的整像素取裁剪那一块，写的是主线程多花约 5 ms；最后一轮审阅（F4）量到那是双三次，490 万像素 29 ms，放大一点点 65 ms，一个长任务：2200 px 的预览裁 99.37% 比 main 晚约 40 ms 到好、主线程多约 20 ms，不到原密度的窗口栅格（裁剪也落在像素分数上，只有原密度时才在整像素上）多一个约 65 ms 的长任务。最后一轮审阅以后（edc63190、ef4073b4、5417808c、5427e737）：调过色的整像素就是内容，裁剪那一块（`rect`）由 `paint` 画到位置上，有边框时经 `drawFramed` 的 `draftRect` 交给 `composeArtboard` 的 `photoRect`（照片、机模屏幕上的照片、模糊底色和取色都只用那一块），唯一的重采样是舞台画布在 GPU 上的那一次，主线程上不再缩；内容还在内存里，照片色背景照旧不在主线程读回（8.9）。块的 worker 过了期限以后只在一个期限（15 s）里马上拒，之后再试一块，读不了的回信也算答了（6.1）。164 那条改成每个轴按自己的比、像素中心对像素中心，圆点 ≤ 0.5 个舞台像素，不拉直的先跑强度 0，50%、100% 的平均差不能比它多半级以上（9f41b7b9 在两个窗口都挂，69159a11 和现在都过）；读回监视进拆图以后的 300 ms 去掉（`intoSplit` 已经等图停一秒）；`split-lut` 段加 `largest`（以稍偏的中点裁 99.37%，不拉直）。时间见第 15 条末尾。c4b3fa2a 之后的审阅（6bd08a57、32783709、831cf657）：块的 worker 只在那块交出去以后什么都没发回来过时才当它卡住，拒完以后只交一块试，它等着时别的照样拒（6.1，单测三条）；164 位置那条加黑留白上的不拉直裁剪（第 15 条）；取色底色换色相不只在带 LUT 时，有边框的舞台图默认窗口离文件约 0.7 个舞台像素，都记在下面「已知」里；bench README 的「三种」改成「四种」。
  - 再合并 main（ce001412，main 在 b59080e5：#620 留着保存用的 worker，#619 拆图和批量拼图写到已有的文件上之前先问，#621，和编辑器外的 #608 到 #618）：`render/encodeCanvas.js`、`editorTestApi.js` 有冲突，两边都留。R4 的 `{ count }` 和 `counted()` 包在 #620 的循环外（答过的 worker 失败了再交给 worker 一次，再失败才在主线程编码；交给 worker 的有 `colorSpaceOf(canvas)`）；R4 的 `getPlanCanvas`、`renderPreviewAt` 和 #620 的 `getWorkerReads` 都留，`roiRectInS2n` 的导入去掉（R4 已经不用它）。只有 main 改的 81 个文件和 main 的一样，只有 R4 改的 144 个和 R4 的一样。`encodeCanvas.test.js` 里 R4 计数的那条原来等第二个 worker，#620 让答过的 worker 接着用（有意改的），改成一个 worker 收两条。125、142、162 用 main 的（数 worker 读完的次数，不数建了几个 worker），R4 没改它们。R4 的拆图导出走 #619 的写入方式（`useSplitExport` 交给 `saveSlices`，sharp 和画布两条路都带上）。合并后的 `dist/` 上：`npm run check` 过（加了下面那条单测以后渲染层 243 个文件 5707 条）；22 个 spec（20、25、111、125、两个 139、142、150、159、162、164、173-preview-export-parity、182、183、33、129、67、131、19、123、132、128）在默认窗口和 1024 × 684 DPR 1 各 378 条过、1 条跳过（67-lut:734），173-preview-export-parity:511 照预期失败。SwiftShader 下（CI 的窗口、DPR 1）20-frame:54、150:268、159:939（`#000000`）的保存 8 次都没卡（合并之前的 R4 9 次卡 7 次），一次保存 0.2 到 3.9 s，主线程没有 250 ms 以上的停顿，建的 worker 一个都没结束。只读的审阅没找到合并弄坏的东西：过时的文字（下面「已知」里 worker 那条、spec 编号）改了（4461abc7）；`{ count: false }` 走重试的单测加了（9edbf2ce）；带 LUT 的保存在主线程读回一次，main 上一样，记进「已知」（d236183f）；`getWorkerReads` 数的是所有调用方的读，125、142、162 的「涨了」可能是别的读凑的，和它替掉的 `window.Worker` 钩子一样宽，真正守着的是主线程读回的监视，没改。拆图带 LUT 的时间合并后重量了一次（第 15 条末尾）。
- 和这一条原来写的不同的地方（计划第 2 节的 1、3、5、6、7、8、9、17、20、23）：
  1. `view`（6.1）不是只有 `scale` 的新形状：它就是原尺寸的导出乘 `scale`。计划的 `source.tier` 永远是源自己的（`preview` 或 `full`），从不是 `roi`：画哪一档由画的人挑（`render/pickPicture.js`），ROI 到了计划不变。
  2. 「`view` 的 ROI 可以顺手解决 M2」不成立：ROI 也在主线程从整张图切，卡的是整张第一次被画。换清晰图的门槛照 R3，等的时候先软后清（E2）；后台解码做了没开（8.9）。
  3. `TextCanvas` 的输入没换成计划给的框和遮罩，写回没换成节点的单位：计划不含隐藏的和拖出画板的节点（141 要画后者）；计划的位置落在格子上，和参照差 1.94e-4、随缩放变，131 要平移后遮罩 URL 不变；写回唯一的路那时是 `transition.writeLayers`，换成节点的单位等于退役它，没人接。做的是方案甲：接口不动，换算从文档来（6.7）；CSS 遮罩、点击框、写回留给 R5。（写回后来分两步换成节点：画布手势 U3，面板和画布上打的字 R6。）
  4. 四个换算不是「没有别处用了」：9 个单测、`doc/testing/todaysFrame.js`、参照测试自己都调。删的是产品代码里的，`todaysFrame` 留一份私有的冻结副本（它就是「今天的边框」）。
  5. 检查器没有「换成节点的单位」：面板显示的仍是按输出换过的数（参照 JSON 存的就是这个），换的是推导；JSON 一个数没改。
  6. 图层像素不是 R5 才进画布：拆图的舞台图本来就画图层和深度遮挡。`paint(..., { layers })` 由调用的定，只有拆图给 `true`。
  7. LUT 缩略图的底图不在 `LutPanel.jsx`，在 `useLutTool`（已经是几何后、调色前的）；换的是键（`contentKey0`）和读回。
  8. 测试列的 `113-font-kerning` 不经这套换算；守这一块的是 141、138、150、151、161、131，都跑了。
  9. `composeArtboard` 不只是预览、取样用：`sampleBase.js` 和两份冻结的参照也调。拆成三个函数，原函数留成包装，调用记录一个字节没变。
  10. `PlanCanvas` 没有把没边框时的照片画进画板：没边框时把转角、小数裁切烤进画布再缩是两次重采样（拉直 7° 细节剩 64% 到 77%）。没边框时它画整张转过的照片（整数的转向、镜像），裁窗和转角照旧走 CSS；只有有边框时画整块画板（6.6）。
- 和 R4 计划不同的地方（实施时）：
  1. 有边框时照片画在排版的 `contentRect` 上，不在计划的 `place × k`（审阅后；计划把位置取到文件的整像素，很小的照片上和命中框差到 13 css px，173-preview-export-parity 第 13 条）。R5 把命中框、深度调试图、图层都挪到计划的数上以后，`drawFramed` 的 `content` 可以去掉。
  2. `renderPreviewAt(scale)` 有边框时按 `scale = 1` 计划再拉伸；按 `scale` 计划时每道留白和照片各落在小尺寸的整像素上，相机差约 0.6 px（173-preview-export-parity 第 4 条 3.89 > 2）。所以按 `scale` 那条路一直是拉伸的（173 第 1 到 5 条按它比文件）。R5 的 C5b 起舞台不再拉伸（有边框时是 W 宽的导出格子），`renderPreviewAt(null, { width: W })` 画同一份 W 宽的计划、不拉伸，173 第 11 条和 184 拿它比舞台；W 到了原尺寸或画不下时照旧走 `scale` 那条路。
  3. C2 的记忆键是 `basisKeyOf` 加裁剪的 `cx`、`cy`、`w`、`h`、`s1`、排版的尺寸和照片框的位置（计划的「`basisKeyOf` 加尺寸和框」在 0° 挪裁剪时不变）；`transition.js` 改了两处小的（`basisOf` 调导出的 `basisKeyOf`、`storedFramesOf`，过渡给出 `s1`），计划第 6 节把它列在「不改」里。面板上的数和按预览换的差约 1e-4（相对），不是计划写的 ≤ 6e-5。
  4. `paint` 比计划多收 `strength`（LUT 的强度，默认计划的）和 `camera`（舞台的机模和它的转向）；`depthMaskForView` 多收 `s1`。
  5. 贴纸描边停下 150 ms 再画、一帧一张，不按「大小变过约 1.25 倍」重画（P4、ST：按倍率重画时每个滚轮事件多 0.7 到 1.1 ms）。
  6. 拆图的软图按舞台长边的一半画（按舞台大小时 M2 渲染进程峰值 +12、+19 MB）；软图只换掉占位，裁剪换成同样形状的另一个时旧的清晰图留着，直到新的好（同 R3）。仓库的键带 LUT 强度；够密的 ROI 带 LUT 时也算在手边（#615 以后键里还有编辑和裁切、LUT 文件的版本：调的是从它切好的那一块）。
  7. 后台解码哪个平台都没开（`BLOCK_DECODE_PLATFORMS` 是空的）：Mac 上它晚约 100 ms、峰值高约 100 MB（8.9），开不开由产品负责人定。规则里写的「框在文件存的像素里」对 Chromium 150 不对：框在转正的 S1 里，方向 6、8 要对中心翻；bitmaprenderer 把方向 5 到 8 的图拉伸，改在 worker 里重画。
  8. 有边框的舞台也只在 ROI 盖住视图时用它（`pickPicture` 的规则，两种舞台一条规则；以前 `plainPreview` 只看 `pickTier`）。
  9. LUT 缩略图的键换成 `contentKey0`（1e-6 取整，带转向、镜像、预览是哪一张和 `s1`；以前按 1e-4 取整裁剪和角度、转向另算）；照旧只在裁剪停下 200 ms 后，或转向、镜像、换图时马上重做。
  10. `photoLight` 没排版时也读（132:365 抓到 C6 第一版只在排了版时读）；色板和 LUT 缩略图的底图都改成异步（worker 读回），`PlanCanvas` 等色板，缩略图的队列等底图读回再开始。
  11. 深度的 KNOWN 行界 0.8 px（量到 0.743），不是计划的约 1.2：这一行解释的是遮罩那几次 `setTransform` 的数，1.159 是照片框四角的偏移，转过以后更大。缩略图的深度由 `doc/thumbnailDoc.js` 的 `thumbnailDepth(doc, small)` 给（`env.depth = { s1, toS1 }`），`thumbnailBase` 的文档不变。
  12. 131 多一条模板缩略图带深度的 e2e（计划没列；AGENTS.md 要求新的看得见的行为有 e2e）。
  13. 173-preview-export-parity 的第 10 条（`bar-id` 模板）分成照片和字两条，字的那条在 macOS 上预期失败（字号、位置一样，文件里的笔画重，C0 上 37.7 到 47.2，这个分支上 45.2 到 53.2（合并 main 以后默认窗口 53.2、1024 × 684 DPR 1 46.2），门槛 < 9；关掉字体平滑也一样，软件渲染也一样（这台 Mac 加 `--disable-gpu` 46.7、用 GPU 45.3，都挪 0,-1，C0 上一样），原因没查到，留给 R5）。Windows CI 44.8，文件挪 0,-1，字号、位置一样，但文件里的字淡、散得宽（墨迹总量和页面的一样，最深 68 对 26；macOS 上文件里的多 12%、最深 29 对 26），和 macOS 不是同一种样子，原因也没查到；abf1ff3f 起 Windows 上也预期失败，15fe9fdd 另加一条每个平台都判的：字的位置、大小、有没有字（6.8 第 5 条），预期失败的那条只管笔画。第 11 条 11b 的锐度比原来只有 darwin 的数，PR #610 第一轮 CI 在 Windows 上拟合读 0.8643（按 darwin 的门槛要 > 0.909），abf1ff3f 加了一组数（拟合 0.864、100% 0.998），15fe9fdd 把它从 `win32` 改成 `software`，按 Chromium 是不是软件合成取，不按平台（出处见 6.8 第 5 条；软件合成的，C0 一样软，不是 R4 的），darwin 的没动；第 13 条是审阅后加的。spec 编号见下。
  14. 色板的探针（乙 1）量的不是 484 张真照片，是 340 种合成的裁剪（5.6）。
  15. 拆图带 LUT 时不按乙 12 画（#615）。乙 12 说舞台图按一个矩阵从档位画，「低频 ≤ 1 级（未核实），细节多或拉直的少一次重采样、略锐」；C5 照它把调过色的档（LUT 工具调好的整张预览、整块调过的 ROI 和块）经矩阵画，等于先调色后拉直，文件是先拉直后调色。LUT 不是线性的时候这次重采样差得多。量到的（164 的新条，1 像素的黑白条纹、每个通道平方的 5³ LUT、强度 100%、居中裁 0.75，第一片的平均灰度，默认窗口）：0cdc8e44 上 2200 × 1467 从预览档画 1° 时 127.50，文件 87.48（差 40.0）；取色底色的留白上 150 / 104 对文件 112 / 65（差约 39）；原地换过 LUT 文件以后，拆图 783 行全是旧表，文件四带里两带是新表。不拉直时只差 0.5 级（128.01 对 127.50，#615 的 R2）。修了以后照 main 的次序：每张图按它自己的像素切、拉直（`cutPicture`），在 worker 里读回（`inMemoryCopy`），交保存的调色器调，再缩到舞台（6.4、8.9），软图也一样；同一个测试 2200 × 1467 从预览档 87.48 / 87.48（1°）、87.63 / 87.63（7°），6000 × 4000 裁 0.1 从 ROI 87.53 / 87.42、87.63 / 87.63，1200 × 800 默认窗口里走整张 88.24 / 88.23、87.63 / 87.62；取色底色 110 / 64 对 112 / 65，模糊底色 82 / 82 对 82 / 82；原地换过的 LUT 每一行和文件同一张表（拆图 old×391、跨带 1 行、new×391，文件 old×391、new×392）。1024 × 684、DPR 1 的窗口里 1200 × 800 也从预览档画（88.18 / 88.23、87.56 / 87.62），最大的差是 2200 × 1467 在 7° 的 0.38 级；取色底色 111 / 63 对 112 / 65。没有 LUT 时照旧按矩阵画，乙 12 只对没 LUT 的成立；带 LUT 时舞台图和 main 一样是切、缩两次重采样。没选 A'（让 `usePlainLayer` 调切好的内容，舞台的色板也跟着对）：拆图里 A' 和 A 调的次数一样（每张图、编辑和裁切、LUT 和版本、强度各调一次，留在仓库），A' 只在取色底色时省一次 GPU 画和 worker 读回（约 3 ms），代价是每次停下的裁剪、角度在拆图外也多调一次（worker 上约 25 到 45 ms、主线程约 5 到 10 ms，#615 批评的 F3），还要改普通舞台、两个 hook 绑在一起、多一次 React 提交。时间（`scripts/bench-editor` 的 `split-lut` 段，24 MP 的 p24、33³ 平方 LUT、拉直 7°、默认窗口，每个版本 ABBA 各两次启动、每次三遍取中位，下面是两次的平均）：从 LUT 工具进拆图，裁 85%（从预览档画）到好 64.5 ms、主线程 37 ms（main 58 ms、53.5 ms，主线程读回 1 次；R4 修之前 25.5 ms、27.5 ms，因为它直接画 LUT 工具调好的预览，不调）；裁 30%（从 ROI 画）81.5 ms、45.5 ms（main 75.5 ms、59.5 ms，读回 1 次；修之前 78.5 ms、59.5 ms，读回 1 次）。在拆图里改裁剪再撤销：15.5 ms、15 ms 和 12 ms、12 ms（仓库里有，不再调；main 每次都重调：48 ms、36 ms 和 53.5 ms、44.5 ms）。主线程时间每一项都不比 main 多，到好的时间比 main 多 6 到 6.5 ms，主线程读回 0 次。整张解码那条（审阅后加的 `whole`：裁 25%，从裁剪工具进拆图，裁剪工具不做 ROI，同样 ABBA）：p24 到清晰 91.5 ms、主线程 52 ms，软图 51.5 ms 上台，渲染进程峰值 422.5 MB（main 68.5 ms、54 ms、没有软图、读回 1 次、444 MB；R4 修之前 79.5 ms、68.5 ms、软图 19 ms、读回 1 次、404 MB）；1 亿像素的 p100 到清晰 163 ms、主线程 69.5 ms，软图 58 ms，峰值 769 MB（两次启动 651、887）（main 125.5 ms、94.5 ms、读回 1 次、834.5 MB；修之前 126 ms、98.5 ms、软图 17 ms、读回 1 次、641.5 MB）。整张这条比 main 晚 23 到 37 ms 到清晰：软图要先切、在 worker 里读回、调完才上台，清晰图在它后面切（先让软图上台，定10），整张切好的也经 worker 读回再调。主线程比 main 少 2 到 25 ms，不读回。撤销回来从仓库画（10.5 到 15.5 ms；main 每次重调，53.5 ms、102.5 ms）。同一轮里预览档 70 ms、43 ms（main 66 ms、61 ms），ROI 77.5 ms、45.5 ms（main 73.5 ms、58 ms），比上面那轮的数各高几毫秒（这轮每 25 ms 读一次内存），对 main 的差不变。最后一轮审阅以后（ef4073b4，不拉直的裁剪从调过色的整像素画到位置上，主线程上不缩），默认窗口、到好 / 主线程（ms）：审阅的计时探针（CDP 的主线程时间、读回和 GPU 到内存的拷贝、长任务；平方 LUT 100%；每个版本两次启动、每次三遍取中位）上，4400 px 方图的 2200 px 预览裁 99.37%（边落在像素分数上）84、94 / 53、60（69159a11 114、107 / 84、78；main 76 / 69，拷贝 1 次），同一张不裁 83、87 / 51、56，和裁的一样；8000 px 的照片裁 0.29、从不到原密度（0.955 倍）的窗口栅格画 87、94 / 52、63，没有长任务（69159a11 150、157 / 114、122，每次一个 62 到 64 ms 的长任务；main 595 / 585，拷贝 1 次）。`split-lut` 不拉直（p24，ABBA，两次的平均）：裁 85%（230 万像素）73.5 / 45（69159a11 83 / 60.5；main 63 / 60，读回 1 次），`largest`（318 万像素）98 / 57（69159a11 109 / 72；main 89.5 / 69，读回 1 次）；撤销 11.5 到 15.5（main 54.5、67.5）。位置（审阅的探针：各个方向、裁到边上、很小的裁剪）：预览档不拉直、没边框的圆点离另存为默认窗口里不到 0.19 个舞台像素，1024 × 684 DPR 1 不到 0.22，窗口栅格、块、整张不到 0.25；有边框（黑、取色、模糊的留白）的不拉直裁剪默认窗口里 0.69 到 0.81，带不带 LUT 一样，0cdc8e44 上没 LUT 也是 0.74，比 #615 早（下面「已知」），1024 × 684 DPR 1 不到 0.23；带 LUT 的平均差 0.27 到 0.30（69159a11 0.31 到 0.34）；边上很小的裁剪带 LUT 的软图平均差 1.3 到 1.5（69159a11 1.9 到 3.7）。没 LUT 的数和 69159a11 一样。c4b3fa2a 之后的审阅指出 164 位置那条没有边框，ef4073b4 改的 `draftRect`、`photoRect` 那一步没有 spec 读像素：那条加了黑留白（各 12%）上的不拉直奇数裁剪，0、50、100%，强度 0 的圆点不超过 1 个舞台像素，50%、100% 的每个不超过强度 0 的加 0.1（不到 0.5 时按 0.5），平均差不比它多半级以上。164 自己量的（像素中心对像素中心）：默认窗口强度 0 是 0.64 / 0.68，50% 0.63 / 0.65，100% 0.62 / 0.66；1024 × 684 DPR 1 0.09 / 0.03、0.13 / 0.04、0.15 / 0.01。把 `drawView` 交 `photoRect` 的那一步去掉（调过色的整像素整张画进照片框）时它在默认窗口挂（0.84，允许 0.74；另一个圆点 1.02），1024 × 684 DPR 1 那里差不到 0.1 个舞台像素，抓不到。合并 main（ce001412，#620）以后，拆图带 LUT 的读回换成留着的 worker、按每条最多 8 MB 分条读；`split-lut` 在合并前后同一天重量了一次（p24，拉直 7°，`largest` 不拉直，默认窗口；6ab34c21 和 ce001412 按 ABBA，每个版本两次启动、每次三遍取中位，下面是两次的平均；合并前 → 合并后，到好 / 主线程 ms）：预览档 69.5 / 46 → 70.5 / 44，ROI 77.5 / 46 → 79 / 43，整张 90.5 / 51.5 → 82 / 50（软图 50 → 47.5），`largest` 87.5 / 50 → 91.5 / 51.5，撤销 11.5 到 13 → 8 到 14.5；主线程读回都是 0。渲染进程的峰值高 9.5 到 22.5 MB，GPU 进程高 8 到 22.5 MB，多半是留着的 worker 留下的内存（#620 量到每个 worker 留两三条的量），没细查。1 亿像素的整张那条合并后没重量。
  - 已知（#615 以后还在的）：
    - 普通舞台（不在拆图里）照旧先调后切：LUT 工具调好的整张预览经矩阵画，窗口视图的色板也是从它取的。拉直、细节多时舞台的色调、取色底色和文件不同（条纹上约 40 级），main 上一样。A' 能补上色板那一半，算后续。
    - 2200 px 以上的照片在预览档按预览的密度调（先缩后调）：6000 px 的条纹拆图 63.00、文件 87.63；真照片的噪点上差 −1.3 到 −3.5 级（#615 批评的 F2）。两边（main、R4）一样，不是这次引起的。
    - ROI 的密度不到原像素时（舞台长边超过约 1613 个设备像素，`roiDense` 放过 1/1.1 倍）按那个密度调，比 main 从整张切略差，很小。
    - 缩略图：边框工具的模板缩略图、图层行的照片小图从 plain 画（LUT 工具调好的整张预览，先调后切），LUT 面板的格子按 280 px 的小图调（拉直、缩、再调）；是图标。原地换 LUT 文件以后跟着换成新的（`fix/lut-revision` 起，以前一直是旧的）。拆图面板每片的缩略图从拆图的舞台图切，跟着对了。
    - 原地换了 LUT 文件：`fix/lut-revision` 修了（main 上单独的分支，#615 的 R1、M2）。R4 合并时拆图和文件每一行一致，但都可能是旧表，或者一带一带新旧混着（每个 worker 留着一个 LUT 第一次读到的表）；键只看字节数，大小一样的替换认不出来。现在每个 LUT 有一个修订号（`lutLibrary.js` 的 `revisionOf`：大小、修改时间、变更时间 ctime、inode；`list()` 和 `read()` 都给）：文件一换它就换，大小和日期都一样也认得出；没有用内容哈希，那样每次重扫要把整个库读一遍。LUT 的 id 不变，修订号只在这次打开里当键用，不进文档（文档的 `adjustments[].lut.hash` 是另一回事，还是 null）。`lutPool.js` 的文本和各个 worker 里的表按 `id@修订号` 记；一张图分几带调时先读一次文件，几带都用读到的那一份，所以没有一张图是新旧混着的。预览、ROI、LUT 缩略图、有边框的草稿、取色、拆图的键都带它，「覆盖」判断有没有新东西要写也带它（`savedOutput.js`）。照片上有 LUT 时，窗口回到前台就重扫库，在哪个工具都是（以前只在 LUT 工具里）；调色时读到的不是库里记的那一版，也重扫一次。新的调好以前旧的留在画面上；文件不见了，调好的留着。改了 #461 的行为：以前预览一直留着旧的，到重新选这个 LUT 为止。e2e：`215-lut-replaced`，164 那条收紧成每一行都是新表。
    - `inMemoryCopy` 的 worker 以前答完就结束，GPU 忙的时候结束一个 worker 会在主线程上等（PR #610 的 CI 上的卡，0cdc8e44 的说明）。main 的 #620（b59080e5）修了，合并 main（ce001412）带进来：读回和编码的 worker 留着重用（`workerPool.js`，读回最多 4 个 `READERS`，编码 2 个 `ENCODERS`），答过的一个都不结束；worker 按每条最多 8 MB 分条读回（`drawInStrips.js`），编码的两个 15 s 退回主线程也去掉了。拆图带 LUT 每调一次还经它读一次（整张那条和预览档都是），现在用的是留着的 worker、分条读。合并后的 `dist/` 上 164 在默认窗口和 1024 × 684 DPR 1 都过了，SwiftShader 下 20、150、159 的保存八次都没卡（本机）；CI 上 macOS 那一片里 164 的 #615 几条的用时（本机每条 2 到 12 s，超时 120 到 300 s）下一轮 CI 再看。
    - 带 LUT 的保存（另存为、覆盖、拆图导出）照旧在主线程上读回一次：保存的调色器 `gradeCanvas`（`features/lut/renderer/lut/lutPool.js`，`useLutTool` 的 `grader`）先把切好的、在 GPU 上的画布 `drawImage` 到 `willReadFrequently` 的画布上，这一下在主线程上等 GPU，不经 #620 的 worker。GPU 被窗口的帧占满时（#620 说的那种），这样的保存还会卡在这里。main 上一样，不是 R4 引起的，也不是这次合并带来的；拆图的舞台图带 LUT 时经 `gradingInMemory` 先在 worker 里读，保存这条没有。R6 试过让保存的调色也先经 `inMemoryCopy` 读（像 `gradingInMemory` 那样），量下来 1 亿像素时主线程停得更久，没有留（见 R6 的「没做」）。
    - 带 LUT 时整张解码那条比 main 晚 23 到 37 ms 到清晰（上面第 15 条）：软图先切、读回、调完才上台，清晰图排在它后面。让清晰图在软图调色的时候就开始切能省下这段，但第一次画整张照片会在主线程上卡（1 亿像素约 290 ms），软图就要等到它之后才上台；没做。后台解码的块带 LUT 的时间和内存没量（哪个平台都没开）。
    - 照片取色的底色在拆图里可能取成另一种颜色，不只在带 LUT 时（最后一轮审阅的 F1，c4b3fa2a 之后的审阅又量了一遍）：照片本身一样（中间差不到 0.1 级），但两种色相差不多强的照片上，`paletteFromPixels` 取的是近灰 28 × 28 块里最强的 20° 色相桶，打平时还要看 `distinctPair`，取样的密度一变，桶或者这一步就可能换，底色跟着换。带 LUT 时拆图取的是按预览密度调过的块，文件取的是按 S1 调过的（审阅的合成照片，裁剪的留白上 [78,152,89] 对文件 [74,115,36]）；没 LUT 时拆图用窗口视图的色板，只读预览档（乙 1、5.6），大照片裁得很紧时取样用的像素比文件少得多。量到的：审阅的 15 种（三种裁剪 × 强度 30、50、70%，默认窗口）里 9f41b7b9 有 3 种，69159a11 有 5 种，ef4073b4 起 4 种，那一组里没 LUT 的 5 种一种也没有。c4b3fa2a 之后的审阅（2400 × 1600 的波纹照片，5³ 平方 LUT，默认窗口，留白和另存为缩到舞台大小的比）：ef4073b4 新翻了一种，不拉直的奇数裁剪 {cx .4723, cy .5131, w .5371, h .4419} 在 50% 时留白最多差 36.8 级（69159a11 1.4；文件取一种色相，拆图取了 `distinctPair`，上边 [83,150,85] 对 [120,183,61]），100% 时不到 0.91；也修好一种，q3 边上的裁剪 {cx .731, cy .281, w .538, h .562} 在 100% 时 9.4 降到 1.1；两版都翻的：q1 镜像的奇数裁剪 100% 约 112 级，4800 px 的照片 `palette-card` 裁 {cx .1613, cy .1717, w .3226, h .3434} 50% 约 53 级（ROI）。没 LUT 时两张照片（2400、4800 px）上 10 种很紧或在边上的裁剪翻了 2 种，都是 4800 px 的、从 ROI 画：{cx .3117, cy .4231, w .0731, h .0613} 127.5 级（上下两端对调），{cx .2117, cy .2231, w .0731, h .0613} 173.2 级，两版一样。164 的取色那条用灰的条纹，没有色相可取，看不出。要稳得在 main 上改：让 `paletteFromPixels` 选哪一步稳下来（比如 `distinctPair` 要比一种色相的结果强出一截才用，预览密度和 S1 的取样就落在同一边），或者给拆图一份按保存的密度取的色板（在主线程外算）；前一种会改导出的底色。这里没做，164 也先不加色相混着的那条（波纹照片、不拉直的奇数裁剪、50%、取色留白能抓到）。R6 之后没 LUT 的那一半修好了：每片用拆图舞台的那份色板（`saveDocument` 的 `env.palette`，173 的 16c）；带 LUT 的还在。
    - 拆图里有边框的舞台图，默认窗口里不拉直的裁剪离文件约 0.6 到 0.8 个舞台像素（审阅的探针 0.69 到 0.81，164 的 0.62 到 0.68），带不带 LUT 一样；0cdc8e44 上没 LUT 也一样，比 #615 早，main 上没量；1024 × 684 DPR 1 不到 0.23，没边框的不到 0.22。原因没查。
    - 带 LUT 进拆图要等一次切和调：从预览档画时比修之前（直接画 LUT 工具调好的预览）晚到约 39 ms、主线程多约 10 ms；比 main 晚到约 4 到 18 ms、主线程少约 9 到 18 ms（上面第 15 条；最大的不拉直裁剪晚得最多）。26e29fdf 到 69159a11 之间不拉直、裁剪落在像素分数上时在主线程上缩一次（双三次，490 万像素约 29 ms，放大一点点约 65 ms），最大的预览档裁剪比 main 晚约 40 ms、主线程多约 20 ms，不到原密度的窗口栅格多一个约 65 ms 的长任务；ef4073b4 去掉了这次缩放。
- 测试：
  - 单测（C8 时，`npm run check`）：渲染层 233 个文件 5556 条全过；`test:electron` 1207 条，1206 过、1 条跳过（只在别的平台跑的）；Python 800 条，1 条跳过；lint（eslint、ruff、mypy 62 个文件）干净；构建过。新的单测文件跟着新模块（`stickerOutline`、`StickerOutlineCanvas`、`shownBasis`、`pickPicture`、`photoView`、`viewStore`、`drawView`、`PlanCanvas`、`usePlanView`、`blockDecode`、`contentKeys`、`usePlainLayer`、`stageDraft`（连 `plainLayer`）、`useStageDraft`；`lutThumb` 的单测重写），每条 < 300 ms。合并 main（770704fc）以后：渲染层 238 个文件 5605 条全过（main 的 `locales.test.js` 在里面）；`test:electron` 1226 条，1225 过、1 条跳过（`renderer-build`、`native-build` 的单测在里面，`depth.test.js` 里的一条偶发 #598 修了）；Python 809 条，1 条跳过；lint（mypy 63 个文件）干净；构建过。参照：`saveCorpus.calls.json`、`composeArtboard.calls.json`、`inspected.reference.json` 从 C0 起一个字节没变；对照测试只加了一行 KNOWN（`K-depth-lattice`）；`stageDraft` 对冻结的旧画法（`render/testing/todaysDraft.js`）逐像素相等 30 种；`photoRegionPng` 逐字节不变。
  - e2e：新 `173-preview-export-parity`（23 条，15fe9fdd 之前 22 条，6.8 第 5 条；编号和 main 的 `173-missing-remove-checks-first` 重了，一律写全名）；改的：128、132、网页 05（C0，读新属性）、131（C0、C7 各加一条）、123（C0 加两条描边，C1 转绿，7d62fa85 只在 1024 展开面板时预期失败，审阅后按屏幕的像素采样）、43（C1）、164（C5 两条，第二轮审阅后加两条：后台解码的八个方向、LUT 50% 的清晰图），`e2e/helpers/app.js`（`AFTERFRAME_E2E_DPR`）。没有为了变绿放宽的。
  - 本地：每步列的 spec 在默认窗口和 1024 × 684 展开图层面板跑过，1be959bf（加了 `AFTERFRAME_E2E_DPR`）起也在 1024 × 684 DPR 1 跑，网页 01、03、04、05、06 在 Google Chrome 上跑过（这台机器没装 Playwright 自己的 Chromium）；整套和网页整套是门的事：第三轮的门在 3a643cac 上，最后的门在合并 main 以后的 ff772749 上（1024 × 684 DPR 1 整套 1338 条，1307 过，12 条挂，都在 main 上一样挂；网页 68 条 67 过），数和判断见 review 的「R4 的记录」。合并 main（770704fc）以后，main 在编辑器里动过的 spec（03、137、24、28、58、`177-export-presets`、`177-advanced-settings`、175、`80-repaint-reference`、16）和 R4 的（173-preview-export-parity、164、33、131、19、`123-layer-glow-parity`、132、128）在默认窗口和 1024 × 684 DPR 1 各 265 条过（173-preview-export-parity:441 是预期的失败）。Windows 开发机 C0、C5、C8 都连不上。数和偶发见 review 的「R4 的记录」。
  - CI（PR #610 第一轮，2ab4baf9）：core、conventions、windows-checks、electron-e2e 四片（macos-15，DPR 1，173-preview-export-parity 都过、第 10 条的字照预期失败）、windows-e2e (1/3)、(3/3) 过；windows-e2e (2/3) 挂了 173-preview-export-parity 两条，重试一样：第 10 条的字 44.8（文件挪 0,-1；预期失败只写了 darwin）、11b 拟合的锐度比 0.8643（win32 没有数，用 darwin 的 > 0.909）。在这台 Mac 上用软件渲染重现（`--disable-gpu`，或只 `--disable-gpu-compositing`，1024 × 684 DPR 1 拟合 0.860 / 0.865：Windows CI 1024 × 720 的截图含 36 px 的标题栏，舞台和这个一样大；读低的是合成那一侧，只关 2D 画布的加速读 1.35）：HEAD 和 C0（050a8ff5）舞台截下来的像素逐字节一样，拟合和约 100% 都是；只有 `renderPreviewAt` 差不到 1%（拉普拉斯 RMS 6.18 对 6.22）。第 10 条的字 GPU、软件、HEAD、C0 都在 45 到 47。所以两条都不是 R4 的，abf1ff3f 只改 spec（6.8 第 5 条、上面第 13 条），产品代码没动；改后本地默认窗口、1024 × 684 DPR 1、1024 × 684 展开图层面板各 22 条过（第 10 条的字照预期失败），`npm run check` 过。审阅以后 15fe9fdd（也只改 spec）：第 10 条的字加一条每个平台都判的（位置、大小、有没有字），预期失败那条的 Windows 理由改成量到的（文件里的字淡，不是重）；11b 的低数改叫 `software`，按 `gpu_compositing` 取，Windows 用 GPU 合成时回到 darwin 的；注释里 Windows 的舞台、缩放改对，写明约 100% 那块抓不到软。改后三个窗口各 23 条过（字的新条读 51.34 挪 [0,-4] 高 40 对 41、45.25 挪 [0,-1] 13 对 13、46.6 挪 [0,0] 14 对 14），用临时补丁加 `--disable-gpu-compositing` 在 1024 × 684 DPR 1 跑 `bar-id` 和 11b 4 条过（11b 取 `software`，拟合 0.860、约 100% 0.998，展开面板那一半也过），`npm run check` 过。没有留 e2e 加 Chromium 开关的钩子：软件渲染的测量用的是临时补丁，量完就还原了。下一轮 Windows CI 才是最后的验证：GPU 那行会说是不是软件合成，11b 约 100% 的数在 Windows 上量了、没打出来、没判过，11b 在 1024 × 684 展开面板的那一半在 Windows 上还没跑到。
- 行为（都写进 PR 说明）：
  - 贴纸（C1）：描边变圆、大描边不再被切；宽的库贴纸在预览里和文件一样大，高的选框、手柄贴住图；淡墨上的描边变浓；细笔画配大描边时预览出现文件里本来就有的条纹；改大小、缩放时描边先拉伸、略软，停下 150 ms 后画清；抠图面板的描边预览按真实粗细；新库条目的「尺寸」写文件的尺寸。同一份文档存出来逐字节不变。**【输出变】**（乙 8）：画板留白里的库贴纸放下、改大小后，文档里存的尺寸等于拖到的，不再是「拖到的 × h(w + 2p) / (w(h + 2p))」（900 × 300 描边 8 以前小 5%，120 × 40 描边 32 小 43%，40 × 120 描边 32 大 75%）；手写字贴纸按墨迹放，以前按生成的原图和墨迹的形状比例变宽变窄。这两条只在画板上还有别的东西（排版有 `env.pictureSize`）、图已经解码时成立；没有时按 `natural` 放，和 main 一样会变大小（3.7，#615 的 M3）。
  - 面板上的数（C2）按文档换，和以前差约 1e-4（相对），舞台上不到一个像素。
  - N22（C4）：带透明的照片 LUT 强度不到 100% 时，半透明处和文件一样。
  - 色板（C4、C6）：清晰档到了以后不再换颜色；拖 LUT 强度不读回；打开边框工具或选「照片取色」时舞台留着上一张，直到两份取样读回来。第二轮审阅后：按住对比、强度拉过 0 再回来不重读；底色是照片取色时拖裁剪框、拉直，停下 150 ms 才读（以前每一步都画两张、在 worker 里读回）。
  - 拆图（C5）：裁得很小的大图约 15 ms 先看到带字的软图，清晰图照旧约 310 ms（1 亿像素，没有 LUT 时；带 LUT 的软图约 55 ms 上台，清晰图比 main 晚 23 到 37 ms，上面第 15 条），那一下约 290 ms 的卡照旧在；带 LUT 时舞台图和文件同一个次序：先切、拉直，再调色（#615，上面第 15 条），不线性的 LUT 下拉直过的照片和文件一样，取色底色在条纹上也一样（以前差约 40 级；颜色匀着混的照片上可能取成另一种颜色，见上面「已知」），原地换过的 LUT 文件每一行和文件同一张表，不露上一个 LUT 的颜色；没 LUT 时舞台图按一个矩阵从档位画，细节多或拉直的略锐；LUT 下整张解码的大图调过色的内容画完就放掉（第二轮审阅后；之前留到关图，1 亿像素裁到四分之一约 95 MB）。
  - 进 LUT 工具主线程不再读回（28 → 0），进边框工具 1 → 0；放到照片上的字、logo 的黑白按调过色的照片在 worker 里读（C6）。
  - 深度（C7）：**【输出变】**带深度遮挡的另存为、覆盖、切片，遮罩的边挪到照片的像素格上（语料里没拉直最多 0.747 px、拉直 1.159 px），预览一起挪；模板缩略图里主体后面的字也在后面（有深度引擎的 Mac；Windows 和 macOS 12 的包没有，照旧画在前面）。
  - 图的形状和图层的 `natural` 不同的附着贴纸，图整个出了照片时挪到画板上，保存时不画（审阅后）。
  - 计划抛错时舞台不空：画上一份好的，没有就画整张照片（审阅后）。
  - 看不见的：属性和后门（8.14）；`components/ArtboardCanvas.jsx` 改名 `PlanCanvas.jsx`；`usePlainPreview`、`plainPreview` 删了；没有新文案，没有控件挪位置。
  - 不变：拖裁剪框、拉直、缩放平移、拖字、边框滑杆、LUT 滑杆的手感（13.2 的门槛，数在 review）；没边框的窗口视图照旧 CSS 裁窗和转角、清晰度不变；裁剪、贴纸、AI 里不出 ROI；舞台透明处照旧露底色；机模里的字不裁（E1）；拆图的门槛、就绪、缩略图、读数（R3 的 D1 到 D10）；另存为、覆盖、导出尺寸、画布上限；同一份文档存出来的文件（除了深度遮罩的边）。
- `site/scripts/film/frames.cjs` 直接调 `planDocument` 和 `canvas2d.run`，没有测试；两个的签名、`run` 的调用记录都没变。

### R5 图层改为画布绘制（#625，已合并，随 0.5.31 发布；必做；F19 收尾）
- 依赖：R4；前提是 R4 的一致性 spec 与 bench 稳定。
- 待定：今天导出的文字比预览高一点（实现 #433 时的报告：Inter 117 px 的字高 7 px，main 上就有，未核对），统一画法时要选一边。（2026-12-13 定了：照页面，甲1 = B，C1 做的，见下面「实施时」。）
- R3 留下的：拆图的舞台上不画图层的 DOM（`TextCanvas` 只在改图层的工具里挂，那时是 `editorTools.editsLayers`，U6 起是 `isWindowView`），图层由舞台图画，R5 不用管拆图。
- D4 留下的：`TextCanvas` 每个图层是一个按 id 键的包装元素，照片文字换父节点那一帧还是同一个元素，所以不跳（`141` 逐帧量、`TextCanvas.test.jsx` 守着），换成计划的框时要留住这一点。
- R4 留下的：
  - 图层像素进 `PlanCanvas` 的图层层；`TextCanvas` 里贴纸 `<img>` 下面的描边画布（`StickerOutlineCanvas`）、`getMaskUrl` 和 CSS 遮罩随 `StickerLayerEl` 删。123 的 `outline-40-natural-off` 在 1024 × 684 展开图层面板时预期失败（`<img>` 和描边画布各自对齐设备像素），图层进画布以后应当转绿。（R5 的 C4 删了这些，预期失败去掉了，4489db8b。）
  - `TextCanvas` 的输入和写回还是 v1 的显示单位，经 `doc/shownBasis.js` 从文档换（6.7）；点击框换成计划的框、去掉 `transition.writeLayers` 没人接，落在这里。（2026-12-15 照 R5 的计划改：框 R5 换；写回 R5 不做，画布手势的写回交给 U3，面板的写交给 R6。）计划的位置和画出来的像素差 1.94e-4 个格子；131 要求平移后遮罩 URL 不变，换法要守住它。（都做了：画布手势 U3 起按节点写，面板和画布上打的字 R6 起按节点写，`writeLayers` 没有了。）
  - 有边框时照片、命中框、深度调试图、图层按排版的 `contentRect` 放（`drawFramed` 的 `content` 选项，6.6）；都挪到计划的数上以后去掉它，173-preview-export-parity 第 13 条守着。（R5 的 C3 去掉了，97b7f58b、44e1fdbf。）
  - 123 的文字几条和 173-preview-export-parity 第 10 条记下的最好偏移和墨迹框高度（屏幕上、文件里，只记不断言）是下面「待定」那一项的数据，不是答案；173-preview-export-parity 第 10 条字的那条在 macOS 上预期失败（文件里的笔画重）。（R5 的 C4 起舞台照文件的画法画字，预期失败去掉了。）
  - 手写字贴纸：排版的 `pictureShapeOf`（`layout.shapeOf`）、`placedAt`、`sizeOf` 读的图是生成的原文件（`source` 是 `{ kind: "file", path: rawPath }`），不是裁好的墨迹（`stickerPath`、节点的 `pixels`），所以排版里放在画板上的手写字的框是原文件的形状（判画板外已经按墨迹，3702f03b）。修法：`pictureShapeOf` 读 `node.pixels ?? node.source`，`needsResources` 载 `pixels`。还要一条退路（#615 的 M3）：排版没有 `env.pictureSize`（画板上只有这一个）或图还没解码时，`pictureShapeOf` 退回 `natural`，手写字放进留白一跳就变大小；手写字（`generation.kind === "handwriting"`）按 `node.natural` 定形状（就是墨迹画布的尺寸，`HandwritingModal.jsx`），形状和 `natural` 不同的普通贴纸按舞台解码出来的图定，或者图解码时回填 `natural`，这样没有 env、没解码时放下也不变大小。这一条的代码在 main 上另开小分支（#610 合并以后），不等 R5。（2026-12-15 改：小分支没开，R5 也不做，改在 RC1。手写字那一半 RC1 的第一个 PR 做了，没走 `pixels`，直接按 `natural`；库贴纸那一半在第二个 PR，见 RC1。）
  - 一问（R4 没问）：拖出画板的附着文字今天在画板外看得见、不存进文件；图层进画布以后是不是照旧看得见（推荐照旧）。（甲2 定了：照旧看得见，主体后面的也是，51b2a0c7、184 第 4、4b 条。）
- 文件：`TextCanvas.jsx` 的 `TextLayerEl`、`StickerLayerEl`、`OverlayLayerEl` 只留命中框；图层像素由执行器画进 `PlanCanvas` 的图层层（底图与图层分层缓存，拖动只重画图层层）；`render/drawLayers.js` 成为唯一的图层画法；删 `TextCanvas` 的 `depthMask`、`getMaskUrl` 与 CSS mask；`editorTestApi.getLayerMask` 改读执行器的遮罩栅格。编辑态按 6.7：画布一直画正在输入的图层，contentEditable 透明，只给光标和选区。
- 测试：`173-preview-export-parity` 把图层并进 `renderPreviewAt`；新用例「编辑中与失焦后像素相同」「光标落在画布字形之间」；`113-font-kerning`、`115-focus-layers`、`41-text-layer-panel`、`19-editor-layers`；拖动帧时间预算。
- 行为：预览里的文字、贴纸与导出用同一套画法，编辑中也是。
- 计划（2026-12-13 定）：产品负责人答了甲1 到甲3（13.3 末尾），乙、丙各条照计划做；计划、各段的笔记和证据在 `.claude/edit-doc-state/plans.local/r5/`（不提交）。从 main 的 ef094383 开；把 main 合进来四次：c93319db（main 的 48f715a3，#622 到 #654）、0d7c0966（46b941eb，#655 到 #666，带 #662 的空心字）、c30cbaa1（c3983b54，#667 到 #672，带 #672 的视图裁切）和 de6796a9（4196db78，#673 到 #675，带 #674 的超大图层，见下面「实施时」）。
- 实施时（一个 PR，C0 到 C7，各段审阅后的修复都在里面）：
  - C0（d9fe1ef6、cacfe017 等）参照和量具，用户看不见：后门 `renderPreviewAt` 的 `layers`、`getLayerCanvas()`；新 spec `184-layer-canvas`、`185-text-typing`（计划里的 180、181，main 上这两个号先被占了）；173 加 9b、11d，`e2e/helpers/parity.js` 加硬边图；bench `scripts/bench-editor/layers.js`。
  - C1（42ba4d4b、6bbba98b）【输出变】存的字照页面的排法画（甲1 = B）：存字的画布 `textRendering` 从 `"auto"` 改成 `"geometricPrecision"`（屏幕外的画布上没有 macOS 的字体平滑，字和舞台一样细），`textBaseline` 从 `"middle"` 改成 `"alphabetic"`，基线照页面，按字体比原来低 0.06 到 0.13 em（Outfit 0.076）；Playfair Display、Caveat 和页面一样宽；不转的字落在整像素上，正好在半个像素上的总落在同一个；下划线、删除线从字母基线量（下 0.06 em、上 0.3 em）。左右对齐的字落回编辑器显示的地方（乙1）：`alignOffsetX` 的符号从 c2fa1caa 起就反了，块偏出一整个块宽，渐变也不在块的中间；`add_text` 的补偿同一个提交删了，它的文件不动，`edit_asset` 左右对齐的字挪到编辑器显示的地方，用户边框模板里左对齐的字也挪（语料的 `frame/user-mine*`，9 份）。存图语料 307 份里 163 份变了，都是有字的（裁在像素零头上的 `edge` 8/26、边框 87/111、几何 36/120、图层 17/28、`apply_frame` 5/5、`edit_asset` 7/10、覆盖 3/4、`crop_assets` 0/3）。边框面板的模板缩略图、拆图的舞台和缩略图跟着变；官网影片的帧重跑 `site/scripts/film/frames.cjs` 以后才变，这次没重跑。舞台在 C1 不变（字还是 DOM 的）。
  - C2（03477c42、1148f0ad、84abbd48）：`render/layerRaster.js` 从 `drawLayers.js` 拆出三段（6.4），`render/layerCompositor.js` 和它的单测，`renderPreviewAt({ layers: true })` 用自己的合成器；舞台还没用它，保存的调用和上一次一样。
  - C3（97b7f58b、b2fcf195、28880f94、5264152d、44e1fdbf）【显示变】：照片的裁窗和点击区、轮廓、深度调试图、加载图、平移的热区、图层的命中框和吸附线按计划的数放（乙7、丙4、丙5，6.6）；主体后面的图层按计划画照片的地方裁；照片上绑定 EXIF 的字在工具、命中框、编辑框、图层面板的行和文件里都读排版用这张照片的 EXIF 给的字（乙9，N43；文件也变了，【输出变】，语料里没有这样的字）。N43 的门（`EDIT_FUZZ_RUNS=10`、`R2_PARITY_RUNS=30`）在 C0、C2、C3 上都是同样的 3 个失败，所以没退到 U3。
  - C4（46022601、4489db8b、4621aab9、50b377bb、7ab459a0、c2266c0b、b63abcfb）【显示变】：舞台的文字、贴纸、蒙层画在图层画布上（6.6），画法是文件的，所以字重、基线、效果、描边、背景都是文件的：多行的描边一个块一个渐变，描边转角是圆的，下划线、删除线和斜体、手写体出头的地方和文件一样，半透明或带阴影、发光的贴纸，选择手柄和悬停框不再跟着淡或发光；123 那一圈没了。主体后面的由合成器按屏幕的密度挡（5.3），网页版「主体后面」那一章也是（e2e-web 12）。缩放、改大小时按住（5.8）。字体后到的重画（也包括字体在别的工具里载好的），贴纸的图到了才画。打字时 C4 还是不透明的 DOM 编辑框画字，C5 换掉。默认值：两个退路打开；合成器的上限 96 MB（计划是 128，见下面「不同的地方」）。
  - C4b（审阅后，b4245f0a、5a61185d、1f37c0e0、46e273fe、e0419a99、22772e7c、51b2a0c7 等）【显示变】：没边框时图层和命中框按舞台那一份计划放，不另规划一份；计划抛错时只留同一张照片上一份好的，每张照片警告一次；按不到一个像素的平移停下后主体后面的重做；主体后面的图层拖出画板的部分也画（甲2）；`depthMaskForView` 删了，`occludeOn` 是保存和舞台共用的挖法，`render/planOnTarget.js` 是把计划和深度放到目标上的一个办法；渐变没有角度时按 90° 画（之前是 `NaN`，画的时候抛错；面板总给角度，【输出变】）。e2e 和 bench 在 macOS 上按 sRGB 合成（68e91c08、9252948d）。
  - C5（acd73aae、18690627、52b80d4e）【显示变】：打的字由图层画布画（乙4，6.7），编辑框只给光标、输入法的下划线和选区（C7 起下划线是 Chromium 画的，拼错的词也透明，见下面 C7 的修）；钉在左边或右边的字从开始编辑时那条边长出去，缩放、改字号时留在输出上；以换行结尾的字的框和画出来的一样高。【输出变】标题大小写换成 CSS 的 `capitalize`（T1）：按 `Intl.Segmenter` 分词，标点后面也大写（well-known 变 Well-Known），舞台、命中框和文件都是；全大写、全小写不变。输入法组字时 Esc 归输入法。打字时 ⌘Z 撤回整段打的字（52b80d4e）。
  - C5b、C5c、C6a 到 C6d：见下面各条。
  - 合并 main 带来的 #662：填充是 `"transparent"`（Ghost 预设）的字在舞台和文件里都是空心的；打字时这样的字照 C5c 留着描边（ca4026be），185 第 20 条、206 改读舞台的像素（60ce667e、884a7bef）。
  - R5 的审阅（f4ce746b）【显示变】：编辑器的视图 `overflow: clip`（之前是 `hidden`），放大以后光标走出视图边（End、打字）不再把视图滚走（185 第 21 条）。main 从 #672（c3983b54）起也这样裁，c30cbaa1 合进来，所以这一条和 main 已经没有区别。
  - #625 审阅的贴纸那一条（08c35ecd、8c4a2fd3、ff889ef5）：合成器和页面一样长寿，原来留着画过的每张手写字 PNG 的路径（`data:` URL，一张最多 1.5 MB，改一次色就是一张）直到退出；现在编辑器关掉时全放，开着时只留舞台的图里还有的（5.1）。显示和文件不变。
  - Windows 的 CI（dd27457e）【显示变】：170b1f02 的 CI 上 Windows 第一次跑 C6d 的测试，184 第 13e、13g 条挂了。没有 GPU 合成时一步改动显示到屏幕上比 150 ms 还久，拖动时每两步之间都算停了，视口画布每一步都画；现在「停了」从改动后的第二帧算（下面 C6d 第二项）。184 第 13e 条按舞台 3200 × 1856 css 模拟（Windows 的标题条让舞台矮 36 css px，画板到不了上限），13e、13g 按每一步在屏幕上停了多久读，门槛没改。存的文件不变。
  - 合并 main 的 4196db78（de6796a9，#673 到 #675）和 #674 的移植（ee493fb8）：#674 让超过画布上限的文字、贴纸存进文件，只画落在文件上的那一块（`render/layerCut.js`），连那一块也放不下时抛 `LayerTooLarge`、不存（main 上的【输出变】）。它改在 main 的 `drawTextLayer`、`drawStickerLayer` 里，R5 已经把这两个拆成 `layerRaster` 的三段：合并时 `drawLayers.js` 照 R5 的，ee493fb8 把裁切移进 `layerRaster` 的文件路径（6.4），放得下的图一个调用都没变，调用记录不变。舞台不用改：合成器做的画布都在上限以内。`drawLayers.cut.test.js` 里 R5 本来就不同的几何（字母基线、不转的字在整像素上、左右对齐的块以 `x` 为中心）按 R5 的数改了。209 的第一条（152 个 W 的一行）在 ee493fb8 上缺省和 CI 的窗口里都挂（和 30 个 W 的差 2788 个像素，门槛 972.73）：不转的字放在整像素上，宽度是奇数像素的画布（30 个 W，15,143）挪半个像素，偶数的（152 个 W，76,738）不挪。3ef57523 把参照换成 22 个 W（11,104，偶数），先查两张画布奇偶一致再比像素，门槛不变（【改了测试的预期】）；Mac 上两个窗口 12/12，Windows 的 CI（260d6a08）上两张画布也是 11,104、76,738，差 0 px，6/6 过。#675（拖裁剪边时 ⌘Z，机模的留白）合并时没有冲突。
  - C7 文档：本文的状态段、3.7、5.1、5.3、5.8、6.4、6.6、6.7、6.8、8.14、第 11 节的 R5 和 U3、第 12 节、13.3 末尾；review 的 F19、N43、N44 到 N48 和「R5 的记录」；`docs/agent-native-mcp.md`、`docs/developer-setup.md`、`scripts/bench-editor/README.md`。
  - C7 的修（f266a71f，C7c 到 C7e 审阅后的修合成一个提交，在 d6b86e9c 上）【显示变】：编辑框的 `color` 也是透明的（之前是强调色）。Chromium 的拼写检查把标成拼错的词按元素的 `color` 画，不按 `-webkit-text-fill-color`，所以 C5 起打进去的拼错的词按行的字号用强调色画在画布的字上面，大字号时画布自己的字形每个键都是冷的，放上去一次 14 到 37 ms（G16 拟合那一行，下面「量了什么」）；现在拼错的词和别的字一样，拼写的红线照旧（185 第 22 条，在 d6b86e9c 的渲染端上强调色 23,194 px）。输入法组字时（compositionstart 到 compositionend）编辑框的填充是那条下划线的颜色（`composingLine`：字的填充，带着图层的不透明度；渐变取第一个不透明的色标；填充透明的，比如 Ghost，用强调色），一个 CSS highlight（`af-composing`）盖住编辑框所有的字：Chromium 按 highlight 的字用编辑框透明的 `color` 画，所以编辑框一个字形都不画，线是 Chromium 自己排的，任何倍数下都对。哪种组字有哪条线是 C7d 用 AppKit 的入口（`setMarkedText:selectedRange:replacementRange:`，带 IMKit 自己的标记，一个没提交的探针）在 main 和 R5 上、深浅两种主题、适合窗口和放大 2 倍读的：标记带下划线的（IMKit 选中的未转换、已转换、选中的已转换，日文那样的分句，不写颜色的下划线）Chromium 照标记画（0.17 的灰、1 css px，选中的未转换 2 css px；选中的分句黑、2 css px；不写颜色的黑），main 和 R5 一样，C5 起没丢；不带的（纯字符串、CDP 的组字、IMKit 未转换的标记）按编辑框的填充画，C5 起填充透明，所以一直没有线，现在有了（185 第 23 条：白、蓝、Ghost、白 30%、回车后的空行、全选着替换、取消、组到第二个字时放大 2 倍）。和 main 比：Ghost 和渐变的字组字时有线（main 没有）；输入法自己颜色的线不跟着图层的不透明度淡（main 的编辑框带着不透明度，是推的，30% 时 main 上没读过）；没有下划线标记的组字（CDP 的、IMKit 未转换的）上面是 Chromium 默认的黄底（255,221,85），盖住画布上组的字，C5 起就这样（main 的 DOM 字画在黄底上面）。真的拼音、日文输入法没手打过，它们发哪种标记不知道（手测）。185 第 4 条的 Playfair 换成词典里的词（"Foggy flight"）：乱码在全选着停够 50 ms、后面再打一个空格时会被标红，那不是字的样子（【改了测试的输入】，门槛不变）。存的文件不变；改了三个默认值：编辑框的 `color`（`TextCanvas.jsx` 的 `EDITOR_LOOK`）从强调色到透明；组字时编辑框的 `-webkit-text-fill-color` 是那条线的颜色（之前透明）；组字时设上 `af-composing` 这个 highlight（页面没有 Highlight API 时既不填色也不设 highlight）。
  - C7f（2026-12-19 到 12-20，在 4ed3491a 上；各步的记录在 `.claude/edit-doc-state/plans.local/r5/c7f/`，不提交）：
    - 字体检查（e22bccf3；bd86ab1c 补一条单测、改注释，构建出来的渲染端和 8a0560af 的一样）：`fontFaces.js` 的 `fontLoaded` 按字族、字重、字形记住已经找到载好的字，`document.fonts` 的字体数没变、第一个字体还在时照记住的答，两样有一样变了就全扔。只记「载好」，「没载好」每次照旧去查，所以合成器在字体载好时重做的那条路照旧。只看这两样的理由（在这个 Electron 43.2.0、Chromium 150 里量的）：在页面最后加一张带字体的样式表只加它自己的字体；对带字体的样式表做别的改动（改它的文字，dev 服务器改 `index.css` 也算；插、删规则；删掉、停用、加在别的表前面）会把页面每个字体都换成新的、没载好的，字体数常常不变。C7e 的原型 P1 只看字体数，dev 里每改一次 Tailwind 就会把新做的、没载好的字体答成载好。用脚本删一个字体再加一个、字体数不变的，查不出来：`src/`、`electron/` 里没有这样做的，打包的代码里会从脚本加字体的只有 maplibre-gl 给地图样式的 font-faces，`PhotoMap` 的样式不用（注释写了）。这个前提没有提交的 e2e 守，升级 Electron 以后要再查一遍（C7f 用的是本机的探针 `plans.local/r5/c7f/fix-font/scripts/faces-probe/main.cjs`，没提交，可能已经不在）。中文每打一个新字，一键里第一次问照旧走一遍 459 个字体（Chromium 里约 100 µs），后面几次都命中。显示和文件不变，没改默认值。省了多少见下面「量了什么」。
    - 草稿的修（cecb6118）【显示变】：C7e 的复核找到的，C5 起就有。打字或组字时那个文字被拿走再原样放回（Agent 拿走；删掉再撤销；藏起再显示），编辑框回来时是文档的字（"Hello"），画布却一直画草稿（"HelloXYZ"），到下一个键或失焦为止；放回的编辑框也没挪到画布放字的地方（`translate` 是空的），到下一个键为止。现在合成器一次画里没有那个文字的节点时就放掉它的草稿；`TextCanvas` 只在编辑框在的时候报打字的是哪个文字，`LayerCanvas` 照双击时那样放掉草稿、摆好编辑框（185 第 24 条）。同一类的：编辑框开着、还没打键（或打回了文档的字）时字被改了（Agent，绑着 EXIF 的字晚到），之前画布画改过的字，透明的编辑框里还是原来的字，光标落在没画出来的字形之间；现在 `EditableDiv` 在那次提交里把自己的字报成草稿，画布画编辑框的字，就是 main 上看到的样子（185 第 25 条）。这样那次提交画两遍（先改过的字，再编辑框的），中间不开帧，屏幕上看不到改过的字。Esc 照旧留下文档的字，打过字以后失焦照旧提交编辑框的字。新的单测和 185 第 24、25 条在旧的渲染端上都挂。存的文件不变，没改默认值。
    - 合并 main 的 0f13a254（db0b7fef，#681、#682）：冲突只在 `TextCanvas.jsx` 的 import，R5 的三行留着，#681 的 `attachTypingUndo` 接在后面。#681 打字时的 ⌘Z、⇧⌘Z 和「编辑」菜单的撤销、重做，每一步都给编辑框一个 `input`，画布照打字那样跟着画，代码不用改。8a0560af 让 212 的 `expectBox` 每按一下都查画布画的是编辑框的字，加第 29 条（撤销、重做以后窗口里的画面和打同样的字时一样，读到均值 0、最大 0）；让画布不理撤销、重做的输入，212 的 29 条挂 26 条。一按画几遍跟着 Chromium 的步数（第 29 条里一按两步画两遍）。212 第 25 条在 1024 × 684 展开图层面板的窗口里挂，是 #681 的（下面「整套 e2e」）。
    - C7f 文档：本文的状态段、5.8 的表、6.7、11.1、第 11 节的 R5、RC2、U5、R6；review 的「R5 的记录」「没验证的」和修法的列表。
- C5b（产品负责人 2026-12-16 拍板「改产品，按导出格子画」）：有边框时舞台画 W 宽的导出的格子（W 是画板在屏幕上的设备像素宽），一比一，和存成 W 宽的文件逐像素一样（`render/stageLattice.js`、`state/useStageWidth.js`，计划见 `{ kind: "view", width }` 一条）。缩放、改窗口大小、开关图层面板时两张画布按同一个映射拉到排版的框上，停 150 ms 后换到新格子，底图画一次、图层按新密度做一次；平移不换格子。画板的高度和排版的框差一两个设备像素（竖幅最多三个），底边每个手势动两次（第一下和停下）。超过照片原尺寸时照旧拉伸；长边过 4096 或过 16 MP 时 C5b 也照旧拉伸，C6b 起舞台在格子上画看得见的那一块（见下面 C6）。没边框的舞台不变；存的文件不变。界面缩放不是 100% 时底图画布和图层画布一样落在设备像素上。
- C5c（产品负责人 2026-12-16 拍板，细节照 Figma、Sketch）：打字时舞台画的那个文字不带阴影、发光和描边，打完字才画上（Sketch 的做法）；填充几乎透明（不透明度 ≤ 10，渐变时两端都 ≤ 10）的留着描边（Figma 的做法），不然只剩光标。从双击进去（只有双击能进去）到失焦（点别处、换工具、切走窗口）、⌘↩ 或 Esc，每一次画都这样：当场画、按住时、停下、有边框时在导出格子上、深度遮罩后面。打字时在面板上拖数值（比如描边粗细）或 Agent 改的效果当场进文档，打完字才画；点面板上的开关会先结束打字；打字时 ⌘Z、⇧⌘Z 归编辑框自己，只撤回字。带效果的那张图留着，Esc 或没改字退出时直接画它，不重做（深度遮罩后面的那张遮好的图进出各重做一次）。main 打字时 DOM 编辑框用 CSS 的 filter、textShadow、-webkit-text-stroke 当场画发光、阴影和纯色描边，渐变描边打字时本来就不画；R5 的 C5 起在画布上三样都画。只改舞台的显示，文档和存的文件不变（185 第 14 到 18 条守舞台，第 16 条打字时开的效果存进文件，第 18 条打字时拖面板上的描边粗细）。
- C6（产品负责人 2026-12-16 定了交互细节照 Figma、Sketch，两个的矢量图层在任何倍数下都清楚）：过了上限的图层和画板也按屏幕的密度画看得见的那一块。上限是一张图的上限，长边 4096 或 16 MP（`canvasHelpers.js`），按舞台的密度算：放大以后的大字、大贴纸，放大以后有边框的画板。
  - C6a（`e6de783a`）：过了上限的文字和贴纸在每个倍数下都清楚：看得见的部分加四周 256 设备像素按屏幕的密度画成一块（`render/layerCompositor.js` 的 `pieces`，舞台打开，别的读者不传就关着；`render/layerRaster.js` 画一个节点裁出来的一块；边距和密度是 `render/stageWindow.js` 的 `pieceWithin`：256、128、64、0 里放得下的最大的，0 也放不下就降到放得下的密度）。之前整张按放得下的密度做、拉伸，文字带效果、最大倍数、默认窗口时拉伸 4.72 倍（184 第 13 条在 2.11 倍：差 8 级以上的像素 0.43% 到 1.2%，现在最多 0.0003%）。发光和软阴影从替身来（整张按 ≤ 4 MP、按比例排的一张，`layout: "exact"`），从清楚的字形落下：第一行对得准，下面几行量到的偏差是默认窗口 0.76、CI 的窗口 1.07、图层面板打开时 1.38 个设备像素（三行字上分几次叠的宽发光，中间那一行）；细线下面的宽发光横向可能偏几个像素。
  - C6a（`a85516a1`）：硬阴影（Riso）每块单独压（`render/layerShadows.js` 的 `pressEffects`）；和宽发光在一起时，按 W 除以压得下的密度那么多软。
  - C6a（`e6de783a`）：平移、拖动出了边距，或者视图动的时候第一次看到的节点，块里没有的部分画替身（最大倍数时拉伸约 10 倍，之前整张是 4.72 倍；接缝可能露出来），视图停 150 ms 以后做一块（`stillIn`），这之前不算画好（`settled`）。缩放和打字当场做（在打的字没有替身）。三个以上这样的节点占满视图（默认窗口）时离中间最远的降一半密度，和缓存的上限同一条规则；转过的高节点占满超过约 8 MP 的视图时最多软约 1.3 倍。
  - C6b（`c0879b55`）：有边框、画板过了画布的上限时，舞台上看得见的部分加四周 256 设备像素按屏幕的密度画在拉伸的画布上面（视口画布 `canvas[data-plan-window]`，6.6），边框的边、角、条和边框上的字清楚（184 第 13b 条：条的边从 10% 到 90% 是 0.8 到 1.55 个屏幕像素，没有它时 2.36 到 3.6）。看得见的当场画，尺寸变了随舞台停下画，平移出了边距停 150 ms 再画，新露出来的那一条这之前是软的。超过照片原尺寸时照片和相机图照旧（预览档和它自己的图）。
  - C6b（`37a247a8`）：照片原尺寸以下、过了上限时舞台也是 W 宽的文件（173 第 15 条：均值 0.01、最大 0.07，没有差一级以上的像素）；C5b 是原尺寸计划拉伸。视口画布下面是原尺寸计划在上限以内按它自己的像素画（`usePlanView` 的 `under`），缩放不重画。图层和命中框按 W 的计划放：跨过 4096 或 16 MP 时挪不到一个像素。184 第 17 条过了上限那一步有意改了（原来读原尺寸计划，不在格子上）。
  - 不变：照片（R4 的 2200 px 预览档）；存的文件和文档的别的读者（语料 307 份，A B B A 对 C5c 的 `d617be0e`，304 份四次都一样，另外三份每次跑都有一到三级的起伏，两边的构建都出过同样的结果）；C6a、C6b 没有改默认值（C6c 改了，见下）。
  - C6c（产品负责人 2026-12-18 答「提到 2400 万」）：图层画布的预算（`render/stageLattice.js` 的 `LAYER_CANVAS_PIXELS`，按视口的设备像素算）从 16 MP 提到 24 MP，改了默认值。编辑器全屏时 6K Pro Display XDR 的 2 倍（视口约 19.8 MP）、Studio Display 的「更多空间」（约 22.5 MP，离 24 MP 差 6.3%）上图层画布按屏幕的密度画，有边框时舞台也在导出格子上；之前降到 DPR 以下（3200 × 1900 css、DPR 2 时 1.641，每个倍数下都软 1.22 倍，适合窗口时也是；main 的 DOM 在那里是清楚的）。代价只在视口超过 16 MP 的屏上：图层画布的 backing 在 3008 × 1692 css 时 79.4 MB、3200 × 1800 时 89.9 MB，24 MP 及以上（比如 8K 的 2 倍，3600 × 2200 css 时量到 96.0 MB）是 96 MB，之前都是 64 MB；页面上所有画布多 19 和 32 MiB（模拟 DPR 2，边框里 30 个图层）。图片按屏幕的密度做，占合成器 96 MiB 预算的更多：过了上限的节点的块（16 MP，64 MB）和替身（16 MB）旁边看得见的别的节点放不下时，离中间最远的那个按一半的密度画（3200 × 1800 上 4 倍时贴纸软 2 倍，`73feb68d` 是 1.186 倍；C6d 起预算跟着图层画布涨，见下）。有边框、适合窗口时画板按格子超过 4096 px 宽（3200 × 1900 css 时 4123）或者超过 24 MP 不在格子上（3600 × 2200）时，整张画板上多一张视口画布，边框的每次改动两张都重画：拖边框的滑块时帧间隔 p95 从约 10 ms 到 16 至 19 ms，页面上所有画布多 84 到 88 MB，其中图层画布的 backing 多 31、32 MB（审阅时量的，`8db1d31a` 对只改回这个常数的构建）。块和视口画布还是最多 16 MP（`canvasHelpers.js` 的 `MAX_CANVAS_PIXELS`）：这样的屏上过了上限的节点或者视口画布看得见的部分超过 16 MP 时按放得下的密度画，24 MP 时最多软 1.22 倍（184 第 13c 条：3200 × 1800 上画板 5800 宽时视口画布 1.781，软 1.12 倍）。
  - C6d（2026-12-18 审 C6c 时定的）：合成器的预算（`render/stageLattice.js` 的 `layerCacheBytesOf`，合成器每次画时按它画布上的像素读）跟着图层画布涨：16 MP 及以下还是 96 MiB，过了 16 MP 按图层画布的像素成比例多给，24 MP 时 144 MiB，再大也不多给，改了默认值。块和替身不跟着屏幕变大，别的图片按像素变大，所以按画布涨的预算在同一个视图里不会比 16 MP 时多降一半密度。之前 3200 × 1800 css、DPR 2、4 倍时过了上限的字旁边的贴纸超了预算、按一半的密度画，软 2 倍；现在按屏幕的密度画（184 第 13d 条）。代价只在视口超过 16 MP 的屏上、看得见的和附近的节点要的超过 96 MiB 时才有，预算最多多 48 MiB（24 MP 时），留的可以比这多：之前超了预算的降到 96 MiB 以下。A B B A 对 `eb69689a`、模拟 DPR 2，那个场景不带边框时合成器留的从 84.1 到 126.1 MiB（3200 × 1800 css，贴纸整张按屏幕的密度，附近一个过了上限的字的替身也先做好了）、85.1 到 130.6 MiB（3200 × 1900），GC 以后页面上所有画布多同样的 42.0、45.5 MiB；带边框时多 15.4、17.3 MiB；边框里 30 个图层适合窗口时（G13 的场景）不变；渲染进程和 GPU 的工作集在起伏以内。C6d 复查时各跑一次：3600 × 2200 css、4 倍时留的从 89.8 到 150.4 MB（多 57.8 MiB）；10 倍时 GC 以后页面上所有画布多 14.9 到 66.8 MiB（3008 × 1692 到 3600 × 2200）。只改舞台的显示，存的文件不变（语料）。
  - C6d 第二项（2026-12-18 审 C6c 时定的）：从面板改一个连续的控件时（拖滑块、拖动改数字、在数字框里打数字，松手、回车或者离开框才记一步，`doc/editHistory.js` 的 `isOnItsWay`），有边框时画板上的视口画布只比它下面那张画布密一点的（不超过 `render/stageWindow.js` 的 `WINDOW_DEFER_GAIN`，1.25 倍）不再每一步都重画：先藏起来，露出下面那张（每一步都重画，内容是新的）；松手记下这一步时立刻画一次，或者画面停了 150 ms（`RESIZE_SETTLE_MS`：按着不动、打完数字框还没离开，还没有一步、也不知道什么时候会有）就画一次，回到格子上。停多久从改动显示到屏幕上算（改动后的第二帧起，`components/PlanCanvas.jsx`），不从改动本身算：没有 GPU 合成、画一步比 150 ms 还久的机器上，从改动算的话拖动时每两步之间都算停了，每一步都画（2026-12-18 改；GitHub 的 Windows 机器上 184 第 13g 条两次读之间 164 到 198 ms，本机按它的窗口和合成方式量，从一步的输入到下一帧 148 到 176 ms）。拖动时下一步在下一帧就来，所以一直不开始算。按密多少分，不按是不是适合窗口：适合窗口时 3200 × 1900 css、DPR 2 时它比下面密 1.002 到 1.007 倍，3600 × 2200 时 1.035 到 1.039 倍（`eb69689a` 上量的，bar-id 和 blur-card）；放大刚过上限时在每种屏上都从 1 倍起，所以也先藏起来：本机窗口（1440 × 891、DPR 2）是适合窗口的 2.42 到 3.03 倍，CI 的窗口（1024 × 681、DPR 1）是 7.46 到 9.33 倍（184 第 13g 条）。再放大密得多（本机窗口 4 倍 1.65、10 倍 4.13，CI 的窗口 10 倍 1.34、20 倍 2.68），还是每一步都画（`73feb68d` 的做法）。1.25 是按 13b 的照片下边缘量的（屏幕像素，10% 到 90%；画着时 0.8；边缘在屏幕像素上按位置读 0.8 到 1.6 都算清楚，13b 的上限 1.65）：C6d 复查时（`30467980`）1.005 到 1.15 每 0.005 一档和 1.2、1.25、1.34，两个窗口里视口画布藏起来时最多读 1.6，和适合窗口时一样（3200 × 1900 上 1.45）；按位置最好时 1.05 以内 0.83 到 0.99，到 1.12 是 1.25 到 1.47，再往上 1.45 以上；1.5 倍读 1.86（C6d）。点一下、选预设、撤销还是立刻画（184 第 13e、13f 条）。背景的取色器和渐变不在里面：它们每动一下都记一步（和 main 一样），每一下都画。只改舞台拖动时的显示，存的文件不变。
  - 已知的限制（C4 起就有）：视口在它的 DPR 下超过 24 MP（比如 8K 的 2 倍）时图层画布照旧降到 DPR 以下（`layerDensityOf`），每个图层在每个倍数下都比屏幕的密度低，有边框时不在导出格子上（3600 × 2200 css、DPR 2 时 1.758）。
  - 测试：184 第 13 条（过了上限的字的块：拖到停下才做、转过的、硬阴影、贴纸、在主体后面的）、第 13b 条（边框的视口画布）、第 13c 条（CDP 模拟 3200 × 1800 和 3600 × 2200、DPR 2 的视口：24 MP 以内图层画布按屏幕的密度、适合窗口时的字清楚、有边框时在格子上和过了上限的视口画布；超过 24 MP 按 `layerDensityOf` 降）、第 13d 条（3200 × 1800 css、DPR 2、4 倍时过了上限的字旁边的贴纸按屏幕的密度画、没降一半，合成器留的超过 96 MiB、在按画布涨的预算以内）、第 13e 条（适合窗口、舞台 3200 × 1856 css 时拖滑块视口画布藏起来不画，按着不动和松手各画一次；数字框里打数字，停下画一次；点一下和撤销立刻画。页面按本机舞台外面占的高度模拟：Mac 上 3200 × 1900，Windows 上多出标题条的 36 css px）、第 13f 条（放大到上限以外，每一步都画）、第 13g 条（本次窗口里刚过上限，`WINDOW_DEFER_GAIN` 两边各 4%：以内先藏起来，以外每一步都画）、第 17 条（过了上限那一步读格子上的计划）；185 第 19 条（10 倍下在打的字每个键都是舞台密度的一块，光标落在字形之间）；173 第 15 条（过了上限在格子上，`captureComposed` 带上视口画布）。后门：`getLayerCanvas()` 的 `pieces`、`standIns`、`margin`、`stillIn`、`target`、节点的 `piece`、`cut`、`covered`、`fits`；`getPlanCanvas()` 的 `windowDraws`、`lastWindowMs`、`window`；`getState().stageLattice.windowed`。bench：`scripts/bench-editor/layers.js` 的 `layers-pan-20x`、`framed-pan-10x`、`layers-drag-20x` 和计数 `drawnBelowFull`、`pieces`、`standIns`、`margin`、`windowDraws`（`scripts/bench-editor/README.md`）。
- 和 R5 计划不同的地方（实施时）：
  1. spec 的编号：计划里的 180、181 和 e2e-web 11 是 184、185 和 e2e-web 12（main 上先被别的 spec 占了）。
  2. `provisional` 不在键里：它是条目上的记号，字体载好时只退掉那张图的字体已经载好的（5.1）。键里有字号和缩放；按住时按不带它们的「样子」认图。
  3. 合成器的上限 96 MB，不是 128（50b377bb：128 时整份缓存 121 MB 加画布的 backing 19.6 MB，G13 超了 11.5 MB）；C6d 起视口过 16 MP 时跟着图层画布涨，最多 144 MiB。
  4. 图层画布的预算 24 MP（C6c），计划是 16 MP。
  5. 计划第 16 节的两个退路都开着，而且固定（b4245f0a 删了开关）：没有它们 C4 的 bench 达不到 G5、G15。`holdTextResize` 只管用手柄改大小的、带阴影或发光的字（b63abcfb），没效果的字和面板上改的字号每一步都做。
  6. 主体后面的：计划说给 `applyDepthOcclusion` 加输出到屏幕的矩阵；做的是 `depthOnTarget` 把计划的矩阵和 clip 放到目标上，保存和舞台共用 `occludeOn`（e0419a99）。按不到一个像素的平移停下后重做（C4b，1f37c0e0），计划只说平移不重做。`getLayerMask` 读合成器的遮挡量，在舞台的像素上。遮好的图的键另带目标的尺寸、场的编号、羽化、放到目标上的矩阵（`depthOnTarget` 给的）、clip 和放置。
  7. `renderPreviewAt` 另收 `at`（12386dc6，没边框时舞台上输出的框和它的像素零头）和 `width`（C5b）。
  8. 贴纸的路径在键里换成编号，`data:` 的路径舞台的图里没有了就清（#625 的审阅，计划没写）。
  9. 173 的 11d 在 C0 就过了，没有预期失败；计划第 17 节说「若在 C0 就不过」才在审查记录开一条，所以没开。
  10. 计划第 17 节说审查记录的「下一步」改成 RC1；11.1 里 R5 后面先是 T1、T2（2026-12-15 加的），两处都照 11.1 写。
  11. C4b 的审查（`.claude/edit-doc-state/plans.local/r5/audit-2026-12-15.md`）里没做的：R5H-3、R5H-7、R5D-3、R5D-6、R5D-8、R5D-12（贴纸的大小和形状算了三次：命中框取 `scale || 0.4`，画法取 `scale ?? 0.4`，缩放是 0 时不同；两次解码是丙16 的，U4 并了；缩放是 0 的留着）、R5D-15 的共用百万分之一、CR-1（R6 做了）。
  12. `doc/boardLayers.js` 的 `quadOfLayer` 的注释说「R5 has the layout read the ink」，R5 没做（乙3），注释没改；RC1 改排版的形状时一起改了（这个函数 R6 起叫 `quadOfNode`）。
- 交接：
  - 给 U3（做完了，见那一节）：写回那时还是 v1 的显示单位，只有 `EditorOverlay` 的 `applyLayers` 一条路，经 `transition.writeLayers`（乙2）。画布手势按节点写回要连拖进留白时的换父节点（`writeLayers` 里的 `board.parentsOf`）一起换，和 U3 的换父节点重叠；按节点改字段的命令已经有（`doc/commands.js` 的 `setNodeFields`）。合成按计划的 op 次序画（`drawablesOf` 就是文件的次序）；U3 把组放进计划以后，组的 `begin`、`end`（组的透明度、裁切）是开一张组框那么大的画布、画进去再合上，节点的缓存不用变。多选拖、转不进键，只摆；多选缩放是一批节点的内容变，走同一个队列。
  - 给 U4：缓存的接口是「一个节点 → 一张压好的图加摆法」，不认节点的种类，图片图层进来不用改它；过了上限的按视口画一块（C6a 的 `pieces`）。R5 没把图片节点挪出底图。贴纸的图还是两份（舞台的 `stickerImageCache`，排版的 `pictureSize`；丙16 没合，2026-12-15 审查的 MD-21、R5D-12；U4 合成了一份）。
  - 给 U6：LUT 工具里显不显示图层是 U6 的事；R5 照旧不显示（U6 定了显示，8.3）。
  - 给 RC1：手写字的排版形状（乙3，3.7），做了。
  - 另开一个小 PR：库里的贴纸拖到舞台，和库缩略图上只在悬停时出现的星标、删除（丙17，照 U2 的先例换成常驻的「更多」）。
- 量了什么（bench，A B B A，`REPS=10` 一块，不和 e2e 一起跑；每次跑之前等机器安静：`pgrep -f` 只看 PID，别的 playwright、vitest、vite build、单测、`npm run check`、tsc、bench、xctrace 在跑就过 60 s 再查）：C0 到 C5c 有几行没达到门槛（C5b 的 G5、G15、G2，C5c 对 C0 的 G7、G8、G16）；C6 到 R5 的审阅每个事件没有一行更差，G5 的 zoom-5x、-20x 照旧没达到。每段的表在笔记里（`c5c-notes.md`、`c6-notes.md`、`c6d-notes.md`），门槛一个没改。合并前对 C0 的最后一轮（计划第 12 节的「之后」）是 C7 跑的，C7b 到 C7e 追了打字那几行（表在 `plans.local/r5/c7/bench.md`、`c7b/bisect.md`、`c7c/bench.md`、`c7e/bench/raw/`）：
  - C7（2026-12-19，`4ab5d3e5` 对 C0 的 `1c00f037`，一个检出跑两边，只换渲染端的 `dist`，a1 h1 h2 a2 共 3 小时）：111 项，97 项过，14 项没过。缺省窗口：G3 drag-30 每事件 +0.90，G5 zoom-5x +0.97、-20x +1.14，G7 每键 +1.24，G8 +1.49，G15 photo-fx 改大小拟合 +0.97、100% +0.79、转 100% +0.67 和按字面读的两条栅格数（拟合 60 个新字号 0 张，按住，风险 18；100% 14 个字号 25 张替身，C6），G16 拟合 +14.4、100% +3.14；这些在 C7 之前对 C0 就没过（C4 到 C6d）。CI 的窗口另有 G3 drag-10 +0.55、G7 +1.00（之前没查过）。没过的行里帧 p95 都过，G7、G8、G16 按键到出帧的 p50、p95 也过（帧开始的钟）；超的是主线程上一个事件、一个键的时间。只记不判的：fx 拟合打字时帧 p95 10.07 到 16.10，keydown 到那一帧的 rAF 跑的 p50 4.97 到 19.90。C7 等过一次安静（05:28 到 05:31，别的会话的 `npm run check`，夹在 thumbs-4 和 -5 之间；thumbs-4 可能和它的开头重了，G10 有没有它都过）。
  - G16 拟合那一行（200 px 带阴影、发光、描边的字，bar-id 的边框里，适合窗口）：C7b 二分到 C6a 的 e6de783a（071d621b 10.73 / 11.03，e6de783a 15.93 / 15.90，+5.04 ms 一键），时间在主线程放每键那一块的 `drawImage`：字形冷的时候一次 14 到 37 ms，暖的 0.1 到 0.2。冷的原因是 C7c 的审阅用纯 Electron 43 页面的探针找到的：拼写检查按 `color` 画拼错的词（上面 C7 的修）；bench 打的是乱码，第 21 个键是空格，从第 22 个键起第一个词标成拼错，按行的字号用强调色画。C7c 的 A B C C B A（C0、d6b86e9c、043579cb）：拟合 1.84 / 15.36 / 4.56 ms 一键，帧 p95 14.13 到 9.95，keydown 到 rAF 的 p50 18.95 到 4.80、p95 21.55 到 9.17（C0 5.07、9.05）。043579cb 是 f266a71f 的一个本地草稿，只在输入法组字时不同，bench 不组字。
  - C7e（f266a71f 的渲染端：量的那一版和 f266a71f 只差 185 的一处注释，`dist` 逐文件 md5 相同；A B C C B A：C0、043579cb、f266a71f，`REPS=10`，从头到尾拿着 e2e 的锁）：打字七行，每键（门槛 C0 + 0.5）C0 对 f266a71f：type-stage 3.88 到 4.97、CI 的窗口 4.26 到 5.03，type-panel 7.58 到 9.04，fx 拟合 1.83 到 4.97、CI 的窗口 4.25 到 5.50，fx 100% 2.23 到 5.25、CI 的窗口 2.18 到 5.29，七行都没过（+0.77 到 +3.14）；按键到出帧两种钟（帧开始的；keydown 到那一帧的 rAF 跑）的 p50、p95（门槛 C0 + 1）只有 G8 keydown 那种的 p50 没过（5.72 到 7.43）。35 项 8 项没过，043579cb 上也是这 8 项。043579cb 和 f266a71f 的计数（栅格、画图层、块、替身）一样，C0 没有这些计数；三边的 `draws`、`unlanded` 都是 0。
  - 原因（C7e 的 bench 量的，`c7e/bench/raw/`；它的报告没写，数读自它的表）：门槛读的是渲染进程主线程的 CDP TaskDuration。C0 打的字是 DOM 的，带效果的字由光栅线程或 GPU 进程画；R5 在主线程的画布上画。按线程的 trace（缺省窗口，一键的 ms）：fx 拟合 C0 主线程 2.43、主线程以外 24.96（光栅线程 19.24），f266a71f 主线程 5.77、以外 10.09；fx 100% C0 3.03、13.28（GPU 主线程 9.46），f266a71f 5.79、9.22。所有线程加起来（七行都列在这里）：f266a71f 比 C0 少的是缺省窗口的 fx 拟合、fx 100%、type-stage 和 CI 窗口的 fx 100%（27.39 到 15.85、16.31 到 15.01、14.93 到 14.22、17.37 到 16.24），多的是 type-panel、CI 窗口的 fx 拟合和 type-stage（18.44 到 21.68、13.03 到 16.41、12.87 到 13.48）。f266a71f 主线程上的脚本（打点的构建，没提交，缺省窗口）：舞台的几行一键 1.6 到 1.9 ms，type-panel 5.3；其中合成器做这一键的图 0.9 到 1.0（type-panel 3.3），`fontLoaded` 每键两次走一遍 `document.fonts` 的 459 个字体 0.4 到 0.5，bench 自己读 `getLayerCanvas()`（一轮约 384 次）舞台的几行 0.4 到 0.5、type-panel 约 0.1。C0 上没打点。
  - 原型（临时工作树，没提交）：P1 `fontLoaded` 记住已经找到载好的字（字体表没变就不再走）；P2 bench 只读画了几次，不读整个 `stats()`。A B P P B A（f266a71f、P1、P2，`REPS=6`）：P1 对 f266a71f −0.92 到 +0.11 ms 一键，P2 −0.55 到 +0.34，f266a71f 自己两块之间差到 1.16（type-stage 3.87、5.03），量不出省了多少。就算两样想省的（各 0.4 到 0.5 ms 一键）全省下，缺省窗口 fx 的两行对 C0 还多 2 ms 以上；缺省窗口的 type-stage 算下来能进门槛，没量到。P2 上 184、185 58 条过。机器忙时（一个核跑 `yes`，`REPS=3`，缺省窗口）两边都快得多，差距也小：type-stage C0 4.07 到 1.42、f266a71f 5.07 到 2.05，fx 拟合 1.78 到 1.58、5.18 到 2.28，fx 100% 2.25 到 1.57、4.73 到 2.10；推测是 CPU 在键之间降频，没有单独量。开不开 trace、profile，两边的数差不多，差距不变。
  - C7f 的字体检查（e22bccf3）省了多少，三种说法各自标明：
    - C7e 的原型 P1 量的（上面那轮 A B P P B A，对 f266a71f 的渲染端，`REPS=6`，`c7e/bench/raw/proto/`）：主线程的脚本时间七行每键都少 0.27 到 0.50 ms（type-stage 0.31、CI 的窗口 0.34，type-panel 0.49，fx 拟合 0.40、CI 的窗口 0.27，fx 100% 0.50、CI 的窗口 0.34）；门槛读的每键时间 −0.92 到 +0.11，在 f266a71f 自己两块的差（最多 1.16）以内，量不出。P1 和 e22bccf3 不一样：P1 只看字体数（上面 C7f 一条）。
    - e22bccf3 自己量的（微基准，这个 Electron 43.2.0 里 Chromium 自己的 459 个字体，5 个载好，`c7f/fix-font/raw/micro-bench-electron.txt`）：问一次，改之前拉丁字 52 到 55 µs、中文 109 到 135 µs；改之后字都找到过的 0.42 到 0.46 µs，从空打起（每个新字母走一遍）拉丁字 7 到 9 µs、中文 26 µs。按一键问四次算（type-panel 是四次，舞台的几行 C7e 打点是两次），拉丁字一键从 210 到 220 µs 到 29 到 37 µs，中文从 436 µs 到 104 µs。
    - 估算（没量）：把 P1 每行省下的脚本时间整个从 C7e 量的每键差里减掉，七行里只有 CI 窗口的 type-stage 能进门槛（+0.77 到约 +0.43），别的六行还多 +0.78 到 +2.76（type-stage +0.78，type-panel +0.97，fx 四行 +0.98 到 +2.76）。
  - C7f 处理审阅意见时为查一条（字体检查是不是让门槛过了）在 bd86ab1c 上跑了一轮，没有第二个人复核（A B C C B A：C0、cecb6118、bd86ab1c，`REPS=10`，三个窗口，2026-12-20 00:11 到 01:04，从头到尾拿着 e2e 的锁，`c7f/refix/bench/raw/`）：每键 C0 对 bd86ab1c，type-stage 缺省 4.01 到 4.90（+0.89）、CI 的窗口 4.35 到 5.03（+0.68）、展开面板 4.32 到 4.83（+0.51），type-panel 缺省 +0.78、展开面板 +0.74（CI 的窗口不跑这一行），fx 拟合缺省 +3.28、CI 的窗口 +1.55、展开面板 +1.08，fx 100% +2.67、+3.24、+2.78。55 项 13 项没过：11 行的每键，加 G8 keydown 那种钟的 p50（缺省 5.85 到 7.03，+1.18；展开面板 6.20 到 7.63，+1.42）；cecb6118 上也是这 13 项。字体检查没让 G7、G8、G16 过。bd86ab1c 比 cecb6118 每键 −0.08 到 +0.35（最多的是展开面板的 fx 100%，4.94 到 5.29，两块都这样），这个差里有 main 的 #681，没拆开查。
  - 正式的复测（C7f 的 bench 和它的复核）产品负责人 2026-12-19 定挪到 0.5.31 发版以后（「都挪到发版后」）；0.5.31 发布了，复测还没做（2026-12-21）。门槛对 C0 的读数照 C7e 量的记（上面 C7e 一条）。
  - G7、G8、G16（和 C7 的 G3、G5、G15）对 C0 没达到门槛：产品负责人 2026-12-20 全部接受，照这样合并了。门槛一个没改，也没换成新的基线比。
- 整套 e2e（C7，`4ab5d3e5`，本机 CI 的窗口 1024 × 684、DPR 1，`npm run test:e2e`，48 分钟，`workers: 1`、`retries: 0`）：1534 条，1494 过、13 挂、26 跳过、1 条没跑；`npm run check` 过。挂的每一条在 R5 和 main（a5428356）上各重跑一次，都在同一行、同样的读数挂：17-watched-dirs 2 条、23-map 9 条（串行的 1 条因此没跑）、60-map-cluster-covers 1 条是 CI 本来就跳过的（1024 宽里网格画的卡片比它数的少，工具栏窄于 640 px 时地图按钮藏起来），这三个 spec 缺省窗口重跑 16 条都过；186:102 是 main 的。R5 的 spec 和 R5 改过的 spec 在这个窗口里都过。受影响的 spec：C7 的 15 个文件缺省窗口 226 过；展开面板 221 过 3 挂：128:1012、128:1199 在 main 上一样挂，160:140 是 e2e 的 helper 里 `spawnSync python3.14` 超时（`restoreSeededMtimes`，应用还没启动），R5 和 main 上各把 160 重跑一次，160 的 3 个用例都过。C7b 补了 R5 改过的全部 spec 加计划 14.6 的 C4 那一行（33 个文件，`d6b86e9c`）：缺省窗口 545 过，07-depth 6 过，展开面板 541 过 4 挂（41:121、128:1012、128:1199、131:513，R5 和 main 上重跑都一样挂）。C7c 到 C7e 在每一版修上跑了 `npm run check` 和受影响的 spec（各段的笔记）：除了 main 的（C7c 时展开面板另有 40:134、40:558）都过，偶发两条：185:337（C7c 时 8 次挂 1 次，第 4 条的 Playfair，乱码被标红，f266a71f 换了词）、206:131（C7c 时 043579cb 上 6 次挂 3 次、d6b86e9c 上 5 次挂 1 次，舞台上差一级，R5 的 spec，原因没查）。f266a71f 上（C7e）：`npm run check` 过，185 缺省窗口 23 条过；只差 185 的一处注释的前一版上 185 三个窗口各 ×2 46 条过，41 和 184 缺省、CI 的窗口各 47 条过，140 和 208 缺省、展开面板各 14 条过。C7f（`c7f/` 各步的 `raw/`）：每一步都跑了 `npm run check`，都过（合并以后渲染端 264 个文件 6220 条单测）。e22bccf3 的构建（提交前，HEAD 4ed3491a）：184、185、41 缺省和 CI 的窗口各 70 条过，185 展开面板 23 条过，字体晚到的 112、113、142 缺省 47 条过。cecb6118：185、184、41、140、208 缺省 86 条过，185、184、41 CI 的窗口 72 条过，185、140、208 展开面板 39 条过。合并以后（8a0560af）：212 缺省、CI 的窗口各两遍 58 条过，上面那三组 86、72、39 条过。复核在 8a0560af 上另跑了 dev 的构建（StrictMode）：185 25 条、212 29 条过；它的草稿探针三个窗口各 20 条过，在 e22bccf3（修之前）上 14 条挂 10 条。212 第 25 条在 1024 × 684 展开图层面板的窗口里每次都挂（8a0560af 上 4 次、bd86ab1c 上 2 次，main 0f13a254 上 3 次也都挂），合并那一步没在这个窗口里跑 212：是 #681 的 `typingUndo.js`，一长段打字里早早拿走一个节点（这里是照片行缩略图的退路），Chromium 的那一步落在 400 万字的快照上限把框底抬上去的地方下面，⌘Z 停在那里，前面打的字撤不回来；缺省窗口里没有节点被拿走，就不挂。修在从 main 切的分支 `fix/typing-undo-under-the-cap`，212 在那里三个窗口都过；这个分支还没推（2026-12-21），R5 没等它就合并了，所以 main 上这一条还在。bd86ab1c 上 212 缺省、CI 的窗口各 29 条过。没跑：Windows、GitHub 的 CI、mini、网页版、真的输入法（组字只用 CDP 的 `Input.imeSetComposition`）、经 NSMenu 的真 ⌘Z（「编辑」菜单的撤销、重做用 `webContents.undo()`、`redo()`，同 212），和 R5 的 spec 撞号的 184-gallery-zoom、185-gallery-refresh。网页版 e2e（C7，`4ab5d3e5`，Google Chrome）106 条过。Windows：C7 时又试了 `ssh afterframe-win`，超时，没跑。CI 每次推上去都跑整套：170b1f02 上 Windows 的第 2/3 片挂了 184 第 13e、13g 条（dd27457e 修了，上面）；3ef57523、260d6a08、4ab5d3e5 全绿（4ab5d3e5 的 15 项检查都成功，负责人 2026-12-19 在 GitHub 上核对的）；d6b86e9c、f266a71f、4ed3491a 和 C7f 的提交（e22bccf3 到 bd86ab1c，连这次的文档）写这一版时还没推，没有 CI。

### T1 测试后门只在 e2e 里装（已做完；2026-12-15 审查的 MH-1、MH-2、MD-26、MH-11、MH-14、MD-12、MD-25）
- 依赖：R5。R5 往后门里又加了 `getLayerCanvas`、`renderPreviewAt` 的 `layers` 和合成器的计数，在它之后收一次。
- 审查时的样子（main ef094383）：`editorTestApi.js` 重构前 244 行，这时 989 行（R5 分支 1113 行）；`useEditorTestApi` 每次渲染重建整张方法表，打开编辑器就并进 `window.__afterframeTest`，不看环境；`src/App.jsx` 不分环境装 `openEditor`、`failNextDecode`、`setCanvasAreaLimit` 等。产品模块里有只有后门会开的开关：`render/executors/index.js` 的 `testDepthEngine`（`selectExecutor` 里把 `capabilities.depth` 改成真，关编辑器不复位）、`state/useEditorImage.js` 的 `failNextDecode`、`render/canvasLimit.js` 的上限、`state/useFrameResources.js` 让资源晚到或失败的 `holdsRef`、`render/saveDocument.js` 的保存跟踪、`state/useSceneDepth.js` 的 `adoptField`、`EditorOverlay.jsx` 强开拆图的块解码（`BLOCK_DECODE_PLATFORMS` 是空的，只有 `setSplitBlockDecode` 开它）、`render/encodeCanvas.js`、`render/inMemoryCopy.js` 和 `state/useFrameTool.js` 的计数。
- 做成的样子（用法在 8.14）：
  - 标志：`launchApp` 给 `AFTERFRAME_TEST_API=1`，`electron/preload.js` 直接读环境变量交给页面，不经主进程（原计划经主进程）；网页版是 localStorage 的一个键。没有标志时 `App.jsx` 和编辑器都不装后门，后门那一块不请求。
  - 单独的一块：`src/testing/testApi.js` 带着 `editorTestApi.js`、`features/lut` 交给它的部分（新 `lutTestApi.js`）和 `createTestHooks.js`，由 `src/loadTestApi.js` 在第一次渲染之前动态载入。`features/sticker` 只有一个读选区的方法，直接写在 `editorTestApi.js` 里。
  - 方法表：`createEditorTestApi(latest, hooks)` 只建一次，`useEditorTestApi` 没了；`EditorOverlay.jsx` 有标志时才每次渲染备一份它要读的东西。
  - 开关和计数：`src/testing/createTestHooks.js` 一个对象，产品代码经 `src/testHooks.js` 的 `testHooks()` 问，没有标志时是 null。`selectExecutor` 里改 `capabilities.depth` 的那一支没了，改成 `saveDocument` 问这个对象；深度开关编辑器关上时复位。`adoptField` 挪到 `state/testing/adoptDepthField.js`。合成器的计数（`draws`、`rasters` 等）只在给了 `counts` 时数。
  - 计数按谁要的分开（MH-14）：125 只数边框缩略图的 worker 读，142 只数给边框里的字取样的，162 只数照片行小图的。
  - 只给测试用的导出挪走：`layersFromTemplate`、`sizesFromShorts` 到 `doc/testing/layersFromTemplate.js`，`depthMatrixForOutput` 到 `render/testing/`；`resolveInstance.js` 里说它们是现用画法的注释改对了。`cropExtentForAngle`、`getOutputDimensions` 随 RC1（做了）。
- 留在产品里的（只读、不改行为）：`PlanCanvas` 的 `drawn()`、`LayerCanvas` 的 `stats()`、`useLayoutEnv` 的 `tryOn`、`tried`、`measured`，和文档历史的 `getDocumentProblems()`。
- 后门的形状没变，老 spec 先一条没改跑过一遍，之后只有 125、142、162 的计数断言改严（上一条）。唯一不同：`setSplitBlockDecode` 不再自己让编辑器渲染一次，从下一次渲染算起。
- 测试：新 e2e `216-no-test-api`（不带标志启动，经界面打开编辑器，没有 `window.__afterframeTest`，那一块没请求；带标志的对照；`dist/` 里只有那一块有后门的方法名），网页版 `13-no-test-api`；单测 `src/testing/createTestHooks.test.js`、`testApi.test.js`（编辑器关上后深度开关复位、方法去掉）。
- 没跑的：打包的 app 带标志跑一个编辑器 spec（`AFTERFRAME_E2E_EXECUTABLE`），要先打包。
- 行为：用户看不到变化。
- 要定的：要不要把后门从发布的包里整个拿掉，由产品负责人定。拿掉就要另出一份 e2e 用的构建，AGENTS.md 里 spec 跑 `dist/` 的说法和打包 app 的 e2e 都跟着改；T1 没做这个。地图的后门（`src/components/map/PhotoMap.jsx`）要不要一起挂到标志下，也由产品负责人定。拆图的块解码开不开仍由产品负责人定（R4 一节），T1 只把强开挪进了测试对象。

### T2 对照与模糊测试的失败种子（`test/t2-fail-seeds`，已做完；2026-12-15 审查的 CR-4、MH-21）
- 依赖：R5。R5 的 C1 重写过调用哈希，C4b 把 K3 收回 0.5、加了带见证的 K3-text；200 次随机编辑在 main 和 R5 上挂的是同一批。
- 审查时的样子：`render/saveDocument.parity.test.js` 的随机编辑默认只跑 1 次（`R2_PARITY_RUNS`），跑 200 次挂 14 次（编辑 48、52、61、66、73、125、129、148、153、156、174、181、185、190，都是画布尺寸、调用次数、`roundRect`、`translate` 的差）；历史的随机编辑 `EDIT_FUZZ_RUNS=10` 挂 3 次（`doc/editHistory.sequences.test.js` 编辑 166、种子 17385014、第 119 步 `cropDrag` 的上留白；`state/useEditDocument.test.jsx` 第 7 次和它的 StrictMode 那次）。review 的「随机编辑跑长了」记过，没人查。
- 文件：单测和查出来要修的代码。每个种子一个去处：修代码；或加一行带见证的 KNOWN（见证是固定语料里一份能复现的文档，同 K3-text）；或在审查记录里开一条有名字的。查完把挂过的种子写成默认跑的固定用例，`npm run check` 每次都跑。KNOWN 的门槛旁写成模型公式加读数（MH-21）；定下冻结的旧代码（`render/testing/legacySave.js`、`doc/testing/todaysFrame.js`、`doc/testing/frozenFrameRender.js`，约 1200 行）换不换成录下的当前代码的调用，定了就换。review 里已有名字的 N32、N38 照旧。
- 测试：`npm run check`（固定的种子）；`R2_PARITY_RUNS=200`、`EDIT_FUZZ_RUNS=10` 各跑一次，PR 里写读数；修代码改了保存的像素时，照第 12 节最后一条比存图语料。
- 行为：只有查出来要修的才有，PR 逐条写；没有就没有用户看得到的变化。
- 做完的样子（2026-12-21，main 65eaa26c 上重新量过；`editOperations.js` 多一种操作，同一个种子就是另一份编辑，所以挂的不是审查时那几个）：
  - 保存对照跑 200 次挂 15 次，历史的随机编辑 `EDIT_FUZZ_RUNS=50` 种子 1、2、3 挂 4、4、1 段（`=10` 挂 2 段，在这 4 段里），`useEditDocument` 第 7 次和它的 StrictMode 那次。做完以后全过，保存对照另跑到 1,000 次也全过。
  - 修了三处产品代码（review 的 N49、N50、N52）：拉直过的照片缩小保存（按长边、相机框有上限时）时，上面的文字落在两个像素中间，略糊；用数写的、正好等于照片比例的画板比例，在一步里转过去又转回来会变成竖的；同一份文档的图层被当成新的，多画一次。
  - 别的都是 R2、R5 有意的变化，KNOWN 原来没说全：新加 K-ratio-margins、K-ratio-blur、K4-fill、K4-placed、K-limit 五行，见证都在固定语料里；K6 放宽到不只是 Agent 的裁剪。N32、N38 照旧没修，今天挂的没有一段是它们。
  - 门槛（MH-21）：K1、K2、K4-fill、K4-placed、K4-blur、K-ratio-blur、K-depth-lattice 没有门槛，每份文档算出该差多少，逐位相等（K1 原来是 1.5 px，K-depth-lattice 是 0.8；两行模糊只管画到哪里，取照片的哪一块归别的行）；其余的是几次取整之和，公式在 `MOST` 和各行的 `most` 里，旁边写着语料和 1,000 次随机编辑里最接近的读数。`R2_PARITY_READINGS=1` 会印出读数。
  - 挂过的都是默认跑的固定用例：保存对照 23 段（200 次里的 15 段，200 次以后挂过的 8 段）、历史 9 段、`useEditDocument` 第 7 次；每种原因另有一条不靠种子的单测。撤掉修法都会红。
  - 冻结的旧代码这个 PR 没动，R6 换了：冻结的旧保存和它的 KNOWN 表、门槛、见证去掉，留下录好的调用哈希（见 R6 一节，理由在 review 的 MH-21）。同一个种子以后是另一份编辑，所以按种子写的固定用例也没有留，留下的是每种原因的那条单测。

### RC1 recipe 持久化、再次编辑与 MCP（已做完；F30、F20 收尾、N7 收尾、N8 收尾、N19、N27）
分两个 PR，先后做，不堆叠（2026-12-22 开工）。第一个只收几何，会改动几类图，什么都不存；第二个存 recipe，一张图都不许变，用同一份存图语料守着。分开就是为了第二个能这样守。
- 第一个 PR（几何收口，#697），做完的：
  - 裁剪取整一处（MD-5、MD-11、MD-13、CR-3）：主进程切的每个文件都是 `sharpLattice`；渲染端预览、画布、文件切同一块（4.8、5.6、6.5）；裁剪占照片多大只有 `shared/editGeometry.mjs` 的 `cropExtent` 一个函数，手势、`cropFits`、`leastExtent` 各带自己的余量；适配视图用的留白是排版的（`layout`），不再自己按预览像素算。
  - `crop_assets` 三种模式一条路，在主进程（9.5）；sidecar 的 `create-derived` 删了。
  - Agent 裁到照片外面的框（`overflow`）在编辑器里改别的东西时留得住，以前一改就丢，画也被挪回照片里。转向、镜像也留着，转回来还是原来那一块。拖裁剪框、换比例、拉直、缩放滑杆、触控板平移才收回来。
  - 手写字按墨迹的形状排版（3.7，MD-22、N45，#615 里手写字的那一半）。
  - 没有窗口时 `add_text` 报错，sidecar 的 Pillow 画法和 `add-text` 删了（MH-23、MD-8）。
  - 默认质量、质量的检查、配方的拒绝理由在 `shared/saveQuality.mjs`（MD-15、MD-18）。
  - Agent 出的文件名结尾是时间加 5 位随机数，两位一组（`_edit_17_97_95_72_33_48_87_63_30`），不再只是毫秒时间：同一毫秒的两个调用以前互相覆盖。同一种工具出的按名字排还是先后顺序；没有三位连着的数字，按客户的文件编号找图不会撞上。
  - 保存对照（`saveDocument.parity.test.js`）多两行：`K-whole`（Agent 只拉直不裁时，给主进程的裁剪写成整张，切的一样）、`K1-whole`（同样的照片上有文字或留白时，画布绕主进程的那个点转，最多挪 1.4 px）。
- 第二个 PR（recipe，#699），做完的。存下来的是什么、怎么打开、怎么覆盖在第 9 节，这里只列东西在哪：
  - 规则：`shared/editRecipe.mjs`（信封、指纹、图片的引用、只读）。
  - Sidecar：`db/edit_recipes.py`（存、读、移除原图时留着、清理 edit-assets），`cli.py` 的 `quick-register --edit-recipe-file`、`--drop-edit-recipe`、`refresh-overwritten --edit-recipe-file`、`get-edit-recipe`、`list-edit-outputs`、`gc-edit-assets`。
  - 主进程：`electron/ipc/editAssets.js`（收图片）、`electron/editRecipes.js`（指纹、读回来时查原图和图片）、`electron/ipc/overwrite.js`（从原图读、写到输出）、`electron/sampleCatalog.js`（图库打开后清理一次）。
  - 编辑器：`render/saveRecipe.js`、`render/saveDocument.js`（存），`openRecipe.js`、`state/useEditorOpening.js`、`state/useReopenedEdit.js`、`state/useOpening.js`（打开），`state/saveNotice.js`、`copyName.js`。
  - 界面：`src/components/inspector/EditedFrom.jsx`、`src/hooks/useEditedFrom.js`，灯箱的铅笔。
  - Agent：`electron/mcp/` 的 `givenRecipe.js`、`undrawnRecipe.js`、`recipeWords.js`、`editAgain.js`、`cropRecipe.js`，`src/agent/` 的 `layerDocument.js`、`checkDocument.js`、`reframe.js`、`savedRecipe.js`。
- 这一步定下来的：
  - 「编辑这个文件」里覆盖带 recipe 的输出，原来的 recipe 留着（9.3）。
  - 切片以文档里的为准：recipe 里有 `slices` 就用它，记住的比例（`split.aspect` 偏好）只给新开的照片和 `slices` 为 null 的文档。
  - 同一张照片换了渲染件不算换照片，编辑不清（N27，8.13）。
- 没做的：
  - 模板的「有新版本」（7.4）：等第一个内置模板升到 2。到时要能造一个旧版本的快照来测。
  - 库贴纸和 logo 存下来的形状和图的真实形状不一样时，排版仍按存下来的（MH-22、CR-7；手写字已经按墨迹，见第一个 PR）。
  - 保存时字体没有不提示，只在再次打开时说（MH-10 的一半；贴纸没画上已经会说）。
  - 退回画布的原因不给用户看（MH-19），另开一个小 PR。
  - 后门的 `loadRecipe` 还是自己备贴纸大小、字体和量字，没有和产品合成一处（MH-15）。
  - 网格里标出哪些能再次编辑；从 recipe 重做一份丢了的输出；拼图（U5）和 AI 重绘的 recipe。
- 依赖：R2；2026-12-15 审查留下的几项在 R5、T1 之后。
- 测试：
  - 单测：`tests/test_edit_recipe.py`；`shared/editRecipe.test.mjs`；`electron/` 的 `editRecipes.test.js`、`ipc/editAssets.test.js`、`ipc/overwrite.test.js`、`mcp/givenRecipe.test.js`、`mcp/editAgain.test.js`；`src/agent/` 的 `layerDocument.test.js`、`checkDocument.test.js`；编辑器的 `openRecipe.test.js`、`render/saveRecipe.test.js`、`render/recipePictures.test.js`、`state/useReopenedEdit.test.js`、`state/useOpening.test.jsx`。
  - e2e：新的 218 到 221（8.14）；`215-lut-replaced` 加了一条（recipe 里的哈希是调色时那个文件的）。`107-straighten-save` 加了一条（「另存为」拉直过的照片留着 EXIF 和 XMP，N28）。因为行为变了而改的：`08-mcp-http`（41 个工具）、`67-lut` 的帮手（它存出来的文件现在打开的是原图，所以挑库里原有的照片）。
  - 存图语料：这个 PR 前后存出来的图要逐字节相同，读数写在 PR 里。
- 行为（拍板第 11、13 项）：每次新保存都存 recipe；打开存过的文件默认从原图再次编辑；以前存的不补；`apply_frame` 用在有 recipe 的输出上是换边框，不再叠一层；新增 `get_edit_recipe`，`edit_asset` 收 `recipe`。没能加入图库、有贴纸没画上，现在都会说。

### RC2 粘贴编辑与批量加边框（F30 收尾；重启 #89；暂缓）
- 暂缓（产品负责人 2026-12-20 定：「这两个我觉得可以暂时不做」，「好，标成暂缓」）：不在 11.1 的合并顺序里，#89 照旧是搁着的草稿。下面是要做时的计划。
- 依赖：RC1。
- 文件：从 `feat/paste-edits` 挑出 `pasteEdits.js` 与 `imageDisplaySize`；新 `doc/adaptDocument.js`（9.4）；网格「拷贝编辑 / 粘贴编辑」；画廊右键「套边框模板…」（`src/components/GalleryContextMenu.jsx`，7.8）；批量渲染与 `batchId`；「撤销这批」。
- 测试：新 e2e `NNN-paste-edits.spec.js`（不同宽高比、不同 EXIF 的目标；带边框的编辑粘贴后边框按目标重排；从已保存资产拷贝；撤销这批）；新 e2e `NNN-batch-frame.spec.js`（三张不同相机的照片批量套 bar-id，每张的机型文字读自己的 EXIF；其中一张是 AfterFrame 输出时替换边框不叠加）。
- 行为：新增粘贴编辑和批量加边框。

### U1 图层面板
已做完，一个 PR（#527，`feat/layers-panel`，已合并，b0220c97）：计划里的九个提交 C0 到 C8，加审查的修正、三个 e2e 的提交和这次补的文档。提交号是变基到 main baedf591（0.5.30）以后、#527 里的。做法写在 3.9、3.10、3.13、8.1、8.2、8.4、8.6、8.11、8.13、8.14 和 `docs/focus-design.md`；U1 计划时定的事在 13.3 末尾。
- 依赖：D4。
- 各提交的文件：
  - C0（e2e 帮手和画的次序参照，ad8db968）：`e2e/helpers/app.js`（`launchApp({ layersPanel })`、`AFTERFRAME_E2E_LAYERS_PANEL`、`AFTERFRAME_E2E_WINDOW`、`atCiWindow`）、新 `e2e/helpers/stage.js`（`stageBox`）；`04`、`128` 改用 `stageBox` 的 `clear`，面板收起时数和原来一样；新 e2e `150-layers-panel`（当时叫 149，审查修正时改号）先放两条参照，在 main 的代码上跑绿。
  - C1（文档这一侧，没有调用方，8034920d）：新 `doc/layerCommands.js`；`doc/transition.js`、`doc/boardTransition.js`（隐藏的读时跳过、写时留着；`inOrder` 按画板次序放回实例；`placedLayer`）、`doc/commands.js`（`putBack`）、`doc/boardLayers.js`、`doc/layout.js`（`camera`）、`doc/frameCommands.js`（`patchOverride`；隐藏的实例也算「有相机 logo」）、`doc/resolveInstance.js`（`elementKeys`，含 `scrim`）、`doc/editHistory.js`（`copyNodes`，`prune` 留剪贴板用到的键）、`shared/editDocument.mjs`（3.10 的三条）、`state/savedOutput.js`（不比 `sourceLabel`）、`state/useFramePlacement.js`（`occupiedOn` 跳过隐藏的）、`editorTestApi.js`（`artboardLayers` 的 `shown`）、`doc/testing/editOperations.js`（随机编辑加隐藏、锁定、改名、排序、删除、按种类拷贝）。
  - C2（树、一个选择、Delete 走命令，b174c686）：新 `layers/layerTree.js`、`layers/layerLabels.js`、`state/useLayerSelection.js`；`EditorOverlay.jsx`（选择归编辑器，`layersCommand`、`deleteNodesStep`）、`state/useTextTool.js`（选择和删除挪出去）、`layerStack.js`（`layerLabel` 收 `t`；审查修正时删了）、`editorTestApi.js`（`setLayerFields`、`orderLayers`、`stepLayers`、`deleteLayers`、`getLayerTree`）、文案。
  - C3（舞台能让出左边，让位恒为 0，f0d44a2a）：`imageMath.js`（`viewportSize.left`、`stageCenterX`）、`state/useEditorViewport.js`、`state/useArtboardFit.js`、`state/editorView.js`（平移的界）、`state/useViewportWheel.js`（`layers` 作用域）、`editorTestApi.js`（`stageBounds.left`）；`133` 加一条先跳过的。
  - C4（面板，17303504）：新 `layers/LayersPanel.jsx`、`layers/LayerRow.jsx`、`layers/useLayerTree.js`、`layers/treeKeys.js`、`layers/exportSize.js`、`photoFrameIcon.js`；`EditorOverlay.jsx`（面板、偏好、自动收起、悬停、照片和画板的描边）、`imageMath.js`（`layersInsetFor`、`LAYERS_MIN_STAGE`）、`TextCanvas.jsx`（锁定、悬停、⌘ 单击）、`TextPanel.jsx`（不回退）、`components/AngleRuler.jsx`（z 19）、`InlineEdit.jsx`（组字时回车不提交、`allowEmpty`）、`ui/buttonLike.js`、`ui/layers.js`（`keyboardFocused`）、`editorTools.js`；`133` 那一条打开。
  - C5（动作和键，0e1d68c7）：新 `layers/LayerMenu.jsx`；`LayersPanel.jsx`、`LayerRow.jsx`（眼睛、锁、改名、拖动、菜单）、`doc/layerCommands.js`（`toggleShown`、`toggleLocked`、`hidesOf`、`locksOf`、`canRename`、`deletesOf`）、`EditorOverlay.jsx`（四个键、Esc、键在拆图以外都生效）、`state/useTextTool.js`（按种类粘贴）、`state/useEditDocument.js`（`copyNodes`）、`shared/shortcuts.mjs`、文案；`69`、`115` 各加一条。
  - C6（方向键微移，1f86d067）：`shared/shortcuts.mjs`（`fixed.nudge`，新的 `shown` 字段）、`EditorOverlay.jsx`、`layerEdits.js`（`moveLayers`）、`doc/editHistory.js` 和 `state/useEditDocument.js`（`nudgeLayers`、`endNudge`；U3 起叫 `nudge`，按节点写，`moveLayers` 删了）、`settings/ShortcutsSettings.jsx`、文案；新 e2e `151-layers-keys`（当时叫 150）；`69`、`103` 各加一条。
  - C7（清理，617ad431）：删 `text/LayerList.jsx`；`TextPanel.jsx`（「添加」、对齐条挪到检查器最上面、去掉提示和「边框上的元素」）、`text/controls.jsx`、`layerEdits.js`（没人用的 `orderLayers` 删了）、文案；改 `24`、`41`、`54`、`141`、`150`。
  - C8（文档，05de75c0）：这一条和上面列的各节、`docs/focus-design.md`、`docs/developer-setup.md`、`docs/review/2026-12-01-编辑管线梳理.md`。
  - 审查修正（cbc1595d，review「U1 的审查记录」的 19 条）：`doc/transition.js`、`doc/boardTransition.js`（换父节点带着锁；隐藏的实例的元素不写，3.13）、`layers/layerLabels.js`、`layers/layerTree.js`、`components/BorderControls.jsx`、两份 `editor.json`（内置模板的名字按语言，`lockedBy`，8.2）、`layers/LayerRow.jsx`（眼睛和锁的 `aria-pressed`）、`layers/LayersPanel.jsx`（菜单开着时树的键让开、焦点的交接 `refocusOf`、小钮的圆角、`menuStateOf` 收 `canCopy`）、`EditorOverlay.jsx`（窄窗口里展开不改偏好，N41；去掉它自己的 `refocusRowRef` 和 `DELETED`）、`doc/editHistory.js`（`copiesOf`）、`state/useEditDocument.js`（`canCopy`）、`state/useLayerSelection.js`（`togglesSelection`）、`doc/layerCommands.js`（`deletable`）、`doc/layout.js`（导出 `exportPxPerR`、`photoScale`，`layers/exportSize.js` 用它们）、`doc/testing/editOperations.js`（随机编辑的 `staleHidden` 也藏实例和元素）。删了只有测试还在用的 `layerStack.layerLabel`、`frameCommands.orderPlaced`、`editHistory.copyLayers`、`useLayerSelection.clearSelection`。两个新 spec 改号成 `150`、`151`（main 的 #523 先占了 149）。
  - e2e 的三个提交：d73e426c（`150` 的 bar-id 一条查英文的行名「Frame · Bar · Model」和缩略图的提示「Bar · Model」）、2c314c1b（`03` 找文字工具的「添加」一节，不找「图层」字样，整套 e2e 抓到的）、e7f69125（`150` 经后门选中以后，等那一行画成选中再按键；dev 的构建里抓到的，8.14）。
  - 文档补记（这一条之后的提交）：C8 在审查和合并前的门之前，这里把它们补上。
- 和原设计不同的，按 U1 计划第 2 节的 21 条，加上做的时候发现的 3 条：
  1. 原来这一条说「读的时候跳过 `visible: false` 的节点」。照片这一侧只读时跳过不够：下一次写就把它删了（`writeLayers` 删掉数组里没给回来的），新 id 也不避开它。改成读时跳过、写时留着，照片和画板两边共用 `commands.putBack`（3.13）。
  2. 原来没提隐藏带相机的实例。排版另给 `layout.camera`（第一个显示着的实例的相机），`cameraOf` 读它；隐藏时相机不画、不存，画板按没有机身重新贴合，边框面板的机模一节不显示。`mockups` 和 `partsOf.mockup` 当时没动，所以 `getState().canvasMockup` 照旧报存下来的相机；#583 起 `partsOf.mockup` 在实例隐藏时是 null。
  3. 8.2 原来说每一行都有显示、锁定。画板没有这两个字段；主图在旧保存路径里一定先画，本来就锁住位置。所以画板行、照片行没有这两个按钮，照片和画板不能藏、不能锁。元素原来唯一的「不见」是删除（`hidden`），U1 的眼睛和锁写进覆盖。
  4. 8.2 原来说 ⇧ 单击加选「同今天」、⌘ 单击切换。原来 ⇧ 就是切换，⌘ 什么都不做；做成两个都切换，⌘ 是新的，画布上也一样（U3 起画布上 ⌘ 单击改成选中点到的那一个，8.4）。
  5. 8.2 原来是行高 28、缩进 12、20 px 缩略图、实例收起成「边框 · 信息条 · 机型」、改过的元素一个点。照画布做成 30、14、12 px 的名字、14 px 图标，行名「边框 · 模板名 · 机型」；缩略图和点挪到 U2；z 百分比做了。
  6. 8.1 只说可以收起。收起钮、收起后的小钮、窄窗口自动收起是计划时定的（8.1）。
  7. 8.11 说 ⌘C / ⌘V / Delete 作用在选中的节点上「同今天」。原来要在文字、边框工具里，U1 起拆图以外都生效。
  8. 8.11 说 Esc「同今天」。原来一按就关编辑器；U1 起有选中时先取消选中。
  9. 8.11 说方向键微移「设置页里能改」。四个裸方向键在 `RESERVED_EVERYWHERE` 里，做成固定键 `fixed.nudge`，设置页里只读。
  10. 8.11 说剪贴板按种类、粘贴按选中定落点。按种类做了（原来拷了贴纸会贴出一个带全套文字默认值的东西）；落点照 D4d，按选中等文档能放几张图再做（8.11）。
  11. 8.14 说 `TextCanvas` 不再有 `data-locked`。锁定回来了，用新名字 `data-layer-locked`。
  12. 8.14 的新 testid 里没有父节点、收起后的按钮、插入线。加了 `data-layer-parent`、`layers-panel-open`、`layers-panel-collapse`、`data-layer-drop-line`、`data-stage-outline`、`layer-menu`（8.14）。
  13. `docs/focus-design.md` 原来把图层列表当按钮组，画布上是 `treegrid`。做成树：`role="tree"`、一个 Tab 位，点过、拖过的行交出焦点。
  14. 原来没写面板和右卡片、角度尺的层叠和滚轮。角度尺从 z 60 降到 19；面板用新的滚轮作用域 `"layers"`（原来的 `"panel"` 还带面板皮肤，`04`、`128` 的定位器会撞两个）。
  15. 8.1 原来只说舞台计算加 `LAYERS_PANEL_WIDTH`。还要改适配的依赖（加 `left`）、平移的界、角度尺抄的式子（换成 `stageCenterX`）。计划写的「中心右移 264」不对：中线右移 132（让出的一半），平移只有左界多 264，右界不变。
  16. 原来的测试清单要更新 19、41、54、55、56、103、115、91。碰行和提示的只有 24、41、54、141；19、55、56 只用后门和 Delete，91 不打开编辑器，都没改；103、115 只加用例。计划漏了 `03`：它找文字工具那一节的「Layers」字样，C7 把那一节改叫「添加」，合并前的整套 e2e 抓到。
  17. 8.2 的次序是实例行在照片行之上。盖在照片上的模板元素永远在附着节点下面、相机永远最底，重排实例动不到它们。U1 不改，R2 再看。
  18. 原来没提拆图里的面板。`splitBlockedBy` 数的是 v1 图层，只有隐藏图层的照片能进拆图，拆图里显示回来会让拆图中途被挡；所以拆图里行全显示锁定、按不动。
  19. 8.13 把 `layersPanel: { collapsed, expanded }` 放在 `EditorView` 里。收起是偏好，展开哪些实例是 `useLayerTree` 的，都不进历史（8.13）。
  20. 原来没提选中「不是 v1 图层」的东西时右边显示什么。文字面板原来会回退到最上面的字，改的是一个没被选中的字；U1 起不回退、不画文字检查器。
  21. 3.9 的三句（照片显示在实例行下面；次序固定，只有用户自己的能排；覆盖只有内容、样式、位置）改成 U1 的样子。
  22. 模板的 scrim 是一个元素（`frame/scrim`，`elementKeys` 含它），能藏、锁、删、拷；计划的表里没有，随机编辑抓到的（拷贝时 `kindOf` 说它什么都不是）。
  23. 把用户自己的画板节点排到实例下面以后，`boardTransition.inOrder` 要按画板的次序放回实例，随机编辑抓到的；实例紧跟照片时（U1 之前只有这一种）结果和原来一样。
  24. 拷的蒙层一律贴到照片上，从画板拷的（模板的 scrim）也是：蒙层没有自己的位置，`board.owns` 不认它。
- 计划之外、做的时候定的：
  - 只有照片时排版没有像素比例，画板行的导出尺寸由 `layers/exportSize.js` 从编辑的渲染件算（不含相机的限制，有相机就一定有排版）；审查修正起它用 `layout.js` 导出的 `exportPxPerR`、`photoScale`，和保存是同一条规则。后来变了：R2 起 `exportSizeOf` 先取计划的整数（`render/renderPlan.js` 的 `exportPixelsOf`），算不出来才退回 `exportScaleOf`，不再直接用 `exportPxPerR`、`photoScale`；U2 起两者都按封过的比例（`savedScaleOf`），另加 `exportLimitOf` 给原尺寸上限（4.7、6.1）。
  - 审查时定的（review「U1 的审查记录」）：内置模板的名字按编辑器的语言（行名和边框工具缩略图的提示，英文界面原来是中文名）；眼睛和锁的读屏名字固定、`aria-pressed` 说状态；锁着的实例的元素行显示锁着、锁按钮按不动；收起钮和小钮从键盘按时焦点交给另一个，键盘焦点所在的行被 Delete 删掉时焦点和选择交给下面一行、没有就上面一行（鼠标在菜单里点的删除不交）；菜单开着时树的键让开；「拷贝」按 `copiesOf` 灰掉；窄窗口里展开不改偏好（N41）；换父节点带着锁；隐藏的实例的元素不被过期的数组写。
  - 选中的行滚到看得见只滚列表（设 `scrollTop`，不用 `scrollIntoView`，免得整页被滚走，#340）。
  - 改名清空连贴纸的库名一起清掉（贴纸的名字就是 v1 的 `sourceLabel`），没名字的贴纸行写「贴纸」。
  - 改名、锁定亮「已编辑」不亮「覆盖」（存出来的一样，`savedOutput` 不比 `sourceLabel`）；隐藏两个都亮。
  - 菜单里改名一项不写快捷键：Return、F2 只在键盘焦点所在的行上管用。在没选中的行上开菜单，先选中它、只作用在它上面；拆图里没有菜单。
  - Delete 留着照片和画板的选中（原来清空整个选择）；四个键按下总是 `preventDefault`。
  - `layersCommand` 只在命令点到实例（显示、隐藏、锁定、删除）而且画板尺寸变了时重新适配视图；删实例同「清除」，放掉选中的元素。
  - 选择的剪枝在布局空档里按实例判：还没解析出东西的实例，选中的元素留着，除非删了或不是它的模板的。
  - 微移不走 `commitLayersCoalesced`（它有 350 ms 计时），和拖动一样写 v1 的 x、y，所以画板节点写钉边、元素写覆盖。`endNudge` 只结束微移那一串，在输入框里打字时松开方向键不切断打字那一步。→ 再 ← 是两步，最后一位可能和原来不同（相对移动来回不逐位相同）。
  - 设置页的微移一行用 `{{shift}}`，Windows 上写 Shift；只显示四个方向键（`shown`），八个键全列有 12 个键帽。
  - 对齐条只在文字工具里，自己一块；空 `Section` 去掉标题下的空隙。
- 测试：
  - 单测：新 `doc/layerCommands.test.js`、`layers/layerTree.test.js`、`layers/treeKeys.test.js`、`layers/LayerMenu.test.jsx`、`layers/LayerRow.test.jsx`、`layers/LayersPanel.test.jsx`、`layers/exportSize.test.js`、`state/useLayerSelection.test.jsx`、`InlineEdit.test.jsx`。加了用例的：`doc/transition.test.js`、`doc/editHistory.test.js`、`doc/textIntoMargin.test.js`（隐藏的节点拖进留白再拖回）、`doc/frameCommands.test.js`、`doc/layout.test.js`、`doc/boardLayers.test.js`、`editorTestApi.test.js`、`render/saveArgs.test.jsx`、`state/savedOutput.test.js`、`state/useFramePlacement.test.jsx`、`imageMath.test.js`、`state/editorView.test.js`、`state/useArtboardFit.test.jsx`、`state/useEditorViewport.test.jsx`、`TextCanvas.test.jsx`、`TextPanel.test.jsx`、`state/useTextTool.test.js`、`state/useEditDocument.test.jsx`、`layerEdits.test.js`、`src/shortcuts/shortcuts.test.js`、`shared/editDocument.test.mjs`。有意改的：`frameCommands.test.js` 的「有相机 logo」（隐藏的实例也算）、`useTextTool.test.js` 的「只拷文字」（改成按种类）和删除那两步（删除挪到编辑器，由 `deleteNodes` 的单测和 e2e 管）。审查修正加的：`layerTree.test.js`（两种语言的模板名，30 个都有；锁着的实例的元素；照片下面没有东西时拖不到它下面）、`LayerRow.test.jsx`（眼睛和锁的名字、`aria-pressed`；锁着的模板里锁按钮按不动）、`LayersPanel.test.jsx`（菜单开着时树的键让开、`refocusOf`、按 `canCopy` 给「拷贝」）、`doc/layerCommands.test.js`（隐藏的实例不被过期的数组改）、`doc/textIntoMargin.test.js`（锁定跟着换父节点，三条）、`doc/transition.test.js`（`writeLayers` 对 `head` 里藏着的节点）、`doc/editHistory.test.js`（`copiesOf`；原来 `copyLayers` 的用例挪到 `copyNodes`）、`state/useEditDocument.test.jsx`（`canCopy`）、`layers/exportSize.test.js`（长边、原尺寸各一行）。按 review「U1 的审查记录」里的编号，撤掉修法试过的（单测：1、2、3、4、7、9、10、11、15；e2e：4、6、8、10 和模板名）新测试都红；5、12、13、14、16 到 19 没这样试：12、13 只补了 e2e，14 是改号，16 删的是没人用的代码，17 到 19 是把写了两三份的合成一份，`exportSize.test` 新加的两行修前修后都过。
  - 新 e2e（都自己展开面板，`launchApp({ layersPanel: "open" })`）：`150-layers-panel` 25 条：两条参照（照片上两个重叠的方块后加的画在上面；用户放在画板上的方块画在 bar-id 的机型字之上，把实例行拖到方块之上就反过来，都看保存的文件），列行和导出尺寸、加字、实例行和元素（bar-id 的行名和缩略图提示是英文）、面板上的滚轮、⌘ 单击、Tab 进树、LUT 工具里的树键、隐藏（眼睛和 ⇧⌘H，看保存的像素）、改名和锁定不亮「覆盖」而隐藏亮（在它自己的一份照片上覆盖过）、照片和画板的描边与悬停的描边、隐藏带相机的模板、锁定、改名、拖动和 ⌘] ⌘[、拖不下去的地方（含照片下面没有东西时）、Delete 和菜单的删除（含还没落下的模板）、按种类拷贝粘贴、跨工具、Esc、行上的 Return 和 F2、从键盘按收起钮和小钮的焦点交接、菜单开着时树的键、Delete 以后焦点去下一行、CI 的窗口和界面放大 1.25（含偏好是收起时临时展开不改它）、收起再展开。`151-layers-keys` 6 条：一个和十个屏幕像素、按住是一步、动不了的不动、滑杆和输入框的方向键、LUT 工具里不微移、点过和拖过的行马上按方向键。
  - 因意图变化改的 spec：`41`（行在图层面板里，删用 Delete，不用悬停钮）、`54`（两个列表换成一棵树：按父节点判归属，没有提示；元素不能拖，实例能拖到用户自己的之上）、`141`（归属从 `artboardLayers` 读，不看提示和列表）、`24`（删贴纸改成选中加 Delete）。`03`（找「图层」字样改成找文字工具的「添加」一节和它的「添加文字」按钮：那一节改了名，收起的面板没有标题；计划的 C7 清单漏了它，整套 e2e 抓到的，2c314c1b）。只加用例的：`69`（四个键、微移一行）、`103`（点过的行再按 →：没有焦点环，字挪了）、`115`（菜单和改名框收键）、`133`（展开面板时改窗口大小）。帮手改了、数不变的：`04`、`128`。其余 spec 都按收起的面板跑，一条断言没改。
  - 本地跑的（每次先 build，经锁，一个 spec 跑一遍；spec 用改号以后的名字）：
    - C0 在 main 的代码上记的基线：默认窗口 29 个 spec 378 通过、2 失败（`41` 的拖动偶发）、1 跳过；1024×684 下 13 个 spec 192 通过。
    - C1 默认窗口 7 个 spec 87 通过，另跑 14 个查文档的 spec 241 通过 1 跳过；C2 11 个 spec 158 通过；C3 检查点默认窗口 381 通过 2 跳过、1024 下 193 通过 1 跳过，每个 spec 的通过数和基线一样。
    - C4 收起 5 个 spec 55 通过；1024 展开 10 个 spec 162 通过 4 失败（`40:134`、`40:558`、`128:1013`、`128:1200`），760 宽收起的对照同样四条失败、数一样，是舞台只剩 320 px 时这几条 spec 自己的几何（review N39）。
    - C5 默认 19 个 spec 264 通过 1 跳过，`150` 在 1024 下 22 通过；C6 默认 12 个 spec 183 通过 1 跳过，`151` 在 1024 下 6 通过，`150` 22 通过；C7 的 6 个 spec 默认窗口和 1024 下都是 68 通过。跳过的是 `67` 只在 macOS 以外跑的那条，C3 另有 `133` 那条先跳过的。
    - 每个提交 `npm run check` 绿；C7 之后渲染端 180 个文件 4446 条，Electron 端 1077 条（1 跳过），Python 735 条（1 跳过）；审查修正之后渲染端 4457 条；变基到 baedf591 以后渲染端 182 个文件 4473 条，Electron 端 1085 条（1 跳过）。
    - 审查修正：默认窗口 16 个 spec 262 通过 1 失败（新写的焦点一条按 Tab 太早，等 `tabindex="0"` 以后过了），`150`、`151` 31 通过；1024 下 7 个 spec 86 通过。另把几处修法撤掉各编一次，新加的 e2e 用例都红。
    - 随机编辑 200,000 步：种子 1 失败 3 处（C0 的代码上同样的跑法 4 处），都是 U1 之前就有的两类（review N32、N38）；种子 2 为 0。
    - 合并前的门（审查修正之后，1024×684）：`npm run check` 绿；整套 Mac e2e 1090 通过 13 失败 18 跳过（29 分钟）。`03` 的 1 条是这个分支带来的，改了 spec（上面），重跑 6 条都过；`17` 的 2 条、`23` 的 8 条、`60` 的 1 条是 CI 本来就跳过的（1024 宽里虚拟化的网格画的卡片比它数的少，工具栏窄于 640 px 时地图按钮藏起来），这个分支没碰那些代码；`90` 的 1 条是跑的时候这台 Mac 锁着屏，窗口失焦到不了页面，默认窗口里也一样挂，路径上的代码没改。18 条跳过都看环境，2 条是串行的用例前面挂了没跑。展开面板（`AFTERFRAME_E2E_LAYERS_PANEL=open`）跑 56 个编辑器 spec：605 通过 6 失败，都是舞台只剩 320 px 的几何（review N39）。`npm run e2e:web` 78 通过。随机编辑 `EDIT_FUZZ_RUNS=50`：997 通过 3 失败，种子和 C1 的一样（N32 两段、N38 一段）。和 C0 的基线比，没有哪个 spec 慢过 1.13 倍。
    - dev 的构建（Vite 的开发服务器，React StrictMode，挂载时每个 effect 跑两遍）：`150`、`151` 在 e7f69125 之后 31 通过；之前 `150` 的 Delete 一条三次挂三次，是测试的竞态（8.14）。另用真鼠标和真键盘手走了六类（收起展开并记住、双击和菜单改名加 Esc、鼠标拖行、菜单每一项和 Esc 只关菜单、撤销新建时选择剪掉、悬停描边），每个动作正好一步，dev 和 dist 都过；这份临时 spec 没提交。dev 的渲染端日志里没有 React 的警告。dist 上 `150` 默认窗口和 1024 下各 25 通过。
- 行为（PR 里逐条写）：
  - 编辑器左边一张图层卡片，默认展开，可收起并记住；界面放大后的窄窗口里自动收起，小钮能为这张照片临时打开，不改记住的选择；展开时舞台变窄（1440 宽 1000 → 736）。开合面板会重新适配视图。
  - 列整份文档；显示、锁定、改名、同父节点内拖动排序、Delete、右键菜单；画板节点和实例之间能排（原来不能）。
  - 新键 ⌘] ⌘[ ⇧⌘H ⇧⌘L；文字、边框工具里方向键微移（设置页里一行只读的「微移」）。以前给别的动作配过的 ⇧方向键被丢掉，没有提示。
  - 改了的既有行为：Delete、⌘C、⌘V 在拆图以外都生效；Esc 先取消选中；⌘C 按种类；⌘ 单击切换；悬停才出现的删除钮去掉；文字、边框工具各自的列表、「留白里有 n 项」、「边框上的元素」去掉，「图层」标题改「添加」，对齐条挪到检查器最上面；角度尺画到卡片下面；改名框组字时回车不提交（全 App 的 `InlineEdit`）；选中不是 v1 图层的东西时右边不显示文字检查器。
  - 隐藏的不画、不存；隐藏带相机的模板，存出来没有相机，导出尺寸跟着变。
  - 英文界面里内置模板叫英文名，在实例行上，也在边框工具缩略图的悬停提示里（原来提示总是中文名）。锁着的模板，元素行显示锁着。右键菜单的「拷贝」拷不出东西时灰掉。
  - 跟着来的：放 logo 时隐藏的不算障碍；隐藏的实例仍算有相机 logo，不再自动放一个；文字面板的「重置」也删隐藏的附着节点；隐藏一个在主体后面的字，深度蒙版留着；⌘] ⌘[ 把隐藏的兄弟也算一格；拷贝隐藏的，贴出来是显示的。
- 没测、没做：
  - Windows（Ctrl 单击、Shift 字样、菜单键）、网页版（浏览器会不会先拿走 ⌘[ ⌘] ⇧⌘H ⇧⌘L，网页的 dev 构建也没看）、中文界面没在屏幕上看过，读屏软件没试过（只测了属性）；dev 的构建只跑了 `150`、`151` 和手走的六类，没在 1024 下跑，别的编辑器 spec 没在 dev 下跑；`29-tahoe-shell` 只在合并前的门里跑过（收起 4 通过，展开面板 4 通过）。
  - 提交了的真鼠标拖行只在 `151` 的一条里，`150` 用的是手发的拖放事件（dev 构建的手走另用真鼠标拖过）；按住方向键用 Playwright 的重复 keydown 模拟；从键盘开菜单（菜单键、⇧F10）在 e2e 里是发一个落在 0, 0 的 `contextmenu` 事件（macOS 上的 Chromium 不从键盘开菜单），菜单贴边只有单测；菜单、插入线没在深浅两种主题下看过；模板名在 e2e 里只查了英文，中文的行名只有 `layerTree.test.js` 管，中文的缩略图提示没有测试。
  - 带模板、相机、按宽或长边导出时画板行的尺寸只有单测。布局空档里留着选中的元素只有单测。
  - 1024 宽展开面板时 `40`、`128` 各有两条失败，`41`、`131` 各一条（见上，review N39），CI 按收起的面板跑，不受影响。
  - 没修的：⇧⌘L 或菜单的「锁定」用在锁着的模板的元素上，仍写这个元素自己的锁（行上的锁按钮按不动）。`getState().canvasMockup` 在实例隐藏时报存下来的相机那一条 #583 修了。
- 后面的 PR 要知道的，当时写在 R2、U2、U3 的「做之前要知道」里（U3 的做完时并进了它那一节）。

### U2 面板随选中切换、画板与实例的界面（#553，已做完）
- 依赖：U1、R2（导出尺寸的 `long-edge` 要 `saveDocument` 支持，旧的 `saveImage` 没有这个参数）。
- 产品负责人 2026-12-06 定了计划的四个问题，都按推荐（13.3 末尾）：点行以后当前工具改不了才换到属性，方向键也跟；导出尺寸四项、不放大、不是原尺寸时不能覆盖；照片的圆角阴影留在边框面板，边框工具里点照片行留在边框；文字工具留「场景深度」路标，画布手势不改。计划里照推荐做的（乙）和定了的（丙）照做，乙第 7 条（#548 先合）作废：内衬边框搁置，U2 没给它留位置（11.1 合并顺序下面那一行）。
- 落地：一个 PR，C0 到 C9 十个提交，加审查修正的三个，备用切口（先合 C0 到 C4）没用。之后合进一次 main（09f065ea：#549、#546、#550，和 U2 没有改同一个文件）。
  - C0（43acdc14）参照和帮手，用户看不见：后门 `openTool(key)`、`getState().panel`；每个面板的根 `data-editor-panel`；F13 的参照 `inspect/inspected.reference.test.js` 和 `.json`（66589397 时 `layersToDisplay` 给的数，两份语料：转过、四边留白、带描边阴影发光的字和贴纸、留白里的字；拉直 4° 加 bar-id 的元素；逐字段 1e-9 相对容差）；e2e 帮手 `openTool(window, key)`、`panelOf(window)`；两个新 spec 的参照用例。
  - C1（ee01a4ca）文档命令和保存侧，还没有界面调用：实例的 `detached` 和三个校验码；`restoreElement`、`restoreAll`、`deletedElementsOf`、`detachableOf`、`detachElement`（3.9）；新 `doc/artboardCommands.js`（`rotateArtboard`、`orientationOf`、`setExportScale`）、`doc/overrides.js`（`isChanged`、`changedKeysOf`）、`doc/hiddenLayers.js`（`writeHiddenNode`）；`commands.setOcclusion`；`editHistory.commandCoalesced(signature, make)`，`useEditDocument` 给它套 350 ms 的 `LAYER_COMMIT_MS`；`useLayerSelection` 的 `keepable` 把分离出去的键也当没了。保存侧：`doc/layout.js` 的 `effectiveScale`、`savedScaleOf`，`isNativeScale` 从 `render/sharpRoute.js` 挪过来，排版带 `exportScale`；`latticeOf` 收 `scale`；`saveDocument` 在分路之前拒绝非原尺寸的覆盖（`OverwriteRefused("size")`），`smaller` 只在原尺寸时看降采样（4.5）；`savedOutput.outputOf` 多 `scale`；`saveArgs.savedEdit` 收 `exportScale`。随机编辑加了 `restoredElement`、`restoredAll`、`occluded`、`exportScaled`、`turnedArtboard`、`detached`。
  - C2（67a779d1）边框面板原地拆节、检查器搬家，控件一个不挪，`data-frame-*` 全留：`components/BorderControls.jsx` 拆成 `components/frame/TemplateSection.jsx`、`ArtboardSection.jsx`（git 记作改名，内容逐字节相同）、`AddToFrame.jsx`，加 `MoreMenu.jsx`；新 `inspect/ArtboardInspector.jsx`（边框工具的整块右面板，次序照 8.6）、`text/LayerInspector.jsx`（三个检查器原样搬来，文字、边框工具共用）、`text/textStyleMemory.js`；`TextPanel.jsx` 只剩文字工具。当前模板的选中态、「清除」只在有模板时出、我的模板和我的 logo 的常驻「更多」、相机 logo 的删除常驻、「画布」改叫「画板」、边框工具空选择不回退。
  - C3（de3bf739）画板的转横竖、导出尺寸、头部尺寸：`ArtboardSection` 的 `artboard-rotate` 和导出尺寸；`ui/fields.jsx` 的 `Chip` 收 `disabled`、`title`；`useEditorSave` 收 `exportNative`、给 `overwriteReason`，不是原尺寸时 ⌘S 走另存为；`EditorHeader` 的 `title`；头部在裁剪、拆图以外读 `exportSize`；`layers/exportSize.js` 的 `exportLimitOf`、`layout.js` 导出 `nativePxPerROf`；后门 `getLayout()`。
  - C4（05153215）改过的点、恢复、全部恢复、分离：`overrides.changesOf`；`layerTree` 的 `marks.changed`；`LayerRow` 的点；新 `state/useInstanceEdits.js`（`keyOfElement`、`detachedIdOf`）；`TemplateSection` 的改过那一行；`LayerInspector` 顶上「恢复」「分离」；`MoreMenu` 能自定按钮、项可以没有图标。
  - C5（b871b0ad）「属性」和它的五种面板：`editorTools.js` 最前面加 `inspect`；新 `inspect/panelOf.js`（`kindsOf`、`panelFor`、`panelOf`，和 U6 删掉的 `canEdit`、`followTool`、`sectionsOf`）、`ToolRow.jsx`、`ImageInspector.jsx`、`InstanceInspector.jsx`、`TemplateHeader.jsx`、`InspectPanel.jsx`；画板一节的切片入口；属性里套模板留在属性，属性和边框之间换不丢边框改动；`layerTool` 加 `inspect`；`state/editorView.js` 把属性当画板视图；后门 `openTool` 收 `inspect` 和两个意图。
  - C6（af4df088）深度搬进图片面板：新 `inspect/DepthSection.jsx`、`text/DepthPositionSection.jsx`；文字工具的路标；深度位置经 `setOcclusion` 写 `occlusion.z`；模型改成两个选项；深度图离开属性才关；官网演示 `src/demo/director.js` 的工具巡游走新路（`LENGTHS.tools` 23162 → 25642）。
  - C7（e139bb15）跟随、隐藏图层的检查器、F13 的面板部分：新 `inspect/usePanelFollow.js`、`inspect/inspected.js`；`hiddenLayers` 加按文档的显示缓存和 `nodeLayerOf`；`LayersPanel` 的 `onPick`；`EditorOverlay` 的 `shownLayerOf`（`inspectedOf` 再过显示换算），`coalescePatch` 碰到隐藏的经 `commandCoalesced` 走 `writeHiddenNode`；`TextPanel`、`ArtboardInspector` 收 `layerOf`。
  - C8（fa885770）照片行的小图：`render/thumbPhoto.js`（从 `state/useFrameTool.js` 原样挪出）、新 `layers/PhotoThumb.jsx`、`LayerRow` 的 `thumb`、`LayersPanel` 的 `photoThumb`、后门 `getLayerThumbsMade()`。M3 过了，没剥离。
  - C9 文档：本文的状态段、3.3、3.9、3.10、4.5 到 4.7、5.7、6.1、7.3、7.4、8.1 到 8.7、8.11、8.13、8.14、9.7、第 11 节、13.3；review 的 F13、N35、N42；`docs/developer-setup.md` 的后门表。
  - 审查修正（e0b99a40，review「U2 的记录」里实现的审查 13 条）：导出尺寸按整数像素封，`render/renderPlan.js` 的 `exportOf` 一处定，`savedScaleOf`、`exportPixelsOf` 都经它，`EditorOverlay` 从这里取 `savedScaleOf`，`layout.js` 的 `savedScaleOf`、`effectiveScale` 留作不知道像素时的退路，`layout.js` 导出 `NOMINAL_SHORT_EDGE`；`artboardCommands` 的 `squareToAPixel`、`turnedOf`、`followTurn`（`transition` 的 `writeState`、`writeGeometry` 里调）；`hiddenLayers.revealedOf` 只缓存显示出来的文档，`EditorOverlay` 的 `shownLayerOf` 跟着排版和图层重算；`TemplateSection` 的「清除」走 `handOn`；`EditorOverlay` 的右卡片焦点交接（8.3）；`MoreMenu` 的键盘；`SegGroup` 不折行；`instance.restoreNone`；150 的隐藏一段改回用 ⇧⌘H 显示；161 加两条（从键盘用「已删掉」菜单；从键盘按「清除」「换模板」「重置」焦点不掉），162 加三条（属性的四件事、从键盘按「撤销」和 Esc、中文的比例格），`saveTo` 关掉「已保存」提示（1024 下第 11 条点「完成」从约 12 秒到 146 ms）。e2e：默认窗口 16 个 spec 262 条过，1024×684 12 个 spec 207 条过，展开面板 5 个 spec 54 条过，网页（01、05、06）13 条过；焦点、中文的四条在撤掉修法的构建上红，属性的四件事那条管的是 C5 起就有的行为，审查把 `toFrameTool` 改坏成 `setTool("frame")` 时红（review 第 12 条）。
  - 31e35210 字段按回车把焦点留在页面上：右卡片只在键盘所在的控件真的不在了才交（`cardFocusRef`），`focusout` 另等一个微任务（8.3）。162 加三条回车的用例。没修时（e0b99a40）三条都在第一次查焦点时红；只用复核提的修法时，键盘那条在 Esc 之后红。
  - 51d249d6 差几个像素的长边只在按整数像素会更大时才封：`exportOf` 的守卫里比照片缩放 `k`（留 1e-12）的那一项换成比照片的整数框，文件两边照旧比；`renderPlan.test.js` 那条用例改了一条断言（不封的 `k` 不大于原尺寸的，换成照片框不比原尺寸的大：3177 时 `k` 比原尺寸的大 1.4e-6，框一样），旧守卫下它红。两个复核修正一起跑：默认窗口 7 个 spec 144 条过，1024×684 4 个 spec 69 条过。
  - 审查修正以后的文档：本文 3.3、4.6、4.7、6.1、8.3、8.6、8.11、8.13、8.14、9.7、第 11 节 U2；`docs/focus-design.md` 规则 1、3、5 和 7.3 到 7.5；review 的 N31、「U2 的记录」、「没验证的」和「修法和顺序」的 U2 两行。
- 和 U2 计划不同的地方：
  1. spec 号：计划的 160 被 #549 先占了，转横竖、导出尺寸、属性、跟随那一份是 `162-artboard-inspector`，`161-instance-overrides` 照旧。
  2. `detachElement(doc, key, { layout, id, blobs })` 收不上色的排版（`pinsAt` 要框和画板尺寸），不是计划的 `{ parts, id }`；我的 logo 分离时带上 `pixels`；分离清掉这一项的覆盖；`autoColor` 取解析出的那一项的（计划的「没有 `fillColor` 就是 true」会给 blur-story 这类照片上的字重新配色）；照片上的 logo 不管是品牌的还是我的都不能分离；`deletedElementsOf` 另收可选的标签参数。
  3. `rotateArtboard(doc, layout)` 收排版，从排版算不设比例时的比例，画板不贴着照片时抛错；`orientationOf` 先认存着的预设字符串再比数；`setExportScale` 只收原尺寸或整数 `px ≥ 1` 的长边；1:1 时按钮不灰、按了什么都不变。
  4. 存的比例放在排版上（`layout.exportScale`），加了 `savedScaleOf`：拿 `px === pxPerR` 分不出正好原尺寸和比它小一点的。做的时候另堵了一处：排版没有照片像素时给像素的比例没人封，`exportScaleOf` 改成只在排版知道像素时信它的 px/R。后来变了：审查以后保存、头部、「覆盖」、「已编辑」、画板行按 `render/renderPlan.js` 的 `exportOf` 按整数像素封（第 19 条），排版的 `exportScale`、`savedScaleOf` 留作不知道像素时的退路。
  5. `writeHiddenNode(doc, id, patch, { view, head, transition })` 不收 `layout`，先显示、照 v1 写、再藏回去，隐藏的模板的元素也管；C7 起读和写用同一个按文档的显示缓存（计划里没有），每敲一键排一次版、不是两次。
  6. `inspectedOf(doc, id, transition)`，不是计划的 `(doc, layout, id)` 按种类分三种读法：看得见的就是 `transition.layers` 里面板本来读的那个对象，所以和 C0 的参照逐位相等；隐藏的经同一个显示缓存读，读写一致；显示换算放在 `EditorOverlay` 的 `shownLayerOf`。
  7. 新后门 `getLayout()`：转横竖的用例要元素的框。
  8. 英文的 `artboard.rotateCamera` 用相机控件的英文名「Holding」，计划写的是「Orientation」。
  9. 导出尺寸四个块排成 2×2（英文一排放不下四个）；实际像素一直显示在这一节的标题行；自定义框只在点「自定义」打开时自动聚焦。
  10. 文字工具里一个隐藏的和一个看得见的一起选着时不给检查器（U2 之前给看得见的那个）；边框工具里选着两个以上也不给（计划只说空选择不回退）；内边距联动的状态跟着被检查的图层的 id 重来，文字工具回退时跟着回退的那行字。
  11. 分离出的节点 id 是 `detached-<key>`，被占了加 `-2`、`-3`；恢复、全部恢复、分离直接经 `changeFrame` 加 `command`，不走 `frameTurns`；「已删掉」菜单里放回一项、还剩别的时焦点回「已删掉」按钮（计划只写了最后一项）；`LayerInspector` 外面包一层 `data-layer-inspector`。
  12. 深度位置是一个共用的 `text/DepthPositionSection.jsx`（免得循环引用），贴纸的滑杆也改走 `setOcclusion`，加了 `onCommit`、testid 和读屏名。文字工具留着 `hasSceneDepth`、`depthGenerating`、`depthError` 给路标的状态词；路标在文字工具里总在（计划的 `!frameMode` 条件 C2 以后已经没了）。
  13. 官网演示脚本 `src/demo/director.js` 不在计划里：工具巡游原来点文字工具里的深度控件，不改 `e2e-web/04` 会挂。去掉没人用的文案键 `text.position`、`text.depth.useBundled`、`default`、`custom`、`bundled`。
  14. 从访达拖进来的 logo 照旧打开边框（只有计划说的 `changeFrame` 那一路留在属性）；多选的对齐条对两个以上的字和贴纸都出，不只字。
  15. 跟随是一个普通函数（`usePanelFollow` 里没有 React 钩子），计划的 `switchPanelTool` 直接写在 `EditorOverlay` 里；焦点交接照 `finishCrop` 的规则（在右卡片里、不是指针点进去的），不是 `keyboardFocused(button)`。
  16. 照片小图的键和源用 `plain.layoutKey`、`layoutPlain(…)`（模板缩略图用的就是这两个），不是 `plain.key`、`plain.get()`：LUT、强度、裁剪、角度、转向变了键就变，sharp 底图来去不变。e2e 的钩子只数 GPU 画布画到内存画布或行上画布的那几下，不是「任何画布」（那样会把模板缩略图自己的 GPU 到 GPU 和裁剪工具自己的画都算进来）；故意让小图直接画 GPU 画布，用例照样抓到。用例断言计数至少加一。小图整张画、3 px 圆角，挂上后第一张也等 200 ms，收起再展开会重画一次。
  17. spec 上的：150 的 `save()` 另回原始数据，用来比隐藏的字没存进去；162 的跟随用例里 LUT 那一格写成 `if (!lacks("lut"))`，别的格在没有 LUT 的构建上照跑；162 的深度位置用例在 `lacks("depth")` 时跳过深度图那一段；162 里路标的用例排在深度位置之前（测试深度一载入，这次打开期间照片一直有深度，「未生成」会变「就绪」）。
  18. 基线跑在 C0 上，不是计划写的基础提交；C0 不改行为，161、162 以外的数对基础提交同样成立。
  19. 审查第 1 条（导出尺寸两套上限）：只按整数像素封，没照审查提的「整数像素和 R 里的规则任一个说封就封」，那样有 1,784 种情形又封在上限以下。探针 80,640 种情形，问题从 12,416 个降到 406 个，都在上限差 1 px（L−1）上。复核以后守卫改成比整数框和两边（51d249d6）：扫 138,240 个尺寸，比上限小还封的 98 个（L−1 72 个、L−2 18 个、L−3 4 个、L−4 4 个），照给的尺寸画都真会更大；头部、画板行、文件处处相同，没封的没有一个照片框或某一边更大。
  20. 审查第 3 条（存成数的转过来的比例过期）：用审查提的第二种改法，写的时候改写（`followTurn`），不在文档里加标记。
  21. 审查第 6、8 条（属性里换掉面板的按钮让焦点掉到页面上）：一个右卡片的交接一起修（`EditorOverlay`，就是第 6 条的改法），第 8 条另提的 `handPanelFocus` 没加。
  22. 复核第 1 条（交接把字段回车有意交出的焦点也拉回卡片）：照复核提的改法做（`cardFocusRef`，重画时控件还连着就不交），另加了 `focusout` 的微任务。只用提的改法时，回车没改东西就不重画，标记留着，之后按 Esc 或撤销换掉面板，焦点又被拉进卡片，空格按下模板，是同一个错。
- 测试：
  - 单测：新 `doc/artboardCommands.test.js`、`doc/hiddenLayers.test.js`、`doc/overrides.test.js`、`inspect/panelOf.test.js`、`inspect/usePanelFollow.test.jsx`（StrictMode 里外各一遍，一次跟随按落下、选中、换工具的次序）、`inspect/inspected.reference.test.js`（隐藏了每一层也和参照逐字段相等）、`layers/LayersPanel.pick.test.jsx`（删行后的自动选中不走 `onPick`）、`layers/layerTreeMarks.test.js`、`layers/PhotoThumb.test.jsx`、`render/thumbPhoto.test.js`、`state/useInstanceEdits.test.js`、`components/frame/*.test.jsx`、`inspect/*Inspector.test.jsx`、`text/LayerInspector.test.jsx`、`ui/fields.test.jsx` 等；保存侧 `layout`、`renderPlan`、`sharpRoute`、`saveDocument`、`savedOutput`、`useEditorSave`、`EditorHeader` 加了用例。有意改的：`renderPlan.test.js` 小全景长边 2048 原来放大成 2048×176，现在封到原尺寸 115×10；`sharpRoute.test.js` 840×640 裁剪上的长边 2048、宽 840 现在是原尺寸、会走 sharp，「不走 sharp」的断言挪到 512、600；`saveArgs.test.jsx` 多 `exportScale: null`；`TextPanel.test.jsx` 跟着检查器搬家。C8 时 `npm run check`：Python 782 条过（跳过 1）；`node --test` 1157 条，过 1156、跳过 1；vitest 218 个文件 5112 条；构建过。新加的每条 0 到 10 ms。审查修正加了 10 条（`renderPlan` 2、`artboardCommands` 6、`hiddenLayers` 1、`MoreMenu` 1），`LayerInspector` 一条多查灰着的「恢复」的 `title`；`TemplateSection`、`MoreMenu` 的测试改成给事件、桩出焦点判断要的 `Element` 和 `document.activeElement`，断言没改；51d249d6 改的那条断言见上。合并前的门上 vitest 218 个文件 5122 条。
  - 新 e2e：`161-instance-overrides`（16 条：改过的点、恢复、全部恢复、已删掉、分离、不能分离的原因、键盘焦点、当前模板和清除、面板次序、两个「更多」、跟随里的元素和实例；审查修正加了两条：从键盘开「已删掉」菜单，方向键、Home、End 在项里走，Esc、Tab 回到按钮，放回一项交出焦点；从键盘按边框的「清除」、「换模板」、模板面板的「重置」「清除」，焦点不掉到页面上）；`162-artboard-inspector`（22 条：头部、画板行、文件三处一致；转横竖和转两次回原样、bar-id 的横条落到新底边；导出尺寸、自定义、不放大；不是原尺寸时不能覆盖、⌘S 走另存为；裁小以后封到原尺寸；属性的画板面板和画布点选、微移；属性里套模板；图片面板；路标；深度位置；跟随每种一格；隐藏的字的检查器；照片小图不在主线程读回；三个修正提交加了六条：属性里套模板留在属性、「换模板」打开模板面板、两行字有对齐条、画板一节的「切片」进拆图（一条）；从键盘按底栏的「撤销」、Esc 换掉面板时焦点留在卡片里，鼠标点过的不拉；三条回车（点「自定义」开的尺寸框、边框里点的留白格、从键盘进的字号）焦点都在页面上、空格是抓手（31e35210）；中文的比例格一行）。两份都自己展开图层面板。
  - 改的 spec：03（工具循环加属性）、07、131、132、135、140（深度在图片面板，`openTool("image")`）、54（我的模板改名走「更多」）、67（工具栏从属性起）、150（跟随：LUT 里点 `sq` 行从「留在 LUT」变成「换到属性」，这是 U1 留下的临时断言；隐藏的字有检查器、能改、改完仍不画不存，字用 `fill` 打，再点它的行按 ⇧⌘H 显示回来，所以「⇧⌘H 把藏着的显示回来」照旧有用例管着（审查第 11 条）；描边用例改用后门选中）、`e2e-web/01`（路标和「不可用」）。`e2e-web/04` 经演示脚本受影响，spec 本身没改。
  - 本地 e2e（macOS，一次一个 Playwright，先 build）：C0 的基线默认窗口 38 个 spec 467 条过、跳过 1（7.9 分钟），1024×684 259 条，展开面板 36 条，网页 13 条。之后每一步跑它那一行：C1 74；C2 默认 351、1024 90、网页 1；C3 默认 191 过、3 条偶发（137、141，机器负载约 6.6 时；单独重跑 26 条全过，1024 里也过）、1024 119、网页 2；C4 96、1024 51；C5 默认 209 过、跳过 1、1 条偶发（128:437 拖裁剪手柄，重跑 57 条全过）、1024 99；C6 默认 188、1024 39、网页 36 过 1 挂（演示脚本的选择器，修了重跑过）；C7 默认 262、1024 79、展开 36；C8 77、125 展开面板 1、1024 41；审查修正默认 262、1024 207、展开 54、网页 13；复核修正默认 144、1024 69。
  - 合并前的门（51d249d6，这台 Mac，一次一个 Playwright，先 build）：
    - `npm run check` 绿：Python 782 条过（跳过 1）；`node --test` 1157 条，过 1156、跳过 1；vitest 218 个文件 5122 条；构建过。
    - 整套 e2e 在 1024×684 里（`AFTERFRAME_E2E_WINDOW=1024x684`，172 个 spec、1233 条）：1203 过、11 挂、18 跳过、1 条没跑，35.7 分钟。挂的是 `17-watched-dirs` 2 条、`23-map` 8 条、`60-map-cluster-covers` 1 条：在基础提交 66589397 上同一个窗口重跑，同样 11 条挂、错一样；CI 本来就跳过这三个 spec，分支没碰它们，R2 的门在 1024 下也挂了这 11 条。没跑的那条是 23 里串行的用例，前一条挂了。跳过的是要手动开或要模型、视频的（27 4 条、demo 8 条、98 3 条、62 1 条、70 1 条）和 67 只在别的平台跑的一条。U2 改的、加的 spec 都过（161 16 条、162 22 条、150 25 条、151 6 条、128 57 条，还有 03、04、07、54、55、56、67、80、100、123、125、131、132、135、137、140、141、142），在基线里的条数和基线一样。
    - 默认窗口 162、161、150、151、54、80、100、140、141、07（真的深度模型）、67：157 过、跳过 1（67 那一条）。展开面板（`AFTERFRAME_E2E_LAYERS_PANEL=open`）41、54、141、162、161：74 过。网页 `npm run e2e:web` 两个 project：80 过。
    - 照 `dist/` 用脚本手走（临时的用户数据、默认窗口、面板展开，截图留着）：跟随 8 个工具 × 9 种选中，72 格的工具和面板都和问题 1 的表一样；2400×1600 选长边 2048，经「另存为」存出 2048×1365，和头部、画板行、导出一节一样，「覆盖」灰着、`title` 说存得比原图小，⌘S 问存哪；4096 那块灰着，`title` 是「比照片大」；裸照片转横竖 2400×1600 → 2400×3600 → 2400×1600，「已编辑」灭；4:5 转成 5:4；改 bar-id 的机型字号、恢复、删掉再全部恢复、分离；面板收起时的深度路标。都对。
    - Windows 开发机连不上（22 端口超时），没跑；CI 的 Windows 分片是 161、162 第一次在 Windows 上跑。
  - M3（C8 前后各一次 dist，45 MP 的 `p45.jpg`，1440×888、面板展开、120 Hz，帧间隔 p95，五次的中位数）：LUT 强度拖动 9.2 / 9.2 ms，拖完的 800 ms 9.1 / 9.1 ms，打字 8.9 / 9.7 ms（+0.8，在 +2 ms 的门槛内，五次都这样，可能是真的）；拖动中不画小图，没有长任务。
- 行为（用户看得到的）：工具栏最前面多「属性」；点图层行右边跟到能改它的面板；画板多了转横竖、导出尺寸、切片入口（导出尺寸只管整张图的另存为，切片永远按原尺寸切：R3 的 D5，2026-12-06 定）；头部尺寸是导出像素；模板有选中态、常驻「更多」、改过的点、恢复、全部恢复、已删掉、分离；深度在图片面板，文字工具留路标，深度位置在图层自己的检查器；选中的隐藏图层能改；照片行有小图，名字右移 6 px；「画布」叫「画板」，机模挪到画板下面；边框工具空选择不回退。审查修正以后另有：导出尺寸按整数像素封，选到上限就是原尺寸、能覆盖；离正方形不到一个像素的画板转横竖什么都不变；转过来的照片比例跟着照片走；三个菜单从键盘能用；属性里换掉面板的按钮把焦点交给卡片里的控件，字段回车照旧把焦点交给页面；灰着的「恢复」有 `title`；中文的「原图」一行。主进程没改，dev 不用重启。
- 没验证的：Windows（门的时候开发机连不上，CI 的 Windows 分片是第一次）；跟随的手感，产品负责人还没按两格（「边框 × 照片」「裁剪 × 任何一行」）点过（M7；门的脚本手走 72 格都对）；从右卡片跟随时焦点交给工具栏没有 e2e（点行和方向键都先把焦点放进树里）；边框工具里改隐藏图层没有 e2e；隐藏的附着文字的深度位置没测；浅色主题、中文界面除了比例格（162 查一行）没目测（中文的导出块宽度、`title` 悬停真的出来）；机模旁的转横竖只有单测；小图的像素不比（CI 是软件渲染），只数次数；设置页的品牌 logo 列表没手点（55、56 管着）；1024 下画板面板的长度没截图；模板和 logo 的「更多」菜单的键盘只有 `MoreMenu` 的单测（「已删掉」菜单有 e2e），从键盘改名靠 `InlineEdit` 自己聚焦；右卡片交接里重画时那道「控件还连着就不交」没有单独会红的用例（只留微任务、撤掉这道检查的那一遍没跑）。
- 已知、不是 U2 带来的（C1 的探针）：照片上绑定 EXIF 的附着文字，工具读的是存着的字（`transition.layers`），排版和存的文件按此刻的 EXIF 重新解析，EXIF 晚到时画布和文件不一致；「加照片信息」本来就能做出这种节点，分离 overlay-exif 的 EXIF 字也会（review 的 N43；R5 的 C3 修了，工具也读排版给的字）。随机编辑跑长了在基础提交上也挂（`EDIT_FUZZ_RUNS=10`：分支上种子 20317426、基础上 18746491，都是绑定的字读得不一样；`R2_PARITY_RUNS` 基础上 30 次挂在第 26 个编辑，分支上 10 次挂在第 9 个，那份文档里没有 U2 的东西），默认次数都过；随机编辑的 `detached` 先避开照片上绑定的字。门的手走里看到 bar-id 的机型放大 1.5 倍以后绕中心长，伸出画板左边几个像素：是 review 的 N31 那一类；放大以后选框的底边也压到镜头那一行（大半是选框画在框外 8 px，两行的框在 1.5 倍时还没重叠）。基础提交 66589397 上同样复现、数一模一样，不是 U2 带来的：检查器改字号走 `doc/boardLayers.js` 的 `changedPlace`，`isGrown` 把 `fontSize` 和缩放、旋转算在一起，绕中心改写钉边的距离。U6 改了：检查器里打的字号从钉的边长。

### U3 编组、多选变换、附着与分离（#721，已做完）
- 依赖：U1、R5。规则写在第 3、6、8、9 节，这里只列东西在哪、和原来写的不一样的、改了哪些行为。
- 做了什么：
  - 规则和命令（0a3172b0、702f1461、e8c76a5d、0d3fb55d、cbc1124c 等）：`shared/editDocument.mjs` 收照片上的组；新 `doc/nodeTree.js`（树怎么走，只此一处）、`doc/sides.js`（一个节点或一个组换到另一侧，换不过去的说为什么）、`doc/groupCommands.js`（编组、取消编组）、`doc/reparent.js`（附着、分离、换父节点）、`doc/layerActions.js`（菜单的每一项能不能做）、`doc/crossings.js`（这次打开期间谁从照片上出去过、怎么出去的、多深）；`doc/frameCommands.js` 的 `detachFrame`，`doc/frameColors.js` 的 `keepColors`。
  - 过渡层、历史、剪贴板、模板（ea5fa42a、f2d358f2、86a36f3c、5a4e9828、0f36d914）：`transition.layers` 按文档次序把组里的图层摊平给出来，`writeLayers` 就地写；`doc/copiedTrees.js` 记拷贝时怎么编的组；存为模板先摊平，说出留在照片上的有几个；「改没改」认得组（9.7）。
  - 画（1b162d75、32ba7825）：计划的 `begin`、`end` 和图层的 `within`（6.1），新 `render/drawInGroups.js`，保存和舞台都用它；合成器留着最外层半透明的组画好的画布，拖它时只挪（6.3）。
  - 画布（87d511b2、9f9ecbd5、1d5d3cfa、e0704c48）：新 `doc/transformNodes.js`（拖、缩放、旋转、微移、对齐都按节点写，从按下那一刻的样子算）、`state/useLayerGestures.js`、`layers/picking.js`、`layers/stageSelection.js`、`components/SelectionBox.jsx`。
  - 面板和菜单（84885a79、0c824f67、d1120a3c、55bbb5d9、7d20c298、bd752073、b062ed3e、267f9952）：`layers/layerTree.js` 列组、`zoneOf`、`dropOf`；新 `inspect/SelectionSection.jsx`、`state/useSelectionEdits.js`、`state/useTreeEdits.js`；`textAlign.js` 重写；`editor.group`、`editor.ungroup`。
  - recipe 和 Agent（c6fa5547、b7b05a7f、27ed3b0f、1aad6950）：`shared/editRecipe.mjs` 的 `isLayerIn`、`isAnyBehind`，`electron/mcp/undrawnRecipe.js` 的 `groupUndrawn`、`placeUndrawn`（9.5）。DOC_VERSION、信封的 `v`、RECIPE_VERSION 都没升。
- 和原来写的不一样的：
  1. 原来说「整个实例分离之前先让排版也给附着的 logo 找图」。不需要：附着时把看到的图写进节点的 `pixels`，画、存、再打开都读它（3.9、4.7）。
  2. 拖到照片上归照片有例外：绑了照片信息的字和 logo 拖过去不换边，用菜单、面板拖行或编组才换。边框里的参数、署名就是这样的字，存为模板又不带照片上的图层，拖一下就换边，存出来的模板会悄悄少东西；照片到留白那个方向本来也不换它们。
  3. `fromPhoto` 没有变得用不着：换成 `doc/crossings.js`，另记着是拖出去的还是用命令分离的。用命令分离的，下一次微移不会又回照片。
  4. `driver-order` 留着：照片永远在画板最底，面板的 `dropOf` 给不出它下面的位置。
  5. 取消编组「画面不变」做不到全部：半透明的组里图层互相盖着、或者字有底色时，拆开以后会透出来。组的透明度乘进每个图层，不重叠的地方不变。
  6. `writeLayers` 那时没有退役：画布手势、微移、对齐不经它写位置了，面板改字段、画布上打的字、新加和粘贴的图层还经它，到 R6 才去掉。它只去掉自己删空的组，别的组不碰。
  7. 缩放、旋转不判换父节点，只有拖、微移和对齐判。对齐照原来的规则：照片上的挪进留白归画板，回照片的只有拖出去过的。
  8. 分离出的照片上的东西放在用户自己附着的下面，不是照片最前面，不然模板的蒙层会盖住用户的字；它们不进组。画板上的有两个以上才编成一个组。
  9. 会裁切的组（`kind: "clip"`）没做：没有东西会造它，recipe 里有就拒绝，计划遇到就抛错。非主图的照片节点也还没有，所以能移动、缩放的图片是贴纸和 logo。
- 改了的既有行为（没有组的文档也变）：
  - 画布上 ⌘ 单击是选中点到的那一个，不再是切换；切换用 ⇧。选中好几个时点其中一个，松手后只剩它；按住它拖，一起走（以前只走手底下那一个）。
  - 选中好几个时是一个共同的框，不再是每个一套手柄。
  - 用户自己的字、贴纸整个拖到照片上就归照片，跟着裁剪和转向，也就不进「存为模板」；存的时候说有几个没存进去。
  - 对齐、分布按边，不按中心。文字工具里选中好几个时是对齐和共同的透明度，不再露着最上面那行字的检查器。
  - 面板里拖选中的一行，选中的一起走；放到照片行、画板行上是放进去。Delete 以后还有别的选着时，键盘焦点去它那一行。
  - 沿一个方向挪照片上的模板元素，只存那个方向（之前两个方向都存）；拖出去再拖回原处不算一步；拖动被系统打断（`pointercancel`）按松手算。
  - `edit_asset` 拒绝留着另一侧 `place`、`anchor` 的图层，拒绝的话改了几句。
- 顺手修的，之前就有的：没有边框时把字拖进留白会横着跳半个字宽（N54，85db8d1e：什么都没摆时历史把字量成 0 宽，现在用页面的量法）；单个图层的手柄绕着中心往上一个头部高的地方转和缩放（N55，e0704c48）；分离元素时三种颜色不对，藏着的模板分离出来的元素会显示（a0c44dde、73274ff5）；把相机的 logo 换成自己的，图在缩放到一半时才到，它会变得很小或很大（现在照拉的比例）。
- 测试：
  - 新单测：`doc/` 的 `nodeTree`、`sides`、`groupCommands`、`reparent`、`crossings`、`layerActions`、`copiedTrees`、`detachFrame`、`transformNodes`（和 `writeLayers` 随机对照）、`groups.sequences`（随机的一串编辑）；`layers/` 的 `picking`、`stageSelection`、`layerTreeGroups`、`useLayerTree`；`inspect/SelectionSection`；`textAlign`；`render/` 的 `drawInGroups`、`layerCompositor.groups`、`saveDocument.groups`；`state/` 的 `useLayerGestures`、`useSelectionEdits`、`useTreeEdits`。RC1 存的一份 recipe 和它的文件放进 `shared/fixtures/rc1-recipe.json`、`.jpg`，每次都打开它、存出来比。
  - 新 e2e：`222-groups-and-reparent`、`223-several-layers-transform`、`224-detach-frame`、`225-groups-recipe`。因为行为变了而改的：`150-layers-panel`（画布上的 ⌘ 单击换成 ⇧，拖到别的父节点下现在可以）、`162-artboard-inspector`（对齐按边，加共同的透明度）、`41-text-layer-panel`（打到一半点别的图层；字体列表点外面就关）、`69-flags-tags-shortcuts`（设置页多两个键）；`184-layer-canvas` 加了一条。
  - 存图语料（没有组的文档，这个 PR 前后逐字节比）、性能和整套 e2e 的读数写在 PR 里。
- 已知：
  - 撤销 ⌘G 以后什么都不选（组没了），Figma、Sketch 会选回原来那几个。撤销粘贴今天也是这样。
  - 每个半透明的组在存文件时多开一张和图一样大的画布，套几层开几张。
  - RC1 的程序（没有随正式版发过）读不懂有组的 recipe：打开文件自己，recipe 不动。
  - 带相机 logo 的编辑在一次启动里存过、关掉过之前，舞台上的 logo 缩放得和之后略有差别，存的文件一样。没查是为什么，在 U3 之前就有（review 的 N56）。
- 没做、以后再说的：单个图层的手柄改成对角不动、效果一起缩放；⇧ 转 15°；拖到一半按 Esc 回去；框选；图层面板里 ⇧ 连选；组的深度（一次改里面每一个）；会裁切的组；⌘D；照片上的一个 logo 单独分离；存为模板时带上照片上的图层；改留白时组里的图层各按各的边走，会散开。
- 给后面的 PR：
  - R6（做了）：`transition.writeLayers` 去掉时，`boardTransition.parentsOf`、`transition.travelled` 一起去掉，画布已经不靠它们换边；`doc/transformNodes.test.js` 里和它对照的那一半也去掉。
  - U4（做完了，见下一节；它没有加非主图的照片，`isMovable` 不用动）：抠出的主体放成图层、重绘的图进来，换侧走 `doc/sides.js` 的 `convertNode`；`doc/transformNodes.js` 的 `isMovable` 不收源是照片的图片节点，非主图的照片来了要放开它。

### U4 照片的版本：重绘、存为新版本；抠出的主体放到照片上（#744，已做完）
- 依赖：U1、RC1。规则写在 3.2、3.5、3.13、4.5、5.4、8.3、8.10、9.1 到 9.7，这里只列东西在哪、和原来写的不一样的、改了哪些行为。
- 做了什么：
  - 文档和历史（c8d37d50、0cf1f883、c0401c69、f1f136b2）：`shared/editDocument.mjs` 的 `SOURCE_ID`、`SOURCE_VIAS`、`checkSourceVersions`；新 `doc/photoSources.js`、`doc/carriedCrop.js`；`doc/editHistory.js` 的 `changeSource`、`newSid`、`knowSource`、`knownSources`、`sourceFiles`，`setPhoto` 只管 `s1`。DOC_VERSION、信封的 `v` 都没升。
  - 编辑器里的图（85b2da1d、88f191dc、3cfd2167、9c35f0d5）：新 `state/loadPicture.js`、`photoPictures.js`、`usePhotoPictures.js`、`useOriginalPicture.js`、`usePhotoSources.js`、`photoLook.js`、`usePointerHeld.js`、`until.js`；撤销到要重新读的图时留住舞台的 `components/HeldStage.jsx`；`useEditorImage.js`、`useRendition.js` 删掉。
  - 换上去之前要备好的（679e9fdc、b5147b2d、fdd046ca、fb3d6328、10cef4a8、04ec17a1、25871e63、3c6a7fd6、cafc1180、3af0374b）：LUT 调过的图、每张图自己的深度、取色按图留着，各有 `isReady`、`prepare`；`state/frameEnv.js` 给每个 sid 原图的 EXIF。
  - 重绘（24e6981c、47b8eb0d、ee142c0e、312adf6c、b2ad8766、875f1084、45233b99、40c9ab78、a6d156a6、bba44477、5d3473cb、322c138a）：`features/repaint/renderer/` 的 `useRepaintJob.js`、`RepaintVersions.jsx`、`versionRows.js`；做完以后用上还是只提示，由 `state/useRepaintResults.js` 定；任务记着是哪张照片的，能按编号问；sidecar 核对服务商答的是不是图，送出去的图转正、转成 JPEG。
  - 抠图（171a0c57、f83fa1f8）：`features/sticker/renderer/cutoutLayer.js`。贴纸的图一个库、一次解码（4b4fd940、3df877cf：`render/stickerPictures.js`）。
  - 面板（2e00eee1、94db6feb、fb05e9bd、fabbe95c、8b2c820c）：`inspect/VersionsSection.jsx`、`versionNames.js`、`ImageInspector.jsx` 的四行、`LayerMenu` 的 `newVersion`。
  - 保存（80905829、39bd5b71、e4bbab4f、b84779f1、5c355758、9af132cb、cbba93e5、c10d0d0e）：新 `doc/flattened.js`；`state/useEditorSave.js` 的 `handleNewVersion`、`refusalOf`、`whyNotTo`，`copyName.js` 的 `free`、`not`。
  - recipe、再次编辑和 Agent（e15774a9、d2e5f9ba、fffb4e81、a5ad1d6a、de389ea5、4310a743、520b6bd5）：`shared/editRecipe.mjs`、`openRecipe.js`、`electron/editRecipes.js`、`electron/mcp/editAgain.js`、`givenRecipe.js`、sidecar 的 `db/edit_recipes.py`。
- 和原来写的不一样的：
  1. 「作用在选中的图片图层」只做了照片。没有别的图片图层有来源：贴纸、手写字、logo 是各自的图，非主图的照片还没有（U3 的 9）。
  2. 比例变了不是只 `constrainCrop`（8.10 原来写的），那样 1:1 的裁剪会变成 1.125:1。裁剪和照片上的图层一起换到画面里的同一个地方，比例不变；没裁过的和比例选「原始」的还是整张（8.10）。
  3. 换过以后再换回来，不是反着再算一遍，是记着当初那个框和那几个图层（`photoSources.js` 的 `carriedFrom`），所以来回多少次都不差一位。
  4. 原图不列在 `sourceVersions` 里。列了就等于每次打开照片都要改文档，没用过这个功能的 recipe 也会变。
  5. 重绘做完不一定用上：等它的时候照片又存成了新版本，编辑就不动，只提示一句，不然刚压进去的字会没掉。先做成了「只进列表」，那也是一步：撤销一次撤掉的是它，不是用户最后做的事，能重做的也没了。所以文档里只有照片用过的图（8.10）。
  6. 「存为新版本」不压伸出照片边的图层（13.3 第 26 项定了照常画在留白上，压了那一半就没了），也不把藏着的留在编辑里。入口不在头部菜单：标题栏没有菜单，8.1 说它不变，英文下再加一个按钮，1024 宽时放不下；放在「版本」标题旁边和图层面板照片行的菜单。
  7. 存的几秒不锁编辑。照片和照片上的东西没动过就用上，动过就只存成文件。
  8. 抠出的主体不用检测出来的那张 PNG 的像素，按形状从照片上重取：4500 万像素的照片上，检测的图会糊一倍。
  9. 计划的 `layer` 目标没有放开到别的图片图层（没有用它的地方）；非主图的照片来了再放开。
  10. MD-21 写的是 `pictureSize` 读画的那份缓存。做成了反过来也成立的一份：画、排版、保存等的都是同一次解码，时限各算各的。
- 改了的既有行为：
  - 重绘做完，正在编辑的照片直接画它（以前只登记，要自己去图库里打开）。AI 重绘面板的「结果」一节没有了；「版本」最新的在前（以前最旧的在前），和图片面板里的是同一个次序，RAW 的也有了（以前永远是空的），两个对比按钮一直看得见。
  - 编辑器开着时，任务栏里没有重绘的卡片。重绘的卡片和后台活动里的那一行没有「取消」（以前有，按了停不下来）；网页版的任务都没有，那里什么都取消不了。面板没开着时重绘失败，App 弹提示（以前没有人说）。
  - 送给服务商的图：带方向标签的转正，HEIC、TIFF 一类转成 JPEG，色彩配置文件留着，格式按内容认、不按扩展名；即梦的超分也是，像素不减。服务商答的不是图就是失败，以前会存成一个打不开的文件，还登记成版本。
  - Agent 的 `repaint_asset` 对 RAW 送编辑器用的那张图，任务状态多 `origin`（9.5）；已经有一个在跑时不起新的，返回里说出来（`already_running`，`note` 里是哪张照片的）。
  - 贴纸面板多一个「放到照片上」，存贴纸的那些（预览、描边、名字、保存按钮）收进它下面的「存为贴纸」一节，不再有底栏；图片面板多两行和「版本」一节；照片行的菜单多一项。
  - 保存时读不到相机信息，会说一句。切图导出按下以后关掉编辑器，照样写完。
- 顺手修的，之前就有的：两次连着起重绘会起两个任务（ee142c0e）；照片的文件夹不在时，先花钱请求、再存不下（45233b99）；删掉的 LUT 撤销后还看得见（25871e63）；工具换走时正在存的贴纸会丢，不说（f83fa1f8）；边框缩略图把看过的每张贴纸一直留在内存里（3df877cf）。
- 测试：
  - 新单测：`doc/` 的 `carriedCrop`、`photoSources`、`flattened`、`editHistory.sources`（几张图之间随机的一串编辑）；`state/` 的 `loadPicture`、`photoPictures`、`usePhotoPictures`、`usePhotoSources`、`useRepaintResults`、`photoLook`、`useOriginalPicture`、`usePointerHeld`、`picturesComeBack`、`versionsLaidOut`、`useStickerImageCache`；`render/` 的 `saveSources`；`components/` 的 `HeldStage`；`inspect/` 的 `VersionsSection`、`versionNames`；重绘的 `AiRepaintPanel`、`versionRows`；贴纸的 `cutoutLayer`；网页版的 `api/browser/ai`。`useEditorImage`、`useRendition` 的单测跟着文件删掉，内容在 `loadPicture`、`photoPictures` 里。
  - 新 e2e：`229-repaint-source-version`（逐帧看撤销、重做没有闪一下，LUT、照片取色都开着；拖着、打着字时等；五张图里放掉的那张还能撤销回来，读的时候舞台和尺寸不跳；RAW；主体后面的图层；确认覆盖时回来的重绘）、`227-cutout-layer`（盖在自己上面，差几个像素、几级）、`228-save-as-new-version`，网页版 `14-web-repaint`。因为行为变了而改的：`218-edit-recipe`（「原图换过」那句换成说在用的那张图）、`219-mcp-layer-document`（`sources` 每条多几个字段）、`225-groups-recipe`（`openEditor` 多 `via`）、`220-edit-recipe-raw`、`108-mcp-crop-heic`。
  - 后门 `getPicturesRead()`：打开以来读过照片的哪几张图，按文档里的名字（`s1`、`s2` …）。测「这时不该换」的，等到这里有了它再看没换，不用睡几秒。e2e 的助手：`helpers/repaint.js`（假的服务商）、`helpers/detection.js`（替系统工具回答找主体）、`helpers/swapLut.js`（红蓝对调的 LUT）。
  - 存图语料（没用过别的来源的文档，这个 PR 前后逐字节比）和整套 e2e 的读数写在 PR 里。
- 已知：
  - 存为新版本以后和之前有几处看得出不同，列在 8.10。
  - `saveFile.js` 读不出 EXIF 时只在日志里说；带透明的（越界的裁剪、透明的照片）存成 JPEG 的新版本时，透明的地方会填上颜色。
  - 删除合集时连照片一起移除、删除排除的照片，确认框不说哪些编辑会用不了（以前就这样，9.3）。
  - 重绘失败后一两秒内关掉面板，可能谁都不说。只在图库里、文件已经没了的重绘，按了才知道读不出来，之前看着和别的一样。同一分钟里做的两张重绘，没用过时名字一样，靠小图和提示里的文件名分。按下「生成」到任务建好之间正好存完一个新版本的，那张重绘做完还是会用上。
  - 图库里比「重绘 1」早做的一张，后用上，叫「重绘 2」，却列在「重绘 1」下面：名字按进编辑的先后，次序按做出来的时间。
  - 换到另一张图以后，裁剪工具里的清晰图晚约 150 ms。
  - 内存（M 系列 Mac，4500 万像素的照片，`footprint` 的数，界面进程 / 显卡进程）：一张图 234 / 415 MB，留着四张 469 / 690 MB，做过十张 860 / 714 MB，全撤销再全重做一遍 940 / 945 MB。我们自己的画布到四张为止就不再涨（36.8 → 110.4 MB）；再往上涨的是 Chromium 的解码缓存，U4 之前连着打开八张照片也到 798 / 603 MB。撤销到留着的一张 7 到 18 ms，到要重新读的一张约 270 ms，都没有长任务。
  - U4 之前的程序读不懂有几张图的 recipe：打开文件自己，recipe 不动（9.2）。
  - 编辑器关掉时什么都不问，只做了一次重绘也不问，同今天；重绘的文件和图库里的版本还在。
- 没做、以后再说的：图层自己的 LUT（抠出的主体带的是放上去那一刻的）；抠出的主体跟着照片转向；「按显示的样子」重绘；重绘别的图层；停掉正在跑的重绘；按原尺寸重绘；清理没用上的重绘；快捷键；关编辑器时问一句。
- 给后面的 PR：
  - U6（做了）：「抠出主体」「AI 重绘」在图片面板里各有一行（`image-cutout`、`image-repaint`），原来经 `openToolFrom` 打开那个工具、焦点交给工具栏上的按钮；现在各是一页，焦点交给返回键。
  - R6（做了）：`transition` 从一个变成每种形状一个（`editHistory` 的 `transitionOf`），去掉过渡层时一起去，每种形状一套排版留着（`layoutsOf`）；`transition.writeSource` 只管相机留白，那一步留在历史的 `follow` 里（3.13）。
  - U5：几张照片的存法（引用行）还没做，U4 没有用到（9.2）。

### U5 拼图存 recipe、能再次编辑（拼图界面不并进编辑器；暂缓）
- 暂缓（产品负责人 2026-12-20 定，同 RC2）：不在 11.1 的合并顺序里，R6 没有等它。下面是要做时的计划。
- 依赖：R2、RC1。
- 文件：`doc/components.js` 加 `collage@1`（移植 `computeCellRects`，格子按下标加 `key`；间距、外边距、圆角、边缘融合进实例的 `params.collage`，边缘融合成一种由版式推出的蒙版）；`src/components/CollageOverlay.jsx` 的界面不变（13.3 第 10 项），单张和批量两种模式保存时都建一份固定画板的文档（拼图实例的 `slots.cells` 引用画板里的图片图层，3.9，示例见 3.12 示例二），经 `saveDocument` 出图，导出用 `export.scale` 的 `width`（3.3）；格子的 pan、zoom 按当时的显示宽度换算成 `crop`（3.5），载入时反算回来；拼图输出写 `edit_source` 多源行（9.2）和 `collage_source` 行；拼图输出上的「从原图再次编辑」打开拼图界面并载入文档；`render_collage` 建固定画板文档。
- 测试：更新 `25-collage-batch`（批量模式改走 `saveDocument`，断言不变）和 `45-collage-single`（保存后有 recipe）；新 e2e `NNN-collage-recipe.spec.js`（2×2 拼图，拖动一格取景、交换两格，保存；「从原图再次编辑」打开拼图界面，版式、取景、格子顺序恢复，再保存覆盖同一文件；每个源都能查到这份输出；9:16 拼图按宽 4096 导出，尺寸与今天相同）。
- 做之前要知道（D2 留下的）：去掉拼图唯一的实例会留下 `fixed-children`（`validateDoc`）；去掉实例，它插槽里的照片留着、没有位置；`removeNode` 不看 `bind.from`。这些都由调用方收拾。
- 行为：拼图保存时存 recipe，能从原图再次编辑；界面和导出尺寸不变。

### U6 去掉右侧工具栏，加插入栏（13.3 第 28 项；#755，已做完）
- 依赖：U2、U4、R3。这里记的是 U6 合并时的样子：东西在哪、和原来写的不一样的、改了哪些行为。0.6.0 又重排过一次（下面「布局重排」），第 8 节和 `docs/focus-design.md` 规则 1 写的是重排以后的。
- 做了什么：
  - 右卡片（c25b5f96、e2e6ab63、b3c5b952、7c8ec536、b65d622d、1a1d9309）：新 `state/useRightCard.js`（模式和页）、`usePanelFocus.js`（键盘的焦点）、`useInsert.js`、`useLayersPanel.js`、`useSplitDestination.js`；`components/InsertBar.jsx`、`PanelHeader.jsx`。删掉 `ToolRail.jsx`、`TextPanel.jsx`、`editorTools.js`、`useLastTool.js`、`usePanelFollow.js`、`StickerPickerModal.jsx`，`panelOf.js` 只剩 `kindsOf`、`panelFor`、`panelOf`。`EditorOverlay.jsx` 从 2627 行到 2471 行。
  - 布局（e5f559a7、19392ca7、9a29ab39、4cc8c5cd）：`imageMath.js` 的数、面板占满一列、`src/components/CornerCards.jsx`。
  - 页（914f4eda、df85be60、d0299c7a、56489f9d）：`features/lut/renderer/LutPanel.jsx`、`LutRow.jsx`、`LutList.jsx`，`features/sticker/renderer/StickerPanel.jsx`、`StickersPage.jsx`、`StickerLibrary.jsx`，`components/frame/FramesPage.jsx`、`TemplateCell.jsx`，`inspect/PhotoStyleSection.jsx`。功能清单升到第 3 版：`editorTool` 是照片的一页（`key`、`unavailable`、`overlay`），`layerSource` 给插入栏的一页（`apps/desktop/features/README.md`）。
  - LUT 列表（B2，[review/2026-11-28-编辑器性能评估.md](review/2026-11-28-编辑器性能评估.md)）：缩略图放在 React 外面（`lut/thumbStore.js`），一格只为自己的变化重画，方向键走过的归历史管（`editHistory.browse`、`endBrowse`）。
  - 图片（b3c7b9b6、613616e0）：`electron/ipc/editAssets.js` 的 `pickLayerImage`（通道 `workspace:pick-layer-image`，网页版在 `src/api/browser/files.js`）、`state/useImageInsert.js`、`useFramePlacement.putPicture`。文档的格式没变：它是带 `sticker` 的图片节点，同贴纸、手写字。
  - 文字（26f01a3c）：`text/PresetStrip.jsx`、`RestoreDot.jsx`，`doc/overrides.js` 的 `RESTORE_GROUPS`，`frameCommands.restoreFields`，`TextCanvas` 的 `typeIn`。
  - 照片在舞台上只有一个框（2026-12-15 审查的 CR-5）：`render/photoOnStage.js` 给裁剪留下的照片和整张照片在屏幕上的位置，有边框时按计划的放置，没有边框、没有计划时就是排版的框，同一个对象。`EditorOverlay.jsx` 里照片的窗口和窗口里的整张照片、深度调试图、描边、拖动区、等待的提示、裁剪时转的中心都读它，`getState().outputContentRect` 也是。画出来的一个像素都没变。
  - 顺手修的，之前就有的：右边每个控件都有给读屏的名字，Tab 走到的不被底栏盖住（da51f909）；按住的滑杆在 Esc、换面板时先成一步（613616e0）；刚编好的组偶尔丢掉选中（613616e0）；导入的 LUT 会落在后来打开的照片上（09358e04）；从访达拖进来的 logo 也会（bfbdab86）。
- 和原来写的不一样的：
  1. 离右边 8，不是 12，同画布和左边的图层面板。
  2. 页随选中关掉，不是藏起来：再选中照片不会自己打开 LUT 列表，那要扫一遍 LUT 文件夹，RAW 还要苹果渲染一次。
  3. 照片面板里除了 LUT 的一行，还有它的强度和去掉的按钮。列表照旧只有一个，是一页，不塞进面板里。
  4. 图片要先复制进图库的 `edit-assets`。原来想直接指着用户选的文件：存之前它可能改了、删了，或者改过以后又选一次，舞台上和文件里会是两张。
  5. 「已保存」这些提示在裁剪、切图里站到右卡片上（8.1）。先做成一律在卡片左边，它盖住裁剪框右下角的手柄 20 秒。
  6. 照片的圆角在选了比例、哪怕没留出边时也画得出来，所以「外面什么都没有」分成三种情形（8.3），不是一个开关。
  7. 单项还原的点不管位置：位置在检查器里没有字段可以挂。
  8. 画布画了、没做的：LUT 套在抠出来的主体和贴纸上、LUT 的启用开关、检查器里的位置字段。
- 改了的既有行为：
  - 工具栏没有了。文字、边框、贴纸从插入栏进；裁剪、LUT、抠出主体、AI 重绘在照片的面板；拆图在画板面板的「切片」。按「完成」回到属性、选中照片；以前回到上一个工具。
  - 点一下照片是选中它；按住拖只移动画面，选中的不变。以前都是取消选择。
  - 挑 LUT 时，文字、贴纸、边框照样画着。以前 LUT 工具里只有照片。
  - 从插入栏加的文字直接打，这时按 Esc 字留着。加的字写「文字」，以前中文界面里也是「New Text」。
  - 贴纸和手写字落在照片留下的那一块的中间，以前是输出的中间。放一个贴纸以后面板是它的，库关掉；以前库的窗口开着，可以接着放。
  - 文字样式只改选中的那一行字。以前没选字时点一下，会加一行新的字。文字工具的「重置」没有了。
  - 照片的圆角、阴影、内边框在照片的面板；照片外面什么都没有时灰着，以前拉了没有反应。
  - 检查器里打字号，钉在边上的字从那条边长；以前绕中心长，会伸出画板（review 的 N31）。画布上拖角照旧绕中心。
  - Esc 一次退一级，按住只算一次；按住回车只算一次。以前在搜索框里按 Esc 没有反应。
  - 「存为模板」不收从文件放进来的图。所有不是 logo 的图在图层面板里是同一个图标。
  - 右边 300 宽，舞台比以前宽 84；面板占满高度，不再上下居中。
  - LUT 列表关掉再打开，搜索、展开的组、滚到哪里、缩略图都还在；方向键走过的 LUT 是它自己的一步，以前可能和接着做的事并成一步。等缩略图的格子是静止的灰底，以前会一闪一闪。
- 测试：
  - 新 e2e `230-no-rail`（现在的 `230-editor-layout`，按重排后的布局重写过）：不点工具栏做一遍原来的事，插入栏、Esc 的级数、按住的滑杆、从文件放图、每个面板控件的名字和 Tab；只裁剪、存盘的人编辑器不多载入、不多问。
  - 点工具栏的 spec 都改成经 `openTool`、`pickTool`、`insert` 进（意图不变）；因为行为变了而改的断言列在 PR 里。
  - 网页版的 spec、官网演示的导览（`src/demo/director.js`）和 `scripts/bench-editor` 跟着换入口；官网演示的封面图重做了三个功能的（`docs/assets/demo/*-{tools,ai,handwriting}.webp`）。
- CI：Mac 那边的整套 e2e 展开着图层面板跑（`quality.yml` 的 `AFTERFRAME_E2E_LAYERS_PANEL: open`，2026-12-15 审查的 MH-4），Windows 照旧收起，两种都有人看着。
- 已知：
  - 套着 LUT 时，1080 × 720 的窗口里 LUT 列表只看得到一行多一点。
  - 新加的文字把字全删光再点别处，会留下一个看不见的图层和一步（以前就这样）。
  - 插入栏和面板之间的 8 px 是舞台：点在那里会放掉选中、关掉页。
- 没做、以后再说的：按 T 加文字；从插入栏往留白里加文字；抠出主体和 AI 重绘进出时留住缩放和平移；AI 重绘那一页的版本列表和照片面板的合成一个。
- 给 R6（做了）：面板和 `state/useInsert.js`、`useFramePlacement.putPicture` 那时照旧收、照旧给 v1 图层（`createDefaultLayer`、`createStickerLayer`、`createOverlayLayer`），R6 换成节点。

### R6 工具、面板和渲染器直接读写节点，去掉过渡层（已做完；2026-12-15 审查的 MD-2 剩下的一半、MD-3、MD-4、MD-17、MD-19、MD-23、MH-12、MH-21、CR-1）
- 依赖：T2、U3、U4、U6，是最后一步，没有等 U5（11.1 的「为什么是这个顺序」）。一个 PR。计划、十份代码地图、决定和每一批的记录在 `.claude/edit-doc-state/plans.local/r6/`（不提交）。
- 做之前的样子（main 7364551f）：文档已经是编辑的真相，但是面板和工具读的是从它推出来的 v1 状态和图层数组，写也写在那上面，再由过渡层换回节点；渲染计划又把节点换回 v1 图层才画；后门的 `getState()` 和 `setTestLayers` 说的也是 v1 的字段。
- 做了什么（提交按这个次序，每个提交都能构建、单测都过）：
  1. **先换 spec，产品不动。** 后门加上说节点的读写（`photo`、`board`、`frame`、`leaves`，`putLayers`、`command`，8.14），e2e、网页的 e2e 和 `scripts/bench-editor` 改用它，再去掉旧的；`backdoorNames.test.js` 守着旧名字不再出现。改过的 69 个文件，新旧两种写法在同一个构建上各跑一遍，逐条比最后的文档：894 条里 857 条相同，其余 37 条看过（没开的效果的尺寸，和只有旧后门才写的字段）。冻结的旧保存（`render/testing/legacySave.js`）换成起点上录下的调用。
  2. **该留的先挪出要删的模块。** 排版的留存是 `doc/boardLayout.js`，比较是 `doc/same.js`，尺寸的换算是 `doc/nodeSizes.js`，测试夹具用的 v1 写法在 `doc/testing/`（`v1Edit.js`、`v1Layers.js`、`legacyFrame.js`）。
  3. **命令。** 一个节点的字段 `doc/fieldCommands.js`，照片和画板的设置 `doc/canvasCommands.js`，新的图层 `doc/newNodes.js`，拷贝和粘贴 `doc/clipboard.js`，看见的节点 `doc/seenNodes.js`。画板比例跟着照片转、带相机的模板换留白，由历史的 `follow` 一处做（3.13）。
  4. **单测和随机编辑改成用命令写**（约 620 处）。
  5. **工具和面板。** 裁剪、角度、转向；留白、比例、底色、照片样式和 `apply_frame`；LUT；各个检查器和画布上打的字（`state/useLayerFields.js`、`text/textStyleMemory.js`）；新加、抠图、logo、剪贴板（`state/useInsert.js`、`state/useFramePlacement.js`）。新的节点在命令里面做，图跟着进历史。
  6. **渲染器。** `render/drawables.js` 给出画出来的节点（`drawnNode`，只有 `DRAWN_FIELDS` 里的字段），`drawLayers`、`composeArtboard`、合成器、`layerRaster`、调色器都收它们；照片几何的说法收成 `render/editOf.js` 一处。「覆盖」比的也是这些节点（`render/saveArgs.js`，9.7）。
  7. **去掉的。** `doc/transition.js`、`doc/boardTransition.js`、`doc/shownBasis.js`、`doc/hiddenLayers.js`、`doc/legacy.js`、`doc/legacyLayers.js`、`doc/legacyFrame.js`、`layerEdits.js`、`layerStack.js`、`inspect/inspected.js`、`state/editorStateModel.js`，连同它们的单测；`padEquals` 只剩 `imageMath.js` 那个（MD-17）。
  8. **发光和阴影只有一种压法**（CR-1，6.4）。
- 和原设计不同的：
  1. 原来说可以拆成两个 PR（先工具和面板，后渲染器），做成了一个。
  2. 原来说画法的输入换了，调用记录在同一个提交里重录。没有重录：换输入前后每一次调用都一样，记录原样过。重录只有一次，是 CR-1 那个提交：每个带发光或阴影的文字，一次 `globalAlpha` 挪到压好以后，存的文件逐字节不变。
  3. 冻结的参照没有留 v1 到节点的适配。冻结的旧保存整个去掉，留下的是起点提交上 410 份保存的调用哈希（`render/saveDocument.calls.test.js`），KNOWN 表和它的门槛也就没有了。`doc/testing/todaysFrame.js` 留着，它给单测造边框的编辑；`doc/testing/frozenFrameRender.js` 留着，`composeArtboard.test.js`、`sampleBase.test.js` 拿它比边框的画法和取色。
  4. `doc/legacy.js` 等原来想留下读旧数据的部分。没有这样的数据：v1 从来没写进过文件，产品里就一处也不留。用户模板的格式照旧是图层，「存为模板」要的换算是 `doc/templateLayers.js`，只有 `doc/userTemplate.js` 能用它。
  5. `doc/boardLayers.js` 留下的比原来写的少：只剩判画板外的和它们量的四边形。
  6. 后门没有把推导出来的都去掉：`displayLayers`、`attachedLayers`、`artboardLayers` 留着，从画出来的节点给；去掉的是 v1 的 13 个字段。
  7. 「没有产品模块再用过渡层」不只是一条检查：ESLint 的 `afterframe/no-import-of`（`apps/desktop/eslint.config.js`）不许产品代码用 `testing/` 里的和 `templateLayers`，`render/imports.test.js` 不许画法用任何 `legacy*`、`*ToLegacy`。
  8. 保存时的 LUT 读回没有挪出主线程（MH-13）：做了，量过，没有留，见下面「没做」。
- 行为：没有有意改的，存的文件逐字节相同，存下来的编辑、模板和设置的格式也没有变。用户能看出来的只有这几处，都是顺着改法来的：
  - 面板上的改动还在攒着（350 ms 内）、或者正在翻 LUT 的时候放进抠图或 logo，图都在。以前可能没有图。
  - 照片上藏着的、绑定照片数据的字，在检查器里改了就留得住。以前会丢。
  - 藏着的相机模板，给它的字打开发光，从 24 开始，和别的字一样。以前是 43.9。
  - 画板的比例转过以后，改留白不再把它换一种写法存（`{ w, h }` 变成 `"w:h"`）。像素和步都没有变。
  - 改回原样、中间转过照片的编辑，尺寸只差最后一位小数时也算没改过。以前「已编辑」可能还亮着。
  - 尺寸的滑杆拖出去又拖回原来的数、或者把原来的数再填一遍，不留撤销的步。以前可能多出一步什么都不改的。
- 测试：
  - 新 e2e `235-hidden-and-waiting` 管上面前三条。别的 spec 只在第 1 批换了读写的写法，意图不变，产品换的时候没有再改；另外 229、230 各有本来就会抢跑的地方，改成等到该看的东西出来再看。
  - 新单测：`doc/` 的 `seenNodes`、`fieldCommands`、`canvasCommands`、`newNodes`、`clipboard`、`same`、`boardLayout`、`templateLayers`、`commandCost`、`editHistory.follow`、`editHistory.pixels`；`render/` 的 `saveDocument.calls`、`drawnNodes`、`editOf`、`imports`；`state/useLayerFields`；`backdoorNames`。删掉的模块的用例逐条记了去处：挪走、别的用例已经说了、或者为什么不再守着什么。
  - 和起点的对照在仓库外面做（`plans.local/r6/parity`）：起点的随机编辑 1,000 份加整份语料，两边的保存调用、舞台的画法、面板的读数、存下来的 recipe 和模板、每一条写法之后的文档都比，精确到最后一位；允许不同的只有上面列出的几处。
  - 存图语料（第 12 节最后一条）546 个文件、210 份回答和起点逐字节相同。
- 没做、照旧的：
  - **带 LUT 的保存还在主线程上读回照片**：停一下，4500 万像素约 0.14 秒，1 亿像素约 0.34 秒。试过在 worker 里读：文件逐字节相同，内存多 3% 到 5%；4500 万像素停的时间降到约 0.1 秒，但是 1 亿像素反而停 0.82 到 1.06 秒（分成几段，最长 0.62 秒），因为 worker 读回的像素要在主线程上放进一张内存里的画布（8 GB 的 M1 上 1 亿像素从 0.82 秒降到 0.53 秒，还是停半秒）；保存也慢了 7% 到 17%。所以没有留。有用的做法是在 `gradeCanvas` 里一条一条地读，或者在 GPU 上调色。
  - 拷贝出来的蒙层不带名字和深度；拷贝时，节点没写的字段会补上默认值。
  - 新加的东西避开已有的字和图时，不算它们的旋转和粗体。
  - 存着旋转角的蒙层不转着画；画板上的图层不会在主体后面。
  - 画板比例是照片自己的比例转过来的时候，换成一张形状不同的渲染件，比例不对。
  - 只写了几条边的留白，`validateDoc` 拒绝。
  - 开始拖的时候没有绑定、拖到一半又绑上照片数据的字，拖出照片时带着绑定走；拖到一半被藏起来的图层，剩下的拖动照样挪它。
  - 画在照片某张图上的图层，换过去再换回来，尺寸可能差最后一位（`doc/photoSources.js` 的 `carriedOver`）。

### 布局重排（`feat/add-bar`，已做完，随 0.6.0 发布）
- 依赖：R6。产品负责人 2026-12-26 到 12-28 在 dev 里一边试一边定的（13.3 末尾）。规则写在第 8 节、5.4、7.5 和 `docs/focus-design.md` 规则 1，这里只列东西在哪、改了哪些行为。
- 做了什么：
  - 布局：`components/InsertBar.jsx` 挪到画布底边中间，`components/ShapeMenu.jsx` 是形状的菜单；新 `components/PhotoRail.jsx`（工具条）、`PanelFooter.jsx`（底栏）、`HeaderPopover.jsx`、`ExportSize.jsx`（头部的导出）；头部有了撤销、重做和版本。`state/useRightCard.js` 少了 `frames` 一页和「返回」。
  - 边框的面板 `inspect/FramePanel.jsx`：`components/frame/TemplateSection.jsx`、`FrameInfo.jsx`（`doc/frameInfo.js`）、`ArtboardSection.jsx`。删掉 `FramesPage.jsx`、`AddToFrame.jsx`、`ArtboardInspector.jsx`、`ImageInspector.jsx`、`InstanceInspector.jsx`、`TemplateHeader.jsx`。
  - logo 的颜色 `state/useLogoColor.js`、`components/frame/LogoColors.jsx`，换相机标 `doc/logoCommands.js`（7.5）。
  - 形状（3.7）：`shared/editDocument.mjs` 的 `SHAPE_KINDS`，画法 `render/drawShape.js`、`shapes.js`，面板 `text/ShapeLayerInspector.jsx`，舞台上的手柄在 `TextCanvas.jsx`。Agent 的配方也能有。
  - 加上去的图的裁剪、LUT、圆角（3.5）：`doc/pictureEdits.js`、`render/editedPicture.js`、`state/useCropSubject.js`、`components/CropPicture.jsx`，`process` 写 2（3.6）。Agent 的配方也能有（9.5）。
  - 内边框每边一个宽度（7.7）；边距和它共用 `components/frame/EdgeInputs.jsx`。
  - 比例一处：`src/components/AspectChoice.jsx`，裁剪、画板、切图、拼图、AI 重绘都用它。
  - 场景深度一节合成 `text/DepthSection.jsx`，模型在设置里换（8.7）。
  - AI 重绘的版本 `features/repaint/renderer/RepaintVersions.jsx`（8.10）；对比时原图解码完之前先显示小图（`BeforeAfterCompare.jsx`）。
- 改了的既有行为：
  - 插入栏在底边中间，没有「边框」；裁剪、边框、LUT、抠图、重绘、切图在右边的工具条，一按就到。照片的面板里没有这些行了，只有圆角、阴影、内边框。
  - 什么都没选就没有面板；以前是画板的。没有返回，「完成」在底栏。
  - 点照片外面的留白选中边框或画板，以前是取消选择。照片和画板选中时不描线。
  - 裁剪里点一下裁剪框外面是「完成」。
  - 从切图里能直接往照片上加东西：先离开切图。以前插入栏在切图里灰着。
  - 导出尺寸、撤销、重做、版本在头部；以前在画板的面板、各个面板的底栏、照片的面板。
  - 没有转横竖的按钮：比例横竖各有一格。
  - 照片只有圆角、没有留白时，角的后面画画板的底色，算有边框，另存为走画布；以前没有留白时圆角不画。阴影和内边框用不上时不出现，以前灰着。
  - 边框里每一行字、每一个 logo 都在边框的面板里列着，改过的模板文字能单独还回去；没有「已删掉 n 项」「改过 n 项」和「换模板」。
  - logo 能用任意颜色；点一个相机标是换掉原来那个，以前是再放一个。
  - 抠出来的主体默认没有描边，以前有一圈白的；用过的描边还记着。
  - 蒙层在形状的菜单里。形状以前只有它。
  - AI 手写字从文字的面板进，做好的换掉那一行字；以前在贴纸那一页，是另外加一个。
- 测试：新 e2e `231-shapes`；`162-artboard-inspector`、`230-editor-layout`（原来的 `230-no-rail`）和别的 spec 按新的入口改（`e2e/helpers/app.js` 的 `pickTool`、`insert`，8.14）；新单测在各个新模块旁边。

## 12. 风险

- **范围**：这是一次编辑器重写，28 个顺序 PR（2026-12-15 加了 T1、T2、R6），几乎每个都动 `EditorOverlay.jsx`（开工时近 1600 行，做完时约 2400 行）和几十个 e2e。当时的缓解：从 D2 到 U6，文档都还读得出旧的状态和图层数组，界面照常工作，每步都能单独发布；读它们的地方一步一步换完，R6 把它们去掉。
- **文档的读写费用**：按次数守着，不按时间（`doc/commandCost.test.js`：照片上 40 个图层、10 个元素的边框、用户自己的 30 个字、三片切图）。拖照片上的图层、调 LUT、挑 LUT、拖切片和羽化，一次指针移动不排版；拖画板上的（几十个一起也是）、改留白、比例、底色、照片样式和裁剪，一次移动排一次；拖动中不检查文档，也不把它变成文字比，松手比一次、查一次；撤销、重做不排版。没动的图层一直是同一个对象。换形状不同的渲染件，每个附着节点只换算一次，不管它在几步里。拖裁剪框时「覆盖」要不要亮得把看得见的图层都重算一遍，30 个字每次移动约 0.23 ms，留着。
- **覆盖没有备份（#473）**：覆盖之后原图只在编辑器的副本里。只有文件还是载入或上次自己写的那一版才写；连着覆盖都从副本算起，不叠在上一次的结果上。副本到照片关掉为止，能还原的只有「全部撤销」再覆盖（逐字节写回），所以确认那一句要说清。
- **D4 是最大的一步**（已做完，七个 PR）：边框图层换成画板节点和实例、重排换成纯函数、角色字段删掉、两个图层列表换成按树推导，外加一批 spec 重写。当时的缓解：「`resolveBuiltin` 与今天 `buildFrameLayers` 逐项相同」的单测（D1）、动手前在 main 上记的参照（`139`）、真 app 里逐模板比的 `142`、`getState().layers` 的兼容字段，接线（D4c）跑了整套 e2e。还留着的：Windows 只在 CI 上跑过整套 e2e，没有手工走过；本机的整套 e2e 只在 D4c 跑过一次（D4 的那一条）。
- **模板解析的一致性**：30 个内置模板里有组内居中、空行折叠、单 logo 居中、被 logo 说过的字段、厂商判断、自动黑白，移植时任何一处不同都会让已有用户的边框变样。缓解：6.8 第 2 条的逐模板对照单测（D1 已在跑）。
- **重排要等资源**：要等 logo、字体、机模图。D4 起是「资源齐了才同步排」（`useLayoutEnv`），命令前 `prepare` 先等，保存最多等 10 秒，超时不写（9.7）；第一次打开带边框的照片会多一次等待；裁剪拖动时不实时重排（13.3 第 4 项）。量字缓存在字体加载时只忘后备字体里量的宽（#513），CI 上曾因为全忘而偶发多量一次。
- **文字测量只在渲染端**：主进程只能拼只有几何的文档；带文字、带模板的 recipe 必须在渲染端渲染（MCP 照旧走 `askRenderer`）。
- **多源 recipe**：`asset_links` 的唯一键是 (parent, child, relation_type)（已核对），一份文档挂在多行上，靠引用行指向完整的那一行；源被删时 sidecar 会删两端的链接（上一版已核对 `maintenance.py`），完整那一行没了，引用行就悬空，读取时要能报「recipe 缺失」。RC1 没有写多源的；U4 的几张图属于同一张照片，还是每个输出一行，用不着引用行；这条留给 U5（9.2）。
- **舞台变窄**（U1）：图层面板展开时舞台让出 264（1440 宽 1000 → 736，CI 的 1024 宽 584 → 320），小窗口里照片更小。缓解：可收起并记住；展开会让舞台不到 280 时自动收起。e2e 默认按收起的面板跑（`launchApp` 预置），展开的样子由 `150`、`151` 和合并前本地一次展开跑（56 个 spec，605 通过）兜着；U1 时 1024 宽展开，`40`、`128` 各有两条、`41`、`131` 各一条因舞台只剩 320 px 失败（前三个和 760 宽收起的对照一样；`131` 那条只把窗口改矮，320 宽的舞台上照片的适配由宽定，不变；review 的 N39）。U6 去掉工具栏，舞台宽回来 84：1024 宽展开时 404，1440 宽 820（8.1），不到 900 宽才自动收起。
- **选择模型变复杂**（U1 已做）：一个选择跨整棵树、跨工具（`state/useLayerSelection.js`），按工具过滤选择的代码 D4d、U1 已经换掉。图层行的显示、锁定按钮一直显示、不做悬停（8.2），e2e 不用先悬停。
- **几个 PR 都动深度**：PR2 在原来的状态上把遮罩做对，D2 起文档里存的是 `occlusion`，工具、预览和保存读的还是由它换出来的 `zPosition`（D4 没换），R2、R4、U2 再换；回归靠 `131-depth-follows-geometry` 和 `138` 的深度一条守着。
- **成品照片的时延与内存**：每个图片组的预览渲染要等字体、贴纸、深度场；全分辨率保存时不同时留两张整幅栅格（5.6）；多图画板（拼图）的全分辨率导出是 N 张图各渲染一遍，内存按格子大小算（未实测）。
- **ROI 内存（PR1b）**、**重采样一致性**、**compute-depth 方向**、**渲染件取景**、**原生工具重编与开发环境**、**edit-assets 增长**、**测试 API 依赖**、**Web 外壳**：同上一版第 10 节，原样适用（ROI 建议 256 MB 的 LRU；容差测试配合标记位置；Vision 的方向已测，见 4.5；`s1Aspect` 变化超过 0.5% 重新适配；改 Swift 要 `npm run build:native` 并重启 dev，用户的 dev app 跑在主工作树上，每个 PR 在自己的 worktree 里做；edit-assets 放在目录（`.afcatalog` 文件夹）里，要 GC；`shared/` 保持无 DOM，持久化与原生路径用能力门控）。
- **调整与蒙版先定格式**、**8 位与色彩空间**：同上一版，未实现的 kind 编辑器没有入口、写入路径拒绝；8 位 sRGB 记为已知限制，只开放 LUT。
- **去掉工具栏（U6，已做完）**：几十个 e2e 经 `tool-<label>` 进工具，入口全部换了位置。做法：先在旧界面上把 spec 都改成经 `e2e/helpers/app.js` 的 `openTool`、`pickTool` 进，再换界面；旧的 key 抛错并说现在用什么，不会悄悄什么都不做。断言里「没有某样东西」的，旁边另看一样该有的东西，不然换了入口照样过。
- **R5 必做的代价**（做了，第 11 节 R5）：原来担心文字输入、选中、拖动都要在画布图层上重做命中和光标，`113-font-kerning` 这类 spec 最容易回归，而 U3 依赖它。做法是命中框和光标留在 DOM，只是看不见：命中框和画布读同一组数（计划的 `placed`），编辑框透明、照画布的排法排、挪到画布放字的地方（6.7），所以没有重做命中和光标；113、115、41、19 都过了。付出的：存的文件里有字的都变了（C1，语料 307 份里 163 份，MCP 的也是，`docs/agent-native-mcp.md`）；两个退路固定打开，缩放、带效果的东西改大小时停 150 ms 才清楚（5.8）；图层画布和合成器的内存（视口过 16 MP 的屏上更多，第 11 节 R5 的 C6c、C6d）；过了上限的图层和画板按屏幕的密度画一块，视图动的时候新露出来的是软的，停 150 ms 才清楚（C6a、C6b）；视口在它的 DPR 下超过 24 MP 时图层还是降到 DPR 以下；打字时每键主线程上的时间对 C0 没达到门槛（G7、G8、G16，C0 带效果的字由光栅线程、GPU 进程画，R5 在主线程的画布上画；第 11 节 R5 的「量了什么」；产品负责人 2026-12-20 接受了）；Windows 只在 CI 上软件合成跑过，GPU 合成没跑（开发机连不上）。写回没退役（乙2），推给了 U3，U3 把画布手势的那一半做了（第 11 节 U3）。
- **照片的几张图（U4）**：解码过的图最多留 4 张，4500 万像素的一张约 180 MB，在用的、原图、正在存的不放，所以可能多一张；没有在 App 里量过四张一起留着的内存。换图时先备好再换，靠 `226` 逐帧看；Windows 上只有 CI。重绘是付费的，任务只起一个，按任务编号认，编辑器关了结果还在图库里。
- **行为变化多**：第 13 节的每一项都要写进发布说明；MCP 的变化写进 `docs/agent-native-mcp.md`。
- **测试后门的分量**（2026-12-15 审查）：后门从 244 行长到约 1000 行，打进生产包，产品模块里有十来处只有它会开的开关，开了会改产品行为（深度引擎、解码失败、画布上限、资源晚到）。每加一个后门方法就多一处产品代码要分辨「这是测试」。缓解：T1 把后门挪到 e2e 的标志后面（代码仍在包里，不带标志不载入、不装）、开关收进一个 test-hooks 对象；之后新的后门方法只进那个对象，产品代码不再读模块全局的测试开关。
- **裁剪取整该收没收**（2026-12-15 审查）：4.8 第 4 条原定随 R3、R4 收掉的几处取整都还在，sharp 路径「照旧取整」的一支接住网格对不上的情况，只在控制台警告一句（拆图的切片按 `strict` 报错，别的保存不报），存出来的边可能差一个像素。RC1 已收成一处（#697）：退路走到就计数、测试里失败。
- **对照测试默认只跑通过的**（2026-12-15 审查）：保存对照的随机编辑默认只跑 1 次，跑 200 次挂 14 次；历史的随机编辑在 `EDIT_FUZZ_RUNS=10` 下挂 3 次；挂的种子没人查；KNOWN 行的门槛按量到的数定，旁边只写了机理。缓解：T2 给每个挂过的种子一个去处、写成默认跑的固定用例，门槛旁写模型公式（T2 做了）。R6 以后没有旧代码可以比了，换了一种守法：`render/saveDocument.calls.test.js` 记着 410 份固定文档的每一次画布调用和主进程调用，精确到最后一位，没有门槛，也没有放过的行。它只说「变了」，不说变得对不对：有意改画法时用 `CALLS_OUT=<文件夹>` 在改之前和改之后各写一份调用，比出来是哪几行，PR 写明，再用 `CALLS_UPDATE=1` 重录。随机编辑不和旧代码比，只守历史自己该有的规则（`doc/editHistory.sequences.test.js`、`state/useEditDocument.test.jsx`）；挂过的原因各有一条单测。
- **语料对照的基线跟机器走**（R2）：前后对照的基线（r2-baseline 上 C0 的 `dist/` 存出来的 302 个文件）不提交，只在做 R2 的那台机器上；合了碰渲染（`src/components/editor/`、`shared/edit*.mjs`、`electron/ipc/saveFile.js`、`overwrite.js`、`imageMetadata.js`、字体、MCP 的渲染）的 main 以后要在「那个 main 加 C0」上重建，跑两遍差为 0 再比。提交了的是单测里的调用哈希（`render/saveDocument.calls.test.js`，CI 上跑），它不看像素。字的栅格跟着会话走，带字的差 1 级要两边各跑两遍才算数（review 的「R2 的记录」）。

## 13. 决定

### 13.1 从上一版带过来的决定

| 上一版的决定 | 处理 | 本版的说法 |
|---|---|---|
| 原则：LUT 只调照片 | 改写 | 调整是图片图层的属性，只调这个图层的像素；文字、形状、底色、logo、别的图片都不调；PS 式的调整层先不做（13.3 第 16 项）。派生底色和自动配色取 plain，机模屏幕显示图片组的渲染 |
| 「完成」提前 | 保留 | PR1b 紧跟 PR1；上一版 11.3 的偏差（有边框时保留留白视图）现在是终态 |
| 1 「应用」的终态 | 保留并改写 | 「完成」不烘焙、撤销可跨过；文字面板的「应用」去掉；「存为新版本并继续编辑」挪到 U4，变成把照片连同上面的图层存成一张新图、照片接着画它（13.3 第 17 项，U4 已做，8.10） |
| 2 过渡期修复 | 保留 | 不写会被删的代码，PR4 取消；这一条现在支持 PR2 提前 |
| 3 图层跟随转向与镜像 | 改写 | 只对附着节点：位置跟随 D4，字形正立、不镜像，倾斜不变（D3c 已做）；画板上的节点按钉边，不跟某张图的 D4（D4c 已做） |
| 4 图层跟随拉直角 | 改写 | 同上，只对附着节点（D3c 已做） |
| 5 转向保留裁剪 | 保留 | 每个图片图层；主图转向时画板重新贴合、约束重排。过渡：PR1b 起没有图层的照片保住裁剪（产品负责人 2026-12-02 定），D3c 起照片上有文字、贴纸、蒙层的也保住；有边框的 D4c 起也保住，在那之前取居中裁剪，转向角度归零、镜像取反（2026-12-03 定，13.3 末尾） |
| 6 翻转按钮 | 保留 | 按屏幕轴、取反拉直角、一次性（D3a 已做） |
| 7 滚轮 | 保留 | 只改视图、不进撤销；横向滚动只在裁剪模式里平移框下的图（横向这一半 PR1b 已做，竖向在 D2） |
| 8 视图 | 改写 | 画布永远显示画板（没有留白时就是裁剪结果）；裁剪模式显示选中图片的工作区；LUT 缩略图显示裁剪后的内容 |
| 9 发光与贴纸阴影 | 保留 | 尺寸单位跟父节点（3.4）。预览与导出的模糊半径差一倍，产品负责人 12-02 定以预览为准（#433，已合并）：导出的发光、贴纸阴影、渐变字阴影改成与屏幕一致，转过的图层阴影跟着转，叠放顺序与半透明按屏幕；带发光的保存变慢（报告：2400 万像素、五层发光从 233 ms 到 391 ms） |
| 10 贴纸检测 | 保留 | 是照片上的动作；U4 起检测到的主体能直接放到照片上（5.4） |
| 11 再次编辑与存储 | 改写 | recipe 是整份图层文档；每个输出一行（多源的规则见 9.2）；再次编辑打开文档，没有阶段 |
| 12 深度来源 | 保留 | 按每个图片图层的源 |
| 13 MCP | 改写 | 简写换算到图层文档（中心在内容里的附着、在留白里的成为画板节点；scrim 是主图附着节点里的第 0 个，输出不变）；`recipe` 参数是图层文档的子集；新增 `get_edit_recipe` |
| 14a 重绘输入 | 保留输入 | 输入是图层的源渲染件；结果成为照片的新来源版本（13.3 第 14 项，U4 已做） |
| 14b 拆图输入 | 改写 | 切画板；没有边框时默认区域 = 整张画板 = 裁剪后的照片，与原决定相同（默认区域取裁剪后的照片 PR1b 已做，切画板 R3 已做）；拆图工具里图层锁定，就是原决定「拆图切成品照片」的意思（13.3 第 11 项）；有边框、留白时取框的范围是整张画板，框照比例取最大居中的（D8） |
| 15 转向时的裁剪比例 | 保留 | 宽高互换；没有这个预设的存成自定义的一对数，2.35:1 转过来是 1:2.35，再转回来是 2.35:1（D3a 已做） |
| 16 Agent 的超界裁剪 | 保留 | |
| 17 重排保留用户改动 | 改写 | 模板是实例，覆盖按元素键存；改过的内容和样式保留；被拖动的元素怎么算重新问（13.3 第 5 项） |
| 11.2 第 1 项 各阶段的保存 | 改写 | 保存永远写整张画板；切片只在「导出 N 张」写；⌘S 重新问（13.3 第 12 项） |
| 11.2 第 5 项 拆图默认区域与面板比例 | 改写 | 规则不变，区域在画板坐标里（R3 已做）；没有「自由」比例，五个预设加自定义都取最大居中框；0.5% 规则在改画板的那一步做，比的是拖过的区域自己的形状对 p×k（3.3） |
| 11.2 第 6 项 用户的边框内容 | 保留 | 结构上成立：用户节点不属于实例；自动配色只给 `autoColor` 的节点 |
| 11.2 第 7 项 再次加工已有的输出 | 改写 | `apply_frame` 打开 recipe 文档换实例；切片上拒绝；挂在原图下；切片再次编辑另写一组 |
| 11.4 图层画法统一（PR13 必做） | 保留 | 现在叫 R5，是图层界面（U3）的前提 |
| 11.4 调整列表 | 改写 | `ImageLayer.adjustments`；槽位、kind、`v` 不变 |
| 11.4 蒙版 | 改写 | 蒙版在拥有源的图片图层上；本版不做跨树引用 |
| 11.4 版本与只读 | 改写 | 扩展到节点类型、组的种类、模板格式、绑定 |
| 11.4 执行器 | 改写 | 计划遍历图层树；每份文档选一次执行器 |
| 11.4 位深与色彩空间 | 保留 | |
| 11.4 几何扩展 | 保留 | 放置矩阵也是 3×3 |
| 11.5 第 3 项 给只用边框的人补入口 | 改写 | 批量加边框在 RC2，入口见 13.3 第 21 项 |

### 13.2 不再成立的决定

| 上一版的决定 | 为什么不成立 |
|---|---|
| 结构：两阶段，单向 | 两阶段是因为边框图层存在照片坐标里，照片在边框开着时还会变。图层树里附着节点跟着图片走、画板节点按钉边重排，改裁剪只是一次重排，不是冲突。阶段外壳、`enterOutput`、`backToPhoto`、按阶段的工具栏都不做；原来要删的 `isLocked`、`mergeOwnLayers`、`placeLayers` 的 S2 换算、`FrameBackgroundCanvas`、`MockupCanvas` 照样删（R1、D4；`mergeOwnLayers` 随 D3b 删了） |
| 原则：拆图单向、与边框互斥（含 14c「带边框的拆图不存在」） | 切片是画板的导出属性，不和任何东西互斥；带边框也能切，拆图工具里图层锁定（13.3 第 11 项） |
| 成品照片作为输出阶段的输入 | 成品照片变成图片组渲染结果的缓存（5.6） |
| 撤销按阶段 | 一份文档一条历史（13.3 第 2 项确认） |
| 返回改照片 | 没有阶段可回；它的本意（改个裁剪不丢边框、重排保留用户改动）由约束和实例覆盖实时做到 |
| 11.2 第 2 项 进出输出阶段 | 没有阶段。保留的意思：重排是文档的纯函数，不是撤销的一步 |
| 11.2 第 3 项 scrim 压在照片文字上 | 那是阶段边界的代价；图层模型能保留今天的顺序，重新问（13.3 第 9 项） |
| 11.2 第 4 项 照片文字进不了留白 | 改成拖出照片就换父节点，重新问（13.3 第 8 项） |
| 11.2 第 8 项 PR2 排在 PR1c 之后 | 有留白视图的遮罩投影是永久代码，PR2 紧跟 PR1b（13.3 第 20 项） |
| 11.3 PR1b 有边框时的偏差 | 不再是偏差，是终态 |
| 11.5 第 1 项 拼图要不要并进 | 数据改成多图的固定画板；界面仍不并进，只排版、图层锁定（13.3 第 10 项） |
| 11.5 第 2 项 深度问题要不要提前 | 提前（13.3 第 20 项） |

### 13.3 产品负责人的决定（2026-12-02 逐项定）

每项保留当时的问题和推荐，**定**是结论。除第 10、11、16 项当天收窄或改动、第 19 项补了说明外，都按推荐。第 29 项和末尾「同一天另定」的几条是 2026-12-03 定的。

1. **画板的单位与导出尺寸**：文档里不存像素，长度以主图内容短边 R 为单位；默认按主图原分辨率导出；带机模时自动封顶（相机图不放大到 1.5 倍以上）；固定画板（拼图，以后的空白画板）按宽度导出、默认 4096，与今天拼图的导出相同（`export.scale` 的 `width`，3.3）。竖版故事是贴合画板加 9:16，照旧按原分辨率导出。推荐：确认。 **定**：确认。
2. **一条撤销历史**，取代按阶段的两条。推荐：确认。 **定**：确认。
3. **界面里不再有「边框模式」**：没有阶段；边框工具是模板浏览加画板设置，选中画板行时显示同一个面板；开着边框也能随时裁剪。推荐：确认。 **定**：确认；12-02 又确认一次：边框就是画板比图片大、再加文字和 logo 图层，不另设模式。
4. **带边框时裁剪**：裁剪模式只显示这张图的工作区，「完成」时边框重排；还是拖动时实时重排。推荐：「完成」时重排；等 logo、字体、机模图能预加载后再考虑实时。 **定**：「完成」时重排。
5. **拖动过的模板元素**：保持链接（记成位置覆盖，内容、样式、绑定仍随模板，另给显式的「分离」）；还是像今天一样拖一下就变成普通图层（分离）。推荐：保持链接。 **定**：保持链接。
6. **套模板是实例还是复制**：实例（可以恢复某一项、全部恢复、分离、更新到新版模板）；还是复制成普通图层（简单，但换模板、更新模板时分不清哪些是模板的）。推荐：实例。 **定**：实例。
7. **深度的关系**：深度组（图片图层带子节点，子节点带 z，只有子节点能被遮挡）；还是每个图层引用任意一张图的深度。推荐：深度组。理由：遮挡只有在底图和子节点之间没有别的东西时才算得对；跨树引用在移动、重排时语义不清。 **定**：深度组。
8. **照片上的文字整个拖到留白里**（只压出去一半见第 26 项）：换父节点到画板（钉在画板边上，离开照片就没有深度遮挡，可撤销）；还是裁在照片边上、给个淡提示（上一版 11.2 第 4 项）。推荐：换父节点。 **定**：换父节点。U3 起反过来也是：画板上用户自己的字、贴纸整个拖到照片上归照片，绑了照片信息的字和 logo 除外（末尾 2026-12-22）。
9. **模板 scrim 的顺序**：压在用户照片文字之下（今天的顺序，MCP 输出不变）；还是之上（上一版 11.2 第 3 项）。推荐：之下。 **定**：之下。
10. **拼图并进编辑器的时机**：文档模型和渲染从一开始支持多图画板（照片存在画板里，拼图版式的实例按格子引用它们，3.9），界面放到最后（U5），批量拼图先保留自己的入口。推荐：确认。 **定**：改：拼图只排版、图层锁定，保留自己的界面（今天的 `CollageOverlay.jsx`），不并进编辑器；每格只能换照片、拖动缩放取景、交换格子，不能单独调色、加字、加深度，拼图上也不能套边框、加文字。数据仍是固定画板的文档，U5 缩成「拼图存 recipe、能再次编辑」（8.8）。理由（产品负责人）：边框、拆图、拼图揉在一起，编辑功能很不好做。
11. **带边框的切片**：允许（白边轮播图），默认区域在有模板实例或留白时是整张画板、否则是主图；还是只切主图。推荐：允许，默认整张画板。 **定**：允许，默认整张画板；另定拆图工具里所有图层锁定，只改区域、片数、比例，退出拆图才能改图层（8.9）。「默认整张画板」12-07 照 D8 改了字面（本节末尾）：取框的范围是整张画板，同一条规则用在整张画板上，不只是里面的照片；每片永远是所选的比例，框是画板里最大的居中框，比例对不上时切掉一部分边框；不加「整张」比例格。R3 做了。
12. **有切片时 ⌘S**：永远保存整张图，切片只在「导出 N 张」（按钮、拆图工具里的 Enter）。推荐：确认。今天 ⌘S 在拆图工具里也是存整张（N11，读代码），所以这等于把今天的行为定下来。 **定**：确认。
13. **AI 重绘的输入**：这个图层的源渲染件（今天）；还是这个图层渲染后的样子（含裁剪、调色）。推荐：源；以后可加「按显示的样子」选项。 **定**：源。 U4 做了：送的是在用的那张图的像素文件，所以能在重绘上再重绘。
14. **AI 重绘的结果**：换成这个图层的新来源版本（可切回，目录里照旧登记版本）；还是作为新图层叠在上面；还是只登记目录版本（今天）。推荐：新来源版本。 **定**：新来源版本。 U4 做了：做完就用上，一步撤销；等它的时候又存成了新版本的，只进列表（8.10）。
15. **抠贴纸「放成图层」**：抠出的主体除了进贴纸库，还能按原位放成这张图的附着图层（不用深度也能让主体压住文字）。推荐：提供。 **定**：提供。 U4 做了，按钮叫「放到照片上」（5.4）。
16. **哪些图片图层能加调整（LUT）**：照片、抠出的主体、贴纸可以；logo 只有着色；机模相机图只有自己的亮度参数。推荐：确认。 **定**：图片图层的调整按推荐。产品负责人问过能不能像 PS 那样做成单独的调整层，先定了「两种都要」；拼图锁定之后调整层的主要用处（几格统一调色）没有了，改为先不做：格式里登记 `type: "adjustment"`，以后要做不升版本（3.6 末尾）。 做了（0.6.0）：照片、抠出的主体、贴纸和从文件放进来的图都有自己的 LUT；抠出的主体另带着放上去那一刻照片的 LUT（5.4）。没有调整层。
17. **「存为新版本并继续编辑」**：把选中的图片图层连同附着节点压成一个新文件、登记版本、这个图层的源换成它，边框实例和画板节点保持活的。推荐：确认，放在 U4。 **定**：确认，放在 U4。 U4 做了，界面上叫「存为新版本」（8.10）。
18. **一份文档几个画板**：本版只允许 1 个，schema 留数组。推荐：确认。 **定**：只 1 个。
19. **文档存在哪**：每个输出一份 recipe（`asset_links`），不引入「工程文件」；等多画板或「一个文件出多张图」时再议。推荐：确认。 **定**：每个输出一份 recipe，只存在目录里：不写进导出的图片，也不在图片旁边放 JSON（9.1）。
20. **#295 的时机**：PR2 紧跟 PR1b，是主链第三个 PR（加上随时可发的 PR0c、PR0d），有没有边框都修。推荐：确认。 **定**：确认。
21. **批量加边框的入口**：画廊多选右键「套边框模板…」，选模板后逐张读 EXIF 套用（RC2），与 MCP `apply_frame` 同一条路径；灯箱单张「加边框」打开编辑器并直接打开边框面板。推荐：确认。 **定**：确认。
22. **图层面板对只编辑一张照片的人**：一直显示、紧凑、可收起并记住；还是有第二个图层才出现。推荐：一直显示、可收起。 **定**：一直显示、可收起。
23. **主图的位置锁**：画板贴合主图时主图不能拖动、缩放、旋转（像 Photoshop 的背景层），要自由摆放就把画板改成固定尺寸。推荐：确认。 **定**：锁住。
24. **图片图层做图层旋转**（拼图里斜放的照片、斜放的照片卡）：只给非主图，放在 U3 之后。推荐：之后再做。 **定**：之后再做（拼图只排版，拼图里斜放照片这个例子不再适用）。
25. **界面用词**：「图层」只指图层面板里的节点；调整、蒙版是图片图层的属性，不叫图层（Capture One 把局部调整叫图层，容易混；未核实）。推荐：确认。 **定**：确认；以后真做调整层时，它是图层面板里的一种节点。
26. **附着节点超出照片的部分**：照常画在留白上（今天的样子：照片文字可以一半压在照片边上、一半伸进留白，像杂志封面的大标题；深度遮罩在照片外一律当作「在前」，同 5.3）；还是被照片边裁掉；或者给图片图层一个默认关闭的「裁在图片里」开关（`clipChildren`）。推荐：不裁，以后有需要再加开关。深度组本身不需要裁切：遮挡只在照片内容里才有意义。这一项决定 D4 的行为和 6.2 图片组栅格的大小。 **定**：不裁。
27. **「画板转横竖」转不转照片**：只换画板方向（贴合画板把比例换成倒数，照片不转，留白按新比例补、模板重排；照片转向留在裁剪面板）；还是连照片一起转 90°（等于裁剪面板的转向再加换比例）。推荐：只换画板方向。用户想把 4:5 的竖版留白画布换成 5:4、照片不动时，只有这种做法有对应的命令。决定 4.6 的表格和 U2 的测试。 **定**：只换画板方向。0.6.0 起没有转横竖的按钮：比例横竖各有一格，换画板方向就是选另一格。
28. **右侧工具栏留不留**（画布与第 8 节的分歧，见第 8 节开头）：A 保留工具栏，按作用对象分三组（图片、文字、画板），新增「属性」工具（8.3 现在的写法）；B 去掉工具栏，图层面板顶部放插入栏，右侧属性面板随选中切换，裁剪、LUT、深度、AI 是图片图层的属性和动作，拆图是画板的导出切片，边框从「模板」插入（画布的画法）。A 改动小、今天的用法不变；B 更像 Figma，也更贴合图层模型，但所有工具的入口都换了位置。推荐：终态用 B；迁移期间（U1、U2 之前）保留工具栏，等属性面板能接住每个工具的全部功能再去掉，到时把 8.3 改成 B 的写法。 **定**：终态 B，迁移期保留工具栏；8.3 已按 B 改写，去掉工具栏是 U6（2026-12-24 做完，13.3 末尾）。同日又改：插入栏不放图层面板顶部，放在右侧属性面板上方，「模板」改叫「边框」（右侧新建、右侧直接调）。0.6.0 又改（产品负责人在 dev 里试过定的，本节末尾 2026-12-28）：插入栏在画布底边中间，只有往照片上加的东西；右边多一列工具条，是对照片做的事，边框在那里。
29. **「另存为」和「覆盖」**（2026-12-03）：编辑器里两个按钮并排。「覆盖」写回打开的那个文件，原图也可以，不备份，只确认一次；RAW、HEIC 和别的格式只有「另存为」。⌘S 是覆盖，文件不能写回时打开「另存为」；⇧⌘S 是另存为。 **定**：如上（9.7，#473）。

同一天另定：
- **裁剪面板的「重置」只恢复几何**（比例、角度、转向、镜像、裁剪），不碰留白、底色、圆角、阴影、内边框、画布比例、机模、拆图和 LUT（8.13，#470）。
- **「已编辑」把图层算进去**（8.13，#476，羽化也算）。
- **带边框的照片转向、镜像**：从 D4 起保住裁剪（D4c 已做）。在那之前，有边框图层的照片取居中裁剪，转向角度归零、镜像取反（4.6）；只有留白、底色、机模的照样保住（8.13）；照片上的文字、贴纸照样跟着照片走。
- **图层面板（U1）的位置不变**：在 D4 之后，不提前出只读版（11.1）。U1 已做完（#527，已合并，b0220c97）。
- **记住的文字样式照旧相对输出**：不换键、不换单位，转向、撤销转向、改裁剪不写它（跟着方案走，没有单独问）。
- **清除边框（和边框面板的「重置」）留下用户自己加的边框文字和 logo**，和换模板一样，一次撤销边框就回来。没有留白以后它们压在照片边上，落到画板外的看不见（D4c）。
- **文字从照片拖进留白后再拖回照片**：这次打开期间从照片拖出去过的重新归照片，不存进文档；别的画板文字、贴纸拖到照片上仍归画板（D4e；U3 改成也归照片，即当时问题 2 的 b，见末尾 2026-12-22）。
- **文字工具列表里「边框里有 n 项」那一行留到 U1**，文案改成「留白里有 n 项，在边框工具里」（D4d）。U1 连列表一起删了。
- **「存为模板」带上拖进留白的照片文字**（D4d 按树存，D4e 让拖进留白的归画板以后就带上了）。

2026-12-03 的四条是 D4 计划第 9.3 节的四个问题，都按推荐（1a、2a、3a、4a）。

2026-12-04 审阅 D4 时又定（`docs/review/2026-12-01-编辑管线梳理.md` 记着来由）：
- **边框面板加的文字和 logo 落在边框真正的留白里**（D4c 审阅的第 4 条）：有画布比例时落在比例补出的那一条里（3:2 照片配 1:1，落在下面那一条，按那一条的大小、没有阴影，main 上落在照片角上、带阴影），有相机时在机身之外（D4c）。
- **用户挑过的颜色，换底色时留着**（D4c 审阅的第 5 条），读不清也留着；main 上换底色会把它改成黑或白。没挑过颜色的自己的文字在留白里照旧跟着底色（D4c）。
- **哪个工具都不按角色锁**：文字工具里能点边框的字，边框工具里能点、能拖照片上的文字和贴纸；选择在两个工具之间留着（D4d）。
- **整个越过画板边的照片文字仍归照片**（审阅时发现：分支上它会归画板，main 上是照片的），和 main 一样；一部分在留白里、一部分越过边的归画板；已经归画板的拖过边仍归画板（D4e）。

2026-12-04 定 U1 的计划时，产品负责人对 13 个问题说「都按推荐」，细节测完再调（问题清单和理由在 U1 的计划里，来由见 `docs/review/2026-12-01-编辑管线梳理.md`「U1 计划时定的」）。用户看得见的几条：
- **树的形状**：照片是画板最底一行，固定不能拖；实例是它上面的兄弟，默认收起；画板行写「画板」和导出尺寸；画板行、照片行没有眼睛和锁（问题 1，8.2）。
- **点图层行只选中，不换工具**，画板行也一样（问题 5，审查后改的推荐；右边面板随选中切换是 U2）。
- **窄窗口自动收起**：展开会让舞台不到 280 px 时收起，小钮能为这张照片临时展开；和第 22 项的「一直显示」不同（问题 9，审查后改的推荐，8.1）。
- **Delete、⌘C、⌘V 和四个新键在拆图以外都生效**（问题 4）；**Esc 先取消选中**（问题 6）；**方向键微移是固定键**，只在文字、边框工具里，按住是一步（问题 8，8.11）。
- **隐藏实例**：模板的字、logo、相机都不画、不存，留白、底色、比例留着；实例行的 Delete 就是「清除」（问题 3）。
- **锁定只挡画布**；照片和画板不能锁、不能藏（问题 7）。**元素的眼睛和锁写进覆盖**，元素不能改名（问题 2）。
- **粘贴落点照 D4d**，按选中定落点等文档能放几张图（问题 13，8.11）。
- **行的样子按画布**：行高 30、缩进 14、名字 12 px，z 百分比在 U1，缩略图和「改过」的点在 U2；卡片的材质和阴影同右卡片（问题 11，8.2）。**⌘ 单击切换**是新的（问题 12；画布上 U3 改成选中点到的那一个，图层面板里照旧）。

2026-12-05 定 R2 的计划时（计划在 `.claude/edit-doc-state/plans.local/r2/r2-plan.md`，不提交），四个问题按第二轮改正过的说法重问过，最终回答：
- **比例画布怎么取整（问题 3）答 (a)**：补到正好的比例，照片按整数像素放，画板行的标签等于文件；只有「那一轴两边都没有留白、裁剪离比例只差几个像素」时照今天不补，不在照片边上留底色线（4.7 第 6 步）。改正过的背景：不补的一边和今天一样，补宽的一边一般差 1 到 3 px，长条全景配 9:16 约 10 px（今天的比例画布本来就不正好）；「1:1 一定方」有上面那个例外；「标签永远等于文件」有两个很少见的例外（只能缩小解码的照片只改几何地存，超过画布上限的另存为）。
- **照片上的模板 logo 要不要阴影（问题 1）答 (b)**，和推荐不同：压在照片上的 5 个模板（overlay-exif、overlay-stack、overlay-corners、overlay-top、corner-logo）的 logo 在编辑器、缩略图、`apply_frame` 里都加淡阴影（黑、45%、模糊 10），这 5 个模板在编辑器里的样子和存下的文件都变；留白里的 logo（blur-card、blur-story、palette-45）照旧按深浅换色、不加阴影（7.3）。改正过的背景：上一版说「编辑器已经按背后明暗给 logo 换深浅」，只对留白里那 3 个对。
- **Agent 换成取色、虚化底时要不要照面板加留白、圆角、阴影（问题 2）答 (a)**：和面板同一条规则，一个函数两处共用（原来是 `photoBgPatch`，R6 起是 `doc/canvasCommands.js` 的 `broughtBy`）：只有没有自带留白的 6 个 overlay 类加 0.08 留白，其余只加圆角 15、阴影 45；Agent 给了 `photo_corner`、`photo_shadow` 的以给的为准（7.3）。改正过的背景：「还没有留白」看的是画板现有的留白，模板自带的也算。
- **超过画布上限的照片带编辑保存（问题 4）**：Electron 43 里解码到 3 亿像素都不失败，真正的上限是画布（约 2.68 亿像素，另有单边 65535）。走画布的另存为缩小到上限以内存下，提示「已存为 {{w}} × {{h}}」；走画布的覆盖拒绝，文案同 `overwriteTooLarge`；只改几何的照旧 sharp 全尺寸；很少见的解码失败（2200）另存为时提示同一条。分块按原尺寸画以后再说（4.5）。

照推荐做的 11 条（有异议再说）：
- **`apply_frame` 按编辑器的规则配色**（8 个模板第二行的灰字变 `#6e6e6e`，用户模板按背后明暗重配，7.3）。
- **模板缩略图画整个编辑**（问题 5，5.7），带耗时门槛（M6：87 ms，今天 72 ms，门槛 108 ms），没用上退路。
- **`edit_asset` 走文档后的三处**（问题 6）：留白里的图层一律在照片上的图层之上；非整数 `quarter_turns` 报错；越界裁剪保持要的尺寸（3.13 末尾）。
- **RAW 给三个 Agent 工具**（问题 7）：和编辑器同一个源，结果带 `source`（9.5）。
- **Agent 给 RAW 出的图挂在 RAW 下、EXIF 从 RAW 读**（问题 13）：出的图和 RAW 配对、自己一个版本栈（和编辑器存 RAW 一样）；走 sharp 的，EXIF 从 RAW 读后并进去，XMP 留读像素那个文件的。
- **整个拖出画板的用户节点保存时不画**（问题 8），也不再把保存挡到画布路径；只差这一项时另存为、覆盖走原生，覆盖保留原图的色彩配置和完整的 EXIF 块。只指画板上的节点，附着节点要不要也这样留着问（第 11 节 R2「落地与设计不同处」第 20 条）。
- **`apply_frame` 等资源最多 10 秒**（问题 12）：字体、logo、贴纸、相机图没齐就报错、写明缺哪样、不写文件。
- **带方向标签的 WebP 走原生保存按编辑器看到的方向切**（问题 14）：主进程里的调用方同一条规则；`crop_assets` 的 ratio 模式和 `add_text` 走 sidecar，照旧按标签，记进 RC1。#524 F5 后仅无窗口的 `add_text` 保留该例外。RC1 起没有例外了：`crop_assets` 的比例模式改在主进程切，`add_text` 只剩编辑器一种画法。
- **屏幕机模里照片上的字裁不裁**（问题 9）：R2 照今天不裁，留给 R4 问（6.3）；2026-12-07 定了不裁（E1，本节末尾 R4 一段）。
- **`driver-order` 留着**（问题 10）：注释改成引 U1 的决定，U3 放开换父节点时和面板一起定。U3 定了：留着，照片永远在画板最底。
- **开发页 `frame-lab` 删掉**（问题 11）：官网的 `site/scripts/film/frames.cjs` 改调新画法，C10 提交前跑过一次（三张样片、六个模板，尺寸和以前一样，画面看着一样）。

计划里自己定的（PR 写明）：没有留白的底色照今天不画；`quality` 1 到 100 的整数、缺省 92、编辑器不加界面；scrim 只剩「照片 children 最前的 wash」一种，`canvasScrim` 删了；相机最底、照片上的模板元素在附着之下；`buildFrameLayers` 冻结进 `doc/testing/frozenFrameRender.js`，留 `resolveBuiltin`；用户模板的 `apply_frame` 照旧拒收选项；`outputOf` 不改；`renderPhotoRegion` 留给 R4；拼图不动；`crop_assets` 的几何照旧；组节点在计划里抛错（U3 起画普通的组，只有会裁切的组还抛错）；4.5 的加载时取景检查不加；语料只用合成图。

2026-12-06 定 U2 的计划时（计划在 `.claude/edit-doc-state/plans.local/u2/u2-plan.md`，不提交），产品负责人对四个问题都按推荐：
- **点图层行以后右边跟到哪（问题 1）答 (a)**：当前工具改得了新选中的东西就留下，改不了才换到「属性」；裁剪、拆图永远留下；取消选中从不换。点行、⇧ 或 ⌘ 点行、右键、树里方向键都算；画布上点选、Esc、新建、粘贴、撤销、删行后自动选中的下一行都不算（8.3 的表，8.11）。和 U1 不同：LUT 里点照片以外的行、文字工具里点照片或画板行，以前留在原工具，现在换到属性。
- **导出尺寸（问题 2）答 (a)**：画板一节四个选项块，原尺寸（默认）、长边 2048、长边 4096、自定义长边；不放大，比原尺寸上限大的块灰掉、自定义封到它；写进文档、能撤销、算「已编辑」；不是原尺寸时「覆盖」灰掉、⌘S 走另存为；每张照片从原尺寸开始，套模板、清除不碰它（3.3、8.6、9.7）。先选了长边、后来裁小或换上机模，比上限大了，就按原尺寸存，块照样亮着、旁边显示实际像素。
- **照片的圆角阴影放哪（问题 3）答 (i)**：留在边框面板的「画板」一节，边框工具里点照片行留在边框；图片面板是「裁剪」一行、「LUT」一行和深度一节。LUT 列表和圆角阴影搬进图片面板留到 U6（做了，8.3；LUT 列表是盖在面板上的一页）。
- **深度搬进图片面板以后怎么找到它（问题 4）答 (a)**：文字工具原来「场景深度」一节的位置留一行路标「场景深度 · 状态 ›」，点了选中照片、打开图片面板；画布手势不改，所以属性的图片面板里按住照片拖会回到画板面板，滚轮和空格拖动不会（8.4、8.7）。

照推荐做的（有异议再说），用户看得见的几条：「全部恢复」放回删掉的元素、不放回分离的，分离进实例的 `detached` 不进 `hidden`，蒙层、照片上的 logo 不能分离（3.9）；元素行的「改过」点改回原样不灭（8.2）；属性里选中元素时检查器上面一行模板头；检查器逐字段的「改过」点推到 U6（做了，8.6）、多选的共同透明度推到 U3（做了，8.3）；右边面板不加头部；清除、套模板不碰导出尺寸；转横竖是比例一行末尾的图标按钮，有机模时灰；头部尺寸改成导出像素；我的模板、我的 logo 的悬停按钮换成常驻「更多」，相机 logo 的删除常驻；边框面板的节次序照 8.6，「画布」改叫「画板」；边框工具什么都没选时不回退到最上面的字；「深度位置」挪进图层自己的检查器；模型的「重置」换成「内置 / 自定义文件…」的选择；深度图离开属性才关；属性里套模板留在属性。原来的第 7 条（#548 不等 U2）作废：同一天产品负责人定内衬边框搁置（2026-12-21 重做了，#690，存在照片的样式里，不在边框图层上，11.1）。计划里定了的（PR 写明）：「有新版本」挪到 RC1；选中的隐藏图层有检查器、能改、改完仍隐藏；检查器从文档读，显示换算留到 R4；当前模板有选中态，「清除」只在有模板时出；照片行的小图只给照片；默认工具照旧是裁剪；`openEditorOn` 不改；每条换工具的路都清悬停；跟随之前先把没落下的一步落下；属性和边框之间换工具不丢边框改动；属性里能微移、点选、拖；右卡片高度固定；按钮按下后焦点交给接下来的控件；「更多」「已删掉」菜单用 portal；画板一节末尾有「切片」入口；路标的状态词和深度一节同源；灰着的按钮用 `title` 说原因。

2026-12-06 定 R3 的计划时（计划在 `.claude/edit-doc-state/plans.local/r3/r3-plan.md`，不提交），产品负责人说「按建议写进去」，D5 答「按原尺寸」；12-07 原来要问的三条都答了推荐项（D8 到 D10）。R3 照这十件做了（第 11 节 R3）：
- **D1 撤销**：拆图里撤销还是同一份历史，⌘Z、⇧⌘Z、面板的撤销重做都走它，进拆图前做的图层步骤也能撤；进拆图不设边界；锁只拦新的图层编辑，不拦撤销。
- **D2 选择**：拆图里点图层行、⇧ 或 ⌘ 点行、树里方向键照样改选择，右边面板留在拆图；画布上点图层、拖、Delete、插入、眼睛、锁、改名、拖行、菜单都不响应（8.2、8.9）。原来 R3 条目写的「选择……不响应」改掉了。
- **D3 拖文件**：拆图时从访达拖 logo 或任何文件进来不接，光标显示不能放，拆图不退出，边框工具不打开。
- **D4 区域在画板里**：区域不能再伸出画板（R3 之前能伸出裁剪），有意的行为变化。
- **D5 切片永远按画板的原尺寸切**：2026-09-15 的「不做长边上限」照旧，U2 的导出尺寸只管整张图的另存为；面板里每片的读数就是文件的原尺寸整数。一处例外（12-07 复核时写明，**待产品负责人确认**）：整张解码失败、编辑器只拿到预览大小图的超大照片，文件照旧按原尺寸切，头部和面板的读数是那张小图的整数（同另存为的头部），不是文件的；要做到读数也是文件的，得新加一条读文件像素尺寸的 IPC（6.5、8.9）。
- **D6 界面**：采用缩略图是合成后的画板（字、边框、LUT、拉直，N13），整张画板和每片的尺寸读数与文件同一批整数（头部写整张，面板写每片）。不做「拆图中 · 图层已锁定」胶囊和 ×、格式、质量、倍率控件、把「导出 N 张」挪到标题栏。保留五个比例加自定义、比例在片数前、区域的样子（白框、L 形手柄、暗幕）、界面名「切图」。
- **D7 舞台**：进拆图时整张画板适配舞台，不能缩放、平移，滚轮不动（同 R3 之前）。
- **D8 默认框**（原问题 1 选 (a)）：有边框、留白、模板时默认框照比例取：每片永远是所选的比例，框是画板里最大的居中框，比例对不上时切掉一部分边框（`bar-id` 配 3:4 上下各切约 8%）；不加「整张」比例格；要铺满整张画板用自定义比例「画板宽 / 片数 : 画板高」，取 1 到 100 的整数时差 1 px 左右。8.9 和第 11 项的「默认整张画板」改成「取框的范围是整张画板，同一条规则用在整张画板上，不只是里面的照片」（3.3）。
- **D9 原生切失败**（原问题 2 选 (a)）：原生（sharp）切失败、源文件不在了，和另存为一样退到画布切；画布上的图比原图小时存小，提示实际尺寸。33 的「源文件挪走」那条的意图跟着改，有意的行为变化。
- **D10 重置**（原问题 3 选 (a)）：删「重置为全高」链接；底栏的重置钮留着，补 `title`、`aria-label`「重置区域」/ "Reset region"。

照推荐做的（有异议再说），用户看得见的几条：拖过的区域和它该有的比例（每片比例 × 片数）差了 0.5% 以上就在改画板的那一步回到默认，几步小改累计也算，撤销一次连框一起回来；裁剪平移、等比缩放以后拖过的框留在画板上原来的位置，不跟着照片内容走；换比例、片数时拖过的框以中心取新形状最大的框；拆图里头部写整张画板的原尺寸和每片（导出尺寸不是原尺寸时带「原尺寸」），面板只写每片；「区域 %」相对整张画板；第一次进拆图、撤销改了画板形状、换了源时舞台先放照片占位；RAW 的切片带 RAW 的 EXIF；走画布的切片存小时提示；边上的片往里挪 1 px（宽度不变）；走画布的 WebP 片不超过 24 MP 时只编一次；导出前和另存为一样等 logo、字体（最多 10 秒）；某片不足 1 px 时「导出」灰掉；只改切片时「已编辑」亮、「覆盖」照旧灰；⌘S、⇧⌘S 在拆图里存整张。

2026-12-07 定 R4 的计划时（计划在 `.claude/edit-doc-state/plans.local/r4/r4-plan.md`，不提交），产品负责人对三个问题都按推荐：
- **E1 屏幕机模里照片上的字**：不裁，长的字可以从屏幕伸出来压在机身上（今天的样子，同第 26 项，159 第 5 条守着）；6.3 那一句改了。
- **E2 切图里等清晰图时显示什么**：先显示整张画板的软图（从预览档画，文字、贴纸都在），清晰图好了自动换上；切片缩略图只用清晰图。什么时候要清晰图照 R3 的规则（没裁过的照片不管窗口多大都用预览档）。
- **E3 贴纸描边**：沿用存文件的 24 点盖印（6.7），存出来的文件逐字节不变；预览从此和文件一样，细笔画配很粗的描边时文件里本来就有的细条纹也会在预览里看到。

照推荐做的（有异议再说），用户看得见的几条：边框的取色底色固定按预览档读，清晰档到了不再跳色；窗口视图的清晰局部照旧按裁剪取，只有特别大的照片、量过不变慢才换成后台解码；裁剪、贴纸、AI 工具里照旧不出清晰局部；没边框时拉直的照片照旧用 CSS 显示；透明处照旧露深色底、不铺棋盘格；带透明的 PNG 加 LUT 不到 100% 时半透明处预览和文件一样（N22）；贴纸描边预览和文件一样（大描边不被切、角变圆、选框和贴纸对上，缩放时先略软、松手变清）；抠图面板的描边预览按真实粗细画；画板留白里放库贴纸、改大小，存出来的宽度等于拖到的宽度（**输出变**）；新进库的贴纸「尺寸」记加描边后的大小，旧的不回填；切图画面少一次缩放，略锐；放在主体后面的文字遮挡边挪约 1 到 1.6 像素，预览和文件一起（**输出变**）；边框工具的模板缩略图里主体后面的字画在后面（Mac，太慢就不做）。没有控件挪位置，没有新文案。

做出来和上面不同的（R4 的 C8 记）：窗口视图的清晰局部没有换成后台解码（量下来没有哪张大到在主线程上卡，P0 (c)），拆图第一块的后台解码也没开（Mac 上更慢、更占内存，第 11 节 R4）；缩放时描边先略软、停下 150 ms 变清，不是按倍率变清；切图画面先软后清做了，1 亿像素清晰图到之前那一下卡照旧在；模板缩略图画深度不慢（30 张 532 / 537 ms，门槛约 645），做了。

2026-12-13 定 R5 的计划时（计划在 `.claude/edit-doc-state/plans.local/r5/r5-plan.md`，不提交），产品负责人对三个问题都按推荐：
- **甲1 舞台和文件里的字长成谁的样子**：照编辑时看到的样子（B，页面的样子），存出来的字跟着舞台变：画布设 `geometricPrecision`，基线照页面，不转的字落在整像素上，左右对齐修好。舞台不变；文件里的字变细、下移 0.06 到 0.13 em，所有带字的存图都变，内置边框模板（Outfit）和 Agent 的出图也是（**输出变**，C1）。
- **甲2 拖到画板外的图层**：照旧看得见，文件里没有；不画淡，不裁到画板。
- **甲3 放大以后的字**：任何放大都清楚（a）：过了上限的按视口画一块，平移出边距时先软后清（C6）。

另外两件不问、照计划定的：
- **丙17 库里的贴纸拖到舞台**：R5 不做（R4 的手测已经记成以后的 PR）；库缩略图上只在悬停时出现的星标、删除另开一个 PR，照 U2 的先例换成常驻的「更多」。
- **乙2、乙3**：写回退役推给 U3（画布手势那一半 U3 做了，其余 R6 做了，第 11 节 U3、R6）；手写字的排版形状不在 R5 修，挪到 RC1（3.7）。

做 R5 时又定的：
- **C5b**（2026-12-16，「改产品，按导出格子画」）：有边框时舞台画导出的格子，一比一，和存成 W 宽的文件逐像素一样，画板的框可能和排版的差一两个设备像素（第 11 节 R5 的 C5b）。
- **C5c**（2026-12-16，「打字的时候可以完全不用显示效果，确认了再显示？」，细节照 Figma、Sketch）：打字时那个文字不画阴影、发光和描边，打完字才画；填充几乎透明的留着描边。
- **C6c**（2026-12-18，「提到 2400 万」）：图层画布的预算从 16 MP 提到 24 MP（**默认值变**）。
- **C6d**（2026-12-18，审 C6c 时定的两项）：合成器的预算跟着图层画布涨（16 MP 以上按比例，最多 144 MiB，**默认值变**）；有边框时拖面板上的连续控件，只比下面那张密一点的视口画布先藏起来，松手或停 150 ms 再画。

做出来和上面不同的（R5 的 C7 记）：甲3 的「平移出那 256 px 先拉伸上限密度的整张」做的是替身（整张按 ≤ 4 MP 做），最大倍数时拉伸约 10 倍，停 150 ms 后做一块；视口在它的 DPR 下超过 24 MP 时图层还是降到 DPR 以下（C4 起就有，C6c 前是 16 MP）。甲1 的 W1（Windows 上量页面的排法）只在 CI 的软件合成上量过，开发机连不上，产品负责人定这样就够了。

2026-12-22 定 U3 的计划时（计划在 `.claude/edit-doc-state/plans.local/u3/u3-plan.md`，不提交）没有逐条问产品负责人：照 C5c 时说的办法，细节照 Figma、Sketch，以这台 Mac 上 Sketch 100 的实测为准；其次是画面不变，再次是代码最省。用户看得见的几条（有异议再说）：
- **照片上的图层也能编组**：组留在照片上，里面各有各的深度。3.5 原来说附着的节点不能是组，改了：新加的字默认就在照片上，灰掉等于最常见的 ⌘G 没用，挪到画板会丢掉遮挡、不跟裁剪。
- **⌘G 以后组放在选中的里最低那一个的位置**，选中、收着；一个图层也能编；照片上的和画板上的混着选，组归照片。照片、画板、实例、元素、蒙层不能进组。会裁切的组不做。
- **取消编组尽量画面不变**：组的透明度乘进每个图层，组藏着则里面都藏。Sketch 直接丢掉透明度，没有照它。
- **整个拖到照片上归照片**（12-04 问题 2 的 b）：按下时没有整个在照片上、松手时整个在，才算（这次从照片拖出去过的例外，3.13）。组里的一个怎么拖都不离开组，也不换边；拖到组上不进组。换父节点靠面板拖行和菜单。
- **画布上的选择**：单击选最外面的组，双击往里一级，⌘ 单击直接选最里面那一个，Esc 往外一级。⌘ 单击在画布上原来是切换，面板里照旧是。
- **好几个一起变换**：一个正的框，四个角按比例缩放，大小、描边、阴影、发光和位置一起变。单个图层的手柄照旧只改大小。
- **对齐、分布按边**，组算一个；好几个的透明度不一样时显示「混合」。
- **分离整个边框**：留白里的放进一个用模板名字的组，照片上的附着到照片、在用户自己附着的下面；带相机的不能分离，灰着说原因。

做出来和上面不同的写在第 11 节 U3。
2026-12-23 定 U4 的计划时（计划和对它的审查在 `.claude/edit-doc-state/plans.local/u4/`，不提交）没有问产品负责人：第 13 到 17 项早就定了，下面是落实它们时要选的，和代码证明设计稿那句话不对的地方。用户看得见的几条（有异议再说）：
- **重绘做完就用上**，一步撤销；工具和选择不变，手上有事时等松手。
- **换图不改裁剪的比例**：1:1 的还是 1:1，框留在画面里同一个地方；没裁过的照片看到整张重绘。
- **「版本」里第一行永远是原图**，按一下就用；回到原图是没裁没字的原图加上现在的东西，不是撤销。
- **照片画在别的版本上时不能覆盖原图**：⌘S 走另存为。从原图再次编辑的输出照样能覆盖。
- **「存为新版本」不弹对话框**，存在照片旁边；放在「版本」标题旁边和图层面板照片行的菜单，不给快捷键。伸到留白里的图层留着不压，藏着的不带。
- **「放到照片上」不带描边、不进贴纸库**，正好盖在主体上；照片有 LUT 时照当时的样子。
- **边框里的相机信息永远是原图的**，换成重绘也是。
- **移除重绘、新版本时**，确认框会说有几个编辑在用它们。

做出来和上面不同的写在第 11 节 U4。

2026-12-24 定 U6 的计划时（计划在 `.claude/edit-doc-state/plans.local/u6/`，不提交）没有问产品负责人：第 28 项早就定了，下面是落实它时要选的，细节照 Figma、Sketch。用户看得见的几条（有异议再说）：
- **右边只有两种「模式」要进要出**：裁剪、切图。别的都是选中什么显示什么；LUT、抠出主体、AI 重绘、边框、贴纸各是盖在面板上的一页，标题左边是返回。
- **选中的一变，页就关**，再选中照片看到的是照片的面板，不会自己又打开 LUT 列表。
- **点一下照片是选中它**，按住拖只移动画面、不动选择。图层面板收起时，这是进照片面板的路。
- **Esc 一次退一级**：页、进去的模式、选中的、编辑器。
- **加的文字直接打**，按 Esc 字留着；双击进去改的，Esc 照旧是不改。
- **「图片」放在画板上**，不附着在照片上；不超过画板一半，不放大；存进图库自己的一份。
- **LUT 开着时，照片的面板上就能拉强度、去掉**，不用进列表。
- **照片的圆角、阴影、内边框归照片的面板**，照片外面什么都没有时灰着说原因。
- **边框列表里我的模板在前**。
- **检查器里打字号，从钉的边长**；改过的每一项旁边一个点，点了只还这一项。
- **没有照画布做的**：LUT 的启用开关、贴纸自己的 LUT（0.6.0 做了）、位置字段；从插入栏往留白里加文字；按 T 加文字。

做出来和上面不同的写在第 11 节 U6。

2026-12-26 到 12-28，产品负责人在 dev 里一边试一边把布局重排了一次（0.6.0，第 11 节「布局重排」）。上面第 28 项和 12-24 那几条里说位置的，以这里和第 8 节为准：
- **加东西在下面，对照片做事在右边**：插入栏在画布底边中间（文字、贴纸、图片、形状），工具条在窗口右边（裁剪、边框、LUT、抠图、重绘、切图）。
- **什么都没选就没有面板**，也没有返回：按亮着的按钮或「完成」就是关。
- **画板是图层面板最上面的一行，有自己的面板**；边框的面板是照片外面的一切；照片自己的面板只有圆角、阴影、内边框。
- **裁剪和 LUT 也能对加上去的图做**；抠图、重绘、切图只对照片。
- **比例只有一种控件**，每个都直接看得见，没有转横竖的按钮。
- **头部管整份编辑**：版本、撤销和重做、导出尺寸。
- **logo 任意颜色**；点一个相机标就换掉原来那个，不多放一个。
- **抠出来的主体默认没有描边**，选中的框贴着看得见的边。
- **AI 手写字从文字的面板进**；景深在要放到后面去的那个图层的面板里做；AI 重绘的版本是一排小图。
