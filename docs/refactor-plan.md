# 分部分重构计划

建立：2026-12-30。状态：第 0 部分在收尾，第 1、2、3 部分可以同时开工。

把五个最大的协调文件拆开，行为一点不变。一个部分一个会话、一个分支、一个 PR；施工的会话自己请 GPT 审，
改到通过；指挥会话划边界、核对结果、安排合并。

## 各部分

| 部分 | 目标 | 什么时候能开 | 状态 |
| --- | --- | --- | --- |
| 0 清理 | 删没用的代码，解两处循环引用 | 已开 | 审核中，分支 `refactor/cleanup-unused` |
| 1 后台任务 | 拆 `job_runner.py`（2080 行） | 现在 | 未开始 |
| 2 编辑器外壳 | 拆 `EditorOverlay.jsx`（2497 行，一个组件） | 现在 | 未开始 |
| 3 散落的 SQL | `db/` 外面的语句收进 `db/` | 现在 | 未开始 |
| 4 命令和数据库 | 拆 `cli.py`（2957 行），解 `db/` 里的循环引用 | #814 合并后 | 等 |
| 5 图库状态 | 拆 `useWorkspace.js`（1618 行） | #814 合并后 | 等 |
| 6 主界面 | 拆 `App.jsx`（2780 行） | 第 5 部分合并后 | 等 |

1、2、3 的文件互不重叠，可以同时做，谁先好谁先合。4 和 5 一个是 Python 一个是前端，到时也可以同时做。

**不在计划里**：编辑器的文档模型和渲染（`editor/doc/`、`editor/render/`）、Electron 主进程、
`db/migrations.py` 和 `schema.py`、拼图、灯箱。

## 每部分都守的规矩

1. **只搬动，不改行为。** 界面、命令行参数和输出、数据库内容、任务的进度和取消、报错文字都不变。
   途中发现的 bug 记下来，另开 PR，不顺手修。
2. **只动自己那一格的文件。** 要动别的文件，先告诉指挥会话。
3. **不碰 #814 的文件，直到它合并。** 以它的本地分支为准，GitHub 上的可能旧。从工作树根目录查（工作树在同一台机器上时）：

   ```bash
   comm -12 <(git diff --name-only origin/main...feat/search-rebuild | sort) <(git diff --name-only origin/main | sort)
   ```

   应该没有输出。它的工作树里还有没提交的改动，也要看一眼。
4. **现有 e2e 一条不改就要过。** 单测只许因为东西换了位置而改 import 和 patch 的路径，断言不动。
5. **不为行数拆文件。** 拆出来的每一块要能用一句话说清管什么、依赖什么。拆完要传二十个参数的，边界就划错了。
6. **不留两份。** 不留旧实现、转手函数和兼容层，表里写明的例外除外。不新增循环引用，包括藏在函数里的 import。
7. 分支从 `origin/main` 开，不叠分支。别的部分先合并了，就把 main 合进来，重跑检查。

## 施工步骤

1. 读这份文档、`AGENTS.md`、`CONTRIBUTING.md` 和自己那一格的代码，跑一遍检查记下基线。
2. 写范围：`docs/review/YYYY-MM-DD-重构第N步-名字.md`，写清做什么、不做什么、拆成哪几块、每块的职责、怎么算过。
3. 请 GPT 审范围，通过了再动代码。
4. 施工，分几次提交，每次提交检查都能过。
5. 跑 `npm run check` 和相关 e2e（`cd apps/desktop && npm run e2e:remote -- mac <spec…>`，一次把要跑的都写上）。
   它会把当前提交传到公开仓库，跑之前先提交，并确认里面没有私人内容。
6. 请 GPT 审改动，改到通过。
7. 推分支、开 PR，标题 `refactor: …`，正文写：用户能看见的变化（应该是无）、跑过的命令和结果、GPT 审了几轮。
   **不要自己合并。**
8. 向指挥会话汇报：PR、检查结果、审核结论、没做的和途中发现的 bug。

## 请 GPT 审

用 Codex CLI，模型 `gpt-6.3-astra`，**每次都显式写只读沙箱**，不靠默认配置。提示词和回答放在 git 忽略的 `data/refactor-review/`，
每轮一个新文件：

```bash
codex exec -m gpt-6.3-astra --ephemeral -s read-only -C "$PWD" -o data/refactor-review/diff-r1.md - < data/refactor-review/prompt-diff.md > data/refactor-review/diff-r1.log 2>&1
```

`codex` 不在 PATH 里时，用 ChatGPT 应用自带的：`/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`。
它在读工作树，等它答完再改代码。

提示词里写清：提交号、范围文档在哪、已经跑过什么（让它别重跑）、要它重点查什么，还有下面的标准。

**只有这几类算不通过**：行为变了；可能丢数据；删了还有人用的代码；超出范围；留下新的重复或循环引用。
命名、风格和别的想法写进备注，不拦。

- 要它第一行写 `结论：通过` 或 `结论：不通过`，每条「必须改」带文件行号和证据。
- 它的意见逐条在代码里核实过再改。说错的写明理由，不照改。
- 每轮的意见和处理结果记进自己的范围文档，标 CONFIRMED / REFUTED。
- 第二轮起只看这次的修改和没解决的问题。
- 范围和改动各最多三轮。三轮还不过，停下来告诉指挥会话分歧在哪。

第 0 部分的教训：GPT 找到的都是扫描漏掉的。查「有没有人用」要包括 `createRequire`、拼出来的路径、整模块加载、
按清单加载，还有直接读源码文件的测试。

## 第 1 部分：后台任务

**归它的文件**：`job_runner.py`、`local_image_job.py`、`db/jobs.py`、新建的 `jobs/`；测试里 patch `media_workspace.job_runner.*` 的那些，
包括 `test_disk_space.py`、`test_import_source_gone.py`、`test_jobs.py`；`scripts/bench-import/measure.py`；
`apps/desktop/src/components/activityLabels.test.js` 里读 `job_runner.py` 源码的那一处。

**现状**：一个文件装着 12 种任务，和它们共用的取消、暂停、进度节流、降优先级、e2e 用的停顿。
`run_people_index_job` 493 行，`run_import_job` 468 行。`local_image_job` 从 `job_runner` 拿共用的东西，
`job_runner` 又在函数里 import 它，成了一个环。

**要变成**：共用的生命周期自成一个模块，谁都不依赖；每种任务一个模块；两个最长的函数按阶段拆开。环没了。

**注意**
- `cli.py`、`tests/test_visual.py`、`tests/test_verify_patient.py`、`docs/developer-setup.md` 是 #814 的文件，这部分不能动。
  所以 `job_runner.py` 先留成一个只有 import 的入口，第 4 部分再删，文档也到那时改。
- `semantic.py`（也是 #814 的）和 `local_ocr.py` 从 `local_image_job` 拿 `run_local_image_job`，这个名字和位置不变。
- 取消和暂停之后能接着跑、任务做到一半崩了的记录、进度写库的频率、commit 的位置，都是行为。
- 人脸任务的工作进程只能在 stdout 上说协议。

**e2e**：导入、监视文件夹、人脸、宠物、标注、重绘、手写字、预览图、颜色、朝向、OCR，还有 Windows 上的导入。

## 第 2 部分：编辑器外壳

**归它的文件**：`src/components/EditorOverlay.jsx`，`src/components/editor/state/` 和 `editor/components/` 里新建的文件。
这两个目录里现有的文件，只有签名非改不可时才动，并写进范围。

**现状**：一个组件约 2260 行，146 个 import。`editor/state/` 里已经有六十来个 hook，剩下的是把它们接起来的部分：
图层命令、边框命令、缩放和平移、键盘、保存和切图导出的参数、右侧面板的 props、测试用的入口，最后是整个画面的 JSX。

**要变成**：外壳只剩「有哪些部件、谁给谁什么」。先搬自成一块的（键盘、图层命令、边框命令、面板的 props、舞台的 JSX），再看剩下的。

**注意**
- hook 的顺序、effect 的先后、ref 在渲染时赋值的时机都是行为，搬的时候保持原来的次序。
- 传下去的函数和对象是不是同一个，决定重画多少。拆之前和拆之后量一次拖动、打字、拉滑块时各部件的渲染次数，不能变多。
- dev 下跑在 StrictMode 里，effect 会多跑一遍，也要试一遍。
- `editorTestApi.js` 看到的东西不变，e2e 和基准脚本都靠它。
- 不动 `editor/doc/` 和 `editor/render/`。

**e2e**：所有打开编辑器的 spec，约 96 个文件。

## 第 3 部分：散落的 SQL

**归它的文件**：`raw_sources.py`（44 处语句）、`external/sync.py` 和 `external/projection.py`（27 处）、`reverse_lookup.py`（15 处）、
`derived.py`（10 处）、`annotation.py`（10 处）、`watched.py`（7 处）、`annotation_location.py`（1 处），
和在 `db/` 里为它们新建的文件。

**要变成**：读写图库表的语句都在 `db/`，这些模块只管流程。先做 `raw_sources` 和 `external`，占一大半。

**注意**
- `db/__init__.py`、`db/assets.py`、`db/browse.py`、`db/collections.py`、`db/raw_pairs.py` 等是 #814 的文件，不能动。
  新函数放进新文件，调用方直接从子模块 import。
- 事务的边界一点不变：`commit()`、`BEGIN IMMEDIATE`、`SAVEPOINT` 留在流程里，不跟着语句搬。
- `external/snapshot.py` 和三个读取器读的是别的软件的数据库，`year_tiles.py` 有自己的缓存，`disk_space.py` 只有一处，都不搬。
- `reverse_lookup.py` 是导入最热的路径：搬完用 `scripts/bench-import/` 比一次前后。这个脚本归第 1 部分改，这里只用。
- 对外的函数名和位置不变：第 1 部分和 `cli.py` 在用，测试也按原位置 patch。这样不用改测试，也就不会和第 1 部分撞在上面那三个测试文件上。
- 只搬能换来好处的。留在原处的写进范围，说明理由。

**e2e**：RAW 来源、外部图库、导入、监视文件夹、重新扫描、标注、副本导出。

## 第 4 部分：命令和数据库（#814 合并后）

`cli.py` 有 152 个子命令，`build_parser` 一个函数 765 行，命令的处理函数在另一头。按领域拆：一个领域的参数和处理函数放在一起。
解 `db/` 里的两组循环引用（`tags` 和 `tag_shortcuts`；`browse`、`core`、`facets` 等八个）。删掉第 1 部分留下的 `job_runner.py` 入口，更新 `docs/developer-setup.md` 的 Background jobs 一节。

第 0 部分推迟的 Python 清理也在这里：`db/raw_pairs.py` 的 `forget_assets`、`db/assets.py` 的 `count_assets_for_annotation`、CLI 的 `enrich-raw`。
动手前重新查一遍有没有人用。

命令名、参数、输出的 JSON 和退出码不变，`electron/sidecar/` 不用改。

## 第 5 部分：图库状态（#814 合并后）

`useWorkspace.js` 管着图库的打开和切换、当前位置和筛选、列表的加载和翻页、选择、缺失的文件、和后台任务的联系。
按这些拆，`goTo()` 仍是换位置的唯一入口。#814 会大改这个文件，边界等它合并后再定。

第 0 部分推迟的前端清理也在这里：9 个多余的导出、没人用的 IPC `listLookalikes` 和 `deleteAnnotationKey`。

## 第 6 部分：主界面（第 5 部分合并后）

`App.jsx` 剩下的是各个页面、弹窗、菜单和快捷键的接线。等第 5 部分定了状态的形状再划边界。
