# 搜索重做（#814）的独立评审与修复

评审：Codex（GPT），对象是 `bc4f58214`，结论是暂缓合并。修复：Claude。规则、参数和最终数字以 [docs/search.md](../search.md) 为准，评测的做法见 [scripts/search-eval/README.md](../../scripts/search-eval/README.md)。

提交：全部修复在 `ac0a52d6a`；`5b06c40ae` 合并 main；`0979bff63` 是文档里的实测数字和一处测试数据。

状态分四种：**已验证**（修好，有回归测试或实测）、**待实际环境验证**、**未修**、**不用改**（附理由）。新增的回归测试拿到 `bc4f58214` 的代码上跑，有 32 处失败，修复后全过。

## 模型和排序

| | 级别 | 问题 | 根因 | 改法 | 回归测试 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| ML-0 | 高 | 没有用真模型核对过实现 | 测试都用替身 | 新增 `check_model.py` 逐项核对，查出一处真错误，见下 | `test_a_text_ends_where_it_ends` | 已验证；和官方 PyTorch 实现对照**未做**，要另外下载约 1.5 GB |
| M1 | 高 | 照片文件变了，旧向量还在影响全库的线 | 读向量时没有核对文件 | 只读和当前文件对得上的向量 | `test_vectors_follow_the_library` | 已验证 |
| M2 | 中 | 很弱的画面能把有标签的照片压下去 | 画面分除以最近那张，再近都是 1 | 除以“最近”和“碰巧”里大的；画面加分最多 0.6，低于说明里写着 | `test_what_a_photo_is_called_outweighs_pictures_that_say_nothing`、`test_words_and_pictures_are_one_list` | 已验证 |
| M3 | 中 | `cathedral` 让 `cat` 被当成图库里有 | “认得这个词”用了没打完的词的规则 | 只认整词；去掉名字和地点再查；中文词也查它的英文 | `test_the_start_of_a_word_says_nothing_about_the_pictures` | 已验证 |
| M4 | 中 | 结果有没说明的上限 400 | 常量没有写进说明 | 上限提到 5000，“再显示”100，写进文档；MCP 说明里去掉 400 | `test_every_photo_that_shows_it_is_there` | 已验证 |
| M5 | 中 | 文件编号和画面一起搜会漏 | 编号按整词找，画面又只按有没有编号筛 | 名字整段找，编号可以在文件名中间；几个词的型号算一个名字 | `test_what_only_names_a_photo_is_not_looked_for_in_pictures`、`test_a_name_next_to_a_thing_changes_nothing_about_the_thing` | 已验证 |
| ML-1 | | 只减中文常用词是否合理 | | 比了不减、几种比例、各减各的语言 | | 不用改：差别约 1 分，见 search.md |
| ML-2 | | 中英文怎么合 | 带逗号的英文走了另一条路 | 一律取平均，去掉那条分支 | `test_chinese_is_asked_in_english_too_and_a_sight_by_its_name` | 已验证 |
| ML-3 | | “图库里没有”靠的线是否成立 | 线偏低；下限没有用处 | 线提高约 10%，去掉下限；说了条件时按满足条件的照片重新量 | `test_more_photos_come_near_a_text_by_chance`、`test_what_else_is_asked_for_is_measured_by_those_photos` | 已验证；一万张以上只有模拟 |

### 用真模型查出的错误

评审核对了配置，认为文字输入正确。用真的 `tokenizer.json` 跑才看到：这个文件自带“补到 64 个”，我们又把第 64 个改成 EOS，所以每句短文字都有两个 EOS，而模型的文字向量正是从第 64 个位置读出来的。现在按官方的样子送：文字、一个 EOS、其余补 0，只有超过 64 个才截断。常用词向量用改好的输入重新生成。单看排序涨 0.4 到 0.5 分，方向一致，幅度不大。

| 核对（26 张图、19 句文字，macOS 26 / arm64，onnxruntime CPU） | 结果 |
| --- | --- |
| 权重留在文件里，和照常载入比 | 图片最大差 5.5e-7，文字 1.8e-7，余弦 1.000000 |
| 向量存成 FP16 前后 | 最大差 2.3e-4，余弦 1.000000；每句最像的 5 张有 99% 相同 |
| JPEG 缩小解码，和完整解码比 | 余弦最低 0.9998 |
| 送进文字模型的 token | 19 句全部是一个 EOS 在末尾、其余补 0，超长的截到 64 |
| 灰度、透明、EXIF 旋转、竖图、15:1 长条 | 都能编码，尺寸和通道正确 |
| 和官方 Transformers 的图片张量、input_ids、向量比 | **未做**，`check_model.py --reference` 已经写好，等下载官方权重 |

## 评测

| | 级别 | 问题 | 改法 | 测试 | 状态 |
| --- | --- | --- | --- | --- | --- |
| E1 | 高 | 正确的照片全藏在“再显示”里也能满分 | 只算默认显示的照片，另列“落空”“被挡住” | `test_a_gate_that_lets_nothing_through_is_no_good_search` | 已验证：把线调到无穷高，有答案的题是 0 分 |
| E2 | 高 | 没建画面索引，“没有结果”题也满分 | 没有索引就不算分并写明；建了一部分写明占比 | `test_a_run_is_scored_again_with_marks` | 已验证 |
| E3 | 中 | 前 95 张都没标注，名次照样满分 | 列出“有答案”，前 20 张里能判的占多少 | `test_the_picture_search` | 已验证：现在各类 83% 到 96% |
| E4 | 中 | 手写的查询会改到自动题 | 分开放、分开算，不进平均 | `test_marks_overrule_answers` | 已验证 |
| E5 | 中 | 两版代码不同也可能共用画面结果 | 比较全部源码和数据文件 | | 已验证 |
| E6 | 中 | 0.6.1 的成绩复现不了 | 更早的版本没有同样的入口，明确拒绝；撤掉文档里 0.6.1 那一列 | | 已验证；旧版成绩**不再给出** |
| E7 | 高 | `--data` 里已有的 `work/` 会被删 | 不是评测自己建的就停下 | `test_only_a_folder_of_its_own_is_emptied` | 已验证 |
| E8 | 中 | 一直用同一批题调参数 | `--others [第几批]`，各批互不重复。常用题用来调，第二批用来选，第三批只在参数定下后跑一次 | `test_another_batch_has_none_of_the_usual_questions` | 已验证；都是自动出的弱标注，手写查询还等人标 |
| E9 | 中 | 没有评过完整的搜索框 | 新增一组题：东西、东西加条件、整句、没有的东西；一半照片去掉标注再搜 | `test_two_things_and_things_with_conditions` | 已验证 |
| E10 | 中 | 没有修改前后的对照 | 见 search.md 的表 | | 已验证 |

## 正确性和界面

| | 级别 | 问题 | 改法 | 测试 | 状态 |
| --- | --- | --- | --- | --- | --- |
| C1 | 高 | 去掉标签后照片还在结果里；新照片比过画面后已有的结果不更新 | 结果分成“因为词”和“因为画面”，前者每次重新核对；画面索引更新后重问，有变化才换 | `test_a_photo_that_lost_the_word_is_gone_from_the_same_answer`、e2e 186、`asks again when new photos were compared…` | 已验证 |
| C2 | 高 | “cat”改成“find cat”少显示照片 | 同一个答案换了说法，也记成已经载入 | `trusts the photos of a question put in other words`、e2e 192 | 已验证 |
| C3 | 高 | 搜索慢时保存智能合集会丢条件 | 保存前等这次搜索读完 | `useWorkspace.test.jsx` | 已验证 |
| C4 | 高 | 升级后索引没建完，存下来的合集不全 | 导出、存成普通合集前等索引建完，等不到就报错 | `test_what_is_written_down_waits_for_every_photo`、`makes a folder of a smart collection from the whole library…` | 已验证 |
| C5 | 中 | 图库被别的写入占着时漏照片 | 搜索等 1 秒；还是没赶上就记下，建完通知界面重读 | `test_what_could_not_be_taken_in_is_asked_for_again`、e2e 186 | 已验证 |
| C6 | 中 | “小明和Mimi的照片”去找“和” | 连接词跟着人名走 | `test_what_joins_a_name_to_the_rest_goes_with_it`、e2e 192 | 已验证 |
| C7 | 中 | 点掉一个人，两个都没了 | 人按名字点掉 | `test_one_of_two_people_taken_off_leaves_the_other`、e2e 192 | 已验证 |
| C8 | 中 | “留用的照片”没有变成条件 | 留用、排除、无旗标和对应英文 | `test_picked_and_rejected`、e2e 192 | 已验证 |
| C9 | 中 | 文件名里的日期当成了拍摄日期 | 文件名里的不算 | `test_a_date_in_a_file_name_is_part_of_the_name` | 已验证 |
| C10 | 中 | RAW 有位置时，JPG 按地名找不到 | 和筛选、地图用同一条规则 | `test_a_photo_is_where_its_raw_was_taken`、e2e 192 | 已验证 |
| C11 | 中 | 旧智能合集里连着的词，升级后分开算 | 升级时加引号，意思不变 | `test_old_catalogs_keep_their_data` | 已验证 |
| C12 | 中 | MCP 同时给两种查询时漏照片 | 先按 `query` 圈定范围再排 | `searchAssets.test.js` | 已验证 |
| W1 | 中 | Windows 完整路径被当成编号清单 | 一条路径就是路径，几条才是清单 | `takes one path for a path and several for a list` | 已验证（字符串规则；不是真机操作） |
| W2 | 中 | 带空格的路径没有连着匹配 | 整段当一个词组，含 UNC、中文、空格和日期 | `test_a_path_is_looked_up_as_it_is_written` | 同上 |
| L1 | 低 | 旧的 Chinese-CLIP 模型留在磁盘上 | 启动时只删它自己的两个文件，文件夹空了才删 | `pictureModel.test.js` | 已验证 |
| L2 | 低 | 过时的说明 | 改正 | | 已验证 |

## 评审之外查出来的

- [x] 搜“灯笼”找不到标着 lantern 的照片：词表里有英文的中文词，也在标签和说明里找英文。
- [x] 搜“东京塔”找不到位置写着 Tokyo Tower 的照片。
- [x] 文字里带相机名时，剩下的词不再用英文问，也不算图库里有。
- [x] “哈苏 悬崖”这类带条件的，照片和全库最近的比，常常一张都不显示：改为按满足条件的照片量。

## 影响现有行为的变化

- 有标签、说明写着的照片一定排在只是看着像的前面。
- 搜中文也会在标签和说明里找英文；网格、智能合集和 MCP 都一样，所以智能合集里可能多出照片。
- 旗标可以直接写在搜索里。
- 启动时删掉旧的 Chinese-CLIP 模型文件（约 200 MB），它已经没有用处。
- 画面结果最多显示 5000 张，原来 400。
- 查过比原来退步的题：多数是弱标注判错（“晴天”现在也找到写着 sunny 的照片，算成多出来的）；真退步的有“天空树”，拆成天空和树去找，记在 search.md。

## 还没有做的

- 和官方 PyTorch 实现逐项对照（等下载官方权重）。
- 一万张以上的真实图库、人工标注过答案的查询。
- Windows 上只跑了自动测试（GitHub 的 Windows 机器）。模型在 Windows 真机上的内存和速度是评审前量的，这次没有重量。
