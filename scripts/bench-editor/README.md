# 编辑器性能测量

在构建好的 App（`apps/desktop/dist`）里测编辑器：打开、拖动、滑块、保存、切工具。结果和结论在 [docs/review/2026-11-28-编辑器性能评估.md](../../docs/review/2026-11-28-编辑器性能评估.md)。

走 e2e 的启动方式：临时 userData、种子图库的副本、自己的 MCP 端口，照片先用 MCP `import_directory` 导进这个临时图库再打开，走的是用户从画廊打开照片的那条路。不碰真实图库。改了渲染层要先 `cd apps/desktop && npm run build`。

```bash
node scripts/bench-editor/make-photos.js
```

用内置样片生成 2400 万、4500 万像素 JPEG（加了噪点，6 MB、11 MB，解码成本接近相机直出）和 1200 万像素 HEIC，放在 `$TMPDIR/afterframe-bench-editor-photos`（`BENCH_EDITOR_PHOTOS` 可改）。

```bash
REPS=3 node scripts/bench-editor/open-save.js
```

每张照片打开 `REPS` 次：多久能显示、多久能编辑，打开后 3 秒内的帧间隔和长任务，再保存一次（不带编辑，走原生路径）。

```bash
node scripts/bench-editor/interaction.js p45
```

裁剪工具里拖角、平移、滚轮、角度尺、缩放滑块、转 90°、撤销重做，每一项的帧间隔（p50、p95、最长）和长任务。按 120 Hz 的节奏发鼠标事件。`ONLY=wheel-zoom,angle-ruler` 只跑几项；`EXTRA=scripts/bench-editor/extra-layers-frame.js SKIPBASE=1` 改测文字图层、边框模板和保存。

```bash
SECTIONS=cost,save,angle,heic,reentry,close node scripts/bench-editor/deep.js
```

- `cost`：每个输入事件花多少主线程时间（CDP 的 Performance 计数），CPU 不限速和限速 4 倍各一遍。
- `save`：原生路径和 canvas 路径保存的主线程长任务、渲染进程和 GPU 进程的内存峰值；`FORMAT=webp`（或 `png`）存成那种格式，缺省 `jpg`。
- `angle`：拉正照片后，原生保存和 canvas 保存的结果是否一致；两张图另存在 `$TMPDIR` 下备查。
- `heic`：第一次打开 HEIC 时主进程卡多久；HEIC 和 JPEG 的拆图导出。
- `reentry`：反复进出边框和 LUT 工具；LUT 库默认 400 个（`NLUT=1200` 可改）；LUT 强度滑块和方向键切换。
- `close`：关掉编辑器后渲染进程的内存（噪声大，只作参考）。

帧间隔用 `requestAnimationFrame` 采样，长任务用 `longtask` 和 `long-animation-frame`。每次输入的主线程时间是整段操作的 `TaskDuration` 除以事件数，不是单帧数字。CPU 限速只模拟慢的 CPU，GPU 不变。
