# 图库连续缩放复核

Antigravity 对 `d3ceac65..aa6ca579` 做了静态审查，结论为 **Request Changes**。
以下是对原意见的复现与处理记录。修订沿用一个 Gallery、同一组选片和同一个 Lightbox。修订后的代码尚未交由原审查者复审。

## 加载与刷新

- [x] **P1-1 · CONFIRMED**　[ContactSheet](../../apps/desktop/src/components/ContactSheet.jsx) 把绘制与读取分开。在临时图库中给首批缩略图增加 350 ms 延迟，过渡期间连续按方向键，修复前 80 个不同 ID 在非缓存批次里共出现 240 次。现在同一图库已发出的批次可以写入缓存，过期的视口停止安排后续批次。绘制时核对路径、更新时间和预览版本。普通卡片已有的图像保留到小图就绪。
- [x] **P1-2 · CONFIRMED**　[useWorkspace.noteShown](../../apps/desktop/src/hooks/useWorkspace.js) 在 80 ms 内合并滚动通知。此前重叠视口里的 106 个不同 ID 发送了 328 次。现在同一次浏览只允许一批卡片补全请求在途，完成后按最新视口补齐缺项。以上两组数字统计批次中的 ID 次数，不代表 IPC 调用次数。
- [x] **P1-3 · CONFIRMED**　[紧凑行](../../services/sidecar/src/media_workspace/cli.py) 补齐来源标记。[卡片](../../apps/desktop/src/components/galleryRepair.js) 在详细信息未返回且缺预览时不直接读原图。缩放回普通尺寸后，保留视图的刷新同时返回可见区的完整卡片，屏幕上的人脸标记可保持挂载。通过临时数据和路径选择单测检查了 NAS 分支，未在真实网络盘上测量 I/O。

## 顺序、搜索与布局

- [x] **P2-1 · CONFIRMED**　[拍摄时间排序](../../services/sidecar/src/media_workspace/db/browse.py) 将无效日期与缺失时间归为一组，沿用升序在前、降序在后的规则。UTC 视频只转换整秒部分，保留小数秒参与比较。普通、紧凑两种返回格式都测试了正反序。
- [x] **P2-2 · CONFIRMED**　搜索词比较统一忽略首尾空白。只命中标签的两张照片在加减空格后仍可见。
- [x] **P2-3 · CONFIRMED**　[Gallery](../../apps/desktop/src/components/Gallery.jsx) 采用实测的上下内边距。复现时画布顶边与滚动区域顶边相差 60 px，数值随工具栏变化。缩放起点只扣一次子合集头栏高度。测试检查滚动时画布的两条边和动画首帧选框的位置。

## 低优先级与额外发现

- [x] **P3-1 · REFUTED**　用软链接打开临时图库，普通和紧凑行的预览路径相同。`resolve_catalog` 已解析图库根目录，未给每张预览增加文件系统访问。此结论只覆盖图库根目录为软链接的情况。
- [x] **P3-2 · PLAUSIBLE**　对齐音频条目的 `modified_time`，MCP 拼图复用界面的卡片补全流程，缺失文件名使用符号组。字段和入口差异可从代码确认，未分别复现全部边界表现。
- [x] **导入期间的视图保持 · CONFIRMED**　缩小后在末尾返回卡片，开始导入曾使 1,514 张的列表退回 360 张。导入启动和周期刷新都复用可见区窗口，窗口外只传 ID，补取新增条目。若原先已滚到底且末张未变，新增照片插入上方后仍停在底部。这条规则也适用于普通图库。正常翻页会改变末张，不会触发跟随。

## 复核范围

- [图库缩放](../../apps/desktop/e2e/184-gallery-zoom.spec.js)、[子合集](../../apps/desktop/e2e/118-collection-browse-levels.spec.js)、[导入刷新](../../apps/desktop/e2e/160-import-refresh-window.spec.js)、[排序与索引](../../tests/test_gallery_zoom.py)、[原图回退](../../apps/desktop/src/components/galleryRepair.test.js)。
- 5 万条模拟记录、180 张完整卡片，紧凑索引加可见卡片的 JSON 约 25.8 MiB，普通卡片实时刷新改用窗口外仅 ID 后约 1.9 MiB。首次完整紧凑索引仍约 25.7 MiB。这里只比较序列化数据量，未测真实图库帧率。
- 本轮保留现有的 Esc、Enter、默认排序和缓存淘汰策略。
