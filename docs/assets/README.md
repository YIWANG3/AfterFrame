# 官网与文档素材

UI 截图按界面语言归档：`cn/` 为简体中文，`en/` 为英文；各目录下的 `light/` 保存浅色界面。共 34 张深色截图和 22 张浅色截图。

- `*.png`：保留完整应用界面的高清素材，裁剪边界见下表。
- 同名 `*.webp`：网页展示版本，保留 PNG 的像素尺寸、比例与透明边缘，质量 95。只有中文 README 用到的 4 张（`cn/` 的 `editor-text-depth`、`editor-handwriting`、`frame-hasselblad`、`frame-canon`）只存 WebP。
- 根目录的 `logo.png` 是带底板的应用图标，README 用（`apps/desktop/build/icon.png` 缩到 512 px：圆角已做进图片，四角透明），`editor-handwriting-gallery.jpg` 为手写字摄影作品展示图。
- 本目录用于官网和文档，不属于示例图库。

## 截图边界与来源

| 素材 | 来源与裁剪 | 最终尺寸 |
| --- | --- | --- |
| 7 张深色整窗截图 | 原始 3024 × 1964 截图只裁掉顶部 66 px macOS 空白条 | 3024 × 1898 |
| 4 张浅色整窗截图 | 安装版 AfterFrame 的 Chromium 渲染器，1440 × 920 视口、3 倍像素密度；不裁顶部 | 4320 × 2760 |
| 合集、标签、按清单找图、灯箱详情（中英、深浅各一套，共 16 张），以及深色灯箱（中英 2 张，替换了旧图） | 2026-12-01 的 `main`（0.5.29 之后，#408）构建出 `dist/`，连 CDP 截渲染层，1440 × 920 视口、3 倍像素密度；四角按 78 px 圆角透明，渲染层自带。图库是 main.afcatalog 的 APFS 克隆，合集重新整理成演示用的嵌套结构（Travel ▸ New York 等，截中文时改成中文名），侧栏的磁盘「文件夹」区收起，灯箱固定上下栏，隐藏了开发版才有的 Design System 按钮。真图库没动 | 4320 × 2760 |
| 编辑器的裁剪、文字、深度文字、手写字、相框和 AI 重绘（共 17 张：深色中英各 6 张，浅色有中文的文字、英文的深度文字和手写字、中英的 AI 重绘） | 2026-12-28 用 0.6.0 的构建重截，新布局的界面。连 CDP 截渲染层，1440 × 920 视口、3 倍像素密度，四角透明由渲染层自带。照片是 app 自带的示例照片，复制到临时图库里起了普通文件名；没有打开任何真实图库。手写字是内置风格的参考图，AI 重绘是网页版演示里现成的结果，都没有调用 AI 服务 | 4320 × 2760 |
| 图库和图库操作菜单（中英、深浅各一套，共 8 张） | 2026-12-29 用 0.6.0 的界面重截，侧栏整条滚动、图标统一之后。连 CDP 截渲染层，1440 × 920 视口、3 倍像素密度，四角透明由渲染层自带。照片是 `apps/desktop/web-photos/` 的 57 张，导入临时图库后分好合集 | 4320 × 2760 |
| 深浅 MCP 设置截图 | 从 4320 × 2760 渲染中截取 `(840, 360, 2640, 2040)` 设置弹窗 | 2640 × 2040 |

截图保留应用标题、文件名、保存按钮和面板边距。窗口圆角外侧编码为透明 alpha；官网不再通过外框或百分比圆角二次裁切。浅色截图直接渲染自浅色 UI，没有放大低清截图或重画界面。

人物演示只使用用户提供的 `ai-portrait.afcatalog` 中的 AI 生成图片。浅色图库和拼图示例使用夏威夷风景。MCP 图不包含 API 密钥；AI 重绘截图展示工具面板，手写字截图展示选中这个图层时的设置。

`demo/` 是官网主页各演示的第一帧（`{cn,en}-{dark,light}-<演示名>.webp`），由 `apps/desktop/scripts/demo-posters.mjs` 生成；改了演示的起始画面或 app 外观后重新跑一遍。

## 深色截图索引

| 场景 / 文件名 | 中文 | 英文 |
| --- | --- | --- |
| `library`：图库与检查面板 | ✓ | ✓ |
| `library-actions`：导入与标注菜单 | ✓ | ✓ |
| `lightbox`：大图浏览 | ✓ | ✓ |
| `people`：人物库 | ✓ | ✓ |
| `editor-crop`：裁剪 | ✓ | ✓ |
| `editor-text`：文字编辑 | ✓ | ✓ |
| `editor-text-depth`：深度文字 | ✓ | ✓ |
| `editor-handwriting`：AI 手写字 | ✓ | ✓ |
| `collage-batch`：批量拼图 | ✓ | ✓ |
| `collage`：单张拼图 | — | ✓ |
| `ai-repaint-compare`：重绘前后对比 | ✓ | ✓ |
| `frame-hasselblad`：哈苏相框 | ✓ | ✓ |
| `frame-canon`：佳能相框 | ✓ | ✓ |
| `agent-mcp`：MCP 连接设置 | — | ✓ |
| `collections`：多级合集（深浅） | ✓ | ✓ |
| `tags`：标签分组页（深浅） | ✓ | ✓ |
| `find-by-list`：按清单找图（深浅） | ✓ | ✓ |
| `lightbox-details`：灯箱详情栏（深浅；灯箱本身始终是深色） | ✓ | ✓ |

中文页面需要借用英文界面截图时，在图片说明中标注界面语言。

## 品牌素材

- `brand/logo-dark.webp`、`brand/logo-light.webp`：手绘粉笔相框，官网导航栏和主页首屏用。前者没有底，直接放在深色页面和照片上；粉笔在浅色页面上看不清，后者带一块自己的深色底。App 里用的是同一张图的大尺寸版本（`apps/desktop/src/assets/logo-*.webp`）。
- `brand/art/<名字>-{dark,light}.webp`：下载页、使用指南、隐私页和主页结尾的粉笔插画，每张深浅各一版，原画和相框出自 [visual-playground](https://github.com/YIWANG3/visual-playground)。浅色版不是反色：线条换成深灰炭色，彩虹照旧，星芒改成暖黄。
- `brand/logo-backdrop-black.webp`、`brand/logo-backdrop-white.webp`：旧标志（2026 年 12 月前）霓虹相框的 Blender 4096 × 4096 渲染，现在没有页面使用，导出为 3200 × 3200 WebP。白底版在原版基础上加强彩色光晕，保留细亮边和原有颜色分布。
- `brand/afterframe-wordmark.woff`：Nanum Myeongjo 的 “AfterFrame” 字标子集，使用独立字体名称 “AfterFrame Brand”；许可证见 `brand/OFL.txt`。
- `film/*.woff2`：主页影片用的 Plus Jakarta Sans 和 Outfit；许可证见 `film/OFL.txt`。
- `film/title-zh.woff`、`film/text-zh.woff`、`film/signs.woff`、`film/title-latin.woff`：官网全部文字用的思源宋体与 Newsreader，只留八个页面上出现的字：`title-zh` 是中文主页用到的字，`text-zh` 是其余页面多出来的字，`signs` 是箭头等符号，所以主页只下载小的那份。改了任何页面的文字后用 `site/scripts/film/fonts.py` 重新生成，许可证见 `film/OFL.txt`。
- `film/lut*.webp`：主页影片里换 LUT 和切图用的照片，由 `site/scripts/film/luts.mjs` 用 App 自己的 LUT 代码算出；里面的 LUT 是脚本写的，App 不自带 LUT。
- `film/map.json`、`film/wall.webp`：主页影片的地图轮廓（Natural Earth，公有领域）和全年照片墙，由 `site/scripts/film/map.cjs`、`wall.cjs` 生成。
- `film/open-07.webp`、`film/open-near.webp`、`film/open-far.webp`：主页开场的整屏照片和拉远时外围的照片，由 `site/scripts/film/open.cjs` 从 `apps/desktop/web-photos/` 生成。
- 官网首页与使用指南随系统主题和手动主题切换深浅配图。浅色背景的光影单独调整强度，截图本身不加色彩滤镜；README 使用深色配图。

## 更新与验证

替换对应 PNG 后，在仓库根目录运行（先安装 `apps/desktop` 依赖）：

```sh
node site/scripts/build-screenshots.mjs
node --test site/scripts/screenshots.test.mjs
```

构建脚本递归处理 `cn/`、`en/` 及其 `light/` 子目录。检查覆盖图片引用、标注尺寸、深浅配对和 WebP 原始分辨率。

README 引用 `docs/assets/{cn,en}/*.webp`；官网引用 `assets/{cn,en}/*.webp`。开发时 `site/assets` 链接到本目录，GitHub Pages 工作流将其复制到站点；合入 `main` 后自动部署。

Blender 源文件、渲染试稿和裁剪复核资料保存在制作工作区，不放入官网素材目录。
