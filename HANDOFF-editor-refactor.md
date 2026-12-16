# 编辑器重构交接（2026-12-15）

写给接手的 agent。上一个会话（Claude Code，「编辑功能重构」）因为每周用量快满而停在这里。路径都相对仓库根目录 `media-resource-management/`。

## 0. 先读什么

1. 仓库规矩：`AGENTS.md`、`CONTRIBUTING.md`（跑 `npm run check` 和受影响的 e2e 才能说做完；新的用户可见行为要有 e2e；不放宽 spec；改默认或既有行为要在 PR 里明说；一个分支一件事，从 `main` 切，不堆叠；界面文案进 `en/` 和 `zh-CN/`）。
2. 计划：`docs/edit-document.md` 第 11 节（步骤、依赖、合并顺序），第 12 节风险，第 13 节决定。
3. R5 的计划和过程笔记在本机 `.claude/edit-doc-state/plans.local/`（被 git 忽略，不提交）：
   - `r5/r5-plan.md`：R5 的整个计划（C0 到 C7，门槛 G1 到 G17，第 13 节行为变化，第 14 节测试，第 16 节风险与退路）。
   - `r5/c0-notes.md` 到 `r5/c4-notes.md`：每一步做了什么、跑了什么、读数。`c4-notes.md` 末尾有 C4b 的部分。
   - `r5/pr-body.md`：#625 的 PR 说明底稿（第一行是 `Title:`）。
   - `r5/audit-2026-12-15.md`（和 `.json`）：今天的 hack 与重复实现审查，一条一个勾。
   - `wire/r5-rules.txt`：给每个子 agent 的规矩，一定要读。
   - `wire/STATE.md`：流水账，最后几行是最新状态。
   - `r5/c4-workflow.js`、`r5/c4b-workflow.js`、`r5/audit-into-plan-workflow.js`：最近三个工作流的脚本（Claude Code 的 Workflow 格式），里面的提示词就是每个阶段的任务说明，可以照着重跑或拆开手做。
   - 如果你不在这台 Mac 上，这些文件拿不到，先找负责人要。

## 1. 负责人的长期指示

- 「继续做，CI 过了就自动合并」：这条线的 PR，检查全过、没冲突就 `gh pr merge <N> --auto --squash`。别的会话的 PR 不碰。
- 有进展随时汇报，用中文（代码、命令、英文发布说明除外）。
- 大 PR、少拆；推之前本地跑受影响的 e2e，CI 只作最后一关；CI 一挂就修。
- 已定决策（不再问）：R5 甲1 = B（存图的字跟舞台走），甲2（拖出画板的部分照样显示），甲3 = (a)（任何缩放都清楚，所以有 C6）；乙、丙全部照计划；K3 = (a)（已在 ba651b6f）；W1 Windows 以 CI 为准；M1 每次问；保存卡住时用静态点加分步转圈；#620 先释放内存，`STRIP_BYTES` 保持 8 MB；图层面板留左上；抠图选择器的透明度滑杆不动；描边选项 (b) 负责人要了才做。
- 2026-12-15 负责人：审查里 main 上的条目「按推荐排进计划」（见第 4 节）。其中 `add_text` 没窗口时直接退回是上一个会话选的，负责人可以改成「保留两套、加对照测试」。
- 2026-12-15 上一个会话替负责人定的：G2、G13 的内存改用 bench 从外面统计活画布的像素内存（宽 × 高 × 4，强制 GC 前后各读一次），门槛的额度不变，进程工作集只作参考。原因：工作集看不到画布内存，C0 自己几轮之间差 130 到 370 MB。PR 里要写明；负责人反对就改回。

## 2. 硬规矩（每条都出过事或负责人明确说过）

- 绝不用 `pgrep -fl`、`pgrep -l`、`ps e`、`ps auxe`：会打印进程环境里的密钥。只用 `pgrep -f 'playwright[ ]test'`（只出 PID）；`ps -o pid,command`（不带 e）可以。给子 agent 的说明里也写上。
- 不 merge、cherry-pick 或照抄没合并的分支和别人的 PR（包括搁置的 #548，别碰）。不开堆叠 PR。
- 不轮询 CI（不写循环、不挂监视、不反复 `gh` 查、不定时唤醒）。负责人问时查一次可以。
- 按路径提交，不 `git add -A`。绝不提交 `node_modules`、`native/bin`、`native/exiftool`、`native/.cache`、`*.mlpackage`、`plans.local/`。
- 提交信息走 `-F` 文件（zsh 会吃掉双引号里的反引号）。PR 已有冲突时把 base 合进来，不 rebase、不 force-push。绝不 `git stash`。
- e2e 一次只跑一个 Playwright，经锁 `mkdir /Users/yiwang/Desktop/workspace/media-resource-management/.claude/edit-doc-state/plans.local/wire/e2e.lock.d` 拿锁，跑完一定 `rmdir`；trap 写在脚本顶层，不能写在 zsh 函数里（C3 出过事：函数里的 trap 当场放锁，几次测试重叠）。`--repeat-each` 最多 4。重跑前告诉负责人（风扇会狂转）。
- 不放宽 spec；按读数定的门槛要把原因写在旁边；新加或改的守卫要证明咬得住（改坏产品代码一次看它挂，再改回）。
- dev 不指向负责人自己的图库（仓库外的那个 `.afcatalog`）；不调用 afterframe、afterframe-dev、afterframe-prod 三个 MCP。
- 负责人的 dev app 可能在主检出的 5173 端口上跑：不用、不杀、不碰。不读不改主检出的 `apps/`（那是别的会话的分支），只有软链接过去的 `node_modules` 和 `exiftool` 例外。
- 共享的 `node_modules/.vite` 不删、不 `--force`；冷启动的 vite 用临时 `cacheDir`。
- `npm run check` 要把 `/Users/yiwang/Desktop/workspace/media-resource-management/.claude/edit-doc-state/plans.local/bin/pybin` 放在 PATH 最前（Homebrew 的 python3.15 没有 ruff）。不装、不升级、不链接任何 Python。
- 下载任何文件（含 CI 产物、Playwright 的 Chromium）先问负责人。网页版 e2e 用本机 Google Chrome：`plans.local/r4/web-chrome.config.js`。
- 不做完整的 Instruments / xctrace 录制（磁盘快满）。
- 发版、官网部署、COS 上传都是公开或花钱的：先问。外部 PR 和 GitHub 评论的原文要负责人同意。
- 中文文案不用「——」；`.afcatalog` 是文件夹不是文件。称呼负责人用 they/them。
- 单测每条约 300 ms 以内。GitHub PR 说明上限 65,536 字：`pr-body.md` 去掉第一行要在 60,000 以内。
- #625 有 CI 在跑时不要推（同一并发组会取消正在跑的 Windows 分片）。只在没有 run 在跑时推。
- `ssh afterframe-win` 连不上，最多试一次。zsh 里 `$VAR:x` 是修饰符，要写 `${VAR}:path`；不用 `set -- $x` 循环；zsh 不按空格拆变量，传多个文件用 `${=FILES}`。

## 3. 现状

### main

D1 到 D4、U1（#527）、R2（#547）、U2（#553）、R3（#560）、R4（#610）都已合并；`origin/main` 在 5ce60995。

### R5：草稿 PR #625（分支 `feat/r5-layer-canvas`，工作树 `.claude/worktrees/r5-layer-canvas`）

- 已推：`f2c7eaab`（C0 到 C4）。PR 说明 = 一行草稿说明 + `pr-body.md` 去掉 `Title:` 行，上次推的文件是 `.claude/edit-doc-state/plans.local/r5/body-c4-pushed.md`。
- `f2c7eaab` 的 CI：除 Mac e2e 第 1 片外全过（含 Windows）。挂的是 `132-frame-preview-edited.spec.js:307`「the whole artboard is on screen as it is in the file: turned, mirrored and straightened」，`camera-screen-stack, on screen: how far off at most`，读到 30.67，门槛 < 24。本机缺省、CI、展开面板三个窗口都过。已经 `gh run rerun 49661136696 --failed`。**第一件事**：看 rerun 的结果；再在本机 CI 窗口用 `--repeat-each=4` 跑 132:307，C3 的 dist（3e79e35f）和 C4 的各跑一遍，确认是不是 C4 带来的（C4 起舞台的字和贴纸由图层画布画，机模叠放模板上的字可能在 CI 的软件合成下画得不同）。是就修代码，不放宽门槛。
- 本地、没推、**上一个会话还没亲自核对**：C4b 写代码那段的 19 个提交，`b4245f0a` 到 `d3494889`（`git log f2c7eaab..HEAD`）。内容是审查里属于 R5 的各条（见 `r5/audit-2026-12-15.md` 的勾和 `c4-notes.md` 的 C4b 段），加 bench 的活画布内存读法。它的完整报告在 `r5/c4b-build-report.md`。工作流在它结束、性能那段刚开始时停掉的：工作树干净、锁已释放、没有 Playwright 在跑。
  - 它自己报的：`npm run check` 通过；184、80、19、131、141、173、128 在缺省和 CI 窗口全过（各 166），展开面板窗口只挂 131:513、128:1012、128:1199（main 上本来就挂）；C4 那一行其余 21 个 spec 缺省窗口 291 过；07-depth 6 过；网页版 42 过；存图语料 f2c7eaab 对它的 A B B A 没有一个文件变；新内存读法下 G2、G13 都过；G5 的 zoom-20x 还差 0.25。
  - 没做、写了理由的：R5D-3（共享字节缓存会改 R4 两个缓存的淘汰）、R5D-6、R5D-8、R5D-12（贴纸缩放 0 时两边默认不同，统一会改行为）、CR-1（要重录冻结的调用记录）。
  - **它发现的 C4 的 bug，要修**：被主体遮住的图层拖出画板边以后，舞台上出界的部分不画，整个拖出去就完全不画（`buildOccluded` 把图裁到输出框）。这和负责人已定的甲2（拖出画板的部分照样显示）冲突，不用再问，照甲2 修，并加 e2e。
- 核对 C4b 写代码那段（上一个会话每步都这样核对）：每个提交带 `Co-Authored-By` 行；冻结文件没动（`saveCorpus.calls.json`、`composeArtboard.calls.json`、`stickerOutline.calls.json`、`layerRaster.calls.json`、`saveDocument.parity.test.js`，除非 R5H-8 的见证用例确实需要、并写明理由）；动过的单测全过；spec 的改动逐条对比前后，只能更严；PR 说明长度。
- C4b 剩下的（工作流在写代码那段结束时停掉了，后面没跑）：
  1. 性能一轮：G3 拖 30 层（试「没动的层先合成成上下两张」）、G15 光晕大字改大小和转动（试手势中更便宜的画法，停下后必须清楚）、G5 缩放（查是不是画布大小造成的，是就归 C6）、G8 只量（归 C5）。A B B A 对 C0 的 dist（`.claude/worktrees/r5-baseline`，1c00f037），REPS=10，四块都解析完才报数。方法见 `r5/c0-bench.md`。
  2. 测量：`npm run check`；C4 那一行 28 个 spec（19 21 24 33 41 54 80 100 103 113 115 123 125 128 131 132 135 138 140 141 150 151 159 162 164 173 184 185）三个窗口各一遍，外加 184、141、131、80、173、19 各 `--repeat-each=3`；07-depth；网页版 04、05、06、11、12；存图语料 f2c7eaab 对 HEAD 的 A B B A。
  3. 两位复核（一位看「检查是否诚实、修复有没有引入新的 hack 或重复」，一位看性能和像素），然后修。
  4. 核对后推，更新 PR 说明（草稿说明一行写「C2 to C4 are in」），更新 `wire/STATE.md`，向负责人汇报。
  提示词全在 `r5/c4b-workflow.js` 里。
- C4 修复后还没过的门槛（各 +0.5 ms）：G3 拖 30 层 +0.54；G5 放大 5×/20× +0.80/+0.89；G8 面板打字每键 +1.05；G15 光晕大字改大小（适应窗口 +0.84、100% +0.76）、转动（100% +0.60）。原因都已查明（见 `c4-notes.md`）。C4b 的性能轮之后还没过的，拿数字问负责人。
- 已知不是 R5 带来的失败：展开面板窗口（1024 × 684）的 41:121、128:1012、128:1199（main 上也挂）、131:513（C0 也挂）；135:194、19:554 在 C0 上也偶发。
- 之后：C5（打字由画布画，`r5-plan.md` 第 10 节；`c4-notes.md` 的「For C5」列了交接给它的事，包括审查的 R5H-9 / R5D-7、R5H-16 / R5D-5，以及打字时 DOM 编辑框盖在所有图层上面、不受深度遮挡这个过渡期退步）、C6（放大时按视口裁，第 11 节）、C7（文档、「之后」的 bench、整套 e2e、手测，第 12 节「C7」）。C7 时：PR 说明里去掉 `plans.local` 的引用、第 17 节的文档改动（含把 `transition.writeLayers` 记进 U3）、转为正式、`gh pr merge 625 --auto --squash`。

### 文档 PR：审查落进计划（分支 `docs/editor-audit`，工作树 `.claude/worktrees/docs-editor-audit`）

- 负责人 12-15 同意按推荐排进计划。内容：`docs/review/2026-12-15-editor-hacks-and-duplicates.md`（整份审查，一条一个勾，每条标去处），以及 `docs/edit-document.md` 第 11 节加 R6、T1、T2，RC1、U3 补内容（详见第 4 节）。
- 已做完并核对：PR #634（`d242b56d`），已开自动合并（squash），纯文档只跑 core。合并前若和 main 冲突，把 main 合进来。和下面第 4 节的推荐比，有一处收窄：U3 只接手画布手势的写回和换父节点；面板的写回、`writeLayers` 本身和 `shownBasis.js` 放到 R6（面板按显示单位写，只能和它们读 v1 的地方一起搬）。T1 里留了一个要问负责人的：发布版里要不要彻底不带测试后门（要另做 e2e 专用构建，改 AGENTS.md 和打包版 e2e 的路子）。R5 的 C7 不要再往 U3 加「退役 `transition.writeLayers`」，#634 已经写了。

## 4. R5 之后的顺序（审查落进计划后）

R5 → T1 → T2 → RC1 → U3 → U4 → U6 → RC2 → U5 → R6，D2f、D2g 留在设计稿原来的位置。

- T1 测试后门只在 e2e 里装：测试 API 只在 e2e 启动时装、按需加载、方法表只建一次；产品代码里的测试开关收进一个只在测试时存在的对象；深度开关关编辑器时复位。
- T2 失败种子：存图对照 200 次里 14 次失败、历史模糊测试 3 次失败，逐个修掉或登记见证，这些种子进默认测试固定跑。
- RC1 加：裁剪取整收成一处（设计稿 4.8 第 4 条原定 R3、R4 收，已逾期）；`add_text` 没窗口时退回，删掉 sidecar 的 Pillow 画字（改既有行为，PR 里明说）。
- U3 加：写回走文档（`transition.writeLayers`、`shownBasis` 的写回）。
- R6 去掉过渡层（最后一步）：渲染器直接读文档节点，删掉 `transition.js`、旧图层格式、`getState()` 的派生字段。
- 手写贴纸的形状：落点由文档 PR 定，见那份 review 文件。

## 5. 做法（上一个会话的节奏）

- 每个 C 步一个工作流：写代码 → 测量 → 两位不同角度的复核 → 修。然后自己核对（署名行、冻结文件、单测、spec 只严不松、PR 说明长度），在没有 CI 跑时推，更新 PR 说明、`STATE.md`，用中文向负责人汇报（做了什么、读数、偏离计划的地方、没验证的）。
- 跑 e2e 之前先 `cd apps/desktop && npm run build`（spec 跑的是 `dist/`）。新工作树跑之前要链接 `node_modules`、`native/bin`、`native/exiftool` 和深度模型。
- `ScheduleWakeup`、监视 CI 都不要用；GitHub macOS 机器不够时分片会以「not acquired by Runner」取消，这不算失败，`gh run rerun <id> --failed`。

## 6. main 上别的待办（不急，排在编辑器这条线的空档）

- LUT 的修订；展开面板窗口那几条失败（40:134、40:558、41:121、128:1012、128:1199、131:508/513）。
- U6 的备注；`saveRecipe` 的 `pictureSize`；从库里拖贴纸；网页版导入文件夹的后续。
- `paletteFromPixels` 平局规则；边框第一次保存的收尾 bug；LUT 保存在主线程读回。
- `usePlanView` 留着的上一份好计划跨照片保留（R4 留下的）。
- 告诉负责人重启 dev app（#619 改了主进程）。
