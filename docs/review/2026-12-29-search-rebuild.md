# 搜索重做（#814）的独立评审与修复

评审：Codex（GPT）。修复：Claude。规则、参数和最终数字以 [docs/search.md](../search.md) 为准，评测的做法见 [scripts/search-eval/README.md](../../scripts/search-eval/README.md)。

- 第一轮评 `bc4f58214`，结论是暂缓合并。修复在 `ac0a52d6a`；`5b06c40ae` 合并 main；`0979bff63` 是文档里的实测数字和一处测试数据。
- 第二轮评 `41cbac834`，结论仍是暂缓合并。每一项的回复在[第二轮](#第二轮)。**第一轮的表按当时写的留着，和第二轮不一样的以第二轮为准**：M2、M4、ML-0、ML-2、ML-3、E1 到 E4、E6 到 E10、C1、C3、C5、C8、C9、C11、W2 当时标成“已验证”，范围都写宽了。
- 第三轮评 `b8d6bbe1b`，结论是还要改，16 项，回复在[第三轮](#第三轮)。同样，**第二轮的表也按当时写的留着**：M2、M5、E2、E3、E4、E7 到 E10、C1、C3、C5、C9、N1、W1、W2 只在当时的例子上成立，相邻的情形和写错的说法以第三轮为准。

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

# 第二轮

评审逐项核对了上一轮的 35 项，另提一项 N1。它给的反例都先在 `41cbac834` 上重现，再改。新增和改过的测试拿到 `41cbac834` 上跑：Python 有 34 处失败，界面有 3 个测试失败，改后全过。

## 模型和排序

| | 评审怎么说 | 改了什么 | 测试 | 状态 |
| --- | --- | --- | --- | --- |
| ML-0 | EOS 修得对；其余部分验证。`check_model.py` 有同名照片互相覆盖、没照片时会出错、只比归一化以后的向量、差多少都不算失败 | 四处都改了：按相对路径区分，照片可以不给，比没有归一化的向量，超过容许的差别就以失败结束。`--reference` 改成直接读 Google 发布的 `model.safetensors`，用 NumPy 从头算一遍两个网络，不需要 PyTorch | 故意少一个 EOS、向量长度错 1%，都会报错 | 已验证，结果见下。没有跑 Google 自己的 PyTorch 代码 |
| ML-1 | 0.75 可以留，证据只说明它能用 | 用新的评测重比了一次，见 search.md | `sweep.py _COMMON_SHARE=…` | 不用改 |
| ML-2 | 中英文平均没过线、单用英文过了线时，显示的却是按平均算的照片 | 哪种问法过线，就用哪种显示和排序。只留平均、去掉单用英文：画面题每题少 0.80 ± 0.46 分，落空从 4.6% 变成 6.1%，所以保留英文 | `test_what_lets_a_photo_through_is_what_it_is_shown_for` | 已验证 |
| ML-3 | A：别处一张照片有 cat 标签，2025 年的 100 张白图就全部显示。B：条件写在搜索框里和在筛选栏里选，结果不同。C：最低线是取舍，一组数证明不了每个系数 | A：去掉“标签里写着就不看最低线”这条规则。去掉以后画面题没有差别，搜索框 −0.03 ± 0.14。B：两种写法算同一件事。C：每个数都重新比了一遍，见 search.md | `test_a_word_on_one_photo_lets_no_other_through`、`test_what_else_is_asked_for_is_measured_by_those_photos` | 已验证；一万张以上仍然只有模拟 |
| M2 | 原例已修；“写着的一定在前”有例外；`_LOOK_MOST` 永远不起作用；没有比过按名次合并 | 例外写进 search.md；删掉不起作用的上限；比了按名次合并（1 ÷ (k + 名次)，k 取 60 和 10）：前 20 名 77.9、77.6，现在 78.0，没有更好 | `test_the_order_of_words_and_pictures`、`test_a_place_and_a_look_come_before_two_words_elsewhere` | 已验证。按名次合并的试验代码没有提交 |
| M4 | 5001 张都过线，第 5001 张怎么都看不到 | 去掉上限。10 万张造的数据里，结果 5000 张时一页 145 毫秒，1.5 万张 179 毫秒，10 万张 367 毫秒 | `test_every_photo_that_shows_it_is_there`、`a search that found the whole library fits a one-shot fallback too…` | 已验证。常驻进程死掉时改从 stdin 传结果，不受命令行长度限制 |
| M1、M3、M5 | 原例通过 | | | 不用改 |

| `check_model.py`（26 张图、19 句文字，macOS 26 / arm64） | 最多差多少（占向量长度） | 余弦最低 |
| --- | --- | --- |
| 和 Google 发布的权重比，图片 | 4.6e-6 | 1.00000000 |
| 和 Google 发布的权重比，文字 | 1.6e-6 | 1.00000000 |
| 权重留在文件里，和照常载入比（图片，文字） | 2.1e-6，8.7e-7 | 1.00000000 |
| 向量存成 FP16 | 2.8e-4 | 0.99999997 |
| JPEG 缩小解码 | 1.3e-2 | 0.99991671 |

## 评测

| | 评审怎么说 | 改了什么 | 测试 | 状态 |
| --- | --- | --- | --- | --- |
| E1 | 总分修好了；明细里还把“再显示”的算成找到；没有从真的搜索测过 | 明细分开列默认显示的和“再显示”里的；把线调到无穷高，从 `find` 一直算到分数 | `test_a_line_nothing_gets_past_is_worth_nothing` | 已验证 |
| E2 | 模型不能用时，“应该没有结果”的题照样满分；过期的向量还算有答案 | 模型按 App 自己的办法检查；只认和文件对得上的向量；每道题记下画面有没有参加；报错的题单独数 | `test_only_photos_the_pictures_know_are_judged`、`test_a_run_is_scored_again_with_marks` | 已验证 |
| E3 | 前面 95 张没标注，第 96 名被当成第 1 名 | 没标注的照片照样占位置。这个例子现在前 20 名是 0 分 | `test_photos_without_an_answer_keep_their_place` | 已验证。画面题的分因此普遍变低，和第一轮的数不能比 |
| E4 | 给手写题标的，会改到同样文字的自动题 | 标注按“类别 + 题目”记 | `test_marks_overrule_answers` | 已验证 |
| E5 | 通过；建议把摘要写进记录 | 每次记下题目、模型、评测代码、每一版代码的指纹。同样的代码也各跑各的，不再共用结果 | `test_a_digest_is_of_what_is_in_the_files` | 已验证 |
| E6 | 现在的评测跑不了 `bc4f58214` 的画面题 | 只用每一版都有的 `find.find`，不再碰内部函数。三版都用同一个命令跑出来了 | 见下面的结果 | 已验证 |
| E7 | 清理旧记录时会删掉别人的文件；两次同时跑可能用同一个文件夹 | 每次新建自己的随机文件夹并上锁，只删它自己和锁已松开的；旧记录不再自动删 | `test_nothing_it_did_not_make_is_removed`、`test_runs_at_once_and_runs_that_were_killed` | 已验证 |
| E8 | 同一张照片的中文句和英文句会出现在两批里 | 整句按拍摄日分到各批；每批有自己的“图库里没有的东西”。参数只看常用题和第一批，第三批定下以后只跑一次 | `test_another_batch_has_no_other_language_or_neighbour_of_the_same` | 已验证；仍是自动出的弱标注，82 条手写查询还没有人标 |
| E9 | 画面题能看到出题用的标签；去掉标注时漏了手写说明 | 画面题在没有任何文字的副本上搜；搜索框那份连手写说明、合集、人物一起去掉。另列“无说明”：只靠画面找到了多少 | `test_the_pictures_are_asked_without_a_word` | 已验证 |
| E10 | 三列表不能重建，也分不清涨在哪里 | 换成三个公开的提交，附逐题差值和 95% 范围；“应该没有结果”不再混进平均；不再有“只修正确性”那一列，它没有对应的提交 | `test_how_sure_a_difference_is` | 已验证 |

## 正确性和界面

| | 评审怎么说 | 改了什么 | 测试 | 状态 |
| --- | --- | --- | --- | --- |
| C1 | 按英文译名找到的，删掉标签后还在；只有“凭什么找到”变了时界面不更新 | 译名也当成词，每次重新核对；界面比较完整的答案 | `test_a_translated_word_is_a_word`、`test_a_sight_is_found_by_the_english_on_its_photos`、`asks again when new photos were compared…` | 已验证 |
| C3 | 搜索失败后保存，会把“2025年 四星 猫”整句存成词 | 保存和改条件前必须读懂这次搜索；没读懂就不保存，提示再试一次，原来的合集不动 | `keeps no search it could not read…`、e2e 186 | 已验证 |
| C5 | 索引补完只重读旧答案，编号加画面的搜索还是漏 | 补完后重新搜一次；答案带 `partial`，MCP 会说明可能不全 | `test_it_says_when_some_photos_words_were_not_to_be_had`、`reads the counts again once the text index is complete…` | 已验证 |
| C6 | 通过；“我想要小明和Mimi的照片”留下“我想要” | 补上“我想要”“我要”“看一下”“看看” | `test_a_request_is_not_part_of_what_to_look_for` | 已验证 |
| C8 | “已经排除的照片”留下“已经” | 只在后面是“留用/排除的”时一起去掉，“已经排除猫”不动 | `test_picked_and_rejected` | 已验证 |
| C9 | 搜 `IMG_2025-01-02.jpg` 也出来 `IMG-2025-01-02.jpg` | 完整文件名先找同名的，没有才找相近的 | `test_a_file_is_found_by_its_whole_name` | 已验证 |
| C11 | 加了引号以后，旧合集里的照片仍会有增减 | 不恢复旧的查法。改掉“找到的照片不变”的说法，写明哪些会变；原来的规则在升级前的备份里 | `test_what_a_phrase_saved_before_there_was_an_index_finds_now` | 不改行为，已写明 |
| N1 | 有一处引号，整句的年份和星级都不算了 | 只保护引号里的，其余照常读 | `test_quotation_marks_keep_only_what_is_between_them`（两处）、e2e 186 | 已验证 |
| W2 | 说明里有同样的词也算；`/` 和 `\` 不通用 | 路径只和路径比，两种斜杠都行 | `test_a_place_on_disk_is_nothing_but_that` | 已验证（字符串规则；没有在 Windows 上手动试） |
| C2、C4、C7、C10、C12、W1、L1、L2 | 原例通过 | | | 不用改 |

## 结果

同一个评测、同一套题，问三个提交：`bc4f58214` / `41cbac834` / 现在。各类明细和速度见 [search.md](../search.md#评测)。

| 平均得分 | 文字题 | 画面题 | 完整搜索框 | 图库里没有的，一张都不显示 |
| --- | --- | --- | --- | --- |
| 常用题 | 91 / 94 / 94 | 46 / 47 / 47 | 60 / 67 / 67 | 71% / 85% / 85% |
| 第一批 | 90 / 91 / 91 | 50 / 50 / 50 | 67 / 71 / 72 | 73% / 84% / 84% |
| 第二批 | 98 / 98 / 98 | 46 / 46 / 46 | 76 / 76 / 76 | 65% / 79% / 79% |
| 第三批，全部定下后只跑一次 | 98 / 98 / 98 | 55 / 55 / 55 | 83 / 83 / 83 | 76% / 84% / 84% |

- 第一轮说的“画面题 51 变成 54”不成立：它把“没有的东西一张都不显示”混进了平均，又给没标注的照片让了位置。画面排得并没有更准。
- 第二轮的修改和 `41cbac834` 比，没有哪一类明显变差；逐题看进步 85 题，退步 34 题。退步的主要是地标题（标着英文名的照片现在和拍摄地点在那里的一样靠前，题目只认地点），以及“暮色”这类只有英文过线的词，显示的照片变少。
- 评测还查出一处自己新引入的错误：地标的英文名一度也去合集名和文件夹名里找，一个地标显示的照片多了十倍。改成只查标签、地点和说明，加进 `test_a_sight_is_found_by_the_english_on_its_photos`，然后四批全部重跑，上面是重跑的结果。

跑过的测试（都在这一版代码上）：

| | 结果 |
| --- | --- |
| `npm run check` 的各部分 | Python 1216 个、Electron 1751 个、界面 8760 个，没有失败，跳过 3 个；lint、ruff、mypy、原生组件和构建通过 |
| 受影响的 13 组 e2e | macOS 89 个通过、4 个跳过；Windows 83 个通过、10 个跳过 |
| 用真模型跑 e2e 192 和 248（macOS） | 15 个全过。第一次有 1 个失败：电脑正忙，模型装得慢，测试没等它装好。现在先等“已安装”，和旁边的测试一样 |

## 第二轮以后还没有的

- 没有跑 Google 的 PyTorch 代码；和它的权重比过，见上。
- 一万张以上的真实图库、人工标注过答案的查询。
- Windows 上只跑自动测试，没有手动试，模型的内存和速度这次也没有重量。

# 第三轮

16 项（R3-01 到 R3-16）。模型的计算、中英文怎么合、过期的向量、没有张数上限、条件怎么读、RAW 配对的位置等，它复查后没有新的问题。它的反例都先在 `b8d6bbe1b` 上重现，再改。新测试拿到 `b8d6bbe1b` 上跑：搜索的 Python 测试有 23 处失败，界面有 9 个测试失败，改后全过。评审没有找到需要换模型、改 EOS、恢复张数上限或另换一套线的证据，这些都没动。

## 会影响搜索结果的

| | 级别 | 评审怎么说 | 改了什么 | 测试 | 状态 |
| --- | --- | --- | --- | --- | --- |
| R3-01 | 高 | `"IMG_07153.jpg" cat` 会先出来另一张像猫的 | 引号里的文件名和路径单独记下，哪条路进来的照片都必须是它；引号里别的词仍然只是“连在一起”，画面照样比，写进 search.md | `test_a_file_in_quotation_marks_is_asked_for_whatever_else_shows_it` | 已验证 |
| R3-02 | 高 | 打完字 250 毫秒内点保存，存进去的是上一版的字 | 保存、改条件、整批操作前先把框里的字用上（编号清单也先查完），再读懂它；改智能合集的条件时仍然只当成词 | `saves what was typed last`、`saves the list that was pasted last`、`saves the text of a smart collection as it was typed last`，各测 0、249、251 毫秒；e2e 186 | 已验证 |
| R3-03 | 高 | 靠英文译名找到的，存成智能合集就空了 | 译名原来是一次搜索附带的东西，规则里没有。现在是每个词自己的一部分，搜索、智能合集、数量、MCP 用同一个式子，`also` 整个去掉 | `test_a_saved_search_finds_what_the_search_did`、e2e 186 | 已验证 |
| R3-04 | 中 | 第一次回答还没到时来的通知会丢；只有 `partial` 变了时界面不更新；重新问的时候刚展开的又收起来 | 记下变过几次，回答到了以后对不上就再问一次；比较整个答案；展开与否看落地那一刻的；先问的后到也不会盖掉新的。没有变化就不再问，不会因为一直 `partial` 而反复问 | `asks again for what changed before there was an answer, once`、`leaves open what was opened while it was asked again`、`keeps the last answer when an earlier one comes after it` | 已验证（按事件先后测的，没有量过实际多久会碰上） |
| R3-05 | 中 | 完整路径带出名字更长的文件；`My Photo.jpg` 被读成 `Photo.jpg`；`//nas/…`、首层文件夹带空格的路径、`IMG_1234-5678.jpg` 被当成编号清单 | 路径先找正好是它的；整个输入正好是图库里一个文件的名字时就找它；界面和 sidecar 用同一份样例 `tests/disk_names.json` | `test_a_file_is_found_by_its_whole_path`、`test_a_file_is_looked_up_by_all_of_its_name`、`test_a_file_that_is_there_is_no_sentence`、`takes one path for a path and several for a list` | 已验证（字符串规则；没有在 Windows 上手动试） |
| R3-06 | 中 | 编号写在第七个词就找不到；译名那条路丢掉第 13 个以后的词 | 只有算分限 12 个词，找不找得到看每一个词；带数字、斜杠和点的词各自查，其余合起来查 | `test_every_word_has_to_be_there_however_many` | 已验证 |
| R3-07 | 低 | 三处说明比实现绝对 | search.md 改了：“两样都有的最前”改成“写在同样地方的，画面更像的在前”；写出“最接近有多近”的完整算法和画面加分的上限；地标题的退步见下面的结果 | | 已改 |

重跑评测时又查出一处原来就有的错误：“a skyline in Kyoto.” 里，地名和句号拆开以后，单独的句号也成了必须找到的词，“cats & dogs” 的 & 也是，结果按文字一张都找不到。改成：旁边还有别的词时，单独的标点不算；只搜一个标点仍然去文件名里找。智能合集和 MCP 走同一处代码。测试是 `test_a_full_stop_is_nothing_to_look_for`。

## 评测

| | 级别 | 评审怎么说 | 改了什么 | 测试 | 状态 |
| --- | --- | --- | --- | --- | --- |
| R3-08 | 高 | 别人的 `work-…` 文件夹里恰好有 `.running` 就会被删；同一秒的两次结果互相覆盖 | 标记里写明它属于哪个文件夹（名字和 inode），对不上就不动，复制出来的也不动；结果写完整了才放进 `runs/`，同名时另取名字 | `test_nothing_it_did_not_make_is_removed`、`test_runs_at_once_and_runs_that_were_killed`、`test_two_runs_of_one_second_are_two` | 已验证 |
| R3-09 | 中 | “无说明”里有光靠词就能找到的照片；第二轮说合集、人物也去掉了，不对 | 同样的题关掉画面再搜一遍，能找到的不算进这一列。更正：搜索框那份只去掉标签、说明、手写说明和 AI 判断的地点，合集、人物、日期、相机都在；画面题那份才全去掉 | `test_what_only_the_pictures_can_find` | 已验证 |
| R3-10 | 中 | 别的模型的向量也算“有答案” | 只认每一版都能比的向量；各版的模型不一样时不出分并说明 | `test_only_photos_the_pictures_know_are_judged` | 已验证。这次的图库里没有这种向量，不影响以前的数 |
| R3-11 | 中 | “分数是下界”不对；只标了不对的题能得满分；标成“其实有”的文字题还在算分 | 说明改成可能高也可能低，看“有答案”那一列；没有对的可比就不算分；文字、画面、搜索框一样处理 | `test_marks_that_only_say_what_is_wrong_are_no_score`、`test_photos_without_an_answer_keep_their_place`、`test_marks_overrule_answers` | 已验证。只影响有人工标注的题，总榜里没有 |
| R3-12 | 中 | 参数表里得分按类别平均，得分差按题平均，方向会相反 | 得分差也按类别平均，正好等于两行得分相减；search.md 的表重跑 | `test_how_sure_a_difference_is` | 已验证 |
| R3-13 | 中 | 条件加景物里有 8 对一模一样的题；第三批“只跑一次”说得不准 | 同一批里同样的题只问一次。第三批见下面的结果 | `test_two_things_and_things_with_conditions` | 已验证。同一批照片的不同问法仍算不同的题，README 写明误差范围因此偏窄 |
| R3-14 | 中 | “手写查询（文字）”其实也比画面 | 改名“完整搜索框”和“只看画面”，README 写明两遍共用一份标注 | | 已改 |
| R3-15 | 低 | `_NEAREST=3` 被读成 3.0，运行时报错 | 按 `find.py` 里的样子读：张数只能是正整数，名字写错、不是数、负数都直接说明 | `test_numbers_to_try` | 已验证 |
| R3-16 | 低 | 搜索绕了几层；试完参数不还原 | `also`、`clause[4:]`、按子串猜是不是地名都去掉；试完参数还原。**没有改的两处**：引号先换成占位字符再放回去，因为后面要靠位置认出每一段；`core.py` 的 `_ensure_column` 是原来就有的薄封装，和搜索无关 | 上面各项的测试 | 已改 |

## 结果

评测的代码改了，题目少了 8 对重复的，三个版本都重跑：`bc4f58214` / `b8d6bbe1b` / 现在。各类明细、参数表和速度见 [search.md](../search.md#评测)。

| 平均得分 | 文字题 | 画面题 | 完整搜索框 | 图库里没有的，一张都不显示 |
| --- | --- | --- | --- | --- |
| 常用题 | 91 / 94 / 95 | 46 / 47 / 47 | 60 / 67 / 67 | 71% / 85% / 85% |
| 第一批 | 90 / 91 / 91 | 50 / 50 / 50 | 67 / 71 / 71 | 73% / 84% / 84% |
| 第二批 | 98 / 98 / 98 | 46 / 46 / 46 | 76 / 76 / 76 | 65% / 79% / 79% |
| 第三批 | 98 / 98 / 98 | 55 / 55 / 55 | 83 / 83 / 83 | 76% / 84% / 84% |

- 这一轮改的都是边角错误，分数几乎不动：四批里进步 9 题，退步 1 题。画面题一题都没变。
- 第三批在第二轮里的顺序是：代码定下以后第一次看，发现地标英文名的错误（见第二轮的结果），改完四批全部重跑。所以第二轮写的“只跑一次”指的是最后那版代码，不是只看过一次。这一轮又跑了一次，没有按它的结果改过规则或参数。
- 上一轮说的地标题退步是真的排序退步：找到的照片数一样，但前 20 名里多了只写着译名的照片，最多的一题从 93 降到 43。没有人看过这些照片到底对不对。
- 参数表按同样的权重重算，结论没有变：没有一个数换了以后更好。原来写的“减 0.5 倍，搜索框 +0.08”现在是 −0.03，都在误差里。

跑过的测试（都在这一版代码上）：

| | 结果 |
| --- | --- |
| `npm run check` 的各部分 | Python 1228 个、Electron 1751 个、界面 8772 个，没有失败，跳过 3 个；lint、ruff、mypy、原生组件和构建通过 |
| 受影响的 14 组 e2e（多了编号清单那组） | macOS 96 个通过、4 个跳过；Windows 90 个通过、10 个跳过 |
| 用真模型跑 e2e 192 和 248（macOS） | 15 个全过 |

## 第三轮以后还没有的

- 和第二轮以后一样：没有跑 Google 的 PyTorch 代码，没有一万张以上的真实图库，没有人工标注过答案的查询，Windows 上只跑自动测试。
- 补索引的通知和第一次回答的先后，只按事件次序测过，没有量过真实使用中多久会碰上。
- 没有另外收一批没见过的景物、地标和带条件的题；常用的概念词表和产品自己的词表有重叠，所以分数不能说明没收录的说法找得怎么样。
