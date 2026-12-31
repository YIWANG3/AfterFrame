# 编辑器的权宜做法与重复实现（2026-12-15）

图层文档重构做到 R4 合并、R5 做到一半时，回头查两类债：为了让测试过、为了凑一个数或绕开一处难改的地方留下的权宜做法，和同一件事写了两份以上的重复实现。每一条都定了去处：[设计稿](../edit-document.md)第 11 节为它新加了 T1、T2、R6 三步，别的落在已有的步骤里，或者随手改、不改。

## 范围和方法

- 两个提交：main 在 R4 合并后的 ef094383，R5 分支（#625）做完 C0 到 C4 时的 7ab459a0。main 一侧看重构以来的改动（de991f80..ef094383），R5 一侧看 ef094383..7ab459a0。
- 四个方向分头读代码：R5 的权宜做法（R5H，18 条）、R5 的重复实现（R5D，20 条）、main 的权宜做法（MH，26 条）、main 的重复实现（MD，27 条）。
- 对抗复核：这 91 条每条交给一个独立的复核，专门找反例推翻，给出结论和复核后的严重度，再对照设计稿、R5 的计划和审查记录查它有没有排进哪一步。
- 查漏：一轮查漏读四份漏看或只抽看的地方（网页垫片、拼图、sidecar、R5 的单测和记录等），加了 6 条新的（CR-1 到 CR-6）和 3 条对复核结论的质疑（CR-7 到 CR-9）。这 9 条没有再复核。
- 只读：审查时没有构建、没有跑任何东西，偏差的说法靠读代码和 R5 的记录。之后 #625 做了一轮 C4b 处理 R5 那一半（每处改动配一个让检查变红的改法，写在提交里），下面 R5 的条目写的是 C4b 之后的状态。
- 没看全的：单测只查了 KNOWN 行和 skip、宽松的断言；e2e 的 148 个改动文件按 grep 查门槛、平台条件、`test.fail` 和 `waitForTimeout`，逐条读的只有几个；`scripts/bench-editor/`、`features/lut` 和 `features/sticker` 的内部没看；Windows 上的行为、网页构建的字体没验证。
- 结论的写法照 [README](README.md)：CONFIRMED 是复核没推翻；「CONFIRMED（部分）」是复核推翻了一部分，推翻的写在条目里；REFUTED 留着并写驳回理由；查漏的 9 条是 PLAUSIBLE。行号以当时的提交为准，会漂移，以函数名定位。路径约定同设计稿：省略 `apps/desktop/`，编辑器内部的文件再省略 `src/components/editor/`。

## 结论

- 100 条。复核过的 91 条：CONFIRMED 32，CONFIRMED 且已排进某一步 10，CONFIRMED（部分）48，REFUTED 1（R5D-19）。查漏 9 条：6 条新的，3 条是对结论的质疑，都采纳了：MH-22 改成 CONFIRMED、没有排期；R5H-8 改成 CONFIRMED（部分）；R5H-4 和 R5D-18 合成一个结论。
- 严重度（复核后）：中 10 条，加查漏的 CR-4；没有缺陷的 2 条（R5D-19、MD-27）；其余是低。没有高。
- 最要紧的四处：渲染器的输入仍是 v1 图层的形状，过渡层没有哪一步去掉（MD-3、MD-4）；设计稿 4.8 第 4 条原定随 R3、R4 收掉的裁剪取整没做，sharp 路径「照旧取整」的一支接住网格对不上的情况，只在控制台警告一句（MD-5）；约 1000 行的测试后门打进生产包，产品模块里有十来处只有它会开的开关（MH-1、MH-2）；保存对照的随机编辑跑 200 次挂 14 次，默认只跑 1 次（CR-4）。
- 产品负责人 2026-12-15 定：main 一侧照审查的推荐排进计划。六项决定在下一节；其余每条写了去处：某一步，「随手」（下次改那个文件时顺手改），或「不改」并写理由。R5 那一半由 #625 自己处理（C4b；打字相关的几条在 C5）。C4b 已改的条目在 #625 合并后打勾。

去处（按主要去处数，一条分两处的写在条目里）：

| 去处 | 条数 | 编号 |
|---|---|---|
| R5（#625） | 49 | R5H-1 到 R5H-18、R5D-1 到 R5D-20、CR-2、CR-8、CR-9、MH-3、MH-6、MH-7、MH-8、MH-9、MH-16、MD-1、MD-14 |
| T1 | 7 | MH-1、MH-2、MH-11、MH-14、MD-12、MD-25、MD-26 |
| T2 | 2 | CR-4、MH-21 |
| RC1 | 16 | MD-5、MD-11、MD-13、CR-3、MH-23、MD-8、MH-22、MD-22、CR-7、MD-15、MD-18、MH-15、MH-10、MH-19、MH-17、MH-26 |
| U3 | 1 | MD-2 |
| U4 | 1 | MD-21 |
| U6 | 2 | MH-4、CR-5 |
| R6 | 7 | MD-3、MD-4、MD-19、MH-12、MD-17、MD-23、CR-1 |
| 随手 | 11 | MH-5、MH-13、MH-20、MH-24、MH-25、MD-7、MD-9、MD-16、MD-20、MD-24、CR-6 |
| 不改 | 4 | MH-18、MD-6、MD-10、MD-27 |

D2g 没有主要落在它的条目，MH-26 里的 N26 就是它。

## 六项决定

### 一、v1 图层形状和过渡层退役：手势的写回给 U3，其余给新的 R6

R5 的计划已经把画布手势经 `doc/shownBasis.js`、`transition.writeLayers` 的写回交给 U3。`writeLayers` 也是面板、文字工具、剪贴板和方向键微调的写路，它们给的是面板上显示单位的数，要和面板读 v1 一起换；没有哪一步挪开面板读写 v1 的那一层，U4、U6 也不动它（复核这份记录时发现），所以它和其余的一起放进新加的最后一步 R6「渲染器直接读节点，去掉过渡层」：工具和面板读节点、写命令；`drawLayers`、`composeArtboard`、LUT 的调色器和 R5 的合成器读文档节点，`render/` 和 `state/useSplitPicture.js` 里不再 import `legacy*` 和 `*ToLegacy`；`transition.js`、`getState()` 的推导字段、`setTestLayers` 造的角色字段去掉；`blankOf` 直接建节点文档，`frameOptions` 读画板和照片节点。用户模板的格式不动：「存为模板」经 `legacyFromDoc` 走 `templateFromLayers` 是设计稿 7.4 有意的，除非模板格式本身换掉。R6 做完了（2026-12-25），下面这几条都打了勾；做了什么、和原设计不同的在设计稿第 11 节 R6。

- [x] **MD-3 新的渲染计划把文档节点换回 v1 图层，画法只读 v1 图层**（CONFIRMED，中，@ef094383）`render/drawables.js` 的 `drawablesOf` 用 `legacyFromAttached`、`legacyFromNode` 拼出 v1 图层，再用 `projectAttached`、`projectPlaced` 盖掉位置，v1 的位置算了又扔；`render/renderPlan.js` 的 `legacyFromGeometry`、`fillToLegacy`；`render/saveDocument.js` 的 `lutToLegacy`，`state/useSplitPicture.js` 的 `fillToLegacy`、`lutToLegacy`。是一个适配器喂一套画法，不是两套画法；但 v1 的字段形状成了 `drawLayers` 和 R5 合成器的输入约定，没有哪一步去掉。去处：**R6**。 做了（2026-12-25，R6 的 `refactor(editor): the renderer takes drawn nodes`）：`render/drawables.js` 的 `drawablesOf` 给的是画出来的节点，字段就是节点的字段，位置只算一次；画照片要的几何在 `render/editOf.js` 一个地方算（`one place says a geometry in the words its pictures are drawn by`），`fillToLegacy` 没有了（`what is drawn behind the photo is the artboard's own fill`），`lutToLegacy` 换成 `doc/canvasCommands.js` 的 `lutOf`（`the photo's LUT is asked of its adjustments, by lutOf`）。
- [x] **MD-4 过渡层（`transition.js`、`legacy.js`、`editorStateModel`）仍是产品代码建文档、存文档的路**（CONFIRMED（部分），中）`doc/editHistory.js` 的 `blankOf` 经 `docFromLegacy`；`src/agent/editRecipe.js` 的 `createTransition`；`src/agent/frameOptions.js` 的 `canvasToLegacy`；`doc/userTemplate.js` 经 `legacyFromDoc`。推翻的一半：设计稿把这些标成过渡期的（第 3 节），第 12 节有意把 `getState()` 的推导字段留到最后，「存为模板」走 v1 是 7.4 定的。成立的一半：没有哪一步写明过渡层整个到头。去处：**R6**；`doc/userTemplate.js` 不动。 做了（2026-12-25，R6）：`transition.js`、`legacy.js`、`editorStateModel.js` 删了（`refactor(editor): v1's state and layers go, with the way between them and the document`）。`blankOf` 用 `doc/photoDoc.js` 直接建文档（`what stays moves out of the modules that go`），`editRecipe.js` 建节点（`new texts, pictures and washes are made as nodes of the document`），`frameOptions.js` 读画板和照片节点（`the margins, the ratio, the background and the photo's style are the document's, in the panel and for apply_frame`）。用户模板存的格式没变，由 `doc/templateLayers.js` 从节点写出来，只有 `doc/userTemplate.js` 用它；读一份存过的，在 `doc/resolveInstance.js`。
- [x] **MD-19 `getState()` 为测试留着 v1 推出来的字段**（CONFIRMED，低）`editorTestApi.js` 的 `getState`（`rolesIn`、`canvasPad`、`canvasMockup`）、写入的 `asWritten`、`layoutOfTemplate` 里的 `legacyFromDoc`。只在测试里，第 12 节有意留着，没有步骤去掉。去处：**R6**。 做了（2026-12-25，R6 的 `test(editor): the back door with the v1 layers is out, and a guard on its names`）：`getState()` 给文档的照片、画板、边框和叶子（`photo`、`board`、`frame`、`leaves`），不再推 v1 的字段。
- [x] **MH-12 `getState()`、`setTestLayers` 给老 spec 造角色字段，还悄悄留着 spec 没写的图层**（CONFIRMED，低）`editorTestApi.js`：`rolesIn` 补 `fromPreset`、`presetId`、`presetKey`，`asWritten` 写时去掉，`withUnseen` 把 spec 数组里没有的图层放回去，在后门里抹平了 spec 和 app 之间读改写的竞争；`getState` 还改了传进来的 `given`。去处：**R6**（spec 改读 `getDocument()`、`artboardLayers`，写改用按命令的后门，然后删这三个函数）。 做了（2026-12-25，同 MD-19）：spec 经 `e2e/helpers/document.js` 读 `getDocument()`、`artboardLayers`，写用 `putLayers` 和按名字的 `command`；`setTestLayers` 和 `rolesIn`、`asWritten`、`withUnseen` 删了，`backdoorNames.test.js` 守着 spec 用到的名字都在、去掉的不再出现。
- [x] **MD-2 同一个图层两种放法：舞台用 v1 的显示单位（`shownBasis`），计划和文件用 `M(S3→target)`**（CONFIRMED，已有计划，中）`doc/shownBasis.js`、`render/drawables.js`、`EditorOverlay.jsx` 的 `toDisplay`、`displayBasisRef`、`patchLayers`，`doc/transition.js` 的 `writeLayers`。R5 的 C3（97b7f58b）把命中框、照片窗口、描边挪到了计划的数上；写回仍经 `shownBasis`，R5 的计划交给 U3，设计稿的 U3 一节原来没写。去处：**U3**（画布手势的写回，已写进设计稿 U3 一节）；面板的写、`writeLayers` 和 `shownBasis.js` 本身 **R6**。 U3 那一半做了（#721，87d511b2；对齐是 7d20c298）：画布上的拖动、手柄、方向键和对齐由 `doc/transformNodes.js` 按节点写，不经 `shownBasis` 和 `writeLayers`；`EditorOverlay.jsx` 的 `patchLayers` 只剩面板和画布上打的字在用（`coalescePatch`、`patchLayersLive`）。剩下的在 R6，做完再打勾。 做了（2026-12-25，R6）：面板和画布上打的字写节点的字段（`doc/fieldCommands.js`、`state/useLayerFields.js`；`refactor(editor): the inspectors and the words typed on the canvas go by the document's own nodes`），新加和粘贴的在命令里建成节点（`new layers, the cut-out, logos and the clipboard are nodes made in the command`）。`shownBasis.js`、`writeLayers`、`patchLayers` 都删了；面板上的数和存着的数之间只有 `doc/nodeSizes.js` 一处换。

### 二、裁剪取整收成一处：RC1

设计稿 4.8 第 4 条原定 `cutRotatedCrop`、`getContentDims`、`getOutputDimensions`、散用的 `resolveCanvasPad` 这些「随 R3、R4 收掉」。两步都合并了，没做，已经过期。RC1 本来要统一 `crop_assets` 的越界截短，就在这一步收：渲染端的裁剪框只从 `latticeOf`、`sharpLattice` 来；`crop_assets` 经网格；`cutRotatedCrop`、`getContentDims`、`previewCutRect`、`contentRect` 变成薄包装或删掉；`saveFile.js` 里「照旧取整」的一支只留作计数的退路，测试里走到就失败；拉直后裁剪框在不在照片里只算一次。

- [x] **MD-5 裁剪、拉直和取整散在几处，sharp 路径「照旧取整」的一支留在网格旁边**（CONFIRMED，中）`electron/ipc/saveFile.js` 的 `buildRegionPipeline`（绕中心转加 `Math.round` 的旧取整，:249–265、:278–289）、`electron/ipc/overwrite.js`；`shared/editGeometry.mjs` 的文件头自己写着别处还各算各的。旧取整给不带网格的调用（`crop_assets`、`saveGeometry`）和网格对不上时的退路用，6.5 有记；渲染端还在本节开头那几个函数和 `renderPlan.cutOf` 不走 sharp 的一支里各算。去处：**RC1**。 做了（2026-12-22，RC1 的第一个 PR）：主进程切的每个文件都走 `sharpLattice`，旧取整只剩「文件转出来的尺寸和文件头不符」一种退路，走到就计数，测试里报错；渲染端的切法只在 `renderPlan.cutOf`。
- [x] **MD-11 预览由几条栅格路径转、切**（CONFIRMED（部分），低）`EditorOverlay.jsx` 的 `transformedPreview`、`features/lut/renderer/useLutTool.js` 的 `gradedTransformed`、`render/renderContent.js`。推翻的一半：三处都调同一个 `buildTransformedCanvas`（共用 `d4Matrix`），转的是三张不同的图，是复用。成立的一半：切的取整散在几处，就是 MD-5。去处：**RC1**（随 MD-5）。 做了（2026-12-22，RC1 的第一个 PR）：三处的切都由 `renderPlan.pictureCutOf` 给，是文件的那一块换算到预览上。
- [x] **MD-13 留白在三处算，还有只给冻结参照用的产品导出**（CONFIRMED，低；复核说比报的更重）`imageMath.js` 的 `effectiveCanvasPad` 产品里在用：`editorView.fitTransformFor` 经 `getOutputView` 退到它，所以适配视图按转过的预览像素算留白；`doc/layout.js` 按 `NOMINAL_SHORT_EDGE` 2000 算；`render/frameRender.js` 的 `geometry` 按真实尺寸再算、结果扔掉。`resolveCanvasPad` 的「只差一个像素不补边」随像素尺寸变，三处在边上可能不一致。`getOutputDimensions` 只有 `render/testing/legacySave.js` 用。同属 4.8 第 4 条。去处：**RC1**。 做了（2026-12-22，RC1 的第一个 PR）：适配视图用排版的留白，`effectiveCanvasPad` 删了；`getOutputDimensions` 挪到 `render/testing/legacyCuts.js`。
- [x] **CR-3 「拉直后的裁剪要在照片里」在四处算，余量三种**（PLAUSIBLE，低，@7ab459a0）`shared/editGeometry.mjs` 的 `cropExtent` 加 `cropFits`（5e-4 × 短边，`constrainCrop` 用 1e-9）；`state/cropGestures.js` 的 `extentOf`、`edgeOf`（内缩预览的 1.5 px 或短边的 1%）；`imageMath.js` 的 `cropExtentForAngle`（+2 px）；`shared/editDocument.mjs` 的 `leastExtent`（校验用的宽松下界，只按 cos）。`agentRecipe` 按 `cropFits` 判 `overflow`，所以 Agent 的裁剪和手势的裁剪按不同的边判。`cropExtentForAngle` 只剩 `state/cropPixels.reference.js` 在用，那是测试的参照，却放在 `state/`。去处：**RC1**。 做了（2026-12-22，RC1 的第一个 PR）：只在 `shared/editGeometry.mjs` 的 `cropExtent` 算，余量是各处的参数；`cropExtentForAngle` 随旧手势挪进 `state/testing/`。

### 三、测试后门只在 e2e 里装：新的 T1

R5 之后紧跟的小步。`editorTestApi.js` 和 `src/App.jsx` 的后门只在 e2e 的启动器给了标志时装，用动态 `import()` 载入（代码仍在 `dist/` 和打包的 app 里，e2e 要跑它们，不带标志不载入、不装），方法表只建一次；产品模块里只有测试会开的开关收进一个注入的 test-hooks 对象，只在那个标志下存在；深度开关关编辑器时复位。

- [x] **MH-2 编辑器约 1000 行的 e2e 后门打进生产包，每次打开都装，每次渲染重建**（CONFIRMED，中）`editorTestApi.js` 的 `useEditorTestApi`（重构前 244 行，ef094383 989 行，7ab459a0 1113 行）；`src/App.jsx` 不分环境装 `openEditor`、`failNextDecode`、`setCanvasAreaLimit`；`EditorOverlay.jsx` 装后门的那一段。推翻的一半：重构前就这样装；渲染端本来就有同样的 IPC，后门不多给权限，所以是中不是高。去处：**T1**。 已做：单独的一块，只在标志下载入；方法表只建一次。
- [x] **MH-1 只给测试的开关住在产品模块里，开了会改产品行为**（CONFIRMED，中；复核从高降到中：没有用户的路会开它们）`render/executors/index.js` 的 `testDepthEngine`（关编辑器不复位）、`state/useEditorImage.js` 的 `failNextDecode`、`render/canvasLimit.js`、`state/useFrameResources.js` 的延迟、`render/saveDocument.js` 的保存跟踪、`state/useSceneDepth.js` 的 `adoptField`、`render/encodeCanvas.js`、`render/inMemoryCopy.js` 和 `state/useFrameTool.js` 的计数、`EditorOverlay.jsx` 强开拆图的块解码。设计稿 8.14 把后门当常设，R5 又加了一些。去处：**T1**。 已做：`src/testing/createTestHooks.js`，产品代码经 `src/testHooks.js` 问，没有标志时是 null。
- [x] **MD-26 后门的一个开关在产品代码里改执行器的能力选择**（CONFIRMED，低）`render/executors/index.js` 的 `selectExecutor` 在后门调过 `adoptTestDepthEngine` 后把 `capabilities.depth` 改成真；代码注释写了，设计稿没写。去处：**T1**（能力经 test-hooks 给，不用模块全局变量）。 已做。
- [x] **MH-11 拆图的后台块解码在哪个平台都不开，只有 spec 强开时才跑**（CONFIRMED，低）`EditorOverlay.jsx` 的 `BLOCK_DECODE_PLATFORMS` 是空集，`render/blockDecode.js`（290 行）和它的 worker 只有后门的 `setSplitBlockDecode` 打开，`164-split-artboard` 在强开下测它。R4 量过（Mac 上晚约 100 ms、峰值多约 100 MB），开不开由产品负责人定。去处：**T1**（强开挪进 test-hooks）；开还是删仍等产品负责人。 强开已挪；开还是删仍没定。
- [x] **MH-14 125、142、162 数 worker 读回时任何调用方都算**（CONFIRMED（部分），低）`render/inMemoryCopy.js` 的全局计数；`125-frame-thumbs-main-thread`、`162-artboard-inspector`。推翻的一半：#620 没有放宽，换掉的断言本来也这么宽，设计稿写了；125、162 主要靠测试里监视主线程的拷贝和读回。去处：**T1**（计数进 test-hooks，按调用方打标签）。 已做：`getWorkerReads(by)`，125、142、162 各断言自己那一份。
- [x] **MD-12 `layersFromTemplate` 是 `resolveUser` 的一份没人用的产品副本，没挪进 `testing/`**（CONFIRMED，低）`frameUserTemplates.js` 的 `layersFromTemplate` 只有 `doc/testing/todaysFrame.js` 和单测用，`doc/resolveInstance.js` 的 `resolveUser` 才是活的；它上面的注释还说 `apply_frame` 用它。去处：**T1**（连同 `sizesFromShorts` 挪到 `doc/testing/`，改注释）。 已做：`doc/testing/layersFromTemplate.js`。
- [x] **MD-25 冻结的参照让本该删掉的产品导出活着**（CONFIRMED（部分），低）确认的四个：`render/depthProjection.js` 的 `depthMatrixForOutput`、`imageMath.js` 的 `cropExtentForAngle` 和 `getOutputDimensions`、`frameUserTemplates.js` 的 `layersFromTemplate`。推翻的两个：`effectiveCanvasPad` 产品里还在用（MD-13）；`fitSplitRect` 经 `moveSplitRect`、`resizeSplitRect` 在 `useSplitTool` 里用。去处：**T1**（`depthMatrixForOutput`、`layersFromTemplate`）；`cropExtentForAngle`、`getOutputDimensions` 随 **RC1**。 T1 的两个做了（2026-12-21）；另外两个随 RC1，没打勾。 做了（2026-12-22，RC1 的第一个 PR）：`getOutputDimensions` 在 `render/testing/legacyCuts.js`，`cropExtentForAngle` 在 `state/testing/cropPixels.reference.js`，四个都做完了。

### 四、对照与模糊测试的失败种子：新的 T2

R5 之后的小步：查清 200 次随机保存对照里挂的 14 次和历史模糊测试挂的 3 次，每个种子一个去处（修、带见证的 KNOWN 行、或有名字的审查条目），挂过的种子变成默认跑的固定用例。

- [x] **CR-4 保存对照和历史模糊测试已知会挂的随机编辑没人查，默认跑的只有通过的种子**（PLAUSIBLE，中；对照那一半 R5 的 C4b 跑过 200 次，挂的是同一批）`render/saveDocument.parity.test.js`（`R2_PARITY_RUNS` 默认 1）跑 200 次挂 14 次：编辑 48、52、61、66、73、125、129、148、153、156、174、181、185、190，都是画布尺寸、调用次数、`roundRect`、`translate` 的差，main 和 R5 一样。`doc/editHistory.sequences.test.js`、`state/useEditDocument.test.jsx` 在 `EDIT_FUZZ_RUNS=10` 下挂 3 次：编辑 166、种子 17385014、第 119 步 `cropDrag` 的上留白；`useEditDocument` 第 7 次和它的 StrictMode 那次。[2026-12-01 的记录](2026-12-01-编辑管线梳理.md)「随机编辑跑长了」记过，没人查。去处：**T2**。 已做：每个挂的种子都查清了，三处是产品的错（[2026-12-01 的记录](2026-12-01-编辑管线梳理.md)的 N49、N50、N52），其余是有意的变化、KNOWN 没说全，补了带见证的行；挂过的都是默认跑的固定用例；`useEditDocument` 第 7 次是测试自己的问题（那一段没走到 80 步的上限），现在每一段都走到，第 7 次也默认跑。前后的读数在 PR 里，做法在设计稿第 11 节 T2。
- [x] **MH-21 对照测试的门槛是量到的最大值取整，约 1200 行冻结的旧代码钉着活的函数**（CONFIRMED（部分），低）`render/saveDocument.parity.test.js` 的 KNOWN 行；`render/testing/legacySave.js`、`doc/testing/todaysFrame.js`、`doc/testing/frozenFrameRender.js`。推翻的一半：每个 KNOWN 行写了机理，不是凭空凑的数；调用哈希在有意改行为时重写（`R2_PARITY_UPDATE=1`，R5 的 C1 这样做过），不会把函数永远钉在旧算法上。去处：**T2**（门槛旁写成模型公式加读数；定下冻结副本换不换成录下的当前代码的调用）。 T2 做了门槛那一半：每行写了公式和读数，七行没有门槛、按每份文档算到逐位相等，没有一个数是量出来取整的。冻结副本这个 PR 没动，要产品负责人定，T2 的推荐是在 **R6** 里换：
  - `render/testing/legacySave.js`（463 行）换成录下的当前保存。它的任务是证明 R2 以后的保存和以前一样，T2 把差别全解释完，这件事就做完了。R6 要守的是「和 R6 之前一样」，录下 R6 起点的调用比它更直接，也不用再经一层 KNOWN。留着它，R6 还得再冻结一份 v1 到节点的适配，旧代码越冻越多。
  - 不在 T2 换：RC1、U3、U4、U6 还要动裁剪取整和图层的写回，到那时它还能抓到错，今天就靠它抓到了 N49。
  - 换的时候：固定语料录成调用的哈希（同 `saveCorpus.calls.json`，一份文档一行）；随机编辑录不下来，R6 的 PR 里拿起点的提交和分支各跑一遍 1,000 次，逐份比。
  - `doc/testing/todaysFrame.js`（420 行）、`frozenFrameRender.js`（333 行）是另一回事：前者一半是四十来份单测在用的夹具（`EXIF`、`envOf`、`measure`、`stubbedDocument`），留着；冻结的只有内置模板和用户模板的旧排版（`todaysBuiltin`、`todaysUser`、`buildFrameLayers` 等），守的是 `doc/layout.js`，R6 不改排版就照旧，要去掉时换成录下的排版数字。
  - R6 照这样做了（2026-12-25，`test(editor): the save's own calls, kept, in place of the frozen save`）：`legacySave.js` 和对照测试删了，`render/saveDocument.calls.test.js` 守 410 份固定文档，一份一行哈希（有意改画法时用 `CALLS_UPDATE=1` 重写）；随机编辑 1,000 次，起点和分支各跑一遍，逐份比过。`todaysFrame.js`、`frozenFrameRender.js` 照旧。

### 五、没有窗口时的 `add_text`：RC1 里拒绝

RC1 改 MCP 工具时，`add_text` 没有 app 窗口就报错，同别的靠编辑器出图的工具；sidecar 的 Pillow 文字画法（`services/sidecar/src/media_workspace/derived.py` 的 `render_text_overlay`，经 `cli.py` 的 `add-text` 和 `electron/sidecar/commands.js` 的 `addText`）就可以删。这改了既有行为，RC1 的 PR 要明说。审查推荐「拒绝」而不是「两边都留、加一条对照测试」，是因为拒绝去掉了整套第二个文字引擎；产品负责人仍可以改选对照测试。

- [x] **MH-23 `add_text` 按有没有窗口走两套引擎（编辑器的画布、sidecar 的 Pillow）**（CONFIRMED，低）`electron/mcp/tools/render.js` 的 `add_text`：`getMainWindow()` 为空时调 `commands.addText`。同一个调用按窗口在不在出两种文件；工具描述和 [#524 的 F5](2026-12-04-功能债与过度设计.md) 都写了，没有步骤去掉。去处：**RC1**。 做了（2026-12-22，RC1 的第一个 PR）：没有窗口时报错，Pillow 那套删了。
- [x] **MD-8 `add_text` 有两份画法：编辑器那边仿 Pillow 的取整，sidecar 的 Pillow；字号基准和方向处理不同**（CONFIRMED（部分），低）`src/agent/editRecipe.js` 的 `textOverlayLayer`（银行家取整、`max(8, …)`、0.05 的描边），`derived.py` 的 `render_text_overlay`（`ImageOps.exif_transpose`）。推翻的一半：9.5 和 `docs/agent-native-mcp.md` 写明了没有窗口时像素可以不同，仿 Pillow 的取整是有意的；`add_text` 按高、`edit_asset` 按宽是 #524 定的接口。去处：**RC1**（随 MH-23 删 Pillow 那一份；RC1 原有的 WebP 方向那一条里 `add_text` 的一半跟着没有了）。 做了（2026-12-22，RC1 的第一个 PR）：随 MH-23，只剩编辑器一份画法。

### 六、手写字的排版形状：RC1

R5 的计划把它从 R5 挪到「R5 之后带迁移的一步」，没有名字（CR-7）。定在 RC1，最晚和开始写 recipe 在同一个 PR。理由：
- RC1 之前文档不跨会话存，用户模板也不带手写字（`frameUserTemplates.js` 的 `templateFromLayers` 跳过墨迹是 `data:` 的贴纸），这时改，没有存下来的旧框要迁移；
- RC1 一开始存 recipe，存下的手写字尺寸就是按旧形状定的，那以后再改就要 `migrateDoc` 加一步，R5 的计划说的「带迁移」就是这个；
- RC1 新的 `NNN-edit-recipe` 本来就存一份带手写贴纸的 recipe、恢复后比 `getDocument()`，形状先定下来，这条 spec 从第一天守的就是对的那个。

修法照设计稿 R5 一节「R4 留下的」手写字那一条；R5 的命中框也读这个形状，一起看。

- [ ] **MH-22 排版取决于图载没载好：图解码前 `pictureShapeOf` 退回 `node.natural`，手写字和宽贴纸会跳大小**（CONFIRMED，已有计划，低；CR-7 改判为 CONFIRMED、没有排期）`doc/layout.js` 的 `pictureShapeOf`；手写字读的是生成的原文件，不是墨迹。设计稿 R5 一节写了「在 main 上另开小分支（#610 合并以后），不等 R5」，没做。去处：**RC1**。 手写字的一半做了（2026-12-22，RC1 的第一个 PR，MD-22）；库贴纸（形状和 `natural` 不同的旧条目）还没改：第二个 PR 把贴纸的图存进了 edit-assets，`natural` 没有跟着改对，`pictureShapeOf` 在图解码前仍退回它。没打勾。
- [x] **MD-22 手写字按原文件排版、按墨迹画**（CONFIRMED（部分），低）同上一处。推翻的一半：R5 的计划查过，画和命中都不读这个框的形状（R5 的命中框按解码的墨迹，判画板外也按墨迹，3702f03b）。改了以后已放下的手写字框从 1536 × 512 变 600 × 600（R5 的计划里的探针），所以要赶在存 recipe 之前。去处：**RC1**。 做了（2026-12-22，RC1 的第一个 PR）：手写字按 `natural`（墨迹的尺寸）排版，图解没解码都一样。
- [ ] **CR-7 结论质疑：MH-22 不是「已有计划」**（PLAUSIBLE，低）MH-22、MD-22 对同一件事说法相反；R5 还多了一处依赖它：`TextCanvas.jsx` 的 `stickerShape` 用 `pictureShapeOf(decoded ?? natural)` 定命中框。采纳：MH-22 改成 CONFIRMED、没有排期，本记录定在 RC1。去处：**RC1**。 同 MH-22：手写字做了，库贴纸在 RC1 的两个 PR 里都没做，没打勾。

## 其余各条，按区域

### R5 分支（#625，@7ab459a0）

R5 的条目由 #625 自己处理：C4b 改了大部分，打字相关的留给 C5，几条记下不改并写了理由（PR 说明里也有）。

#### 合成器与舞台

- [x] **R5H-3 `holdTextResize` 对每个文字、任何字号变化都开，没达到为它开的 G15，100% 那一行反而变差**（CONFIRMED，中）`components/PlanCanvas.jsx` 的 `heldNow`、`render/layerCompositor.js`。去处：R5，C4 的重修（b63abcfb）已改，C4b 核过：只在自己的手柄缩放、带效果时停住，合成器的 `held` 要同一个外观。
- [x] **R5H-4 产品的画法按测试 API 改的模块级可变对象分支（`layerCanvasFallbacks`、`layerCanvasTrace`）**（CONFIRMED（部分），低；CR-9 合成 CONFIRMED）推翻的一半：关掉的那几支不是死代码，是共用路径上的条件。去处：R5，C4b 已改（b4245f0a）：`setLayerCanvasFallbacks` 删，`LAYER_CANVAS_FALLBACKS` 冻结，只有单测经 prop 给；跟踪每个实例一份，512 次封顶。
- [x] **R5D-18 `layerCanvasFallbacks` 是测试 API 用 `Object.assign` 改的模块级对象，所有 `LayerCanvas` 共用**（CONFIRMED，低）同 R5H-4。去处：R5，C4b（b4245f0a）。
- [x] **CR-9 结论质疑：R5H-4 和 R5D-18 是同一段代码、结论不同；没有 spec 或 bench 关过这两个退路**（PLAUSIBLE，低）采纳：合成一个结论 CONFIRMED。去处：R5，C4b（b4245f0a）。
- [x] **R5H-10 `drawablesOf` 的错被吞掉，舞台悄悄退回排版的位置**（CONFIRMED，低）`EditorOverlay.jsx` 那段 `catch { return null; }`。去处：R5，C4b 已改（5a61185d）：`usePlacedLayers` 每张照片提示一次、带上错误，`getLayerCanvas` 给 `failed`。
- [x] **R5H-11 「留最后一份好的计划、提示一次」写了两份，没边框的文档每次编辑排两遍**（CONFIRMED（部分），低）`EditorOverlay.jsx` 的 `ownPlanRef`、`state/usePlanView.js` 的 `goodRef`。推翻的一半：两次排的不是同一件事（照片在预览比例、文档在 1 倍），R5 的计划这样定，G3 没超。去处：R5，C4b 已改（5a61185d）：文档的视图计划只排一次，最后一份好的只限同一张照片，每张照片提示一次。
- [x] **R5D-4 两份计划各有自己的「最后一份好的」，退路的键不同**（CONFIRMED（部分），低）同 R5H-11。去处：R5，C4b（5a61185d）。
- [x] **R5H-12 合成器上限从 128 MB 降到 96 MB，好让缓存加底图装进门槛**（CONFIRMED（部分），低）`render/layerCompositor.js`。推翻的一半：R5 的计划允许按 M2 调上限、PR 写明，门槛没放宽。去处：R5，C4b 已改（840f0970）：bench 报 `overBudget`、半密度的节点数和底图的字节，G13 改成 C0 加上限加底图。
- [x] **R5H-14 `layerNodes` 的 memo 按取整的字符串当键，关了 exhaustive-deps**（CONFIRMED，低）`EditorOverlay.jsx` 的 `washKey`。去处：R5，C4b 已改（0d613b5e）。
- [x] **R5H-17 主体后面的图层两条栅格路径：保存按目标大小画，舞台按节点框画、留着**（CONFIRMED（部分），低）`render/executors/canvas2d.js` 的 `paintLayers`、`render/layerCompositor.js` 的 `buildOccluded`。推翻的一半：分开是 R5 的计划定的（平移不重做），遮挡量本来共用。去处：R5，C4b 已改（e0419a99）：`depthProjection.occludeOn` 是两边共用的核心，存图语料比过不变。
- [x] **R5D-1 主体后面的遮挡实现了两份**（CONFIRMED（部分），低）同 R5H-17。去处：R5，C4b（e0419a99）。
- [x] **R5H-18 平移时被遮挡的图按整像素动，别的节点按小数动；测试只按整像素平移**（CONFIRMED，低）`render/layerCompositor.js` 的 `drawOccluded`、`state/useViewportWheel.js`。去处：R5，C4b 已改（1f37c0e0）：在别的小数位上做的遮挡图只在平移进行中留着，停了重做；184 第 12b 条。
- [ ] **R5D-3 合成器又加了一个手写的按字节 LRU（96 MB），旁边是 R4 的 `viewStore`、`roiStore` 和深度、派生仓库**（CONFIRMED（部分），低）`render/layerCompositor.js`、`render/viewStore.js`。去处：R5 记下不改：共用一个 LRU 核心会改 `viewStore`、`roiStore` 的淘汰次序和钉住，它们有自己的测试和门，不当重构做。
- [ ] **R5D-6 输出框落在整像素上有两种实现：`FramedCanvas` 相对父元素，`LayerCanvas` 相对屏幕**（CONFIRMED（部分），低）`components/PlanCanvas.jsx` 的 `snap`、`placeOf`、`viewOf`。去处：R5 记下不改：改 `FramedCanvas` 就改了有边框时照片的落点，要在分数 DPR 的窗口（Windows，1.5、1.8）量过才动，还没人跑过。
- [ ] **R5D-8 一次缩放或改大小有两个停稳的时钟**（CONFIRMED（部分），低）`FramedCanvas` 的尺寸键计时，`LayerCanvas` 的 `zoomUntil`、`heldNow`、`later`，都用 `RESIZE_SETTLE_MS`。去处：R5 记下不改：两个时钟停稳的是不同的东西，G5 的几行靠它们的时机，并起来是要量的行为变化。
- [x] **R5D-9 计划的放置换成矩形、计划的像素换成视图，在 `EditorOverlay`、`drawView`、测试 API、`LayerCanvas` 各写一遍**（CONFIRMED（部分），低）去处：R5，C4b 已改（46e273fe）：`render/planOnTarget.js` 的 `placeOnTarget`、`depthOnTarget`。
- [x] **R5D-10 「下一个任务再放掉底图」抄了三份**（CONFIRMED，低）`components/PlanCanvas.jsx` 两处、`render/layerCompositor.js` 的 `release`。去处：R5，C4b 已改（dbc70040）：`useBackingReleased` 给 `FramedCanvas`、`LayerCanvas` 用；合成器放的是图的池子，留它自己的。
- [x] **R5D-11 `artboardKeys` 成了只给测试的画板画布键模型，键还按排版的 `contentRect`，产品已按计划的放置**（CONFIRMED（部分），低）`render/artboardBacking.js`、`state/useViewportWheel.test.js`。去处：R5，C4b 已改（b9884743）：`artboardKeys` 删，单测按计划算键。
- [ ] **R5D-13 `layerRaster.boxWith` 和合成器的 `washBox`、`occludedWash` 重算 `pressShadows`、`drawWash` 自己算的几何**（CONFIRMED（部分），低）去处：R5，C4b 已改（22772e7c）：`layerShadows.pressedBox` 一处算。 核对（2026-12-21）：按下的阴影一处算了；`washBox`、`occludedWash` 和 `drawWash` 仍各把 `overlayRect` 换成像素，没做。
- [x] **R5D-16 底图的尺寸上限写成字面量好几处**（CONFIRMED（部分），低）`render/artboardBacking.js`、`render/layerCompositor.js`、`components/PlanCanvas.jsx` 的 `LAYER_CANVAS_PIXELS`。去处：R5，C4b 已改（22772e7c）：`canvasHelpers` 的 `MAX_CANVAS_EDGE`、`MAX_CANVAS_PIXELS`；`LAYER_CANVAS_PIXELS` 写明是另一份预算。

#### 文字与贴纸

- [x] **R5H-9 正在打的字仍由 DOM 和 CSS 画（`typedLook`），别的文字都走 `layerRaster`**（CONFIRMED，已有计划，低）`TextCanvas.jsx` 的 `typedLook`。推翻的一半：渐变描边打字时消失在 R5 之前就这样。去处：R5 的 C5（编辑框透明，画布画正在打的字；C4 到 C5 之间不合并、不发版）。
- [x] **R5D-7 正在打的字仍由旧的 DOM、CSS 外观画**（CONFIRMED，已有计划，低）同 R5H-9。去处：R5 的 C5。
- [ ] **R5H-16 文字排版在两个引擎里，要一致：DOM 定命中框，画布画**（CONFIRMED（部分），低）`TextCanvas.jsx`、`render/layerRaster.js`。推翻的一半：这是 R5 选的做法（R5 的计划选了 B：画布按页面的排法排），185 第 3 条、184 第 15 条守着；R5 没有多一个引擎，只是把「舞台对文件」换成「命中框对墨迹」。去处：R5 的 C5（可选：不编辑时命中框读合成器的节点框）。 核对（2026-12-21）：可选的那一半没做，不编辑时命中框仍由 DOM 排。
- [ ] **R5D-5 一段字在舞台上量三遍（DOM 排命中框、`measureTextWidthDOM` 给吸附、画布 `measureText` 画），合成器的 `headOf` 重做 `beginLayer` 的字体设置**（CONFIRMED（部分），低）推翻的一半：DOM 为光标和输入法留着是 R5 的计划定了的。去处：R5 的 C5。 核对（2026-12-21）：`headOf` 那一半做了（`layerRaster.setTextHead` 一处）；吸附仍用 `measureTextWidthDOM` 另量一遍，没做，也没记过不做。
- [ ] **R5D-12 贴纸的尺寸和形状算三遍（命中框、`layerRaster`、合成器），默认值不同，两份等解码**（CONFIRMED（部分），低）`TextCanvas.jsx`、`render/layerRaster.js`、`render/layerCompositor.js`。去处：R5 记下不改：一个 `stickerWidthOf` 会改 `scale` 为 0 时的命中框或画出来的贴纸（`scale || 0.4` 对 `scale ?? 0.4`），是 R5 的计划没列的行为变化；两份解码是 R5 的计划有意留的，随 MD-21 到 U4。 两份等解码 U4 并了（#744，同 MD-21）；尺寸的默认值没动：改成一样，存着的缩放是 0 的贴纸，画出来的或者点得到的会变，所以还不勾。
- [x] **R5H-15 绑定字的词有两份缓存（N43），都在过渡模块里**（CONFIRMED（部分），低）`doc/boardTransition.js`、`doc/transition.js`。推翻的一半：两份缓存守的身份范围不同，直接共用会打破 `transition` 的 memo。去处：R5，C4b 已改（5dd2efc0）：一份缓存，`layout.boundSidOf` 一条规则；两个模块本身 R6 去掉。
- [x] **R5D-14 N43 绑定的词：两份 memo、两处找源 id**（CONFIRMED（部分），低）同 R5H-15。去处：R5，C4b（5dd2efc0）。
- [x] **R5D-15 取整和默认值又写了一遍：`wholePixel`、`near`、`washKey`、`fontWeight` 的默认**（CONFIRMED（部分），低）去处：R5，C4b 改了字重（7ee4d5e1，`textState.fontWeightOf`）；共用的取到百万分之一不做，几处取整为的是不同的事。
- [x] **CR-1 `rasterLayer` 的 `press` 和 `finishLayer` 的第三支只为让冻结的调用记录次序不变**（PLAUSIBLE，低）`render/layerRaster.js`、`render/drawLayers.js`、`render/layerCompositor.js`。舞台在 `rasterLayer` 里压阴影，文件在 `finishLayer` 里压；像素一样，分开只因为在 `rasterLayer` 里压会挪动记录里的一次 `globalAlpha`。去处：R5 不做（这一步不许重录冻结的调用记录，它们就是守门的），落在 **R6**：R6 改画法的输入、本来就要重录，同一个提交里比存图语料逐字节相同，然后只留一种次序。做了（2026-12-25，R6 的 `refactor(editor): one way to press a text's glow and shadows`）：文件也在 `rasterLayer` 里压，超过画布上限切出来的一块也是；`finishLayer` 的第三支和 `pressCut` 删了，`press: false` 只剩舞台合成器用（阴影由它自己垫）；调用记录重录，带发光或阴影的文字挪了一行 `globalAlpha`，别的没变。
- [x] **CR-2 CSS 角度的渐变在 `layerRaster` 里写了三遍，旁边 `canvasHelpers.angledLinearGradient` 说自己是文字填充的唯一出处**（PLAUSIBLE，低）去处：R5，C4b 已改（22772e7c）：`canvasHelpers.angledGradientAbout`，`GRADIENT_ANGLE` 一个默认 90；没给角度的填充原来是 NaN 抛错，现在按 90，PR 写明。

#### 深度

- [x] **R5H-5 `getLayerMask` 用产品已经不用的代码重算遮罩，131、135、07、184 第 12 条查的是这份重算**（CONFIRMED（部分），低）`editorTestApi.js` 的 `getLayerMask`、`render/depthProjection.js` 的 `depthMaskForView`、`projectDepthMask`。推翻的一半：遮挡量本身和合成器共用同一份缓存，只是投影不同，R5 的计划这样定。去处：R5，C4b 已改（1f37c0e0、10b086f0）：`getLayerMask` 画合成器挡掉这个节点的那一份（`occlusionOf`），`depthMaskForView` 删。
- [x] **R5D-2 `getLayerMask` 自己投遮挡，不读舞台画的，19、141、131 的遮罩检查重跑产品逻辑**（CONFIRMED（部分），低）同 R5H-5。去处：R5，C4b（1f37c0e0）。

#### spec、单测与 bench

- [x] **R5H-1 184 第 3 条对计划的检查只在角落落在整像素时跑，量过的窗口里从没发生；第 11 条挪进了边框**（CONFIRMED，中）`e2e/184-layer-canvas.spec.js`、`components/PlanCanvas.jsx` 的 `viewOf`、`EditorOverlay.jsx` 的 `wholePx={framed}`。去处：R5，C4b 已改（46e273fe、12386dc6）：`renderPreviewAt` 收舞台的小数原点，第 3 条的计划检查每个窗口都跑，第 11 条有边框、没边框都跑。
- [x] **R5H-2 184 第 3 条对文件的门槛是 C4 自己的读数乘 1.5；贴纸的门槛在一次让它变差的产品改动里从 3 放到 7**（CONFIRMED（部分），低）推翻的一半：「C4 量到的数加余量」是 R5 的计划定的做法，比 C0 的门槛严。去处：R5，C4b 已改（12386dc6）：文件按输出宽度存、原样读，门槛和它们的原因写在 184 开头。
- [x] **R5H-6 184 的「计划画的」参照和舞台用同一套合成器代码，只是把上限都关了**（CONFIRMED（部分），低）`editorTestApi.js` 的 `renderPreviewAt`。推翻的一半：这是分层的参照，173 第 9、9b 条把它钉在文件上，184 再把舞台钉在参照上。去处：R5，C4b（12386dc6）在 184 开头写明哪些检查不靠合成器；舞台独有的路（预算、上限、停住和拉伸、小数原点）仍只有 184 第 3 条的宽门槛看着。
- [ ] **R5H-7 网页 e2e 12 先把演示标题拖到石头上再查，因为导览的「主体后面」在首页尺寸上什么都不挡**（CONFIRMED，低）`e2e-web/12-web-layer-canvas.spec.js`。去处：R5 记下不改（PR 说明写了）：是演示内容的事；导览要不要改交产品负责人。
- [x] **R5H-8 存图对照的 K3 为整像素的 `drawImage` 从 0.5 放到 1 px，新的一半没有见证**（CONFIRMED，低；CR-8 改判为部分成立）`render/saveDocument.parity.test.js`。去处：R5，C4b 已改（a0dfff6a、a72a3b6c）：K3 回到 0.5，新加一行 K3-text，见证是固定语料里的一份，只认只由字或字的画布画成的那张图；200 次随机编辑挂的仍是那 14 次（CR-4）。
- [x] **CR-8 结论质疑：R5H-8 漏了放宽是产品负责人选的，开着的只是没有见证**（PLAUSIBLE，低）采纳：R5H-8 改成 CONFIRMED（部分）。去处：R5，C4b 补了见证（同上）。
- [x] **R5H-13 80 的药丸角检查变弱了：从「半径等于高的一半」变成「往里 1 px 的角上是照片」**（CONFIRMED，低）`e2e/80-frame-backgrounds.spec.js`。去处：R5，C4b 已改（b41635c9）：在弧的 45° 处里外各取一点。
- [ ] **R5D-17 e2e 的量法每个 spec 各写一遍（裁、墨迹框、截视口读像素、深度场的造法）**（CONFIRMED，低）`e2e/184-layer-canvas.spec.js`、`e2e/helpers/pixels.js`、`e2e-web/12-web-layer-canvas.spec.js`、`e2e/173-preview-export-parity.spec.js`、`scripts/bench-editor/layers.js`。去处：R5，C4b 已改（1d94fed7）：184、173 用 `helpers/pixels.js`。 核对（2026-12-21）：共用的读数在 `helpers/pixels.js` 了；173 的 `cropOf`、184 和 173 各自的墨迹框、网页 12 的截视口、bench 的深度场还是各写各的（1d94fed7 的提交信息里说视口截图和读像素的有意留着）。
- [x] **R5D-19 bench 的 layers-open 还带着 C4 之前的 DOM 就绪路径**（REFUTED）`scripts/bench-editor/layers.js`。驳回理由：那一支是给 C0 的基线构建走的（A B B A 两边比，C0 上 `getLayerCanvas` 是空的），不是死代码，只是注释没说。C4b（1d94fed7）补了一行注释。
- [x] **R5D-20 文档、注释和 PR 说明还在描述删掉的东西或旧的数**（CONFIRMED（部分），低）`docs/edit-document.md` 6.7、`textState.js` 的注释。推翻的一半：6.7 是 R5 的计划给 C7 点了名的；PR 说明里的 128 MB 是那个提交时的数。去处：R5，C4b 改了 `textState.js` 的注释（22772e7c）；设计稿 6.7 和 8.x 那几行在 C7。 核对（2026-12-21）：点名的都改了；`canvasHelpers.js` 的 `scrimToCss`、`layerShadows.js` 开头、`layerRaster.js` 画下划线的一处注释还说舞台的字由 `TextCanvas` 的 CSS 画，下次改那几个文件时改。

### 测试与 spec（main，@ef094383）

- [x] **MH-4 e2e 默认把图层面板预置成收起，产品默认展开；在默认样子下会挂的 spec 不在 CI 上跑**（CONFIRMED（部分），低）`e2e/helpers/app.js` 的 `launchApp`。推翻的一半：N39 的几条挂在 spec 自己在 320 px 舞台上的几何，不在面板或产品；150、151、159、161、162 在 CI 上展开着跑。去处：**U6**（第 12 节已写 U6 再跑一次展开；先修 N39 里相对舞台的偏移，再让 CI 有一片展开着跑）。已修（#755）：Mac 那边整套展开着跑，Windows 收起。
- [ ] **MH-5 173 第 11b 条的锐度门槛是读数减 0.1，「software」那一行按挂掉的 CI 拟的，「约 100%」那条挂不了**（CONFIRMED（部分），低）`e2e/173-preview-export-parity.spec.js` 的 `SHARPNESS`。推翻的一半：software 的读数在 Mac 上关掉 GPU 合成复现过，darwin 的门槛分得开 GPU 和软件；空白或画错的舞台仍会让比值掉下来挂掉。R5 不动 11b，另加 11d。去处：随手（11d 在 R5 里稳定以后，11b 的「约 100%」改成冒烟检查或删）。
- [x] **MH-6 173 bar-id 的字：严的那条在两个 CI 平台都 `test.fail`，加了一条松的，门槛放在读数和空白之间**（CONFIRMED，已有计划，低）推翻的一半：松的那条有反面对照（去掉屏幕上的字读 101 到 112，门槛 70），丢字、挪字照样挂。去处：R5（#625）的 C4 去掉了 darwin 的 `test.fail`；win32 还不同才加回，只记读数的范围。
- [x] **MH-7 123 的预期失败按两个 CI 不设的环境变量判**（CONFIRMED，已有计划，低）`e2e/123-layer-glow-parity.spec.js`。CI 跑的是完整的 `< 6`，不藏东西。去处：R5（#625）的 C4 去掉了。
- [x] **MH-8 预览和导出的一致性对着 `renderPreviewAt` 量，它在后门里另拼一遍舞台的画，照片没放在舞台放的地方**（CONFIRMED（部分），低）`editorTestApi.js` 的 `renderPreviewAt`、`render/drawView.js`、`components/PlanCanvas.jsx`。推翻的一半：它是 6.8 第 5 条定的参照，调同一份计划和画法，11a 到 11c 把它钉在真舞台上。成立的：小照片上差在 `drawFramed` 的 `content`；它内联算相机转角，没调 `cameraOf`。去处：R5（#625）的 C3 去掉了 `content`；`drawFramedAt` 调 `cameraOf` 随手（T1 动这个文件时）。 已做：T1 里 `drawFramedAt` 调 `cameraOf`。
- [ ] **MD-24 测试 API 的 `renderPreviewAt` 画没边框的照片走的路舞台不走**（CONFIRMED（部分），低）推翻的一半：它没有另写，调的是产品的 `pickPicture` 和执行器；和舞台 1:1 加 CSS 的差别是 6.6 定的。去处：随手（T1 动这个文件时，在注释里写明没边框时画的是计划的图，不是舞台的 DOM 组合）。
- [ ] **MH-24 编辑器 spec 靠睡来等安静（这段范围里加了 62 个 `waitForTimeout`，删了 2 个）**（CONFIRMED，低）`e2e/159-save-document.spec.js`、`e2e/162-artboard-inspector.spec.js` 把「计数 1.5 秒没变」当成停了，慢的机器上可能提前满足。去处：随手（下次改 159、162 时，后门给缩略图队列一个 idle，等它）。
- [ ] **MH-26 编辑器的审查条目在代码里还开着，有一条修了没打勾**（CONFIRMED，低）[2026-12-01 的记录](2026-12-01-编辑管线梳理.md)的 F19、N24、N26、N27、N28、N35、N39、N42、N43。N28（另存为拉直过的照片丢 EXIF、XMP）看起来已被 R2 的 66589397 修好，没打勾。去处：N28、N27 落 **RC1**（N27 做了，有 e2e 220；N28 修好了、那边已打勾，e2e 还没加）；N39 落 U6；N26 就是 D2g；F19、N43 是 R5 的；N24、N35、N42 照旧在那份记录里开着。

### 保存与渲染（main）

- [x] **MH-3 `add_text` 给 `drawTextLayer` 反号的 `alignOffsetX` 补偏移，不修画法；编辑器存左、右对齐的字偏一个块**（CONFIRMED，已有计划，中）`src/agent/editRecipe.js`、`render/drawLayers.js`。去处：R5（#625）的 C1（42ba4d4b）在同一个提交里修了正负号、去了补偿，184 第 7 条守着；R5 紧接着合并，不单独挑到 main。
- [x] **MD-1 文字由两个渲染器画（舞台 DOM、文件画布），对齐的字已经不一致，只有 `add_text` 补了**（CONFIRMED，已有计划，低）同 MH-3。去处：R5（#625）：C1 修了对齐，C4 起舞台由图层画布画，C5 删 `typedLook` 以后 DOM 不再画字。
- [x] **MH-16 main 上两个图层渲染引擎：DOM 和 CSS 遮罩的预览，画布 `drawLayers` 的文件，中间是显示单位的适配（`shownBasis`）**（CONFIRMED，已有计划，中）`doc/shownBasis.js`、`render/drawables.js`、`TextCanvas.jsx`、`render/drawLayers.js`。即 2026-12-01 的 F19。去处：R5（#625）去掉第二个引擎；`shownBasis.js` 的写回 U3，剩下的 R6（MD-2）。
- [x] **MD-14 贴纸描边由舞台的画布组件和 `drawLayers` 各画一份，底图上限也抄了**（CONFIRMED，已有计划，低）`render/drawLayers.js`、`render/artboardBacking.js`。R5 自己又把上限写成了字面量。去处：R5（#625）：`StickerOutlineCanvas` 删了，上限 C4b 共用（R5D-16）。
- [x] **MH-9 计划抛错时舞台悄悄留最后一份好的计划（或光照片），一次挂载只提示一次，只有后门看得到 `failed`**（CONFIRMED（部分），低）`state/usePlanView.js`。推翻的一半：舞台不空是 R4 定的（`usePlanView` 留上一份好的计划）；计划只在违反不变量时抛，保存会再排一次、错误到用户那里，不会悄悄存坏文件。去处：R5（#625）C4b 改成同一张照片才留、每张照片提示一次（R5H-11）；界面上不提示：不改（R4 定的）。
- [ ] **MH-10 保存时的期限会悄悄丢东西（解码 3 秒、贴纸 10 秒、字体 5 秒），编码却一直等；两个叫 `DECODE_DEADLINE_MS` 的常量意思不同**（CONFIRMED（部分），低）`render/stickerPictures.js`、`render/drawLayers.js`、`render/encodeCanvas.js` 等。推翻的一半：照片 3 秒的 `decodeWithin` 不丢东西，重构前就有；编码不设期限有理由。成立的：贴纸过期只留一句 `console.warn` 就不画，字体等 5 秒吞掉错误，存出的文件可能和舞台不同。去处：**RC1**（保存结果带上错过期限的贴纸、字体，界面给一句）；常量改名随手。 贴纸的一半做了（2026-12-22，RC1 的第二个 PR）：`saveDocument` 的结果带没画上的贴纸数（`missing`），保存后提示「已保存，有 N 张贴纸没能画上」，切图也是；`DECODE_DEADLINE_MS` 只剩一个。字体没做：`layerDrawer` 的 `missing()` 里有缺的字体，`saveDocument` 没用，`loadLayerFonts` 照旧 5 秒后吞掉；缺字体只在再次打开时提示。没打勾。
- [ ] **MH-19 原生保存失败退回画布，只有 `console.error`（sRGB、目录元数据）；`saveSlices` 里有一处查旧主进程的**（CONFIRMED（部分），低）`render/saveDocument.js`。推翻的一半：退回画布重构前就有，D9 接受；结果已带 `route`；「旧主进程」那一支查的是回答的形状。去处：**RC1**（和 MH-10 一起：结果带上退回的原因，走了画布时给一句不挡路的提示）。 RC1 没做，另开一个小 PR。
- [ ] **MH-13 为了不让 CI 的软件 GPU 饿死保存，改了产品动画（模板的点不动、转圈改成跳格）；LUT 保存在主线程上的 GPU 读回还在**（CONFIRMED（部分），低）`components/EditorHeader.jsx`、`components/frame/TemplateSection.jsx`、`e2e/183-editor-steady-animations.spec.js`。推翻的一半：卡住的根因 #620 修了；动画是产品负责人 12-13 批的、有量过的依据，183 守的是产品规则。成立的：`gradeCanvas` 仍在主线程读回，设计稿写「后续在 main 上另开」，没有排。去处：随手，最晚 R6（R6 改调色器的输入）：保存的调色先经 `inMemoryCopy` 读，像 `gradingInMemory` 那样。 R6 里做了、量了，没有留（2026-12-25）：4500 万像素停的时间从约 0.14 秒降到约 0.1 秒，1 亿像素反而从约 0.34 秒变成 0.82 到 1.06 秒，因为 worker 读回的像素要在主线程上放进内存里的画布；数和别的做法在设计稿第 11 节 R6 的「没做」。照旧开着。
- [ ] **MH-18 WebP 超过 24 MP 编码两次（页面一次有损，主进程再一次），门槛是一台机器的计时**（CONFIRMED（部分），低）`render/encodeOutput.js`。推翻的一半：重构前所有尺寸都编两次，R2 让 24 MP 以下只编一次；门槛是对着 45 MP 结构化克隆卡主线程 98 ms 的取舍，2026-12-01 的记录有。去处：不改（要改就整条换成可转移的缓冲或临时文件）。
- [ ] **MD-6 画布执行器的导出走计划之前的保存管线，视图走计划的矩阵**（CONFIRMED（部分），低）`render/executors/canvas2d.js` 的 `contentOf`（`renderContent` 加 `composeArtboard`）和 `paintPhoto`。推翻的一半：设计稿 6.4 为了保存逐字节不变有意留着。去处：不改（以后哪一步本来就要改保存的像素时，导出并进 `paintPhoto` 的 1 倍）。
- [ ] **MD-7 拆图有自己的一套出图，LUT 的次序和舞台不同**（CONFIRMED（部分），低）`state/useSplitPicture.js`。推翻的一半：它调计划、执行器和 ROI，不是另写；LUT 在切之后调是 8.9 和 #615 定的（预览的是各片文件）。去处：随手（和 `PlanCanvas` 共用 150 ms 的 `RESIZE_SETTLE_MS`）；其余不改。

### 编辑器状态、几何与小工具（main）

- [ ] **MH-17 编辑器的 hook 里手挑的依赖表（关 exhaustive-deps）；按 `sourcePath` 的重置 effect 在同一张照片换渲染件路径时清掉历史（N27）**（CONFIRMED（部分），低）`EditorOverlay.jsx` 的重置 effect、`state/useLayoutEnv.js`、`state/usePlanView.js`、`state/useFrameResources.js`。重构期间这类压制从 20 处到 41 处。推翻的一半：N27 重构前就有，只读过代码、没在界面复现；`sampledBoard(laid, layout)` 只按 `[layout]` 是注释写明的。去处：N27 落 **RC1**（RC1 要定载入 recipe 时什么算换照片）；其余的压制随手，没写理由的换成显式的键。 N27 的一半做了（2026-12-22，RC1 的第二个 PR，`state/useOpening.js`）；其余的压制还在，没打勾。
- [ ] **MH-20 产品代码里的轮询：保存的门每 100 ms 查一次换没换照片；边框放置每 30 ms 查一次色板，2 秒后拿 null 接着走**（CONFIRMED，低）`state/useEditorSave.js`、`state/useFramePlacement.js`。去处：随手（`settle()` 收一个换照片时触发的 `AbortSignal`，色板给 `whenRead()`）。
- [ ] **MH-25 时间和基准的常量各模块再声明一遍（`SETTLE_LIMIT_MS`、1920 的基准、适配重试 0.999）**（CONFIRMED，低）`state/useEditorSave.js`、`state/useLayoutEnv.js` 重声明 `state/frameEnv.js` 的 `SETTLE_LIMIT_MS`；`logoPlacement.js`、`state/useFramePlacement.js` 的 `TEXT_SIZE_BASIS` 等于 `doc/boxes.js` 的 `PX_PER_R`；`render/saveDocument.js` 的 `fitted()` 按 0.999 缩小重试三次。去处：随手（从 `frameEnv`、`boxes` import；各模块的去抖常量不是一个规则，留着）。
- [ ] **MD-10 文字的量法分在 DOM 和画布，排版框和命中框对大小写不一致**（CONFIRMED（部分），低）`render/drawLayers.js`、`doc/boardLayers.js`。推翻的一半：用 DOM 量是 3.7 定的，R5 选 B 让画布按页面排，C1 起量差 ≤ 0.015 css px；按输入的字还是大小写变换后的字量是 4.7 的决定；R5 起命中框不读排版框。去处：不改（181 逐字体比着；哪天不用 DOM 量，比如在 worker 里排版，再并）。
- [x] **MD-16 切片的限制和自定义比例的形状定义了两份**（CONFIRMED（部分），低，#837）`shared/editDocument.mjs` 的 `SLICE_COUNTS`、`SLICE_SIDES`，`splitMath.js` 的 `MIN/MAX_SPLIT_COUNT`、`MIN/MAX_CUSTOM_ASPECT_SIDE`；比例在文档里是 `{ w, h }`、在 `splitMath` 是 `{ width, height }`。推翻的一半：`fitSplitRect` 产品里在用。去处：随手（`splitMath` import 文档的限制，改用 `{ w, h }`）。
- [x] **MD-17 两个 `padEquals`，对 null 的语义不同**（CONFIRMED，低）`imageMath.js` 的缺的按 0；`state/editorStateModel.js` 的 null 只等于 null，`transition.js` 用这个。去处：**R6**（`editorStateModel` 那个随过渡层去掉，留按 0 补齐的那个）。 做了（2026-12-25，R6 的 `refactor(editor): v1's state and layers go, with the way between them and the document`）：只剩 `imageMath.js` 的一个，缺的按 0。
- [x] **MD-23 小工具重复：两个 `steady()`，`scaledSizes` 对 `scaledNodeSizes`**（CONFIRMED（部分），低）`src/utils/math.js`、`render/contentKeys.js`、`render/drawables.js`。推翻的一半：两个 `steady` 做的事不同（一个给像素长度取整到 1e-3，一个给缓存键递归取到 1e-6），是重名不是重复。去处：**R6**（`scaledSizes` 随 v1 的适配去掉）；`contentKeys` 的那个改名随手。 做了（2026-12-25，R6 的 `refactor(editor): the renderer takes drawn nodes`）：画法只用节点的 `scaledNodeSizes`（`doc/nodeSizes.js`），`contentKeys.js` 的那个改名 `keyed`。`scaledSizes` 还在，在 `layerSizeFields.js`，只给模板存的图层用（读在 `doc/resolveInstance.js`，写在 `doc/templateLayers.js`），那是存在磁盘上的格式。
- [x] **MD-21 贴纸的图载两遍、缓存两份（舞台的缓存、排版的环境）**（CONFIRMED，低）`EditorOverlay.jsx` 的 `stickerImageCache`、`state/useLayoutEnv.js` 的 `pictureSize`。R5 的计划有意都留（牵连排版）。去处：**U4**（图片图层要一个图库，`pictureSize` 读画的那份缓存；R5D-12 的两份等解码一起）。 做了（#744，4b4fd940、3df877cf）：`render/stickerPictures.js` 一个库，画、排版、保存等的是同一次解码；`frameLoaders.js` 的 `pictureSize` 问画的那份（`ready(path)`）。时限各算各的，晚来等的也等满自己那 10 秒。边框工具的缩略图另有一份，照片关掉时一起放掉（以前一直留着）。
- [x] **CR-5 舞台留着两个照片框（排版的、计划的），按使用方各换一遍，还带着排版的退路**（PLAUSIBLE，低，@7ab459a0）`EditorOverlay.jsx` 的 `windowView`、`screenOutputView.contentRect`、`screenImageRect` 每次渲染都算；C3 把一部分使用方挪到计划的放置，各自没计划时退回排版的框；`inPhotoWindow` 按两个内容框的比例换；裁剪、贴纸、AI 工具的 `PhotoCanvas` 按 `screenImageRect` 放；`getState().outputContentRect`（150 读）仍是排版的。不是 MD-2 或 R5D-4：是照片自己的框在舞台上存了两份。去处：**U6**（U6 重排舞台、去掉工具栏，`imageMath.js` 的舞台计算本来就在它的文件里：一个由计划来的照片框，只退一次，`windowView`、`PhotoCanvas`、`getState` 都读它）。 做了（#755）：`render/photoOnStage.js` 给照片和整张照片在舞台上的框，有边框时由计划来，没有时就是排版的那个对象，只退这一次；`windowView`、`screenImageRect`、`inPhotoWindow` 和各处的退路删了，`getState().outputContentRect` 是画出来的照片。输出的框仍由排版定（适配、平移、裁剪、格子的宽度），这一份不能由计划来。

### 边框、模板与颜色（main）

- [ ] **MD-9 模板的排版单位在两处算**（CONFIRMED，低）`render/frameRender.js` 的 `geometry`（经 `templateLayoutUnit`）、`doc/resolveInstance.js` 的 `resolveBuiltin`。重复的只有「和相机取大」这一条，`layoutRef` 共用；`frameRender.geometry` 的 `padPx`、`resolveCanvasPad`、`outW`、`outH` 算了就扔，只有 `testing/todaysFrame` 用。去处：随手（一个 `templateUnit(photoBox, camera)` 两边用，`geometry` 其余挪进 `testing/`）。
- [ ] **CR-6 「在后面的东西上看得清」（亮度 < 0.55）写在五个模块里，黑白配三种**（PLAUSIBLE，低，@7ab459a0）`doc/resolveInstance.js` 的 `overPhotoColors`、`logoPlacement.js` 的 `readableTextColor` 和 `readableLogoColor`、`state/useFramePlacement.js` 和 `doc/frameColors.js` 各内联一份。模板放在照片上的字、留白里的字、面板加的字按来路拿到不同的白和黑。去处：随手（一个模块管「亮度 L 上的字色」：阈值、两套调色板、阴影色，颜色先不变；要不要统一成一套是产品决定，改了是行为变化）。
- [ ] **MD-20 字体是否载好有四套机制，超时各不同**（CONFIRMED（部分），低）`render/drawLayers.js` 的 `loadLayerFonts`（5 秒）、`fontFaces.js` 的 `fontLoaded`、`state/useFrameResources.js` 的 `ensureFrameFontsLoaded`、`settle`（10 秒）。推翻的一半：大多是不同的事。成立的：边框预载和逐图层的载重叠；`frameGlyphs.js` 按 `document.fonts.check` 缓存，`fontFaces.js` 自己说装了同名字体时它不对（Outfit）。去处：随手（`frameGlyphs` 改用 `fontLoaded`；`ensureFrameFontsLoaded` 走和 `loadLayerFonts` 同一个加载器）。
- [x] **MD-27 已经去掉的重复，记一笔：`buildFrameLayers`、`apply_frame`、旧的保存**（CONFIRMED，无缺陷）`src/agent/applyFrame.js`、`doc/resolveInstance.js`。R1-a、R2 的 C8、D4 做完，产品代码里没有了，只剩注释和 `testing/`。去处：不改。

### MCP 与 Agent（main）

- [ ] **MH-15 后门的 `loadRecipe` 重写了 Agent 的 `recipeDocument`，量法和贴纸载法不同，e2e 159 拿 Agent 的输出对着它比**（CONFIRMED（部分），低）`editorTestApi.js` 的 `loadRecipe`、`src/agent/editRecipe.js`。推翻的一半：核心的换法（`docFromAgentRecipe`）共用；举的例子不对，MH-3 的补偿只在 `add_text`，不在 `edit_asset` 的 recipe。去处：**RC1**（RC1 让编辑器自己载 recipe，后门改调那条路，贴纸尺寸和字体的准备抽成一个共用的）。 RC1 没做：`loadRecipe` 收的是 `edit_asset` 的简写，不是存下来的文档，仍自己解码贴纸、载字体；没打勾。
- [x] **MD-15 MCP 渲染工具的 `recipeError`、`qualityOf` 抄了别处的逻辑**（CONFIRMED，低）`electron/mcp/tools/render.js` 的 `qualityOf`（缺省 92，1 到 100 的整数）和 `recipeError`（注释说是用它自己的话重说 `doc/agentRecipe.js` 的拒绝）；`electron/ipc/saveFile.js` 另有一个 `qualityOf`，报错不同。在主进程先查有理由（RAW 渲染慢），但规则是抄的。去处：**RC1**（RC1 给 `edit_asset` 加 `recipe` 参数和它的拒绝；规则放进 `shared/` 的一个 .mjs，三处 import）。 做了（2026-12-22，RC1 的第一个 PR）：两处的规则和措辞在 `shared/saveQuality.mjs`。
- [x] **MD-18 默认的 JPEG 质量 92 或 0.92 写了 12 处**（CONFIRMED，低）`shared/editDocument.mjs`、`render/encodeOutput.js`、`electron/ipc/saveFile.js`（三处）、`electron/ipc/overwrite.js`、`electron/mcp/tools/render.js` 等。去处：**RC1**（和 MD-15 一起：`shared/editDocument.mjs` 导出 `DEFAULT_QUALITY`，到画布那一边再换成 0 到 1）。 做了（2026-12-22，RC1 的第一个 PR）：`DEFAULT_QUALITY` 在 `shared/saveQuality.mjs`；另有两处 95（`add_text`、`crop_assets` 的比例模式）不是默认质量，照旧。
