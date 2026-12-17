# #449 · 本地自然语言找图

## 试用

在「设置 → 本地模型 → 自然语言找图」选择下载或点开名称从文件夹导入，再点「建立索引」。之后可以从搜索框旁的「按含义找图」输入「蓝色夜空下的铁塔」。最接近的 100 张照片按余弦相似度排列，可能包含无关画面。可以用关键词或筛选条件缩小这批结果，再返回之前的搜索。英文例子为 `a framed painted portrait`。

关键词、OCR、相似图的原有行为和快捷键都保留。默认没有权重和语义索引。首次和后续索引都需要主动启动，在后台任务中可以暂停、继续或取消。新增和变动的照片需要点「更新索引」。普通照片的原件离线或不可读时跳过。已索引且图库文件标记仍匹配的照片可以离线检索。音频和视频不参与索引。

2026-12-17 起，作为照片导入的 RAW 使用图库现有的缩略图建立索引。更新索引时无需连接原片所在的硬盘，也不会生成高清预览。没有缩略图时，先生成缩略图再更新索引。合并显示的 RAW+JPEG 只返回 JPEG。单独显示时两者都可参与搜索。缩略图必须位于图库自己的 `previews` 目录内，指向外部的符号链接会被跳过。

## 同一批样本的对比

只用仓库 `apps/desktop/e2e/fixtures` 里的 real-images、pet-images、people-images、test-images 共 29 张 JPEG，未写入文字标注。每行的四条查询共享目标照片。取任一目标的最好名次。首轮把夜景地名当成了已知事实，复查画面后删去地名，用下表查询重新跑了关键词基线和全部候选。

| 目标文件名，不含扩展名 | 中文 | 英文 |
| --- | --- | --- |
| larry_01，mimi_01 至 04 | 猫、猫咪的照片、找一张小猫的图 | a photo of a cat |
| bo_01、bo_02 | 狗、小狗的照片、帮我找一张有狗的图 | a photo of a dog |
| sealions_01 | 海狮、浮标上的海狮、几只海狮挤在一起 | sea lions on a buoy |
| IMG_0695-Enhanced-NR-3 | 夜晚的铁塔、亮着灯的高塔、蓝色夜空下的铁塔 | an illuminated tower at night |
| B0016108 | 梵高自画像、带画框的油画、画框里的人物肖像 | a framed painted portrait |
| 0Y1A6707-9 | 旧金山天际线、城市里的尖顶高楼、傍晚有月亮和高楼的照片 | a city skyline with the moon |

关键词检索的 24 条画面查询都没有命中，4 条文件名对照都命中。测试机为 M1 Max，CPU 推理，4 线程，分别启动进程，预热一次。图像计时含读取、方向校正和预处理，查询计时含编码和对半精度保存的向量排序。内存为整个进程的峰值。时间受本机其他任务影响。样本只有六类，包含十张简单渐变图，无法据此估计真实图库准确率或跨平台性能。

| 模型 | 中文首位 / 前十，共 18 条 | 英文首位 / 前十，共 6 条 | 权重 MB | 29 张实际用时 / CPU 秒 | 每张中位 ms | 查询中位 ms | 峰值 MiB |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: |
| Chinese-CLIP B/16 FP32 | 18 / 18 | 5 / 6 | 753.2 | 2.21 / 3.60 | 70 | 29 | 1117 |
| SigLIP 2 B/16 FP32 | 15 / 18 | 6 / 6 | 1500.8 | 3.00 / 4.66 | 91 | 32 | 1148 |
| Chinese-CLIP ONNX UINT8 | 18 / 18 | 6 / 6 | 190.2 | 2.24 / 5.46 | 69 | 64 | 520 |
| Chinese-CLIP ONNX FP16 | 18 / 18 | 5 / 6 | 377.4 | 6.80 / 18.34 | 237 | 178 | 1213 |
| SigLIP 2 ONNX 图 UINT8 文 INT8 | 11 / 14 | 6 / 6 | 378.0 | 2.61 / 5.82 | 69 | 22 | 1020 |
| SigLIP 2 ONNX FP16 | 15 / 18 | 6 / 6 | 750.9 | 4.67 / 15.30 | 157 | 61 | 2661 |
| SigLIP 2 ONNX 图 FP16 文 INT8 | 13 / 15 | 6 / 6 | 469.5 | 4.61 / 15.26 | 153 | 25 | 1501 |
| SigLIP 2 ONNX 图 UINT8 文 FP16 | 14 / 17 | 6 / 6 | 659.4 | 2.10 / 5.65 | 71 | 57 | 1989 |

选 Chinese-CLIP UINT8。单进程热查询 P95 为 95 ms。应用用独立进程做检索，结束后释放权重。直接调用 sidecar 检索函数，每次重新校验并加载模型，24 次中位 319 ms，未计进程启动和 UI 通信。完整后台任务首次为 29 张图写入索引用了 3.59 秒，未变动时重跑处理 0 张，模拟一行模型版本过期只处理 1 张，耗时 0.33 秒。

用已有向量循环填充一万行，512 维小端 FP16 每张 1024 字节。SQLite 加上版本、文件标记、主键和页开销后新增 14,221,312 字节，约 13.6 MiB。一万行热查询计入编码的中位耗时 78 ms。用 NumPy 每批扫描 512 行，保留前 100 名。没有引入 SQLite 扩展。MCP 的 `search_assets.semantic` 和界面共用排名，附加条件仅在这 100 张内过滤。

## 模型来源和分发边界

[Chinese-CLIP 项目](https://github.com/OFA-Sys/Chinese-CLIP/blob/master/MIT-LICENSE.txt) 有 MIT 许可。[原模型](https://huggingface.co/OFA-Sys/chinese-clip-vit-base-patch16/tree/36e679e65c2a2fead755ae21162091293ad37834) 和 [Xenova 转换版](https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/tree/f26904860903e70e050b8f48255e5f48401816e9) 在所查版本中没有单独明确权重许可。权重不随安装包分发，不复制到自建 CDN 或 Release。用户按需从上游获取。备选的 [Google SigLIP 2](https://huggingface.co/google/siglip2-base-patch16-224/tree/75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2) 和 [ONNX 转换版](https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/tree/dedd1e35000301332db9d8d769b3c0f9d5af72ad) 标有 Apache-2.0。

下载或离线导入同一版本的 `onnx/model_uint8.onnx` 和 `tokenizer.json`，共 190,652,571 字节。也可把两个文件放在同一个目录。模型置于应用数据的 `models/chinese-clip-b16-u8`，目录与图库分离。安装和推理前验证 SHA-256。移除权重影响本机所有图库。清除索引只删除当前图库的向量行，数据库可复用空页，文件未必立即缩小。
