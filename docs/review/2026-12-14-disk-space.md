# #449 磁盘剩余空间保护复核

Antigravity 只读复核了独立分支 `codex/449-disk-space` 上的 `0544197bf19c..7c12bb57`。以下复现、修复和应用测试由开发侧完成。首轮提出三组高优先级问题和四组补充意见。修复提交为 `586bcb8d`。

## 首轮发现

- [x] **P1-1 · CONFIRMED** · `preview_service.py` 的 `generate_for_row` 和 `generate_batch`。音频封面写满被当成无封面，可能删除旧图。渲染中的照片写满时整个任务也会退出。测试分别复现了两条路径。现在音频和解码回退放行空间错误，批处理重新检查写入位置，保留上一版记录并重试未完成的那一张。持续写入失败时不会无限重试。
- [x] **P1-2 · CONFIRMED** · `disk_space.py` 的 `JobSpace._wait`。真实满盘时连等待记录也可能写不进去。测试模拟更新任务记录时 SQLite 报满。现在等待期间遇到磁盘、I/O 或无法打开文件的错误会回滚未完成的状态更新，重新检查取消请求和容量。用户暂停与导入让路标记保持独立。
- [x] **P1-3 · CONFIRMED** · `fileTransfer.js` 的 `transferFiles`。只够放下 JPEG 时，原有循环可能先移动 JPEG 再放弃 RAW。同步失败也可能遗留文件。已复现。现在先核算成对文件的总量，两个目标均就绪后再开始重新关联。空间不足时停止后续文件。独占新建目标并核对身份后再清理，关联结果不确定时仍保留源文件。
- [x] **P1-3 补充 · PLAUSIBLE** · `atomicReplace.js` 的非硬链接复制。没有在真实 exFAT 或 SMB 上复现操作系统复制失败后留下半个文件。不能仅凭错误码删除目标路径，那里可能是其他程序的文件。降级复制共用 `copyExclusive.js` 的独占文件句柄和身份检查。
- [x] **P2-1 · CONFIRMED** · `throughTemp`。编码器仅报写失败时，清理临时文件之后可能已经查不到空间不足。已在模拟写满后复现，改为清理前复查，并识别 Windows 常见磁盘空间不足信息。
- [x] **P2-2 · CONFIRMED** · `rawEditSource.js`。导出卷有空间时，系统盘 RAW 缓存仍可能写满。写之前检查缓存盘，无高清回退的导出保留空间错误，已有可编辑预览的原路径仍可回退。
- [x] **P2-3 · CONFIRMED** · `ipc/video.js` 和 `ipc/depth.js`。视频关键帧改为先检查缓存根目录，避免低空间时为每个视频建立空目录。用户清理景深缓存后，下一次生成会先重建目录。两种情况均有单测。
- [x] **P2-4 · CONFIRMED** · `cli.py` 的 `_cmd_generate_previews`。图库自动补图原先可能在用户取消等待中的导入后继续写盘。新增图库和预览位置检查，单次命令立即回报延期，不占住常驻进程。容量依据系统当前返回的可用字节，未另计 APFS 可能清理出的空间。

## 增量复核

Antigravity 在 `7c12bb57..586bcb8d` 的只读复审中确认以上三组 P1 和四组 P2 均可关闭，未发现新阻塞项。另有三条低概率意见，在 `ff43ca0f` 补测和修正。

- [x] **CONFIRMED** · 同一卷上通过硬链接移动 RAW 和 JPEG 无需预留额外两份文件。复现了保留量足够但不够完整复制时被误拒。现在只计算确实需要复制的文件，硬链接不可用时仍逐个核算。
- [x] **PLAUSIBLE** · 只读源文件原先令目标从创建时即只读。已用单测复现这一时序，目标现在写完后才应用只读属性。Windows 文件系统上写满后删除只读目标可能失败的推断尚未在 Windows 真机上验证。
- [x] **CONFIRMED** · 模拟渲染器在后台等待期间失败，空间恢复后才拿到通用错误。原先会将该张标为失败。现在任务记住分发时的等待次数，跨过等待的失败项也可重试一次。

末轮 Antigravity 仅查看 `586bcb8d..ff43ca0f`，确认这三项均已处理，没有新的合并阻塞项。

## 行为与范围

后台检查数据库所在目录及实际渲染目录。正常情况下按卷容量的 2% 保留空间，最少 2 GB，上限取 8 GB 和容量 10% 中的较小者。用户明确要求的导出按单文件检查，额外余量为 16 MiB 和容量 1% 中的较小者。容量未知时与确认空间不足分开提示。等待发生在任务运行期间，不承诺进程退出后从同一位置恢复。预检查不能为其他程序预留空间，硬件故障、写满导致 SQLite 无法更新或卷彻底离线时仍可能报错。

已有的可选缓存命中继续使用。当前人脸等模型随应用分发，未来可选模型的下载和解压需在该功能落地时接入。没有增加备份或自动删除用户文件的行为。

![隔离测试图库中，空间不足时的导入状态卡片](assets/449/disk-wait.png)

## 开发侧验证

使用 macOS、临时图库、模拟容量与模拟文件系统错误。没有实际填满磁盘，没有在 Windows 或真实 NAS 上测试这组改动。首次运行相关桌面测试时缺少 Core ML 景深模型。运行 `npm --prefix apps/desktop run fetch:models -- depth` 通过自检，补齐本地人脸模型并使用 `npm --prefix apps/desktop run fetch:models -- face` 验证，设定 `AFTERFRAME_TEST_PRORES` 为生成的 4K ProRes 测试片的实际绝对路径。

`7c12bb57` 和 `586bcb8d` 均完成了下列桌面回归，各自报告 `244 passed`。包括基线 `173-preview-export-parity` 中明确标为 `test.fail` 的一项，未修改既有断言。

```bash
cd apps/desktop
npx playwright test e2e/{06-save,07-depth,11-jobs-toasts,14-video,25-collage-batch,35-raw-import,36-mcp-jobs-tools,37-heic-import,45-collage-single,63-save-dialog,64-import-self-repair,65-search-during-import,70-native-video,71-people-view,72-people-flows,103-import-followups,107-straighten-save,111-canvas-save-worker,115-copy-move-files,131-depth-follows-geometry,137-editor-overwrite,149-import-drive-gone,154-verify-job,157-import-refresh-lighter,159-save-document,160-import-refresh-window,163-video-share-hover,170-reimport-unchanged-no-read,173-preview-export-parity,176-import-queue,177-export-presets,180-interrupted-move,181-import-isolation,182-export-ask-before-overwrite,187-disk-space}.spec.js --workers=3
```

最终代码 `ff43ca0f` 的 `npm run check` 退出 0。Ruff 通过，mypy 检查 65 个文件无错误。Python 共 851 项，跳过 1 项。Electron 通过 1,266 项，跳过 1 项。渲染端 5,711 项通过。Vite 构建成功，保留原有的大文件提示。

在同一次构建后，针对最终修正涉及的 15 个文件重新执行桌面测试，报告 `72 passed`，耗时 1.7 分钟。

```bash
cd apps/desktop
npx playwright test e2e/{11-jobs-toasts,35-raw-import,36-mcp-jobs-tools,64-import-self-repair,103-import-followups,115-copy-move-files,137-editor-overwrite,149-import-drive-gone,170-reimport-unchanged-no-read,176-import-queue,177-export-presets,180-interrupted-move,181-import-isolation,182-export-ask-before-overwrite,187-disk-space}.spec.js --workers=3
```
