# 转换格式

[#702](https://github.com/YIWANG3/AfterFrame/issues/702) · [照片导出](README.md)

摄影师可以把手机照片和下载的 WebP 一起转成客户能打开的 JPEG。网格里选好照片，打开「导出…」，选择文件格式和目录即可。

| 深色 | 浅色 |
| --- | --- |
| ![深色界面中的透明区域填充](format-dark.png) | ![浅色界面中的透明区域填充](format-light.png) |

## 操作

- 可选 JPEG、PNG 和 WebP。没有预设时仍用 JPEG、质量 92，每次询问保存位置。临时更改预设的格式会显示「仅本次」。切换预设或重新打开窗口后，格式恢复为所选预设的值。
- 转 JPEG 时，如有照片带透明通道，显示张数和填充色。初选白色，也可选择黑色或自定义颜色。PNG 和 WebP 保留透明通道。
- 动图和多页文件标为跳过，避免只交付第一帧。原件离线、解码失败和写入失败各有提示。恢复原件后点「重新检查」，再点「重试未导出的照片」。
- 视频和音频沿用原来的筛选规则。配对照片只导出选中的版本，已编辑的照片直接导出成品。

## 实现与验证

[导出窗口](../../apps/desktop/src/components/ExportPhotosDialog.jsx)每批最多检查 16 个文件头。[主进程](../../apps/desktop/electron/photoExport.js)复核来源、文件版本和目标参数，按[格式表](../../apps/desktop/shared/formats.mjs)决定扩展名。复用[另存为编码器](../../apps/desktop/electron/ipc/saveFile.js)，把方向应用到像素并将输出方向设为正向。

Sharp 有时能读 HEIC 文件头，却无法解码 HEVC 像素。导出直接让 [pillow-heif](../../services/sidecar/src/media_workspace/imaging.py) 解出全尺寸图，临时 PNG 保留可读的 EXIF、ICC 和 XMP。每张处理完就清理临时目录。RAW 使用全尺寸渲染，失败时不回退到小预览。

[端到端测试](../../apps/desktop/e2e/177-export-presets.spec.js)混选 JPEG、透明 PNG、静态 WebP、带旋转的 HEIC 和独立 RAW，检查输出尺寸、机型、透明度、填充色、原件内容及预设隔离。另一个用例覆盖离线恢复和动图跳过。[主进程测试](../../apps/desktop/electron/photoExport.test.js)覆盖半透明边缘、同名冲突、文件被替换和临时文件清理。
