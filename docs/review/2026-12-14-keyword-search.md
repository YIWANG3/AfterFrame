# AfterFrame #449 关键词搜索独立复核

- **审查对象**：分支 `codex/449-keyword-search`
- **首轮基线**：`0544197bf19c..53fd4be3`（18 个文件，+313 / -73）
- **增量基线**：`53fd4be3..5d3f4f87`（含 `9605b049`、`9c95192b`、`5d3f4f87` 三个后续提交）
- **验证方式**：只读代码审查 + 内存 SQLite 3.54.1 查询计划与 50,000 条合成素材基准 + Python `argparse` / Node 正则边界实验；未修改任何代码、未触碰真实图库。开发者提供的测试基线为首轮 `npm run check`、131 项桌面 E2E 与 19 项 Web E2E 通过；增量提交后 Web 50 项、相关 Python 69 项、导航与缩放 33 项、`commands.test.js` 6 项及 `9c95192b` 的 `npm run check` 通过。

---

## 修复跟踪

Antigravity 在同一会话中复审了 `5d3f4f87..b4d1e2a6`，确认 I1 和 I2 两项均可关闭，未发现新的合并阻塞项。复审只看代码差异。下面的应用测试和耗时测量由开发侧单独执行。

复审又提出两个小问题。原合集被删除后，如果用户重新筛选再扩大搜索，旧起点应让位给新的筛选范围。另有一处注释还指向移动前的解析器。提交 `b446d204` 处理了两处，并在 `186-keyword-search.spec.js` 增加了再次扩大搜索的场景。Antigravity 复核了这次增量，确认两处均已解决，无新阻塞项。

本记录保留 Antigravity 在 `5d3f4f87` 时的判断、复现步骤和性能测量。复核后的代码修复见 `b4d1e2a6`。下文的行号均指各次送审时的版本。

| 项目 | 已核对的处理 |
| --- | --- |
| I1 | 移除切换合集后再次清除地图筛选的副作用。普通导航仍由 `goTo` 清掉上一个视图的筛选。新增巴黎、东京两个样本的地图往返端到端测试，先在旧版复现，再验证修复 |
| F1 / I2 | 短查询继续使用 AND。长查询在子查询内一次性展开词表。SQLite 3.50.4 下，5 万行合成库、首词不匹配、3 次计数中位值，5 词从 122.9 降至 73.2 ms，2,000 词从 3,019 降至 76.6 ms。计时不含 UI 和磁盘 |
| F2 / I3 | `--search`、`--q` 和 `--query` 都以单个参数传递。CLI 参数单测覆盖标签、筛选和图库。应用内验证了以连字符开头的标签联想 |
| F3 | 搜索框、候选项、标签列表和城市建议共用字面匹配转义。已保存的旧查询维持原规则 |
| F4 | 定位结果优先于防抖期间的本地预览。更新了先前要求强行离开当前范围的单测，仍然要求未命中时回到全部素材 |
| F5 | 编辑带嵌套规则的智能合集时，即便上层搜索改变也保留上层状态。增加仅未评分照片命中时的端到端测试 |
| I4 | 清空搜索立即结束临时跳转，原合集被删除后返回入口随之移除。正在同一搜索中继续调整筛选时，保留返回原搜索的能力 |
| I5 | UI 和 MCP 复用 `needsSearchMode`。普通词继续写入 v1，具有新语法含义的搜索使用 v2 |
| F6 | 已对齐 Unicode 空白和 BOM，并按 ASCII 大小写去重。非 ASCII 字母大小写仍保留原有差异，SQLite 普通字段的 LIKE 只忽略 ASCII 大小写，Web 继续用 JS 转小写。统一这一行为会改变原有匹配范围，留待单独评估 |


## 最终验证

代码提交 `b446d204`。在 macOS 上使用隔离的测试图库运行，未打开真实图库。桌面和 Web 分别构建。下列 Playwright 命令只覆盖相关用例。

- `npm run check` 通过。静态检查通过，mypy 64 个源文件无错误。Python 847 项中跳过 1 项，Electron 1,253 项通过、跳过 1 项，渲染器 243 个文件共 5,714 项通过。构建完成，耗时 7.65 秒，有包体积和 Browserslist 提示。
- `cd apps/desktop && npx playwright test e2e/{02-navigation,08-mcp-http,92-missing-files,23-map,26-mcp-parity,46-smart-collections,47-folder-filters,48-filter-multiselect,49-location-and-text-filters,53-smart-collections-v2,65-search-during-import,66-show-in-all-assets,74-version-navigation,69-flags-tags-shortcuts,80-tag-groups,82-find-by-list,118-collection-browse-levels,178-audio,184-gallery-zoom,185-gallery-refresh,44-discover,51-custom-filter-bar,71-people-view,80-nested-folders,95-disk-folders,144-toolbar-delete,145-reveal-several,186-keyword-search}.spec.js --workers=3` 输出 `195 passed (2.0m)`。
- `cd apps/desktop && npx playwright test --config playwright.web.config.js e2e-web/{01-web-smoke,02-folder-order,08-try-phone,09-web-map,10-capture-sort}.spec.js` 输出 `50 passed (2.6m)`。
- `git diff --check 0544197bf19c` 退出码为 0，无输出。

## 一、首轮复核（`0544197bf19c..53fd4be3`）

### 1.1 发现列表

- [x] **F1 · P2 · CONFIRMED**（增量 `9c95192b` 已部分解决，≥5 词路径仍未物化）— **多词 SQL 使用未物化的关联 `json_each(?)`，每条候选记录重复解析 JSON，拖慢常见多词检索与长粘贴输入**
  - **位置**：`services/sidecar/src/media_workspace/db/browse.py:311-315`（`_search_clause`），影响 `list_image_assets`、`count_image_assets`、`locate_image_asset`、`get_facet_values`、`search_facet_values`、`browse_collection`、`locations.py:list_map_points`。
  - **依据与复现**：在 50,000 条素材（每条 3 个标签，共 150,000 条 `asset_tags`）的内存 SQLite 3.54.1 库中，`EXPLAIN QUERY PLAN` 显示多词查询生成 `CORRELATED SCALAR SUBQUERY 3` → `SCAN term VIRTUAL TABLE INDEX 1:`，即每扫描一行都会重新打开并解析整段 JSON：
    - 常见 2 词查询 `Canon 街头`：`COUNT(*)` 221–236 ms（直接 `AND` 为 143–145 ms，慢 ~1.6×）；2 词首词不命中 `zzz Canon`：`COUNT(*)` 261.7 ms（直接 `AND` 为 137.4 ms，慢 ~1.9×）。
    - `get_facet_values` 的标签统计连接 `asset_tags`（150,000 行）并执行 `tag` + `tag_group` 两轮扫描，使单次 2 词搜索的完整 `browse + tag_facet + row_facet` 耗时从 865.2 ms 升至 1,349.0 ms（其中 `tag_facet` 单项 904.5 ms vs 564.7 ms）。
    - 长粘贴输入（2,000 个去重后的不同词，即使第 1 个词在首行即不命中）：单次 `COUNT(*)` 需 **3,322.8 ms**，叠加串行 resident sidecar 上的 `browse` + `get_facet_values` + `browse_map_points` 可阻塞界面超过 10 秒。
  - **建议**：对常见短查询展开为直接 `AND`；对长词表的 `json_each(?)` 改用 `WITH _t(key, value) AS MATERIALIZED (SELECT key, value FROM json_each(?))` 置于 `NOT EXISTS` 内（实测同环境下 2,000 不同词 `COUNT(*)` 从 3,322.8 ms 降至 **155.4 ms**，且嵌套两个同级 `NOT EXISTS (WITH _t ...)` 在 SQLite 3.35+ 无别名冲突）。

- [x] **F2 · P2 · CONFIRMED**（增量 `5d3f4f87` 已修复全部 5 处 `--search`，但同文件 `--q` / `--query` 仍未修）— **以 `-` 开头的检索词（如 `-night`、`--status`、`--`、`-s`）经 `commands.js` 拆分为两个 argv 元素后触发 Python `argparse` 退出码 2**
  - **位置**：`apps/desktop/electron/sidecar/commands.js:20, 55, 70, 115, 171`（`facetViewArgv`、`locateImageAsset`、`browseImages`、`browseMapPoints`、`browseCollection` 中的 `--search`），以及同文件 `commands.js:337`（`searchFacet` 的 `--q`）和 `commands.js:598`（`listTags` 的 `--query`）。
  - **复现**：桌面搜索框输入 `--status` / `-night` / `--`，或通过 MCP 调用 `search_assets({ query: "--status" })` / `browse_map({ query: "-night" })` 时，`cli.py` 的 `argparse` 将紧随 `--search` 之后的 `-` 开头非数字字符串识别为选项，报错退出：`error: argument --search: expected one argument`，导致画廊报错提示、筛选计数失败、地图清空、MCP 调用报错。
  - **建议**：统一改为单参数赋值形式 `--search=${search}`、`--q=${q}`、`--query=${query}`（均已通过 `argparse` 实测验证）。

- [x] **F3 · P3 · CONFIRMED** — **搜索框标签联想与筛选下拉检索（`search_facet_values`）未对 `%` / `_` 做字面转义，与搜索框字面匹配契约不一致**
  - **位置**：`services/sidecar/src/media_workspace/db/browse.py:971-1015`（`search_facet_values`），由工具栏搜索框联想 `apps/desktop/src/components/Toolbar.jsx:256` 与筛选栏 `FilterBar.jsx:247, 313` 调用。
  - **复现**：在工具栏搜索框输入 `_` 或 `100%` 时，`Toolbar.jsx:256` 触发 `api.searchFacet({ field: "tag", q: "_", limit: 6 })`；`browse.py:971` 生成 `like = "%_%"` 且未带 `ESCAPE`，导致 `t.tag LIKE '%_%'` 命中库中所有非空标签并弹出无关标签建议；输入 `100%` 则会匹配任意含 `100` 的标签。
  - **建议**：在 `search_facet_values`（及 `_city_options`）中对 `q` 执行与 `_search_clause` 相同的 `!` / `_` / `%` 转义并附加 `ESCAPE '!'`。

- [x] **F4 · P3 · CONFIRMED** — **`revealAsset` 中的 `shouldResetScopeForReveal` 沿用“本地投影会隐藏命中项”的旧假设，在 250ms 防抖窗口内点击关联版本会误重置到 All Assets**
  - **位置**：`apps/desktop/src/hooks/useWorkspace.js:808-810`（`revealAsset`）与 `apps/desktop/src/hooks/workspaceLogic.js:490-496`（`shouldResetScopeForReveal`）。
  - **复现**：在 `All Assets` 视图（或缩小视图的紧凑索引行中）输入标签别名如 `nightwalk`，在 250ms 防抖落地前点击检查器里的关联版本（该版本在服务端匹配 `nightwalk`，`locateImageAsset` 返回非空索引 `locationIndex = 0`）。由于 `items` 仍包含上一视图中的该素材（`loaded = true`），而防抖期 `filteredItems` 走本地投影丢弃了别名/紧凑行命中（`visible = false`），`shouldResetScopeForReveal` 误判返回 `true`，清空用户搜索并重置到 `All Assets`。实际上 `useWorkspace.js:830` 的 `installLoadedScope(target)` 会更新 `loadedQuery`（增量后为 `loadedBrowse`），落地后本地投影已不再二次过滤该结果。
  - **建议**：当 `locationIndex != null` 时，`revealAsset` 拉取并安装目标范围后不会再被本地投影隐藏；`shouldResetScopeForReveal` 仅需判断 `locationIndex == null`（或在 `sameLoadedScope && !projecting` 条件下才参考 `filteredItems`）。

- [x] **F5 · P3 · CONFIRMED** — **顶层带非 `all` 状态的嵌套旧智能合集在编辑态下：改字前生效 `status`，改字后预览丢失 `status`，保存后又恢复**
  - **位置**：`apps/desktop/src/hooks/workspaceLogic.js:58-64`（`searchScopeOf`）、`workspaceLogic.js:105-111`（`facetScopeOf`）、`services/sidecar/src/media_workspace/db/browse.py:327`（`_view_where`）、`services/sidecar/src/media_workspace/db/locations.py:432`（`list_map_points`）、`apps/desktop/src/api/browser/catalog.js:21`（`browseImages`）。
  - **复现**：取 `workspaceLogic.test.js:432` 的规则结构 `{ status: "rated", search: "IMG_1234 night", filters: {}, base: urban }`：
    1. 进入编辑态未改搜索词时，`searchScopeOf(edit)` 返回 `{ search: undefined, base: { status: "rated", search: "IMG_1234 night", base: urban } }`，后端 `_base_clause` 正确执行 `status = "rated"`。
    2. 修改搜索词为 `"night IMG_1234"` 后，`searchScopeOf(changed)` 返回 `{ search: "night IMG_1234", base: urban }`；但 `_view_where` / `list_map_points` / Web `browseImages` 在 `base` 非空时均忽略外层 `status`（`_status_clause('all' if base else status)`），导致画廊、筛选计数和地图预览混入未评分照片；点击保存后 `rulesFromScope` 写回 `status: "rated"`，未评分照片才消失。
  - **说明与建议**：该限制源自己有嵌套规则编辑机制（UI 正常二级细化产生的规则外层 `status` 为 `"all"`，仅手工/外部规则会出现外层非 `"all"` + `base`），但本次 `searchScopeOf` 使其在旧规则编辑前后表现不对称。若允许编辑此类规则，可在 `scope.editingRules && scope.base && scope.status !== "all"` 时将 `status` 也作为显式条件或交由 `_view_where` 同时校验外层 `status`。

- [x] **F6 · P3 · CONFIRMED（低优先级边界）** — **非 ASCII 大小写折叠与极少数 Unicode 空白字符在桌面 SQLite 与 Web / 本地投影间存在细微差异**
  - **位置**：`services/sidecar/src/media_workspace/db/browse.py:268, 274-283, 300-301`（`_SEARCH_TERM`、`_matches_term`、`_search_clause`）与 `apps/desktop/src/utils/searchTerms.js:5-6`（`searchTerms`）。
  - **依据**：
    1. SQLite 默认 `LIKE` 仅对 ASCII 大小写不敏感：实测库中有 `stem='Café_01'`、`tag='Café'` 时，搜 `CAFÉ` 在桌面 SQLite 仅命中别名表（因 `tag_aliases` 以小写存储并传入 `escaped.lower()`），未命中 `stem`/`tag`/`user_description`，而本地投影与 Web 的 `.toLowerCase()` 会命中（属 SQLite 既有行为，`browse.py:281` 已有注释）。
    2. Python `re` 的 `\S` 与 JS `/\S/u` 在 BMP 范围内相差 6 个码点：`0x1c`–`0x1f`、`0x85` 仅 Python 视为空白；`0xfeff`（UTF-8 BOM）仅 JS 视为空白（从带 BOM 文本粘贴关键词时两端分词可能不一致）。
    3. `patterns` 字典按原大小写做键，`Canon canon` 会拆成 2 个键而非去重为 1 个（对结果无影响，仅在混合大小写重复词恰好跨过短查询阈值时多走一次分支）。
  - **建议**：若后续需要消除 BOM 差异，可在两端分词前先剥离 `\ufeff`；对 `patterns` 可按纯 ASCII 小写归并（保留非 ASCII 区分）。

### 1.2 首轮已核查并驳回（REFUTED）的假设

- [x] **R1 · REFUTED** — **`NOT EXISTS (... WHERE {hit} IS NOT TRUE)` 的 SQLite 三值逻辑在全 NULL 字段下可能误放行**
  - **驳回理由**：在 SQLite 3.54.1 实测确认，当素材所有文本列均为 `NULL` 且两处 `EXISTS` 均为 `0` 时，`hit` 求值为 `NULL`；`NULL IS NOT TRUE` 与 `0 IS NOT TRUE` 均为 `1`（触发 `NOT EXISTS` 拒绝该行），只要任一字段或标签/别名命中则 `NULL OR 1` 为 `1`（`1 IS NOT TRUE` 为 `0`）。
- [x] **R2 · REFUTED** — **编辑 4 层嵌套的旧智能合集时，`searchScopeOf` 包装一层 `base` 会触发 `_MAX_BASE_DEPTH = 4` 报错**
  - **驳回理由**：核对 `editScopeFromRules`（`workspaceLogic.js:273`）已剥离第 0 层，保留的 `scope.base` 最多 3 层；`searchScopeOf` 仅将原第 0 层放回，总深度仍为 4（`depth` 0..3 均 `< 4`），不会越界。
- [x] **R3 · REFUTED** — **别名命中在普通分页视图或缩小视图落地后仍被本地投影过滤掉**
  - **驳回理由**：核对 `useWorkspace.js:291-293, 544, 741`（`loadedQuery`），无论分页完整卡片还是紧凑索引行，服务端响应落地后 `typedQuery.trim() === loadedQuery` 直接返回 `items`，不再二次运行 `filterItemsByQuery`；且 `useAssetMutations.js:106, 139` 通过 `scopeSearchesText` / `scopeSelectsByTag` 在编辑描述和增删标签后正确刷新搜索视图与智能合集。
- [x] **R4 · REFUTED** — **筛选、地图、MCP 与 Web 在核心多词/短语/转义/旧规则语义上存在漂移**
  - **驳回理由**：核对桌面画廊（`browse.py:list_image_assets`、`browse_collection`）、筛选（`_facet_scope`、`facetScopeOf`）、地图（`locations.py:list_map_points` + `App.jsx:2061-2063` `workspace.mapSearch`）、MCP（`browse.js:search_assets`、`browse_map`、`library.js:manage_collections` + `shared.js:smartRulesFrom`）及 Web（`api/browser/query.js`、`catalog.js`），在多词 AND、跨字段、双引号/弯引号短语、`%`/`_` 字面匹配、标签别名及旧智能合集编辑态保持原语义上主链路一致（除 F2、F3、F5 列的边界场景）。

### 1.3 首轮核查范围

已完整审阅 `0544197bf19c..53fd4be3` 全部 18 个改动文件及相关调用链：`db/browse.py`、`db/smart_rules.py`、`db/locations.py`、`db/collections.py`、`db/facets.py`、`db/tags.py`、`db/core.py`、`schema.py`、`cli.py`、`electron/sidecar/commands.js`、`electron/ipc/browse.js`、`electron/mcp/tools/{browse,shared,library,assets,app}.js`、`src/utils/searchTerms.js`、`src/hooks/{workspaceLogic,useWorkspace,useCollections,useAssetMutations,useMapDrawer}.js`、`src/components/{Toolbar,FilterBar,Gallery,TagsSection}.jsx`、`src/components/map/{MapDrawer,useMapPoints}.js`、`src/components/filters/SmartCollectionControls.jsx`、`src/api/browser/{query,catalog,collections,tags,files}.js`、`src/App.jsx` 及对应单测/E2E。未在真实用户图库或 NAS 磁盘上实测 I/O。

---

## 二、增量复核（`53fd4be3..5d3f4f87`）

覆盖三个后续提交：
- `9605b049`：无结果时展示确认后的空搜索态（清空关键词 / 扩大到全部素材 / 工具栏返回上次搜索），`loadedQuery` 升级为 `loadedBrowse = { key, query }`。
- `9c95192b`：1–4 个去重词改为直接 `AND`，≥5 词走 `json_each(?)`；含新关键词语法的智能合集规则升为 `version: 2`（配 `search_mode: "terms"`），旧规则保留 `version: 1`。
- `5d3f4f87`：`commands.js` 中 5 处 `--search` 改为 `--search=${search}`，补充 6 项命令单测与 `--status` E2E。

### 2.1 已解决 / 部分解决项

- [x] **F2（主路径）已解决**（`5d3f4f87`）— `apps/desktop/electron/sidecar/commands.js:22, 57, 72, 117, 173` 已将 `facetViewArgv`、`locateImageAsset`、`browseImages`、`browseMapPoints`、`browseCollection` 全部改为 `` `--search=${search}` ``，修复了 `-NR-3`、`--status`、`--` 等前导 `-` 检索词在画廊、筛选计数、定位、地图与 MCP `search_assets` / `browse_map` 的 `argparse` 崩溃。
- [x] **F1（1–4 词常见查询）已解决**（`9c95192b`）— `services/sidecar/src/media_workspace/db/browse.py:307-314` 对 `len(patterns) <= 4` 直接拼接 `AND` 子句（最多 44 个绑定参数/层），消除了 2–4 词常见搜索中每行解析 JSON 的 ~1.6–2× 性能损耗。
- [x] **空搜索防抖误显防护完善**（`9605b049`）— `apps/desktop/src/hooks/useWorkspace.js:291-294, 545, 742, 1263-1264` 将 `loadedQuery` 升级为 `loadedBrowse = { key, query }`，并配合 `searchPending` / `searchSettled` 与 `App.jsx:2088-2092, 2113`，确保防抖期内或切换筛选未落地前不会误弹“无匹配”或“在全部素材中搜索”（避免别名命中或分页外命中在落地前被误判为空）。

### 2.2 仍然存在及新引入的缺陷

- [x] **I1 · P2 · CONFIRMED（`9605b049` 新引入 — 返回时恢复筛选缺陷）** — **从带地图区域筛选（`filters.geo`）的合集扩大到全部素材后再点击“返回上次搜索”，地图区域筛选会被静默清空**
  - **位置**：`apps/desktop/src/hooks/useWorkspace.js:1042-1044, 1266-1269`（`searchAllAssets` / `returnToSearch`）与 `apps/desktop/src/hooks/useMapDrawer.js:106-112`。
  - **依据与复现**：
    1. 打开任意手动合集（`activeCollectionId = col_1`），展开地图抽屉并平移/缩放地图产生视口筛选（`filters.geo = { mode: "bounds", ... }`，可同时叠加评分等其他筛选）。
    2. 在搜索框输入一个无匹配的关键词，点击空态中的 **“在全部素材中搜索”**（`searchAllAssets`）：`searchOrigin.scope` 保存了含 `collectionId: col_1` 与 `filters.geo` 的完整 `scope`，视图切到 `All Assets`（`activeCollectionId` 变为 `null`）。
    3. 点击工具栏左上角 **“返回上次搜索”**（`returnToSearch` → `goTo(scope.searchOrigin.scope)`）：`activeCollectionId` 从 `null` 变回 `col_1`，`filters` 恢复为含 `geo` 的对象。
    4. `useMapDrawer.js:106-112` 的 `useEffect` 监听到 `[activeCollectionId]` 变为真值且 `workspaceRef.current.filters?.geo` 存在，立即执行 `setFilters(rest)` 删除 `filters.geo`。结果：其他筛选（评分、标签、相机、人物等）均恢复，唯独地图区域筛选静默丢失，返回后的结果集与原搜索范围不一致。
  - **建议**：将“切换合集自动清除 `geo`”收口到进入新合集的显式导航（`selectCollection`）而非对 `activeCollectionId` 变化的副作用，或在 `returnToSearch` 恢复时跳过该清除逻辑。

- [x] **I2 · P2 · CONFIRMED（F1 残留 — `9c95192b` 未覆盖 ≥5 词）** — **5 个及以上不同词仍走未物化的 `json_each(?)`，5 词常规描述查询慢 ~1.8×，长粘贴输入仍达秒级**
  - **位置**：`services/sidecar/src/media_workspace/db/browse.py:319-320`（`_search_clause`）。
  - **依据与复现**：同 50,000 素材内存库实测：
    - 5 个不同词（如 `2026 trip users photos zzz`）：当前未物化 `json_each(?)` 单次 `COUNT(*)` 耗时 **313.5 ms**，物化 CTE 为 **172.2 ms**（快 1.82×），且在 `get_facet_values` 的双轮 150k `asset_tags` 扫描中进一步放大。
    - 2,000 个不同词（首词即不命中）：当前 `COUNT(*)` 耗时 **3,322.8 ms**，一行改为 `NOT EXISTS (WITH _t(key, value) AS MATERIALIZED (SELECT key, value FROM json_each(?)) SELECT 1 FROM _t AS term WHERE {hit} IS NOT TRUE)` 后降至 **155.4 ms**（快 **21.4×**）。
  - **建议**：在 `browse.py:320` 为 `json_each(?)` 加上内联 `WITH _t(key, value) AS MATERIALIZED (...)`（SQLite 3.35+ 支持，当前运行环境为 3.54.1），无需修改任何调用方 SQL。

- [x] **I3 · P3 · CONFIRMED（F2 残留 — `5d3f4f87` 遗漏）** — **`commands.js` 的 `searchFacet`（`--q`）与 `listTags`（`--query`）仍未用 `=` 拼接，工具栏输入 `--status` / `-NR-3` 时后台标签联想依然触发 `argparse` 错误**
  - **位置**：`apps/desktop/electron/sidecar/commands.js:337`（`searchFacet`：`if (q) argv.push("--q", String(q))`）与 `commands.js:598`（`listTags`：`if (query) argv.push("--query", String(query))`）；搜索框由 `Toolbar.jsx:256` 在每次输入防抖后直接调用 `api.searchFacet({ field: "tag", q: term, limit: 6 })`。
  - **复现**：在桌面工具栏搜索框输入 `--status` 或 `-NR-3`（或在筛选栏标签/城市下拉框输入 `-NR-3`、或通过 MCP `list_tags({ query: "-NR-3" })`）：虽然主画廊查询在 `5d3f4f87` 已正常返回，但随后的 `search-facet --field tag --q --status` 仍以 `argparse` 退出码 2 失败（在 `Toolbar.jsx:256` 被 `.catch(() => [])` 静默吞掉，导致以 `-` 开头的标签无法被联想或下拉搜到，并产生额外 sidecar 错误日志）。
  - **建议**：改为 `` argv.push(`--q=${q}`) `` 与 `` argv.push(`--query=${query}`) ``，并在 `commands.test.js` 补一条针对 `searchFacet({ field: "tag", q: "--status" })` 和 `listTags({ query: "--status" })` 的断言。

- [x] **I4 · P3 · CONFIRMED（`9605b049` 新引入 — 返回入口生命周期）** — **在扩大到“全部素材”后清空搜索或继续自由筛选，`← 返回上次搜索` 按钮长期残留；若原合集随后被删除则指向已删合集**
  - **位置**：`apps/desktop/src/hooks/useWorkspace.js:304`（防抖 `updateScope({ query })`）、`useWorkspace.js:1047`（`applyFilters`）、`useWorkspace.js:1055`（`clearRefinement`）、`useWorkspace.js:1266-1269`（`returnToSearch`），以及 `apps/desktop/src/hooks/useCollections.js:252-253`（`deleteCollection`）。
  - **依据与复现**：
    1. 从带筛选的合集进入无结果搜索 → 点击 **“在全部素材中搜索”** → 若仍无结果点击 **“清空搜索”**（或手动删空搜索框 / 点筛选栏 `Clear`），由于 `updateScope` 保留原有 `scope.searchOrigin`，此时用户已在未搜索的 `All Assets` 中浏览，工具栏仍永久显示 `← 返回上次搜索` 按钮，直至切换侧边栏视图或切换图库。
    2. 此外，若用户在 `All Assets` 期间于侧边栏右键删除了原合集或原智能合集（`useCollections.js:252-253` 仅检查当前 `scope.collectionId` / `smartCollectionId`，未清理 `scope.searchOrigin`），再点击 `←` 会跳回已不存在的 `collectionId`（显示空列表与回退标题 `Folder`）。
    3. 另注：`App.jsx:2090` 的 `onClear: () => workspace.setQuery("")` 走 250ms 防抖（期间先闪 250ms loading spinner 再发请求），未像 `clearRefinement` 那样立即取消定时器并重置 `query`（纯交互微延迟，非功能错误）。
  - **建议**：当 `query` 被清空（`!typedQuery.trim()`）时清除 `searchOrigin`；在 `deleteCollection` 中若 `scope.searchOrigin?.scope` 指向已删除的 `collectionId` 或 `smartCollectionId`，同步清除 `searchOrigin`；`emptySearch.onClear` 可直接取消 `searchTimerRef` 并立即 `updateScope({ query: "" })`。

- [x] **I5 · P3 · CONFIRMED（`9c95192b` 细节一致性）** — **MCP `smartRulesFrom` 对单个普通单词也写入 `search_mode: "terms"` 并升级为 `version: 2`，与 UI 保持 `version: 1` 不一致**
  - **位置**：`apps/desktop/electron/mcp/tools/shared.js:154-155`（`smartRulesFrom`）对比 `apps/desktop/src/hooks/workspaceLogic.js:52, 145`（`needsSearchMode` / `rulesFromScope`）与 `services/sidecar/src/media_workspace/db/smart_rules.py:95-106`（`normalize_rules`）。
  - **依据**：UI 保存单普通词（如 `sunset`）时省略 `search_mode`，`normalize_rules` 存为 `version: 1`，旧版应用可直接读取；而通过 MCP `manage_collections` 保存 `{ query: "sunset" }` 时，`shared.js:155` 无条件写入 `search_mode: "terms"`，使 `normalize_rules` 将其升为 `version: 2`，旧版应用会拒绝该合集。若 UI 后续编辑此 MCP 合集并保存，又会降回 `version: 1`。
  - **建议**：可接受（保守安全），若希望与 UI 对齐，可在 `shared.js` 复用 `/[\s"“_%]/u` 判断仅在需要新语法时写入 `search_mode: "terms"`。

- **F3 / F4 / F5 / F6 在增量复核时仍然存在** — 见第一节对应条目（`search_facet_values` 未转义 `%`/`_`、`shouldResetScopeForReveal` 在防抖期对别名/紧凑行误重置、嵌套旧合集带外层非 `all` `status` 编辑改字时预览丢失 `status`、非 ASCII 大小写与 BOM 细微差异）。

### 2.3 重点专项核对结论

1. **返回时恢复筛选（`9605b049`）**：
   - **已验证通过的场景**：从手动合集 + 评分/相机/标签/文件夹过滤、人物视图（`peopleGroup` 状态与 `App.jsx:294` 清理 effect 在同一批更新中协同正确，不会误清 `peopleGroup`）、磁盘文件夹（`folderPath` + `base` + `includeDescendants`）、智能合集（`smartCollectionId` + `base` + 附加筛选）、状态视图（`Rated`/`Recent`/`Missing`）、相似图视图（`similarTo`）扩大到 `All Assets` 并返回，均能准确恢复原地点、原排序（含合集内 `added-desc`/`added-asc`）、原 `includeDescendants`、原搜索词及常规筛选条件；编辑智能合集规则（`editingRules: true`）时正确隐藏“在全部素材中搜索”，防止编辑中途跳走。
   - **发现的缺陷**：从带 `filters.geo` 的合集返回时，`useMapDrawer.js:106-112` 会静默清除 `filters.geo`（见 **I1 · P2**）；清空搜索或删除原合集后 `searchOrigin` 未清理（见 **I4 · P3**）。

2. **旧规则与 v2 兼容性（`9c95192b`）**：
   - **已验证通过的场景**：
     - 既有 `version: 1` 智能合集（无 `search_mode`）读写均保持 `version: 1`，查询与编辑未改字时沿用原单 `LIKE`（含 `%`/`_` 通配）语义。
     - 含新关键词语法的规则落库为 `version: 2` + `search_mode: "terms"`；**旧版 AfterFrame** 调用旧 `parse_rules` 时会在 `version != 1` 处拒绝并返回 `None`（包括外层 `v1` 嵌套内层 `base` 为 `v2` 的情况，旧 `normalize_rules` 递归检查 `base` 同样会拒绝），避免错误把多词/字面匹配静默当成旧单模式 `LIKE`。
     - 嵌套混合规则（`v2` 叠在 `v1` 上、`v1` 叠在 `v2` 上）各层独立保留版本与匹配模式。
     - 编辑 `v2` 合集清空搜索词或改为单普通词后保存，平滑降回 `version: 1` 且移除 `search_mode`；`db/tags.py:rewrite_smart_rule_values` 在标签重命名/合并/删除时原样保留 `version: 2` 和 `search_mode: "terms"`；非法组合（`version: 3`、`version: 2` 无 `search_mode`、未知 `search_mode`）均被 `normalize_rules` 拒绝。
     - Web 内存目录（`api/browser/query.js`、`collections.js`）仅以 `search_mode !== "terms"` 判定语义，不依赖 `version`，无兼容冲突。
   - **发现的轻微差异**：MCP `smartRulesFrom` 对单普通词也标 `v2`（见 **I5 · P3**）；嵌套旧合集外层带非 `all` `status` 编辑改字预览不对称（见 **F5 · P3**）。

---

## 三、原始结论（截至 `5d3f4f87`）

整体实现结构清晰、测试覆盖扎实，核心关键词搜索能力（多词 AND、跨字段、直/弯引号短语、`%`/`_` 字面匹配、标签别名命中、筛选/地图/MCP/Web 一致性、旧智能合集编辑保护、空搜索恢复及 v1/v2 规则前向安全）均达到了较高完成度；三轮后续提交（`9605b049`、`9c95192b`、`5d3f4f87`）已解决首轮发现的两个最突出问题的主干路径（1–4 词直接 `AND` 与 5 处 `--search=value`）。

**合并前建议优先修复 2 项 P2（改动都很小且高收益）**：
1. **I1（P2）**：修复从带地图区域筛选（`filters.geo`）的合集扩大搜索后点“返回上次搜索”时，`useMapDrawer.js:106-112` 静默清除 `filters.geo` 的问题。
2. **I2（P2）**：在 `browse.py:320` 对 ≥5 词的 `json_each(?)` 加上 `WITH _t(key, value) AS MATERIALIZED (...)`，避免 5+ 词查询与长粘贴输入在 50k 级图库及 `get_facet_values` 扫描中退化为逐行重解析 JSON。

**可随本分支顺手修或转入后续小修的 P3 项**：
- **I3**：`commands.js:337, 598` 的 `--q=${q}`、`--query=${query}`（消除工具栏输入 `--status` / `-NR-3` 时后台 `search-facet` 报错）。
- **I4**：清空搜索或删除原合集时清理 `searchOrigin`（避免 `←` 按钮残留）。
- **F3**：`browse.py:search_facet_values` 补齐 `%`/`_` 字面转义。
- **F4**：收敛 `shouldResetScopeForReveal`，避免防抖窗口内对别名/紧凑行误重置。
- **F5 / F6 / I5**：外层带非 `all` `status` 的嵌套合集编辑预览、BOM/非 ASCII 大小写细节、MCP 单普通词与 UI 的 `v1`/`v2` 对齐。

## 搜索无结果时的操作

在测试合集中按五星筛选，搜索一个只在筛选范围外存在的文件名。清空搜索会保留原有的五星筛选。选择在全部素材中搜索后，可以返回这个合集和筛选范围。

![带有筛选条件的合集无匹配结果](assets/449/keyword-empty.png)
