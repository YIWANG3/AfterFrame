# AfterFrame Agent Native 设计：内嵌 MCP Server

### 工具标题与操作提示（#449）

客户端每次调用 `tools/list` 都会拿到当前界面语言的 `title` 和 `annotations.title`。工具名、调用方式和权限保持不变。添加工具时，在定义里填写 `effect`，并在 `src/i18n/locales/{en,zh-CN}/mcp.json` 里用工具名添加标题。

| 工具能做的操作 | effect | readOnlyHint | destructiveHint |
| --- | --- | --- | --- |
| 只查询，例如查看选片 | read | true | false |
| 只新增，例如导出副本或生成编辑版本 | add | false | false |
| 可能改变已有数据、选择或任务状态 | modify | false | true |

按工具支持的全部参数判断。例如 `manage_collections` 可以删除合集。`search_assets` 按原件是否缺失筛选时会更新文件状态，还可能合并跨磁盘移动产生的两条记录。这两个工具都用 `modify`。提示供客户端展示和判断风险，不能替代授权检查。

### MCP 单段文字（#524 F5）

`add_text` 把参数转为 `edit_asset` 的一层文字，共用字体加载、排版、`saveDocument` 和版本登记。字体、行距、抗锯齿和编码随编辑器，中文等缺字的回退也和编辑器一致。

- `x`、`y` 仍指文字块中心，默认 (0.5, 0.9)。`align` 只决定块内各行的对齐方式，默认居中。
- `add_text.size` 仍按解码后正向图片的**高度**计算，默认 0.05。取整后至少 8 px，再除以实际宽度转成 `edit_asset` 的字号。`stroke_width` 仍是像素，默认取字号的 5% 并取整，至少 1 px，显式传 0 可关闭描边。两处取整都在正好半像素时取偶数。默认白字黑边，`opacity` 默认 1，限制在 0 到 1，按编辑器的百分比精度绘制。两个入口都支持短十六进制颜色和带透明度的十六进制颜色。
- 仍在 `derived/` 下生成 `*_text_<8 位随机码>`，返回原件和新版本的 ID、登记路径与缩略图地址。JPEG、PNG、WebP 保留格式，质量参数为 95（PNG 忽略）。其他可读格式按编辑器规则存 JPEG。还返回 `width`、`height`、`source`，RAW 配对、转码、画布上限和 `smaller` 都沿用 `edit_asset` 规则。
- macOS 关闭最后一个窗口后，MCP 仍可用，但没有地方画。`add_text`、`edit_asset`、`apply_frame`、`render_collage` 和 `get_editor_capabilities` 都先看窗口在不在（`electron/agentBridge.js` 的 `requireWindow`），不在就报 `App window is not available`，不查照片、不渲染 RAW、不写文件、不登记。渲染报错或超时直接返回错误，不换一种画法再试，避免同一请求登记两个版本。

### 已保存的编辑，读回来再改（RC1 P2-C8）

一次编辑和成品一起存在图库里（docs/edit-document.md 第 9 节）。`get_edit_recipe` 读，`edit_asset` 的 `recipe` 交回来。

- **`get_edit_recipe(asset_id)`**：成品的 id，不是原片的。返回 `{ asset_id, sources, recipe, read_only, output_changed, slice }`。
  - `sources`：`[{ sid, asset_id, via, in_use, missing, changed }]`，第一个总是原片，后面是用它做出来的图：AI 重绘，或者存为新版本的那张。`sid` 是它在配方里的名字（原片是 `s1`）；`via` 是怎么做的，`repaint` 或 `flatten`（新版本），原片是 `null`；`in_use` 是这次编辑现在画在哪一张上。`missing` 是它现在读不到（不见了、所在的盘没连上，或不在图库里）；`changed` 是它和编辑时不是同一个文件了，读不到时为 `null`。配方读不懂时 `via` 和 `in_use` 都是 `null`。
  - `recipe`：存着的整个信封，原样；只多一处：跟着照片信息走的文字（`bind`），`bind.resolved` 里写上它当时显示的字，好让 `edit_asset` 看出字是不是被改过。`read_only`：`null`，或 `{ reason, at }`，新版 App 存的、这台电脑画不了的、读不懂的；`at` 是配方里的位置。
  - `output_changed`：成品后来被别的软件改过，配方就不是它的全部了。`slice`：切图里的哪一片 `{ index, count }`，配方是整张的。
  - 没有配方时 `recipe: null`，`note` 说为什么，不报错；图库里没有这个 id 才报错。
- **`edit_asset(asset_id, recipe)`**：`recipe` 是上面那个信封，或只是其中的 `doc`；和 `geometry`、`canvas`、`layers` 二选一。画在哪张上：
  - `asset_id` 是成品、配方是它原片的：从原片重画，`rebased: true`，加 `original_asset_id`。画在成品上，同一次编辑就叠了两遍。
  - `asset_id` 就是原片：直接画，出来的一样。
  - 别的照片：把这次编辑套到那张上。长宽比差出 0.5% 就报错，写明两边的比例。
  - 配方的 `sources` 里有做出来的图（`via` 不是 `null` 的）：只能和读出它的那个成品的 `asset_id` 一起交回来，每一个都要是那个成品存着的，路径和指纹以图库的为准。可以换用其中另一个（改照片节点的 `source.sid`；形状不同时，裁剪和照片上的图层还是那些分数，按换上的那张算），可以去掉不用的（`sources` 和照片的 `sourceVersions` 一起去掉），不能加。像素从在用的那一张读，结果还是原片的一个版本，EXIF、边框里的相机信息都是原片的，`source` 说的是在用的那张；原片只要还在图库里，文件不在也能画（EXIF 从成品读；成品也不在时照样画，`note` 说新文件里没有相机、日期和地点）。要套到别的照片上，先改回只有 `s1` 一个来源。
  - 改字就改 `text`：带 `bind` 的文字，`text` 和 `bind.resolved` 不一样就是 Agent 自己写了字，解除绑定，和编辑器里打字一样；没改就继续跟着照片信息走，套到别的照片上也是。边框里的字改边框实例的 `overrides[元素的 key].text`，不改 `components` 里的模板。
  - 相机 logo（`brand-logo`）总是拍这张照片的相机的，套到别的相机拍的照片上也是。照片旁边的，排版时按照片去找；照片上的，存的是当时那台相机的 logo 图，画的时候换成这张照片的相机的，大小和旁边的一样按 logo 的形状算（看起来一样重），中点、颜色照旧。这台相机没有 logo，就和旁边的一样什么都不画（图层隐藏），`note` 会说。相机相同，或者照片没写是哪台相机拍的，原样画。
  - 文字、图片和形状可以在组里：`{ id, type: "group", kind: "group", name, opacity, children }`，照片上（照片的 `children`）和画板上都行，组里可以再有组。组只有名字、显示、锁和 `opacity`（整组先画好再乘，0 到 100），没有自己的位置、大小、角度：每个孩子还是用自己那一侧的 `anchor` 或 `place`。把图层或整个组搬到另一侧，里面的每一个都要换成那一侧的，原来的删掉。边框和蒙层不能放进组里；空的组、会裁切的组（`kind: "clip"`）放在哪都不收。
  - 形状是 `{ id, type: "shape", shape, width, height, fillColor }`，`shape` 是 `rect`、`ellipse`、`triangle`、`polygon`、`star`、`line` 或 `arrow`，大小和字号一个单位。直线和箭头只有 `width`（长度），颜色是 `strokeColor`。
  - 加的图片（贴纸、抠图、从文件来的，照片上的和旁边的都算）可以有自己的裁剪、LUT 和圆角，字段和照片节点的一样：`geometry`、`adjustments`、`style.radius`。LUT 写成 `{ id, kind: "lut", v: 1, strength, lut: { id, name } }`，`strength` 是 0 到 1。logo 和手写字没有这些。
  - LUT 先按 id 找，再按存着的指纹找：文件挪了地方、换了名字，还是那个 LUT。同一个 id 的文件改过的，照现在的画，`note` 会说，图片上的按图层 id 列出来。
  - `format`、`quality` 不给时用配方自己的。切图那一片的配方画的是整张，`note` 会说。
  - `note` 也会说成品上看不见的东西：没有字的文字（绑定的信息这张照片没有）、整个在画面外的图层、没有 logo 可画的相机，按图层 id 列出来；还有写文件时画不出来的图片有几张、读不出来或者画不出来的 logo 有几个（`apply_frame` 的每一行也是）。
- **`apply_frame` 用在有配方的成品上**：从原片（或编辑画在上面的那张重绘、新版本）重画，拿掉旧边框换上新的，保留用户加的文字和贴纸，`rebased: true`；没给的选项按新模板的。画不成时照以前那样给整张图加框，`rebased: false` 加 `reason`：在用的那张不见了或改过（说清是原片、重绘还是新版本）、原片不在图库里、成品改过、有图或 LUT 找不到、边距和边上的字不是模板的（Agent 自己加的白边和说明就是）、它的原片自己就带边框。切图里的一片报错，给出原片的 id。没有配方的照片，调用、结果和像素都和以前一样。
- **`show_in_app` 的 `editor`**：返回 `opened`（`editor`，什么都没打开时为 `null`）、`editing`（`original` 或 `file`）、`reason`（为什么打开的不是原片，一句话；编辑画在重绘或新版本上时，说的是那一张）。
- `edit_asset`、`add_text`、`crop_assets`、`apply_frame` 都存配方；存不下时文件照常保存，结果里有 `recipe_error`。

Agent 交来的配方一律不信（`electron/mcp/givenRecipe.js`）。读照片之前先查，不对就报错，写明在配方的哪个位置（如 `recipe.doc.artboards[0].children[0].adjustments[0]`），什么都不写：

- 大小（256 KiB）和嵌套深度；结构按 `shared/editRecipe.mjs` 的 `readRecipe`；重复的 id。照片、来源、边框实例的 id 改成 App 用的 `photo`、`s1`、`frame`，引用它们的地方一起改；来源不止一个时，来源的 id 要和读出来的一样。
- 图片只收 `{ kind: "file", path }`（绝对路径，图库允许显示的文件夹里的）和 `{ kind: "asset", sha1, ext }`（图库里留着的那份，内容核对过哈希）；`blob`、相对路径、不是 40 位十六进制的 `sha1` 都拒绝。`asset` 自带的 `path` 不看。
- 配方里说的原片路径、方向一律不用，问图库要。指纹只用来说一句：原片已经不是编辑时那个文件了，写在 `note` 里，用成品的 id 或原片的 id 都会说。
- 画不出来的不会悄悄少画：还没做的调整（`exposure` 等）、同一张图上的第二个 LUT、带蒙版的 LUT、logo、手写字和边框里的 LUT、用户没有的 LUT 或 logo、没写大小的图片（照片上的只看 `scale`，边距里的看 `width`、`scale`、`height`）、没写宽高的形状（直线和箭头只看 `width`），都报错。文字缺字体、字号、颜色时按编辑器新建文字的默认值。
- 写了却不起作用的也报错，并说该写什么：别的工具的字段名（`content`、`size`、`color`、`font`、`x`、`y`、`path`、`src`、`stickerPath`、`outline`，还有写成对象的 `glow`、`shadow`）、没有 `text` 的文字、0 到 1 之间的不透明度（配方里是 0 到 100）、没有 `gradient` 的渐变底色、照片本身的不透明度和隐藏、照片上的图层还留着 `place`、旁边的还留着 `anchor`、照片以外的图片里放了图层、组里没有图层或者组自己写了位置和大小、边框模板里没有的 `overrides` 键、给 `brand-logo` 指定相机（它总是拍这张照片的相机）、`bind` 指向照片以外的图层。颜色和机模要页面才知道，由 `src/agent/checkDocument.js` 在读照片之前查：颜色是 `#rrggbb`，机模是 `frame_cameras` 里有的。
- 报错里的代码都带一句话，说这个位置该写什么（`electron/mcp/recipeWords.js`）。
- 主体后面的图层要景深：算不出来就报错；成品当初就是没有景深存的，配方会记着，那就照当初画在前面，`note` 会说。
- 带 LUT 的 RAW 从中性渲染出发，和编辑器一样；渲染不出来就报错。Windows 上 RAW 不能套 LUT，直接报错。成品当初是带着 LUT 从相机自带的预览存的（那时渲染失败，或还没好），重画时还是从预览出发，不会换一种颜色；LUT 是 Agent 新加的，或这次编辑套到了别的 RAW 上，才用中性渲染。
- 同一条路径的贴纸被别的软件重写过，画的是现在的文件：每次保存各读一遍，不用 Chromium 记着的那份。

渲染端在 `src/agent/layerDocument.js`（把一份文档配齐要用的东西再存）和 `src/agent/reframe.js`（能不能换边框、怎么换），能不能打开的判断和编辑器共用 `openRecipe`。

> 状态：2026-12-29 搜索重做（[search.md](search.md)）：`search_assets` 的 `semantic` 改为和搜索框同一个搜索，先读出条件，再合并文字和画面，回答里的 `pictures` 说明画面有没有参与；没装画面模型也能用。`query` 改为按词匹配，`cat` 不再找到 location。智能合集的 `rules.query` 也按词匹配。

> 状态：2026-12-28 编辑器布局重排（`feat/add-bar`，docs/edit-document.md 3.7、9.5、第 11 节「布局重排」）：工具没有增减。`edit_asset` 的 `recipe` 和 `get_edit_recipe` 给的配方里可以有形状，加的图片可以有自己的裁剪、LUT 和圆角，照片上和旁边都行；以前形状和图片上的 LUT 报错。【行为变】LUT 挪了地方以后按内容找得到，以前报没有这个 LUT。改了主进程，拉下来后要重启 dev。

> 状态：2026-12-23 U4（#744，docs/edit-document.md 8.10、9.5、第 11 节 U4）：工具没有增减，还是 41 个。一次编辑可以画在照片的 AI 重绘或者新版本上：`get_edit_recipe` 的 `sources` 列出每一张，`edit_asset`、`apply_frame` 从在用的那张画，`show_in_app` 的 `reason` 说清是哪一张；细节见上面「已保存的编辑，读回来再改」。【行为变】`repaint_asset` 对 RAW 送的是编辑器编辑它用的那张图（第一次可能要渲染几秒），参考图里的 RAW 也是，以前把 RAW 文件原样送给服务商；结果和这张 RAW 配对，自己开一个版本栈。它用在编辑过的成品上，重绘的还是那个成品，不动它的配方。【行为变】`get_asset` 的 `repaint_history` 最新的在前，以前最旧的在前；每条多了 `job_id` 和 `finished_at`（做出来的时间；`created_at` 是起任务的时间，都是 UTC），RAW 也有了，文件改过名的也认得出是用什么提示词做的；`parent_asset_id` 是照着哪张做的，听做它的那个任务，不看文件名：可能是图库里已经没有的一张，不知道时是 `null`。【行为变】RAW 的重绘不再归到另一张同名的照片名下（旧版本已经归过去的还在那一栈里，`parent_asset_id` 写的是那张 RAW）；照片移出图库又加回来，以前做的重绘还在。`get_job_status`、`list_active_jobs` 的重绘任务多了 `origin`：`{ assetId, path }`，是给哪张照片做的，别的任务是 `null`。同时只有一个重绘在跑，正在跑时再调，不起新的，返回的是正在跑的那个任务：`already_running: true`，`job_id` 是它的，`note` 说没有起新的、那一个是哪张照片的（路径和 `asset_id`；就是这张照片的也说），等它完了再调一次。【行为变】以前这时的返回和起了新的一样。起了新的，`already_running` 是 `false`。送出去的图先转正，HEIC、TIFF 一类转成 JPEG，长边不超过 4096、不超过 2.5 MB，色彩配置文件留着；服务商答的不是能读的图，任务失败，不留文件，以前会存成打不开的版本；照片的文件夹不在或者写不进时，不请求服务商就报错；服务商答的错误是 JSON 时，任务的 `error` 只留里面的那句话。Agent 重绘的是编辑器里开着的照片时，AI 重绘面板里看得到它在跑，做完列出来，不会自己用上。【行为变】`cancel_job` 对还没做完的重绘报错，说停不下来、会做到底，不动那个任务：以前答 `cancel_requested: true`，其实照样做完、照样收费。`pause_job` 也一样报错。改了主进程和 sidecar，拉下来后要重启 dev。

> 状态：2026-12-23 U3（#721，docs/edit-document.md 9.5、第 11 节 U3）：工具没有增减。`edit_asset` 的 `recipe` 和 `get_edit_recipe` 给的配方里可以有组，照片上和旁边都行；以前有组的配方报错。【行为变】图层留着另一侧的位置、照片以外的图片里放了图层，`edit_asset` 报错，以前不报。改了主进程，拉下来后要重启 dev。

> 状态：2026-12-22 RC1 的第二个 PR（docs/edit-document.md 第 9 节、第 11 节 RC1）：41 tools。新增 `get_edit_recipe`；`edit_asset` 加 `recipe`；`get_asset` 多了 `edit_source`。【行为变】`apply_frame` 用在有配方的成品上是换边框，以前是在旧边框外面再加一层；以前存的成品没有配方，还是再加一层。【行为变】`show_in_app` 的 `editor` 多了 `editing` 和 `reason`，有配方的成品打开的是原片。细节见上面「已保存的编辑，读回来再改」。改了主进程，拉下来后要重启 dev。

> 状态：2026-12-22 RC1 的第一个 PR（`fix/rc1-geometry`，docs/edit-document.md 第 11 节 RC1）里和这几个工具有关的：
>
> - `crop_assets` 的 `ratio` 模式改在主进程切，和 `rect`、转向一条路（`electron/mcp/cropGeometry.js`），sidecar 的 `create-derived` 命令删了。因此（【行为变】）：RAW、HEIC、PSD 也能按比例切，以前报错；TIFF、GIF、BMP 出 JPEG；带方向标签的 WebP 按编辑器看到的方向切；每行结果都带 `width`、`height`、`source`。
> - `crop_assets` 的参数先查完再读照片，不对就整个调用报错：`quarter_turns` 不是整数、`rect` 缺 `w` 或 `h` 或不大于 0、`ratio` 或 `gravity` 不认识。整个在照片外面的 `rect` 那张报错，以前左边、上边的会切成别的地方（【行为变】）。
> - 半个像素的取整和编辑器一样了：边正好落在半像素上的框可能比以前长 1 px。
> - 拉直过（`free_angle`）、没裁剪、又带文字、LUT 或边距的 `edit_asset`，切的位置比以前挪了最多 1.4 px，和不带它们时切的是同一块（【输出变】）。
> - 没有应用窗口时 `add_text` 报错，不再用 sidecar 的 Pillow 和系统字体画一张（【行为变】）。那套画法连同 Python CLI 的 `add-text` 一起删了，文字只剩编辑器一种画法。
> - `edit_asset`、`apply_frame`、`render_collage` 没有窗口时本来就报错，现在一上来就报：以前 `edit_asset` 先把 RAW 渲染完（几秒）、`render_collage` 先生成 RAW 的 HD 预览才说。`apply_frame` 和 `render_collage` 以前给每张照片、每一页各一条同样的错误，现在整个调用是一条错误（`isError`）。
> - 默认质量 92、质量的检查和配方的拒绝理由在 `shared/saveQuality.mjs` 一处，主进程、MCP 和渲染端共用，`electron/mcp/tools/render.js` 里不再有自己的一份。
> - `edit_asset`、`crop_assets`、`apply_frame`、`render_collage` 的文件名结尾从毫秒时间换成时间加 5 位随机数，两位一组，如 `IMG_1_edit_17_97_95_72_33_48_87_63_30.jpg`（`electron/mcp/tools/shared.js` 的 `nameSuffix`）：同一毫秒里的两个调用以前同名，后一个盖掉前一个。时间在前，同一种工具出的按名字排就是先后顺序；两位一组，按清单找图（三位起）不会撞上；只用数字，因为 sidecar 按文件名找 RAW 时会去掉 `_edit_` 后面的数字（`metadata.py` 的 `stem_key`），带字母就找不到了。`crop_assets` 的 `ratio` 模式还是 `_crop_`（以前是 `_crop4x3_<8 位随机码>`）：原图移出图库再加回来时，sidecar 靠它把裁剪放回原图下面。RAW 的除外，是 `_edit_`：它自己是一组的第一张，叫 `_crop_` 会被放到别处同名的 JPG 下面。`add_text` 和 `repaint_asset` 本来就是随机码，没变。

> 状态：2026-12-18 R5（`feat/r5-layer-canvas`，#625，docs/edit-document.md 第 11 节 R5）改了编辑器画字的方法，编辑器画出来的字都跟着变（【输出变】，同一份参数再出一次和上次不一样，已经存下的文件不变）：
>
> - 所有经编辑器出图的字（有窗口时的 `add_text`、`edit_asset`、`apply_frame` 的模板字）变细、下移：画布设 `geometricPrecision`，没有 macOS 的字体平滑，和编辑器舞台上的字一样细；基线照页面，按字体比原来低 0.06 到 0.13 em（Outfit 0.076、Inter 0.068、Noto Sans SC 0.06、Space Mono 0.13）。Playfair Display、Caveat 和页面一样宽。不转的字落在整像素上。下划线、删除线从字母基线量。
> - `edit_asset` 左对齐、右对齐的字不再偏出一整个块宽：块以 `x` 为中心，和编辑器显示的一样（以前 `alignOffsetX` 的符号反了）。同一处改动让渐变落在块的中间，这只到编辑器和模板里的字：`edit_asset` 的字没有渐变。
> - `add_text` 的文件位置不变：它以前在 `src/agent/editRecipe.js` 里补偿了这一下，补偿和那个错一起删了。
> - 存图语料里 `apply_frame` 5 份全变、`edit_asset` 10 份里 7 份变，`crop_assets` 3 份都没变。
> - `edit_asset` 的参数里没有大小写和渐变，所以 R5 的标题大小写（按 `Intl.Segmenter` 分词）和没给角度的渐变按 90° 画两条到不了 MCP；内置模板也没有标题大小写的字。
> - 工具的参数、返回和说明都没改；`electron/mcp/` 没动。

> 状态：2026-12-05 R2 渲染计划（`feat/render-plan`，docs/edit-document.md 第 11 节 R2）：`edit_asset`、`apply_frame` 不再有自己的画法，都建编辑器的图层文档、用编辑器自己的保存（`saveDocument`）画和存，Agent 做出来的和用户在编辑器里存的是同一张。`edit_asset` 在渲染端由 `src/agent/editRecipe.js` 建文档（`recipeDocument`，3.13 的规则）再存（`saveRecipe`），e2e 159 把同一份配方载进编辑器存，两个文件平均差 < 1；`apply_frame` 在 `src/agent/applyFrame.js`（`saveFrame`）：空配方的照片文档，套上模板，选项变成边框面板的命令（`src/agent/frameOptions.js` 的 `frameOptionsToCommands`），等字体、logo、机身图都到了再排版（`state/frameEnv.js` 的 `settle`），再存。看得到的变化：
>
> - `edit_asset`、`apply_frame` 都收 `quality`：JPEG 质量，1 到 100 的整数，缺省 92（以前固定 92）；PNG 不管；越界或不是整数直接报错，不夹（两个工具共用 `electron/mcp/tools/render.js` 的 `qualityOf`，在问渲染端之前查）。`crop_assets` 没有 `quality`，仍按 92 写（`export_assets` 的 `quality` 是另一个工具的，没动）。
> - RAW 能编辑了：`edit_asset`、`apply_frame` 和 `crop_assets` 的矩形 / 旋转 / 翻转模式（mode 2）都从编辑器编辑这张 RAW 时用的那张图出发（`electron/rawEditSource.js` 的 `editSourceFor`）：HD 预览就是 RAW 原尺寸时用它，不然把 RAW 渲染成全尺寸，第一次要几秒（M3 Mac 上 45 MP 约 1 秒，渲染结果留着，下次直接用）。结果和编辑器存一张 RAW 的编辑一样：与这张 RAW 配对、带它的 EXIF、自己开一个版本族（以前 RAW 直接报错）。
> - `edit_asset`、`apply_frame` 和 `crop_assets` mode 2 的每个结果都说是从哪张图做的：`source` 是 `original`（文件本身）、`hd`、`full-render` 或 `transcode`（HEIC、PSD、TIFF 从 App 给它做的 JPEG 出发：`crop_assets` 是 sharp 读不了的时候切它，`edit_asset`、`apply_frame` 是在画布上画的时候画它）；渲染失败、或 RAW 文件不在盘上（外接盘拔了）退回 HD 预览时多一个 `source_error`，连 HD 预览也没有就报错。RAW 的渲染缓存除了最近的 6 张，10 分钟内用过的都留着：几个调用一起跑时，先拿到的渲染不会被后来的删掉。
> - 超出画布能画的（总共 16384 × 16384 像素，或一边 65535 px），`edit_asset`、`apply_frame` 的结果按能画的最大尺寸、同样比例画，并且说明（`smaller`：实际存下的尺寸，比照片按编辑本来的尺寸小），和编辑器的提示一样；`edit_asset` 的结果也给 `width`、`height`。照片自己的像素就超过上限时照片也画得进去（以前画布什么都不画）。
> - RAW 的结果 EXIF 取 RAW 的，XMP 取画它的那张图的（RAW 的 XMP 里是 Camera Raw 的调整和裁剪，带进成品会被别的软件再套一遍），画布和主进程两条路一样；编辑器里存 RAW 的另存为也是这样。带 `free_angle` 的结果（`edit_asset`、`crop_assets`）也保留原图的 EXIF、XMP，颜色按原图的色彩配置转成 sRGB，和不拉直的一样（以前一样都不带）。
> - 问渲染端之前先查：`edit_asset` 的 `quarter_turns` 不是整数、图层类型不认识、文字没字、贴纸没路径，直接报错，不先渲染 RAW；`apply_frame` 的模板和选项在读任何照片之前查一次，不对的话每个结果都是这条错误，一张都不渲染。
> - `edit_asset` 画的和编辑器一样，有三处和以前不同：留白里的图层画在照片上所有图层之上，不管配方里的顺序；`quarter_turns` 不是整数时报错，以前照画成斜的；裁剪超出照片时保持要的尺寸，照片外 JPEG 是黑的、PNG 透明、有留白时是底色，以前只改几何时被截短。只给 `free_angle` 时输出和以前一样。
> - `apply_frame` 用编辑器的颜色规则：留白里的字和 logo 按留白的底色变浅或变深，盖在照片上的按身后的像素用黑或白（以前模板在自己底色上选的浅灰保留，现在跟编辑器一样重新算）；压在照片上的模板 logo 的淡阴影照旧（R2 起编辑器里也有了）。用照片做的底色（`blur`、`palette`）换掉模板的纯色底时，照片同时得到圆角、阴影，模板没有留白的给一圈留白，和编辑器边框面板一样（同一个命令：`doc/canvasCommands.js` 的 `setBackground`）；明确给了 `photo_corner`、`photo_shadow` 时以给的为准。`ratio` 给的画布是精确的比例，补的那一边常和以前差 1 到 3 px（9:16 的长条约 10 px）；裁剪和比例只差一个像素以内、又没有留白的那一轴不补。字体、logo、机身图最多等 10 秒，到时没齐就报错、什么都不存。背景写成 `{ kind: "solid" }`，不再写 `type: "solid"`。
> - 文件写出来了却登记不进目录时报错并删掉那个文件（错误末尾写明），不再返回一个 `new_asset_id` 为空的成功；渲染端没按时回答的不删（它可能还在登记）。
>
> 工具数、参数名、`get_editor_capabilities` 都没变；服务端说明（`electron/mcp/server.js` 的 SERVER_INSTRUCTIONS）没改，`electron/mcp/skill/SKILL.md` 只在出图那一行加了 `quality` 和 RAW。改了主进程，拉下来后要重启 dev。

> 状态：2026-12-04 `edit_asset` 的描述和 schema 说清单位，行为不变。位置是整张照片（按 quarter_turns 转过、翻过之后，不算 free_angle，裁剪之前）的比例：裁剪框的 x、y、w、h 和图层的 x、y，图层可以在裁剪框外、落进留白；文字 `size`、贴纸 `scale` 是这张照片宽度的比例，描边宽度、外发光半径、阴影的 x、y、模糊以这张照片宽度的 1/1920 为单位；留白 `pad` 是裁剪后照片短边的比例。`canvas.scrim` 写进 schema（以前没声明，服务端照样透传，e2e 28 查过存出来的文件）：盖在裁剪后的照片上、不盖留白、在图层之下的一层蒙版，`mode`（solid / gradient，默认 gradient）、`color`（solid 用，默认 #000000）、`opacity`（0–100，默认 100）、`gradient`（`angle` 0 朝上、默认 180；`stops` 每个 `pos` 0–1、`color` #rrggbb、`opacity` 0–1；默认黑色从 0 到 0.7）、`edge`（bottom / top / left / right，默认 bottom）、`coverage`（0–1，裁剪后照片高（top / bottom）或宽（left / right）的比例，默认 1 即裁剪后的整张）；边框模板的 `{ edge, from, to, height }` 也认，没写进 schema。服务端不按 schema 校验参数，声明它不改变任何调用（`electron/mcp/editAssetScrim.test.js`；schema 列的值与 `normalizeScrim` 读的一致：`src/agent/editAssetScrim.test.js`）；先按 schema 校验参数的客户端会拒掉 `scrim: null`（今天等于没有蒙版）、写成字符串的数（`opacity`、`gradient.angle`）和列表外的 `edge` / `mode`（今天退回 bottom、gradient）。

> 状态：2026-12-01 设置 → 集成一键接入（`electron/ipc/agentClients.js`，文本改写在 `electron/mcp/clientConfigs.js`，找和调用 `claude` 命令在 `electron/mcp/claudeCli.js`，e2e 122）：Claude Code、Codex、Cursor 各一行，「添加」把服务加进客户端的配置，同时把 `electron/mcp/skill/SKILL.md` 装进它的 skills 文件夹（`~/.claude/skills/afterframe` 等），「移除」两样都拿掉。**Claude Code 走它自己的 `claude mcp add / remove --scope user`，`~/.claude.json` 只读不写**（每个开着的会话都在重写这个文件，外部改写可能盖掉会话刚写的内容）；找命令先看常见安装位置（`~/.local/bin`、Homebrew、npm、bun），再问登录 shell；找不到就把命令复制给用户去终端跑，窗口重新获得焦点时重读状态。Codex（`~/.codex/config.toml`）和 Cursor（`~/.cursor/mcp.json`）直接改文件：先在旁边留一份 `<文件>.afterframe-backup`，再写临时文件改名替换，保留权限，软链接改它指向的那个；只动 AfterFrame 自己那一项（同名或地址指向本服务的都算，手动注册成 afterframe-prod 的也认），TOML 按行改、不重排，内联表或点号键的不碰、报出来。skill 文件夹里有 `.afterframe-skill`（装的那份 SKILL.md 的 sha256）：分得出「这一版」「AfterFrame 装的旧版、没人动过」「用户改过或不是我们装的」；打包版启动时把第二种换成新版，第三种不自动换，替换或移除前都先存一份到 `<userData>/agent-skill-backups/<客户端>/`。打包版注册名 `afterframe`、开发版 `afterframe-dev`（`getStatus().name`，和端口一样分开）；原来的复制片段收进「手动配置」。e2e 用 `AFTERFRAME_AGENT_HOME` 换掉 home、`AFTERFRAME_CLAUDE_CLI` 指定（或关掉）`claude` 命令，不碰真的配置、不跑真的命令。CLAUDE_CONFIG_DIR / CODEX_HOME 设了就跟着它们走。路线图里「设置页复制 MCP 接入配置」这一项就此做完。

> 状态：2026-11-30 补上最近几个功能的 MCP 缺口 —— 40 tools。新增 `get_library_stats`（统计页 #296：sidecar `catalog-stats`，条件同 search_assets 的 `filters` 加 `folder`，`sections` 只取需要的部分；query / status / geo 统计页不认，直接报错）、`find_by_list`（按清单找图 #274：sidecar `find-by-keywords`，逐个编号给命中数，汇总 `asset_ids` / `not_found` / `several` / `too_broad`；范围是 status、手动或智能合集、磁盘文件夹之一）。`apply_frame` 加 `background`（blur / palette / #rrggbb）、`background_blur`、`ratio`（W:H 或 none）、`photo_corner`、`photo_shadow`、`camera`（只给机模模板），用法同编辑器边框工具（#320 #334 #335）；换成纯色底时边上的字和机身 logo 按编辑器同一条规则（logoPlacement.readableTextColor）改成看得清的颜色，模板原本就在自己底色上选的浅灰保留（2026-12-05 R2 起不再保留，按编辑器的颜色规则重新算，见最上面一条）；用户自己存的模板不收这些选项。`get_editor_capabilities` 多了 `frame_ratios`、`frame_cameras`。实现在 `src/agent/frameOptions.js`（2026-12-05 起它只把选项变成边框面板的命令 `frameOptionsToCommands`，画和存交给编辑器的保存，用照片做底色时的留白、圆角、阴影由 `setBackground` 给，见最上面一条）。

> 状态：2026-11-28 `delete_assets`：AfterFrame 自己在图库 `derived/` 里生成的文件（编辑、拼图、边框）随记录一起移到废纸篓，和界面上的「从图库移除」一样；导入的原文件仍然不动（`electron/derivedFiles.js`，docs/review/2026-11-27-磁盘只增不减.md）。

> 状态：2026-11-27 「缺失的原文件」从单独的位置改为筛选项：search_assets 与 manage_collections 的 rules 加 `missing`（true / false；sidecar facet `missing`，db/facets.py，按 `assets.exists_on_disk`；带它的浏览第一页先校验整个图库），status "missing" 仍可用。

> 状态：2026-11-17 同拍 RAW+JPG（schema 15，docs/raw-jpg-pairing-plan.md）：合并时搜索只返回 JPG，记录带 `raw_pair_path`、`has_raw: true`；update_assets / delete_assets 等写操作在 sidecar 分发处自动带上合并的 RAW，工具不变。

> 状态：2026-11-23 宠物识别（schema 16，docs/pet-recognition-design.md）：猫狗和人放在同一套人物组里，组多了 `subject`（person / cat / dog）。`list_people` 加 `subject` 筛选（person / pet / cat / dog），`index_people` 加 `include_pets`（false 时这次不认宠物，默认跟随用户设置），`search_assets` 与 manage_collections 的 rules 加 `pets`（any / cat / dog / none，sidecar facet `pets`）；`people: with_faces` 只算人。tool 数不变。

> 状态：2026-11-18 合集与文件夹拆开（docs/collections-and-folders-design.md）：工具描述和 initialize 的领域模型里，手动「文件夹」改叫 manual collection（参数名 `collection_id` 等不变），新增 FOLDER 一段（磁盘目录的只读镜像）。`maintain_library` 加 `list_folders`（扁平的树行 {path, name, parent, volume, direct, total, exists}，不含图库自己的 `.afcatalog`）和 `locate_folder`（old_dir, dir：整个文件夹挪走后按前缀接回，逐张校验指纹）；`search_assets` 加 `folder` / `folder_descendants`（sidecar facet `in_folder`，不能存进智能合集）。导入时会认领挪过位置的原文件（同类型、同指纹、旧路径已不在），不再另建记录。tool 数不变。

> 状态：2026-11-09 「含 RAW」从侧栏降级为筛选项：search_assets 与 manage_collections 的 rules 加 `has_raw`（true / false；sidecar facet `has_raw`，db/facets.py），status "matched" 仍可用。

> 状态：2026-11-09 标签分组（schema 14，docs/tags-redesign.md）：新增 manage_tags（建组 / 改名 / 开关 AI 填充 / 删组 / 移组 / 重命名 / 合并 / 删除 / 置顶 / 按词表归组），list_tags 按组返回（groups / ungrouped / 扁平 tags，带 count、pinned、aliases），search_assets 加 tag_group 与 tag_match: by_group，update_assets 加 tag_group；initialize 的领域模型多了 TAG / TAG GROUP 一段 —— 38 tools。
>
> 状态：2026-11-09 文件夹嵌套（schema 13，`collections.parent_collection_id` 启用）：`manage_collections` 的 `create` 收 `parent_id`，新 action `move`（collection_id + parent_id，空为顶层），`browse` 收 `include_descendants`（2026-11-30 起 `remove_items` 也收：连同下级合集一起移除）；新 action `move_items`（collection_id 移出、target_id 移入、asset_ids，可带 include_descendants；一个事务），`list` 每行带 `parent_collection_id / path / depth / subtree_count`（item_count 仍是直接成员数），`delete` 连同子文件夹一起删并返回 `deleted`；`search_assets` / `browse_map` 与智能合集 rules 的 `collection_id` 旁加 `include_descendants`（sidecar facet 修饰键 `in_collection_descendants`）。
>
> 状态：2026-10-14 近似重复（docs/local-models-plan.md A）：新增 find_similar / list_lookalikes / index_lookalikes，search_assets 加 similar_to —— 37 tools。

> 状态：2026-08-16 parity Phase 1 落地（docs/mcp-parity-plan.md）：17→30 tools —— 新增 list_people/get_person/update_person/index_people、browse_map/set_asset_location（sidecar 新命令 set-asset-location，manual > exif > ai）、maintain_library、raw_pairing、add_text（放开）、pause/resume_job、list_tags、generate_previews；search_assets 补 asset_type/extension/shutter/people/person_id/annotated/geo(bbox|near) 过滤，compactAsset 补 asset_type/duration/has_face/missing_original/source_changed；crop_assets 增任意矩形+旋转/翻转（sharp process-and-save）。Phase 2（同日）：渲染桥（agent → 渲染进程 canvas，electron/agentBridge.js + src/agent/renderBridge.js）+ render_collage / edit_asset / apply_frame / get_editor_capabilities，show_in_app 支持 view 参数——34 tools。
>
> 状态：第 1、2、3 阶段已实现（2026-06-11）。第 3 阶段：sidecar 新模块 `derived.py`（quick-register 注册逻辑抽为 `register_export_file` 复用；Pillow 裁剪保留 EXIF/归一 Orientation；导出支持 max-edge 缩放 + jpeg/png/webp 转码），新 CLI 命令 `create-derived` / `export-assets`，MCP 新 tool `crop_assets`（非破坏，产物入版本族）/ `export_assets`。MCP 共 15 个 tool。第 4 阶段部分完成：initialize 响应携带 `instructions`（领域模型速成：asset/版本族/合集/job 概念 + 工作约定），所有接入 agent 自动获得——替代了原计划的 AGENTS.md（外部 agent 不读仓库文件，但必收 initialize）。
>
> 已完成（2026-06-11 续）：`repaint_asset`（读 Settings→AI 的 aiPreferences activeProvider，起 ai_repaint job，产物自动入版本族）+ `delete_assets`（仅删目录记录与预览缓存，磁盘原文件不动）——MCP 共 17 个 tool。常驻 sidecar：cli 新增 `serve` 模式（行分隔 JSON stdio 协议，每请求重入 main() 重新建连，语义与一次性进程一致），main.js resident 优先 / 超时杀进程重启 / 传输层失败回退 one-shot spawn，切 catalog 与退出时清理；实测 5ms/次 vs 一次性 160ms。`add-text` 已实现到 sidecar 层（CLI + Pillow 渲染 + `--output` 预览模式，CJK 字体链）但按用户决定**不暴露 MCP tool**。
>
> 路线图（未做）：语义搜索（embedding，方案见讨论记录）；设置页"复制 MCP 接入配置"。第 2 阶段新增 4 个 tool：get_selection（renderer 选中态实时镜像到主进程）、update_assets（批量评分/加减 tag）、manage_collections（list/create/rename/delete/add_items/remove_items/browse 单 tool 多 action）、annotate_assets（复用 App 配置的 LLM provider 起标注 job）。写操作后主进程广播 `workspace:catalog-changed`，useWorkspace 按 scope 刷新资产列表/合集/标注缓存。
>
> 第 1 阶段（2026-06-11）——主进程内嵌 MCP server（`apps/desktop/electron/mcp/server.js`，端口 41706）+ `/assets/{id}` 缩略图端点 + 9 个 tool（get_catalog_info / search_assets / get_asset / view_assets / **show_in_app** / import_directory / get_job_status / list_active_jobs / cancel_job）。show_in_app 是 Agent→UI 反向通道：唤起窗口、重置视图、有界翻页定位资产、多选并滚动到位、toast 提示，renderer 回执 {found, missing} 给 agent，仓库根 `.mcp.json` 供 Claude Code 零配置接入。已无头验证：握手、检索、缩略图、view_assets 图片返回、导入全链路。

## 目标

让 AfterFrame 成为 "AI agent native" 的应用：用户可以在 Claude Code（或任何支持 MCP 的 agent）里用自然语言控制它——"把桌面 photos 目录导入"、"找出上个月 35mm 拍的竖构图照片"、"把这几张裁成 4:3"。

## 现状盘点

| 能力 | 状态 |
| --- | --- |
| 导入（scan-raw / run-import-job）、浏览检索、LLM 标注、AI 重绘、jobs 轮询/取消 | ✅ sidecar CLI 已可无 UI 调用（`python3 -m media_workspace --catalog <path> <cmd>`，JSON 输出） |
| 裁剪 / 文字 / 拼图导出 | ❌ 只存在于 React 渲染进程 + Electron IPC（`apps/desktop/electron/ipc/saveFile.js`，sharp 编码），UI 之外不可用 |
| 与运行中 App 的状态互通（选中态、UI 刷新） | ❌ 不存在 |
| 并发写入约定 | ⚠️ catalog 为 SQLite（WAL），App 与外部进程同时写需要约定 |

## 调研结论

### Eagle 的本地 API（实测 localhost:41595 + 官方文档）

- Electron 主进程内嵌 HTTP server，App 启动即监听，无独立守护进程。localhost 请求**免 token**，token 仅用于局域网访问。
- API 面窄而实用：`application/info`、`folder/*`、`item/*`（addFromPath/addFromURL、list、update tags/star/annotation、thumbnail）、`library/*`。统一 `{status, data}` JSON。
- Eagle 4.0 新增 v2 API + AI 语义搜索，并推出官方 MCP 插件（beta）——同类产品已在往 agent native 走。
- **短板（即我们的差异化机会）**：
  1. 不能编辑图片（无裁剪/缩放）；
  2. 读不到 UI 选中状态（"这几张"无解）；
  3. 无事件推送，只能轮询；
  4. thumbnail 端点返回本地文件路径而非图片字节，社区 MCP 被迫自行 base64 桥接；
  5. 检索仅 keyword/tags/folders/ext 平面过滤。

### 业界接入模式（按适配度排序）

| 模式 | 代表 | 评价 |
| --- | --- | --- |
| **App 内嵌本地 MCP/HTTP server** | Figma 桌面版（localhost:3845/mcp + /assets）、Eagle | 我们拥有 App 源码，最干净：直达运行时状态，无插件/桥/配对 |
| 外置脚本 API 包装 | DaVinci Resolve 社区 MCP | 需 App 先有官方脚本 API |
| 插件 + WebSocket 桥 + 外部 MCP | cursor-talk-to-figma、Adobe adb-mcp | 沙箱所迫的妥协，多一个用户要手动启动的部件 |
| 插件开裸 socket + 外部翻译进程 | Blender MCP、Lightroom MCP | 同上 |
| 直接改工程文件，不连 App | CapCut（draft JSON） | 无选中态，体验最差 |

### 跨项目反复出现的设计共识

1. **选中态是上下文锚点**：所有活 App 集成都有无参数的 `get_selection`；Figma 的读 tool 默认作用于当前选中。
2. **粗粒度精选 tool 完胜 1:1 API 镜像**：Figma 官方约 18 个、Lightroom MCP 13 个；440 个 tool 的 Resolve 镜像需要额外 skill 文档才能用。
3. **留一个逃生舱**：成熟集成最终都加了 `execute_*_code` 类任意脚本 tool。
4. **先廉价地图、再昂贵细读**：Figma `get_metadata`（稀疏骨架）→ `get_design_context`（完整上下文）分层，控制 token 成本。
5. **图片用本地 URL 返回，不内联大 base64**：Figma 专设 `/assets/*` 端点。
6. **长任务 = start-job → job-id → poll**，配批量操作变体。
7. **写后可验证、操作可逆**：删除进回收站；agent 改完能重读确认。

## 架构决策：Figma 模式——Electron 主进程内嵌 MCP server

在 Electron **主进程**内嵌 MCP server（streamable-HTTP，`localhost:<port>/mcp`，带 token 门禁），同时开 `/assets/{id}` 静态端点服务 `previews/` 缩略图。

理由：

- 主进程已持有 sidecar 调用、jobs 轮询、catalog 路径，加一个 IPC 即可拿到 renderer 选中态——所有上下文集中一处，无需插件、桥、配对。
- App 统一持有 SQLite 写入，回避外部进程并发写冲突。
- App 未运行时 agent 不可用——Eagle/Figma 均接受此约束，心智简单；真正的无头场景仍可直接用 sidecar CLI 兜底。
- agent 发起的任务走统一 jobs 表，自动出现在 JobDock：用户能看到 agent 在干什么、可取消。

配套：项目根放 `.mcp.json` 供零配置接入；写 `AGENTS.md` 讲清领域模型（asset / resource set / collection / job）；App 设置页提供"复制 MCP 接入配置"。

## 用户高频功能梳理（tool 从"用户会说什么"倒推）

### 第一档：检索与问答（最高频，日常对话）

- "找出上个月用 35mm 拍的、竖构图的照片" → `search_assets`（schema 中相机/镜头/ISO/光圈/焦段/拍摄时间已是现成 facet 列，可远超 Eagle 的平面过滤）
- "库里 XX 的照片有多少张" → 检索 + 统计
- "这张图的参数/原片在哪" → `get_asset`（EXIF、RAW 配对、版本族）
- **缩略图回显**（检索体验闭环的关键，见下节）

### 第二档：导入与整理（高频，最大痛点）

- "把桌面 photos 目录导入" → `import_directory`（内部走 run-import-job + 轮询，agent 视角一个调用）
- "给这批图自动打标签/写描述" → 暴露现有 LLM annotation job；与检索组合即"导入 → 自动标注 → 按内容搜索"全链路（即 Eagle 4.0 主打的 AI 搜索，我们零件已齐）
- "把这几张加到 XX 合集" / "打 5 星 / 加 tag" → collection 与元数据批量写入
- **`get_selection()`**：用户在 UI 框选后对 agent 说"这几张"——桌面 App 独有体验，优先级提前到本档

### 第三档：编辑与导出（中频，差异化卖点——Eagle 做不到）

- "把这几张裁成 4:3 / 1:1" → `crop_assets`，依赖新增 sidecar 命令 `create-derived --asset-id X --crop-ratio 4:3`（RC1 起删了，改在主进程切；Pillow 实现，产物写入 `derived/`，注册进 resource_sets 版本族，不覆盖原图，保留 EXIF）
- "导出这个合集到某目录，长边 2048、转 JPEG" → `export_assets`。注意：批量导出目前**任何一层都不存在**——`saveFile.js` 只能导出编辑器画布成品，离开 UI 不可用。需在 sidecar 新写 CLI 命令（Pillow 缩放/转码/按模板重命名），与 `create-derived` 同层，可跑成 job 进 JobDock，UI 以后也可复用
- 导出按模板批量重命名

### 第四档：基础设施与低频

- jobs 查询/取消（必须有，但用户少主动说）、AI 重绘（暴露现有 job）、删除（进回收站）、切换 catalog

## 缩略图回显

"检索结果带图，而不是只回文件名和 ID"，分两层：

1. **让 agent 看得见图**（更重要）：tool 返回值附带缩略图后，agent 可视觉过滤（"适合做封面的海景"——元数据筛不出来）、确认指代（"猫在窗台那张"）、操作后对比验证。没有这层，agent 是"盲人管理员"。
2. **让用户在对话里看到结果**：回答里直接展示缩略图，用户扫一眼说"第二张，裁成 4:3"。

实现（两者结合，对应"先地图后细读"）：

- `search_assets` 默认只回元数据 + `http://localhost:<port>/assets/{id}` 缩略图 URL（省 token；`previews/` 目录现成，端点≈静态文件服务）。
- 另设 `view_assets(ids)`：按需返回小尺寸（长边 ~256）base64，供 agent 细看。
- 避免 Eagle 的坑：绝不返回本地文件路径字符串。

## v1 Tool 草案（10~15 个精选）

| Tool | 映射 | 档位 |
| --- | --- | --- |
| `search_assets(query, filters, limit)` | browse-exports + facet 过滤，回元数据 + 缩略图 URL | 1 |
| `get_asset(id)` | asset-detail | 1 |
| `view_assets(ids)` | previews → 小图 base64 | 1 |
| `get_selection()` | 主进程 ↔ renderer IPC | 2 |
| `import_directory(path, opts)` | run-import-job（封装轮询；撞上正在跑的导入时排队，返回 `queued: true`，等它结束再导入） | 2 |
| `annotate_assets(ids \| filter)` | annotation job | 2 |
| `update_assets(ids, {tags, star, annotation})` | 元数据批量写；`add_tags` 的新标签按词表落组，`tag_group` 指定组 | 2 |
| `list_tags(group?, query?, limit?)` / `manage_tags(action, …)` | 标签按组列出；组与标签的管理（移组 / 改名 / 合并 / 删除 / 置顶） | 2 |
| `manage_collection(action, ...)` | collection CRUD + 增删条目 | 2 |
| `crop_assets(ids, ratio, gravity)` | 新增 create-derived（RC1 起删了，改在主进程切） | 3 |
| `export_assets(ids \| collection, dir, opts)` | 待定（可能新增） | 3 |
| `list_jobs()` / `cancel_job(id)` | jobs 命令 | 4 |
| `delete_assets(ids)`（进回收站） | assets delete | 4 |

## 落地顺序

1. **MCP server v1**：主进程嵌 streamable-HTTP MCP + `/assets` 端点；tool：search / get_asset / view_assets / import_directory / jobs。验收："导入我桌面的 photos 目录"、"找 XX 并展示缩略图"。
2. **整理能力**：get_selection、update_assets、manage_collection、annotate_assets。验收："把我选中的这几张打上 tag 并加进合集"。
3. **编辑下沉**：sidecar 新增 `create-derived`（裁剪；RC1 起删了），接入 `crop_assets`；评估 `export_assets`。验收："把这几张裁成 4:3"。
4. **打磨**：AGENTS.md、`.mcp.json`、设置页一键接入、（可选）escape-hatch 脚本 tool。

## 已定决策（2026-06-11）

### 端口与认证

2026-06-12 补充：开发版默认端口 **41707**、打包版 **41706**（`AFTERFRAME_MCP_PORT` 可覆盖）——两个版本可同时运行互不冲突；仓库 `.mcp.json` 指向 dev 端口，用户级注册指向 release 端口，agent 确定性地连到对应实例。

固定一个不常用端口（避开 Eagle 的 41595），仅监听 `127.0.0.1`，本地环境不做 token（同 Eagle 策略）。

### UI 感知 agent 写入

内嵌主进程架构的最大红利：**无需文件监听/轮询**。所有写 tool 经过主进程 handler，写完即知道变更内容，直接 `webContents.send()` 推 IPC 事件给 renderer。

需要感知的行为与机制：

| agent 行为 | UI 反应 | 机制 |
| --- | --- | --- |
| 导入完成 | 网格刷新、出现新图 | 复用 job 完成回调触发刷新 |
| 改元数据（tags/星级/注释） | 角标、检查器更新 | `catalog:changed` 事件 |
| 合集增删/新建 | 侧边栏计数、合集视图更新 | `catalog:changed` 事件 |
| 裁剪产出新版本 | 版本族堆叠更新 | `catalog:changed` 事件 |
| 删除（进回收站） | 图从网格消失 | `catalog:changed` 事件 |
| 长任务进行中 | JobDock 显示进度、可取消 | ✅ 已有（统一 jobs 表） |

事件设计：统一 `catalog:changed`，payload `{ scope: 'assets' | 'collections' | 'resource-sets', ids?, reason: 'agent' }`。renderer 按 scope 失效并重取当前可见查询即可（本地 SQLite 足够快，不做单条 patch）。`reason: 'agent'` 供 UI 做轻量提示（toast "Agent 导入了 32 张" / 新图高亮），延续 JobDock 的可见性理念。

## 待定问题

- `export_assets` 与 `crop_assets` 的实现先后（两者都依赖 sidecar 新命令）。
- escape-hatch 脚本 tool 是否纳入 v1。
