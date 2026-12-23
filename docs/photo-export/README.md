# 照片导出

网格按选中列表导出。灯箱只导出当前照片。快捷键为 ⇧⌘E，Windows 为 Ctrl+Shift+E。每张照片生成一份副本，原件、已保存的编辑和图库记录保持不变。

## 实施顺序

| 功能 | 跟踪 |
| --- | --- |
| [转换格式](01-format.md) | [#702](https://github.com/YIWANG3/AfterFrame/issues/702) |
| [调整尺寸](02-resize.md) | [#703](https://github.com/YIWANG3/AfterFrame/issues/703) |
| [压缩和体积上限](03-compression.md) | [#704](https://github.com/YIWANG3/AfterFrame/issues/704) |
| [预览](04-preview.md) | [#705](https://github.com/YIWANG3/AfterFrame/issues/705) |
| [元数据和位置隐私](05-metadata.md) | [#706](https://github.com/YIWANG3/AfterFrame/issues/706) |
| [复制小图](06-copy-small.md) | [#707](https://github.com/YIWANG3/AfterFrame/issues/707) |

## 共用规则

- 打开导出窗口时锁定当前选择。读原件时检查文件版本，切换图库后终止旧任务。
- 从[共享预设](../../apps/desktop/src/exports/presets.js)读取初值。本次导出单独调整的选项随窗口关闭而清除。另存为、拼图、切图和合集导出沿用各自的设置。
- 目录沿用原来的选择。批量导出到源目录时，以第一张照片为准。固定目录不可用时提示用户检查连接。
- 逐张处理照片。通过[独占写入](../../apps/desktop/electron/atomicReplace.js)保存完整文件，同名自动编号。取消后保留已完成的文件。
- 原件有问题时继续处理其他照片。目录断开或空间不足时停止整批。重新检查和重试仅针对还没有交付的文件。
