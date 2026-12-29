# 编辑器性能测量

在构建好的 App（`apps/desktop/dist`）里测编辑器：打开、拖动、滑块、保存、切工具。结果和结论在 [docs/review/2026-11-28-编辑器性能评估.md](../../docs/review/2026-11-28-编辑器性能评估.md)。

走 e2e 的启动方式：临时 userData、种子图库的副本、自己的 MCP 端口，照片先用 MCP `import_directory` 导进这个临时图库再打开，走的是用户从画廊打开照片的那条路。不碰真实图库。改了渲染层要先 `cd apps/desktop && npm run build`。

## 照片，打开和保存

```bash
node scripts/bench-editor/make-photos.js
```

用内置样片生成 2400 万、4500 万像素 JPEG（加了噪点，6 MB、11 MB，解码成本接近相机直出；带相机和镜头的 EXIF，边框模板的字才有内容）和 1200 万像素 HEIC，放在 `$TMPDIR/afterframe-bench-editor-photos`（`BENCH_EDITOR_PHOTOS` 可改）。`BIG=1` 另外生成 1 亿像素的 `p100.jpg`（12288 × 8192，同样加噪点，在这一个进程里做），量完删掉。

```bash
REPS=3 node scripts/bench-editor/open-save.js
STEMS=p24,p45,p12,p100 REPS=5 node scripts/bench-editor/open-save.js
```

每张照片打开 `REPS` 次：多久能显示、多久能编辑（`edit`）、舞台上照片的画第一次画好（`basePainted`，测试后门 `getPlanCanvas().draws` 比打开前多了的那一刻），打开后 3 秒内的帧间隔和长任务，再保存一次（不带编辑，走原生路径）。`STEMS` 是要开的照片，缺省 `p24,p45,p12`。编辑器总在裁剪里打开；`PLACE=frame` 一打开就换到边框（名字见下面的「右侧卡片的位置」），照片的画在那里第一次画好。`basePainted` 数的是能编辑之后（或同一帧里）的那一下：编辑器挂上时舞台会先画一次，那时这张照片的画还没到。同一次启动里，一张照片只有第一次打开是冷的（要解码），之后再开是热的；要冷的数就多启动几次（`REPS=2`：第一次冷、第二次热）。

`BENCH_EDITOR_APP=<另一个检出>/apps/desktop`：所有脚本都改成量那个检出构建好的 App（它的 `dist/`、`node_modules`、e2e 的启动方式），脚本仍是这里的。比「之前」和「之后」就是同一套脚本量两个检出。

## 右侧卡片的位置

编辑器的右侧卡片有三种构建：一种是右边一排工具（`getState().tool`），一种是「模式 + 页」加选中什么就显示什么的属性（`getState().mode`），一种在它旁边多一条照片的工具栏（`data-photo-rail`），边框和照片各有自己的面板。同一个地方在两边的 `setTool` 名字不一样（抠图：`sticker` 和 `cutout`），所以脚本不直接写名字，都用 `places.js` 那一张表里的位置：`crop`、`split`、`lut`、`cutout`、`repaint`、`frames`、`templates`（第一次看到模板的地方）、`stickers`、`layers`（改图层的地方：文字工具，或选中图层的属性）、`handwriting`、`frame`（画板的边框控件）、`photoStyle`（照片的圆角那几项）、`image`、`artboard`（选中照片、选中画板的属性）。是哪种构建由页面自己认。下面写的「裁剪工具」「文字工具」「边框工具」「LUT 工具」「拆图工具」，在新的构建里就是 `crop`、`layers`、`frame`、`lut`、`split` 这几个位置。

`goTo(window, 名字)` 换过去，等到卡片上真的是那块面板（`data-editor-panel`），10 秒不到就报错，写明当时显示的是哪块；页面里计时的用 `window.__place` 的 `go`、`until`。名字在新构建里没有了、或者去了别处，是报错，不会算成「很慢的一次切换」。哪边的名字改了，只改这张表。

## 机器忙闲和时钟

macOS 按机器忙不忙调 CPU 的时钟：App 干的活越轻，时钟越低，同样的活毫秒数反而多。两个构建要比毫秒数，两边都这样跑：

- `BUSY=1`：脚本自己占住一个核（一个空转的子进程，脚本结束就停，脚本被杀它也自己停）。
- `CLOCK=cpu`：`cost()` 的毫秒数（`taskMs`、`scriptMs`、`perEventMs` 等）改成主线程自己占 CPU 的时间，被别的进程抢走的不算（CDP `Performance.enable` 的 `threadTicks`）。

计数（请求、画了几次、缩略图几张）不受这些影响。同一个构建启动三次，日志放一起看差多少：

```bash
node scripts/bench-editor/spread.js run-1.log run-2.log run-3.log --only=strength --keys=perEventMs,inputP50
```

每一段打每次启动的数（一次启动里跑了多遍的取它的中位）、几次的中位、最大和最小差多少；按名字计的（请求、加载的文件）一样就写一行 `the same`，不一样就各写一行。

## 右侧卡片

```bash
BUSY=1 CLOCK=cpu node scripts/bench-editor/right-card.js
ONLY=lut-1200 REPS=3 node scripts/bench-editor/right-card.js
```

每个场景单独启动一次，一分钟左右，用 `p24`（`STEM` 可改）。每一步第一次做（`first`：加载代码、读文件、起 worker 都在里面）和之后的 `REPS` 次（缺省 5，另打中位 `again median`）分开打。每一步除了主线程的毫秒数（`taskMs` 等，同 `deep.js`）、长任务，还报 `tally.js` 数的：

- `asked`：页面向主进程发的请求，按通道；`askedAll` 是总数。开发构建定时问的 `app:dev-staleness` 不算。
- `chunks`：这一步才加载的 js、css（去掉文件名里的 hash）。
- `lutThumbs`、`lutGrades`：交给 worker 做的 LUT 缩略图，和调色的预览图。
- `lutCellRenders`：LUT 列表的格子渲染了几次（React 每提交一次就写一次元素的 props，数的是这个）。
- `frameThumbs`（边框模板的缩略图做了几套）、`layerThumbs`（图层行的缩略图）、`draws`（舞台底图画了几次）。

场景：

- `crop-done-save`：打开照片（到能编辑、到画好），拖裁剪框的角，点「完成」（`done`；`done ten times` 是再来十次，报一次的中位 `doneMs`、`doneTaskMs`：单次只有几毫秒，比不出来），另存。每步连它之后的一段时间一起计数。
- `places`：表里的位置各去一次，看每处第一次去要了什么、加载了什么。
- `artboard-photo`：第一次看画板的面板（到每个模板都有缩略图），再在照片和画板之间来回选十次。
- `lut-40`、`lut-1200`、`lut-1200-layers`（另加 `blur-card` 和 10 个图层）：先看一眼画板，再打开 LUT（`cellsMs` 到格子都在，`picturesMs` 到看得见的缩略图都到），选一个，强度滑块来回拖，方向键按 15 下，离开。`inputP50`、`inputP95` 是一次输入从到达页面到它的处理和渲染做完，不含之后的样式计算、排版和画；`perEventMs` 是整段主线程时间除以事件数，都含。有几步落在同一个强度上，不算一次输入，所以 `inputs` 比 120 少几次。
- `lut-left`：1200 个 LUT 翻十二屏，离开，转 90°（换一张画，缩略图全要重做）再来一遍，离开后留着几张缩略图（`keptLeft`，构建没有 `getLutThumbCount` 时是 null）、JS 堆（先 gc），再打开一次要重做几张。

LUT 是 `luts.js` 现做的，写在这次启动的临时 userData 里，关掉 App 就一起删了。

## 裁剪、窗口视图、换工具、拆图

```bash
node scripts/bench-editor/interaction.js p45
```

裁剪工具里拖角、平移、滚轮、角度尺、缩放滑块、转 90°（四次转加一次水平镜像）、撤销重做（先镜像一次，撤销重做的就是它），每一项的帧间隔（p50、p95、最长）和长任务。按 120 Hz 的节奏发鼠标事件。`ONLY=wheel-zoom,angle-ruler` 只跑几项；`EXTRA=scripts/bench-editor/extra-layers-frame.js SKIPBASE=1` 改测文字图层、边框模板和保存。

接着是窗口视图（文字工具）和换工具、拆图：

- `window-pan`、`window-wheel`：横向滚轮平移、竖向滚轮缩放，没边框一遍，`-framed` 是 `blur-card` 一遍。
- `window-resize`：带边框（`blur-card`），`BrowserWindow` 分 30 步缩小 300 × 180、停半秒，再分 30 步放回、停半秒，一步一帧；另打一行两个方向各自改的过程中和停下后的 `draws`（放回原来的大小，停下后不用重画）。
- `window-roi`：裁剪工具里裁到中间 30%，从切到文字工具到 `getState().planTier === "roi"`（清晰档到位）的毫秒数、这段的最长任务和长动画帧（`loaf`）、渲染进程和 GPU 进程每 50 ms 取一次的内存峰值。每次先重新打开照片：做好的清晰档在照片开着时留着，同一个裁剪再来一次就是现成的。`ROI_ANGLE=7` 再拉直 7°（段名 `window-roi-angle7`）。
- `tool-switch 甲-乙`：裁剪 ↔ 文字、裁剪 ↔ 边框，从换工具到新工具里 `getPlanCanvas().settled` 的第一帧，中间没画好的帧数。
- `split-region-drag`：拆图工具里来回拖拆图框，前后的 `data-split-picture-gen`（拖的时候舞台图不重画，它就不变）。
- `split-enter`：每次重新打开照片，从换到拆图到 `data-split-picture="ready"`（`readyMs`），和「第一张图」（`firstMs`：`data-split-soft-gen` 或 `data-split-picture-gen` 比进拆图前变了，按差算，不按大于 0；`firstWasSoft` 先到的是软图），软图上台的时间（`softAtMs`）和那一次画的时间（`softMs`，有软图时才有）、清晰图从哪来（`from`：`preview`、`roi`、`block`、`whole`、`stored`）；最长任务、内存峰值。`SPLIT_CROP=0.3` 先裁到中间 30%；`SPLIT_AFTER_TEXT=1` 先在文字工具里等到清晰档再进拆图，另报拆图舞台图截屏的拉普拉斯 RMS（`laplacianRms`）。

- `split-lut`（#615）：拆图带 LUT（每个通道平方的 33³ LUT，强度 100%，写进临时 userData 的库）。四种：裁到中间 85%（`preview`，从预览画；拉直的整张裁不了满幅）、裁到中间 30%（`crop0.3`，在 LUT 工具里先等 ROI 栅格）和裁到中间 25%、从裁剪工具进（`whole`，裁剪工具不做 ROI，所以画整张解码的图，先出软图），以及从预览画的最大的不拉直裁剪：以稍偏的中点裁到 99.37%（`largest`，不受 `SPLIT_LUT_ANGLE` 影响，边落在预览像素的小数处，调色的是它外面一圈整像素）。每种先重新打开照片、在 LUT 工具里选好 LUT，再从那个工具进拆图（`first`）；然后在拆图里把裁剪缩小 2%、等画好，再撤销（`undo`）。每一下报：到新一代的 `data-split-picture="ready"` 的毫秒数（`ms`）、到新一代软图的毫秒数（`softMs`，有软图时）、这段里渲染进程主线程的时间（CDP 的 `TaskDuration` 差，`taskMs`）、交给 LUT worker 调的行带数（`bands`，按保存的调色器一次 4 带）和兆像素（`mpx`）、主线程读回（`readbacks`）、从哪张画的（`from`）、这段里渲染进程和 GPU 进程内存的最高值（`peakTabMB`、`peakGpuMB`，`getAppMetrics` 的工作集，每 25 ms 读一次，读不到更短的峰）。`SPLIT_LUT_ANGLE=7` 再拉直 7°；`SPLIT_LUT_VARIANTS=whole`（逗号分开）只跑这几种。`ONLY=split-lut` 只跑它，跳过窗口视图那一串的准备。R3 起有拆图舞台图的渲染层都能跑（main、R4 的「之前」），拿不到的数是 null。

`REPS=5` 每段跑五次，最后打一行 `median`（各数的中位）。`WINDOW=2560x1440` 先把窗口调到那么大；macOS 的窗口不比屏幕的工作区高，调不到时改用 CDP 把页面的视口设成那么大（`Emulation.setDeviceMetricsOverride`，像素密度照屏幕的），开头打一行实际的 `innerWidth`、`innerHeight`、`devicePixelRatio`，用了视口的带 `emulated`。每段都报 `draws`（这段里舞台上照片的画画了几次，`getPlanCanvas().draws` 的差）和 `readbacks`（主线程 GPU 读回的次数差，见下）。`draws` 只数底图（`PlanCanvas`），不数图层：R5 起图层画布另记，`deep.js`、`layers.js` 报成 `rasters`（做了几张图）、`layerDraws`（摆了几次节点，`getLayerCanvas().draws`）、`occlusionBuilds`（做了几张主体后面挡过的图），都是这一段的差。拖动、按整像素平移时 `layerDraws` 涨、`rasters` 不涨是对的：图的键不带位置（`docs/edit-document.md` 5.1）；过了上限的节点平移出边距以后会做新的块（`pieceRasters`，见下）。

## 每次输入的代价、保存、内存

```bash
SECTIONS=cost,save,angle,heic,reentry,close node scripts/bench-editor/deep.js
```

- `cost`：每个输入事件花多少主线程时间（CDP 的 Performance 计数），CPU 不限速和限速 4 倍各一遍；`STEM`（缺省 `p45`），`REPS` 次加中位。
- `save`：原生路径和 canvas 路径保存的主线程长任务、渲染进程和 GPU 进程的内存峰值；`FORMAT=webp`（或 `png`）存成那种格式，缺省 `jpg`。
- `angle`：拉正照片后，原生保存和 canvas 保存的结果是否一致；两张图另存在 `$TMPDIR` 下备查。
- `heic`：第一次打开 HEIC 时主进程卡多久；HEIC 和 JPEG 的拆图导出。
- `reentry`：反复进出边框和 LUT 工具；LUT 库默认 400 个（`NLUT=1200` 可改）；LUT 强度滑块和方向键切换。
- `close`：关掉编辑器后渲染进程的内存（噪声大，只作参考）。
- `drags`（不在缺省里）：`STEM`（缺省 `p45`）上的指针拖动，每段 `REPS` 次加中位：`pad-drag`（拖留白的数字框，四边连着）、`pad-scrub-blur-card`（`setPad` 每帧改一次，和 `extra-layers-frame.js` 的同名段一样，作已有的基线一起报）、`radius-drag`、`bg-blur-drag`（`blur-card`）、`mockup-exposure-drag`（`camera-screen-plain`）、`lut-strength-drag`（没边框、`-blur-card`、`-palette-card`，先往 userData 写 400 个 LUT；每种拖完停下后报一次内存 `mem-at-rest…-lut`）、`text-drag`（画板上 `bar-id` 模板的字；照片上的字是 `cost` 的 `textDrag`。抓的是命中框 `[data-editor-layer-wrapper=<id>] > div` 的中间：模板字的包装元素和画板一样大，它的中间在照片上，在那里拖是平移；开头打一行命中框和 DOM 里那串字的框，R5 起 DOM 的字是透明的、只定框的大小，字由图层画布画。计时的几次之后不计时地往右拖 40 px，打出那个字拖之前和之后的 `x`、`y`（只打出来，什么都不判），再撤销）、`sticker-outline-*`（三张 600 × 600、描边 64 的贴纸：拖、拖角改大小、滚轮每次从适配放大到 5 倍和 20 倍，每事件 ms 按真滚了几下算，放大停下后报内存 `sticker-outline-mem-…`，再缩回适配）。每段报每事件的主线程毫秒（`perEventMs`）、帧、`draws`、`readbacks`，以及这段里图层画布做的图（`rasters`）、摆的次数（`layerDraws`）、做的挡过的图（`occlusionBuilds`）（`getLayerCanvas()` 的差，R5 的 C4 之前是 null）；内存是渲染进程和 GPU 进程的 `workingSetSize`，`sticker-outline-mem-…` 另报图层画布的图占的字节（`bytes`）和它的 backing（`backingBytes`，宽 × 高 × 4）。
- `thumbs`（不在缺省里）：p24，`loadTestDepth` 加一个在近处后面的照片文字（`occlusion` 0.5，深度遮挡每张缩略图都要画），从照片的面板进画板的面板（以前是边框工具）到这一套缩略图做完并显示的毫秒数（`getFrameThumbsMade()` 多一（它数的是套数，不是张数），面板里每个模板都有了 `<img>`，照 125 的数法），平均每张、每张出现的时刻、最长任务和 LoAF。第二次起缩略图是已经做好的：一次启动只跑一次（`REPS=1`），要几次就启动几次。

`reentry` 的进工具和强度拖动也报 `readbacks`。

## 图层

```bash
node scripts/bench-editor/layers.js
ONLY=type-stage,layers-drag-10 REPS=5 node scripts/bench-editor/layers.js
```

舞台上的图层（R5 把文字和贴纸画到图层画布上，`docs/edit-document.md`）：文字工具里，`STEM`（缺省 `p45`）放在 `FRAME`（缺省 `blur-card`）上，加深度图（右半边近），图层按 R5 计划第 5 节摆：五个里三个字、两个贴纸，一半的字带阴影、三分之一描边、五分之一发光，贴纸描边 16、一半带阴影，有两个在主体后面（`occlusion` 0.5）。每段 `REPS` 次（缺省 5）加中位，报每事件的主线程毫秒、帧、`draws`、`readbacks`，以及图层画布的 `rasters`、`layerDraws`、`occlusionBuilds`、`groupComposes`（半透明的组合成了几次）、`bytes`（`getLayerCanvas()` 的计数；构建里还没有的那个是 null）。`ONLY` 按段名挑，写段名的前一截（`text-resize`）就是它的几种（`text-resize fit`、`text-resize 100%`）。

- `type-stage`：照片上一个 160 px 的字（没边框、没深度），在舞台上双击、光标放到末尾，打 60 个键（有空格和退格），每个键从 keydown 到它上屏后的第一帧；再按 Esc（不记一步，不计时）。`type-panel`：选中它，在右栏「内容」的文字框里打。键和键之间停 30 ms 加 0 到 16 ms 的抖动（固定种子，每次一样）：等间隔打时 p50 主要是键落在帧里的哪个位置，换一次启动能差两三毫秒，比门槛的 1 ms 大。
  - 「上屏后的第一帧」：R5 的 C4 之前是编辑框 `input`（`type-panel` 是舞台上那个字的 DOM 变了）以后的第一个 rAF；有图层画布以后是它的 `draws` 变了以后的第一个 rAF。两边是同一个量法：在这一键自己的任务里画的（计划 4.3 打字的草稿、面板改字的提交），由挂在 `window` 上的 `input` 监听看到（冒泡到 `window` 时 App 自己的处理和它们的微任务都已跑完），照 C0 记下一个 rAF；在下一个 rAF 里画的记那个 rAF；更晚画的记看到 `draws` 变了的那个 rAF 自己的时间（不是再下一个）。改这段时拿一个假的 `draws`（在 `input` 里同步加一）核一遍两边读数一样。
  - 报 `keyP50`、`keyP95`、`keyMax`、`firstFrame`（在 keydown 后第一帧就上屏的键的比例：延迟不超过一个帧间隔 `frameMs` 加 0.5 ms，`frameMs` 是打字时 rAF 间隔的中位）和每键主线程 ms（`perEventMs`）。「同一帧」看 `firstFrame` 和 `keyMax`，p50、p95 同日 A B B A、`REPS=10` 再比。
- `layers-drag-10`、`-30`：10 个、30 个图层，拖其中一个字来回走；`-10-plain`：没边框、没深度。
- `layers-nudge`：10 个图层，选中其中一个字，方向键按住往右重复 60 下（每 30 ms 一下），再往左 60 下。
- `layers-pan`、`layers-zoom-1.5x`、`layers-zoom-5x`、`layers-zoom-20x`：10 个图层，横向滚轮平移，竖向滚轮从适配放大到 1.5 倍、5 倍、20 倍（1.5 倍在边框里还在导出格子上，R5 的 C5b；只报数，不是门槛的段），另报停下后 500 ms 里的最长任务和到画好的毫秒数；`layers-zoom-50`：50 个图层放大到 5 倍。停下后的三样（`afterStop`）：`afterLongestTask` 是 Long Tasks API 报的最长任务，它不报 50 ms 以下的（门槛就是 50 ms）；`afterTaskMs` 是同一段时间里页面主线程 trace 的最长任务，多短都量（C5b 停下 150 ms 后在一个任务里做新计划、画底图、摆图层）；`settledMs` 从最后一下滚轮算到画好（R5 C5b 的复核之前是 500 ms 量完以后才开始数，读出来总是一帧上下）；`tracedFromMs` 是 trace 开始时离最后一下滚轮多久，`settledMs` 比它小就是画好在 trace 之前、不在 `afterTaskMs` 里。要滚几下先不计时地找一次（每下读一次倍数，滚到目标或连续 6 下不再变大为止，去掉顶住上限后那 6 下），计时的每次只滚这么多下、中间什么都不读（`getState` 的代价随图层数涨，不能算进每事件 ms），停下后报实际到的倍数（`zoom`）：上限是照片适配时的 20 倍（`editorView.maxScaleFor`），有边框留白时对画板不到 20 倍（`blur-card` 上 16.33）。
- `window-wheel`、`window-wheel-framed`：没有图层，没边框和 `FRAME` 上，照 `interaction.js` 的同名段滚（输出中间，进 20 下、出 20 下，每下 30、隔 8 ms），这里另报每事件 ms、停下后的最长任务和到画好的毫秒数（G5 对它们也要这三样，`interaction.js` 只给帧）。
- `layers-100`：`p24` 上 20 个图层，滚轮放大到 100%（照片一个像素对一个设备像素），滚几下照上一条先找。
- `text-resize`、`text-rotate`：`bar-id` 模板的一个字和照片上一个 200 px 带阴影、发光、描边的字，在适配和 100% 各拖角改大小、拖转（每次后撤回到这一段之前的历史）。100% 时字比舞台大，滚轮又是按裁剪的中间放大、不按指针：每次从适配放大，再用侧向为主的滚轮把要拖的手柄平移到舞台中间（Space 拖会抓到字）；拖的手柄取指针下真是它的那一个（先试右下角）：适配时 bar-id 型号的右下角在舞台自己的控件下面，拖那里什么也没抓到（C0 第一次量的 `text-resize`、`text-rotate` 的 bar-id 适配那两段就是这样的拖动，作废）；没有能抓到的就报错停下。`sticker-rotate`：三张 600 × 600、描边 64 的贴纸，转中间那张。`text-resize` 每种另拖一次（不计时，`text-resize … sizes` 那一行）报这个字出现过几种字号（`fontSizes`，命中框里各处的行内 `font-size` 变一次记一次；`newFontSizes` 不算开始时那种；记字号的观察者自己要占主线程，所以不放在计时的那几次里）：有图层画布以后改大小每个没画过的字号画一次，`rasters` 应等于 `newFontSizes`（G15）。
- `type-stage-fx`：在那个带效果的字上打字。
- `tool-switch crop-text`、`crop-frame`：10 个图层时裁剪 ↔ 文字、裁剪 ↔ 边框，到舞台画好。
- `layers-open`：`loadDocument` 一份 10 个图层的文档，到舞台画好（编辑不落盘，重开照片没有图层，所以用后门交文档）。
- `layers-mem`：30 个图层拖过一个之后渲染进程和 GPU 进程的内存；放大到 20 倍后的那一行由 `layers-zoom-20x` 打（`ONLY=layers-mem` 也跑它）。
- 过了上限的计数（R5 的 C6，计划 `c6-plan.md` 第 5 节；没有这些的构建是 null）：每段另报 `pieceRasters`、`standInRasters`（做的块和替身，也算在 `rasters` 里）和 `windowDraws`（有边框、画板过了画布上限时视口那张画布画了几次，`getPlanCanvas()` 的；它下面的底图照旧是 `draws`），和上面几个一样是这一段的差；下面几样是这一段结束时的样子，不是差：`drawnBelowFull`（画出来的节点里密度低于舞台的 W 的 0.75 倍的个数，W 是输出在图层画布上的宽，`getLayerCanvas()` 的 `view.width × density`：C6 起过了上限的节点停下后按 W 画，之前按放得下的密度拉伸）、`pieces`、`standIns`（留着的块和替身）、`margin`（画出来的块四周最小的边距，设备像素）、`overBudgetEnd`（最后一次合成超没超缓存的上限，1 或 0）。`bytes`、`overBudget`、`belowFull`、`backingBytes` 照旧是差。
- `layers-pan-20x`、`framed-pan-10x`、`layers-drag-20x`（C6）：`FRAME` 上加深度图，三个过了上限的节点：一张宽贴纸在主体后面（深度的边横过它）、一个硬阴影的字（Riso 的，每块单独压）、一个 `fx` 那样带阴影、发光、描边的字（发光和阴影从替身来），都是长长的一行，按放大以后舞台的设备像素定大小：每个都比舞台的宽、两倍手势的行程和两边 256 px 的边距加起来还宽，至少 1.25 × 4096，从手势的第一下到最后一下看得见的都是这三个（读的是同一批节点重新裁，不是第一次看到）；上下错开，三个加上替身在缓存的上限以内（三个占满视口时离中间最远的降一半密度，计划 2.9）。大小和位置先在同一个倍数下按 bench 的字号试一次，量每个画出来多宽、照片高度上隔 1% 的两个字在屏幕上隔多远，然后关掉编辑器再打开（图层画布放掉试的那次做的图），放大到同一个倍数再摆好。开头打一行 `laid out`：倍数、W、每个节点的设备像素框、`fits`（false 是过了上限）、`cut`、`covered`、密度、`bytes`、`overBudget`。
  - `layers-pan-20x`：放大到 20 倍（`blur-card` 上到 16 倍左右），横向滚轮 60 下（`layers-pan` 的每下 12 css px、隔 8 ms），下一次反过来；每次都过了块的边距，停 150 ms 后每个节点做一块新的。`framed-pan-10x`：同一个手势在 10 倍（184 第 13b 条读边框视口那张画布的倍数）。两段的画板在 `blur-card` 上都过了画布上限，都有视口那张画布。
  - `layers-drag-20x`：20 倍下拖那个带效果的字，`layers-drag-10` 的来回（140、70 css px），抓在舞台露出来的那一段字的中间；`grabbed` 是拖完那个字选中了（按下去抓到了它）。
  - 每次另报手势刚结束时的计数：`duringRasters`、`duringLayerDraws`、`duringOcclusionBuilds`、`duringPieceRasters`、`duringStandInRasters`、`duringWindowDraws`，`duringAtMs` 是这时离最后一个滚轮或指针事件多少 ms（一块要视图停 150 ms 才做，小于 150 就说明停下以后做的不在里面；底图的 `draws` 本来就只数手势里的）；开头和结尾看得见的是不是同一批节点（`sameSeen`、`seen`）；视口那张画布在不在（`window`）、这一次最后画它的主线程毫秒数（`windowMs`，这一次画过才有）。平移的两段照别的滚轮段报停下后的三样（`afterStop`），拖动的报 `settledMs`（从最后一个指针事件到画好）。
  - 这三段在别的段之后跑：从这里起每个滚轮和指针事件多一个记时间的监听（`noteInput`）。
- 几个图层一起动、图层组：每段在同一次启动里把两三种做法轮着跑，量的是它们之间的差。`one` 只动一个图层，`all` 把同样那些全选了一起动，`group` 是它们在一个组里、动这个组，`child` 是动半透明的组里的一个。门槛按安静的机器、`REPS=10`、A B B A 判，计数的上限每一次都得守住：

  | 段 | 做什么 | 时间的上限 | 计数的上限 |
  | --- | --- | --- | --- |
  | `layers-multi-drag-10`、`-30` | 拖 10 个、30 个 | 每事件、帧 p95 ≤ `one` + 1 ms | `duringRasters`、`draws` 0 |
  | `layers-multi-drag-margin` | 照片下沿的一排 10 个，拖进留白再拖回照片；`inside` 是往反方向拖同样远，一直在照片上 | 每事件 ≤ `inside` + 0.5 ms | `duringRasters`、`draws` 0 |
  | `layers-multi-rotate-10` | 拖外接框的转动手柄；`one` 用那个图层自己的 | 每事件 ≤ `one` + 1 ms | `duringRasters`、`draws` 0 |
  | `layers-multi-scale-10` | 拖外接框的右下角，每次停在没到过的大小；停下后看 1 秒 | `settledMs` ≤ 1000，`afterLongestTask` ≤ 50 | `duringRasters`、`draws` 0（都先拉伸，停下后再做） |
  | `group-drag-10` | 拖 100% 的组 | 只报数 | `duringRasters`、`groupComposes` 0 |
  | `group-opacity-drag` | 拖 50% 的组 | 只报数 | `duringRasters`、`duringGroupComposes` 0；连停下后 `groupComposes` ≤ 1 |
  | `group-opacity-slider` | 从 50% 起拖右栏的不透明度滑块；`one` 拖一张贴纸的 | 只报数 | 同上 |
  | `group-opacity-child` | 拖 50% 的组里的一个 | 每事件 ≤ `one` + 2 ms | `duringRasters` 0，`groupComposesACompose` ≤ 1 |
  | `layers-multi-drag-behind-3`、`group-opacity-drag-behind-3` | 三个大的，都在主体后面、横过深度的边：一起拖，和在 50% 的组里拖 | 每事件 ≤ 3 × `one` + 2 ms | `duringRasters` 0，`occlusionBuildsACompose` ≤ 3，`groupComposesACompose` ≤ 1 |
  | `layers-open-groups` | 打开 30 个图层：不分组（`none`），和分成三个 50% 的组（`groups`） | `openMs` ≤ `none` + 16 ms | `canvasGcMB` ≤ `none` + 每个组一张画布（宽 × 高 × 4，多出来的画布的尺寸每次打一行） |

  - 每次从重新 `loadDocument` 的同一份文档开始，按住，60 步出去、60 步往回，停在半路：回到原处的话停下后没有要重做的，量不出那一下。
  - 先不计时地做一遍，查它做的就是它说的，打一行 `does`：走到最远时那些图层在照片上还是在留白里，松手后变了的节点正好是该变的那几个。计时的每次也查后一条，不对就报错停下。
  - 每种打中位（`median`）和各个计数最多的一次（`most`），再打比前面每种多多少（`over one`，每项依次是差、那一种的、这一种的）。`…ACompose` 是平均每合成一次做几张。`perEventMs` 除以 120 步，`perComposeMs`（中位和差里才有）除以真画了的次数（`composes`）：吸附住没动的那几步什么都不画，吸得多的一种 `perEventMs` 会显得便宜。
  - 一次只能动一个图层的构建只跑 `one`（`layers-open-groups` 只跑 `none`），其余的打一行 `skipped`。

## 存 recipe

```bash
STEM=p24 REPS=6 SECTIONS=save,open,library node scripts/bench-editor/recipes.js
```

存 recipe（`docs/edit-document.md` 第 9 节）多花的时间。`save` 是三种编辑（`EDITS=cut,framed,pictures`：只裁剪、边框加文字、库贴纸加手写字）的另存为、覆盖原图，和从原图再次编辑以后覆盖存出来的文件（带 recipe 和不带各一半，两次两次地换），每次另报收素材（`prepare`）、写文件（`write`）、写完到登记之间等 recipe（`gap`）、登记（`register`）和其中 sidecar 自己的毫秒数（`sidecar`）；`open` 是选中一张按 E，详情已经在、还不在，和从原图打开存出来的文件；`library` 是把图库重新打开到准备好、到第一页。每种先跑一次不算，再跑 `REPS` 次加中位；要和之前比，`BENCH_EDITOR_APP=<另一个检出>/apps/desktop` 用同一个脚本量那边构建好的 App（没有 recipe 的版本也行），按 A B B A 轮着启动。

## 怎么量，噪声

`pause`、`wiggle`、`cost`、`openRow`、`closeEd`、`memory` 在 `lib.js` 里，`deep.js`、`layers.js` 和 `right-card.js` 共用；图层那一套（`layerSet`、`staged`）在 `layer-set.js` 里。读写图层都走 `backdoor.js`（`leavesOf`、`middleIn`、`geometryOf`、`putLayers`）：脚本里的图层一律写成文档的节点（`docs/edit-document.md` 第 3 节），测试后门没有 `putLayers` 的旧构建，由它换成以前的写法，别处不出现旧字段名。

帧间隔用 `requestAnimationFrame` 采样，长任务用 `longtask` 和 `long-animation-frame`。每次输入的主线程时间是整段操作的 `TaskDuration` 除以事件数，不是单帧数字，只有 `deep.js`、`layers.js` 量得出（`interaction.js`、`extra-layers-frame.js` 只给帧间隔和长任务）。CPU 限速只模拟慢的 CPU，GPU 不变。

同一段操作里还报执行了多少指令（`lib.js` 的 `cost`，单位百万条）：`instrM` 是渲染进程的（所有线程，不只主线程），`perEventMInstr` 是它除以事件数，`gpuInstrM` 是 GPU 进程的，`ghz` 是渲染进程这段里的平均时钟。读的是 macOS 给每个进程记的数（`cpu-counters.c`，第一次用时拿 `xcrun clang` 编到 `$TMPDIR`）；别的系统、没有 clang 或虚拟机里读不到，这四个是 null，中位那行没有它们。

主线程读回（`lib.js` 的 `readbacks(page)`）照 `e2e/125-frame-thumbs-main-thread.spec.js` 的包装数：不是 `willReadFrequently` 的画布（在 GPU 上的）上的 `getImageData`、`toDataURL`，和把 GPU 上的画布 `drawImage` 到内存画布上。第一次调用时装上，之后各段报前后的差。

噪声：同一段连跑两轮（各 `REPS=5`），两轮中位之差就是这一段的噪声；读数浮动比要比的差还大时多跑（`REPS=10`），照实记。

- 帧间隔按屏幕的刷新量化：120 Hz 的屏上 p95 落在 8.4 到 9.2 或 10.0 到 10.4 ms，两轮之间能差 1.7 ms，比 +1 ms 的门槛还大。比帧 p95 时跑 `REPS=10` 两轮，比两轮的平均；每事件的主线程毫秒（`deep.js`）稳得多（1 倍 ±0.14 ms，4 倍 ±0.35 ms）。
- 毫秒数随 CPU 的时钟变，不只随工作量变：系统给负载轻的 App 更低的时钟，所以 GPU 画得更少的构建，同样的主线程工作反而花更多毫秒（`perEventMs`、`scriptMs`、`layoutMs` 都是）。#728 去掉图库工具栏的背景模糊以后，`type-stage` 的每键从 4.9 变成 6.3 ms，每键指令数却从 16.5 M 变成 16.1 M，时钟从 2.2 GHz 掉到 1.6 GHz，`keyP50`、`keyP95` 没有变慢（M3 Pro）。比两个构建时先看 `ghz`：差不多才能直接比毫秒；差得多就比 `perEventMInstr`，或者两边都占住一个核再量（另开一个终端跑 `node -e "for(;;);"`，量完停掉）。`perEventMInstr` 第一次总偏高（代码还没编热），偶尔有一次偏低，看中位。
- 内存峰值两轮之间能差 200 多 MB（R4 的「之前」量到 227 MB）：「峰值不超过之前」要多轮的中位，单次的数只作参考。
- 冷和热：打开照片、裁过的拆图第一次进是冷的，一次启动只量一次（`REPS=1`，多启动几次）；`window-roi` 每次重新打开照片，第一次的冷数另报。
- 机器每天不一样（别的 App、内存、温度），隔几天的「之前」和「之后」不能直接比。读数超了门槛时，在同一天把「之前」的渲染层和新的交替跑（A B B A）：`git archive <之前的提交> apps/desktop | tar -x -C <目录>`，在那里链好 `node_modules` 再 `npx vite build`，把 `dist/` 拷出来；每段之前把工作树的 `apps/desktop/dist` 换成要量的那一份（量完换回来、`diff -rq` 确认），差在门槛的余量里就算过。#602 起 `launchApp` 先查 `dist/index.html` 比 `src/` 等输入都新（`apps/desktop/scripts/lib/renderer-build.cjs`），不新就不启动：换进去的那一份用 `cp -R` 拷（拷出来的是新的时间），别用 `mv`、`ditto`、`cp -p`，它们留着构建时的时间，比工作树里后改的源旧就会被拒。R4 的 C4、C6、C8 都这么判过（`docs/review/2026-12-01-编辑管线梳理.md` 的「R4 的记录」）。
- `WINDOW=2560x1440` 在放不下这么大窗口的屏上是 CDP 模拟的视口（开头那行带 `emulated`），不是真窗口；「之前」和「之后」要用同一种。
- 一次只跑一个：不要和 e2e、别的 bench 并行（帧和内存都会被挤），也不要开 Instruments、xctrace 录制。
- 仓库根的 `scripts/` 不在 `npm run lint` 里（它的 eslint 只跑 `apps/desktop`）：改了这里的脚本至少 `node --check` 一遍。
