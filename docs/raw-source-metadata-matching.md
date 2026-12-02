# 添加 RAW 源：按机身序列号和快门次数找原片

来源：GitHub #416（Ender-Wang）。他的 RAW 放在 NAS 上、按规则改过名，相机直出的 JPG 留在电脑上、用原名（比如 Nikon Z f 的 `EZF_1261.JPG`）。两边名字永远对不上，「添加 RAW 源」找不到原片。

这里只讲「添加 RAW 源」（`reverse_lookup.py`，JPG 和它的 RAW 是两张照片，检视器里标出原片）。同一文件夹、同名的同拍 RAW+JPG（`db/raw_pairs.py`，合并成一张）不变。

## 现在为什么找不到

- 召回只看文件名：`recall_candidates` 先按 `stem_key` 找；名字像相机起的（`IMG_1234`、`DSC_1234`，`camera_stem_token`）找不到就直接返回空，不再按拍摄时间找。`EZF_1261` 不算相机名，会退到「同机型、按时间远近」的 200 个候选，但下一步就被否决了。
- 否决：`filename_family_veto` 把名字相似度低于 35% 的候选全扔掉，改过名的 RAW 一个不剩。
- 打分：名字占 0.88（完全同名 0.62、字母数字同 0.14、相似度 0.12），元数据只占 0.12（时间 0.06、机型 0.03、比例 0.02、镜头 0.01）。就算没被否决，元数据全对也只有 0.12，离待确认的 0.7 都差得远。
- 没有可用的标识：`exiftool.py` 的 `TAGS` 不读序列号、快门次数、`ImageUniqueID`、亚秒。扫描 RAW 源用的是 `matcher` 档（`MATCHER_FIELDS` 只有拍摄时间、厂商、机型），连镜头都没读。

## 相机在 JPG 里写了什么

同一次快门写出的 RAW 和 JPG 用的是同一份 EXIF 和厂商注释：拍摄时间（到秒）、亚秒、机身序列号、快门计数、`ImageUniqueID` 两边一模一样。所以要找的不是「快门次数」本身，而是「这台机身这一张」的编号，两边都有就能一一对上。

本机能找到的样张不多（多数是修过图、厂商注释被删掉的导出），下表「核对」一栏写明是看过真文件，还是只查了 ExifTool 13.59 的标签表。

| 品牌 | 机身序列号 | 每张一个的编号 | 亚秒 | 核对 |
| --- | --- | --- | --- | --- |
| 尼康（含 Z f） | `Nikon:SerialNumber`，新机身另有 `ExifIFD:SerialNumber` | `Nikon:ShutterCount`（0x00a7，含电子快门，不回绕） | 有，2 位 | 标签表：ExifTool 用序列号加快门计数解密尼康厂商注释，所以凡有厂商注释的 JPG/NEF 两个都有。本机没有尼康原片 |
| 佳能 R 系列 | `ExifIFD:SerialNumber`、`Canon:InternalSerialNumber` | `Canon:ImageUniqueID`（每张一个 128 位编号）；部分机型 CameraInfo 里有 `ShutterCount` | 有，2 位 | R5 II 的 CR3、R6 III 的 JPG |
| 佳能单反 | `ExifIFD:SerialNumber` | 没有 | 有，2 位 | 5D IV 的 CR2 |
| 索尼 | `Sony:InternalSerialNumber`（不写 EXIF 序列号） | `Sony:ShutterCount` | 有，3 位 | A7 IV、A7C II、A7 V 的 ARW；JPG 用同一种厂商注释 |
| 富士 | `ExifIFD:SerialNumber`（新机身）、`FujiFilm:InternalSerialNumber` | `FujiFilm:ImageCount`（15 位，满 32768 回绕） | 样张里没见到 | X-T3、GFX 50S 的 JPG（下载件，厂商注释已丢） |
| 奥林巴斯 / OM | `Olympus:SerialNumber` 或 `ExifIFD:SerialNumber` | 没有 | 样张里没见到 | E-M5 III、OM-1、OM-3 的 JPG |
| 松下 | `ExifIFD:SerialNumber`（新机身）、`Panasonic:InternalSerialNumber` | 没有（`SequenceNumber` 只在连拍里编号） | 有，3 位 | G9 II、GH5 II、S5 II 的 JPG |
| 宾得 / 理光 | `Pentax:SerialNumber`、`Ricoh:SerialNumber` | `Pentax:ShutterCount` | 不确定 | 标签表；理光 GR 的 JPG 有序列号 |
| 哈苏 | `IFD0:CameraSerialNumber` | `ExifIFD:ImageUniqueID`（末 4 字节就是机身张数） | 没有 | 907X 的 JPG 和 3FR |
| 徕卡 | `ExifIFD:SerialNumber` | `ExifIFD:ImageUniqueID` | 部分有 | 只有 Lightroom 导出 |
| 大疆 | `ExifIFD:SerialNumber`、`XMP-drone-dji:CameraSerialNumber` | 没有 | 没有 | 机内直出 |

归纳：

- 有每张编号，能放心自动绑定：尼康、索尼、宾得（快门计数），佳能 R、哈苏、徕卡（`ImageUniqueID`），新款富士（`ImageCount`）。Ender 的 Z f 属于这一类。
- 只有序列号加亚秒：佳能单反、松下。
- 只有序列号和秒级时间：奥林巴斯 / OM、大疆、老富士。
- 顺带一个好处：Lightroom 按「全部元数据」导出时保留 `XMP-aux:SerialNumber`、`XMP-aux:ImageNumber` 和亚秒，但删掉厂商注释。本机的尼康导出里 `aux:ImageNumber` 就是快门计数（D3X 有一张是 100056，不可能是文件编号），佳能导出里它总是 0。所以导出时改了名的成片（这个功能本来的用途）也能靠序列号加张数找回 RAW。

## 方案

### 读什么、存在哪

两边（RAW 源和照片）都读出一个 `capture_ids`，只放能证明「同一台、同一张」的东西：

| 键 | 来源（按顺序取第一个） | 比较 |
| --- | --- | --- |
| `serial` | 公开序列号：`ExifIFD:SerialNumber`、`IFD0:CameraSerialNumber`、厂商注释里的 `SerialNumber`、`XMP-aux:SerialNumber`；都没有才用 `InternalSerialNumber`。存成 `body:…` 或 `internal:…`，去掉非字母数字和前导零，全零或少于 4 位当没有 | 同一类才比：相同是同机身，不同是两台机身；一边 `body` 一边 `internal`（比如索尼 ARW 对 Lightroom 导出）当作不知道 |
| `unique_id` | `ExifIFD:ImageUniqueID`、`Canon:ImageUniqueID`，全零当没有 | 相同是同一张，不同是两张 |
| `shot_count` | 厂商注释的 `ShutterCount`（尼康、索尼、宾得、佳能），富士的 `ImageCount` | 相同是同一张，不同是两张 |
| `aux_image_number` | `XMP-aux:ImageNumber`，0 当没有 | 只和对面的 `shot_count` 比，相同算同一张，不同不算冲突（各品牌含义不一） |
| `subsec` | `SubSecTimeOriginal` | 按两边较短的位数比，不同是两张 |

不用尼康 `ImageCount`、佳能 `ImageCount` / `FileNumber`：前者加上删除张数才等于快门计数，会和相邻一张的快门计数撞上；后者格式化或文件编号回绕就归零。镜头只是佐证，不进 `capture_ids`：同一张两边镜头名可能来自不同标签（`LensModel` 对 `LensID`），拿来否决会误伤。

存放：照片和 RAW 都写进 `assets.metadata_json`（`_file_metadata_fields`），匹配时按候选的 `raw_asset_id` 一次查出来。`raw_metadata_cache` 不加列，不升 schema（见待定 1）。`TAGS` 加上这几个标签，`MATCHER_FIELDS` 加 `capture_ids`，扫 RAW 源时就读；ExifTool 本来就在读厂商注释（`-fast` 不跳过），多几个标签几乎不花时间。没有 ExifTool 时照片用 Pillow 读 EXIF 里的序列号、`ImageUniqueID`、亚秒，RAW 没有。

### 召回：名字之外再按时间找

名字召回（`recall_candidates`）一字不改。另加一路：同机型、拍摄时间前后 2 秒内的 RAW 源，用 `capture_time` 上已有的索引查一个闭区间，最多 50 个；照片名字像不像相机起的都查。同一次快门两边时间一模一样，2 秒和 `raw_pairs` 的容差一致。两路合并去重后打分。

### 打分：两条路，取高的

名字这条路（`veto_reasons` + `score_candidate`）一点不动。元数据这条路单独算，候选的分数取两条路里没被否决的那个更高的：

| 元数据结论 | 分数 | 结果 |
| --- | --- | --- |
| 同机身，且同一张（`unique_id` 或 `shot_count` 相同，或 `aux_image_number` 对上 `shot_count`），且全部候选里只有它到这一档 | 0.98 | 自动绑定 |
| 上一档但不止一个候选到这一档 | 0.88 | 待确认 |
| 同一张，但有一边没序列号 | 0.88 | 待确认 |
| 同机身，同秒，亚秒相同（没有每张编号的机身） | 待定 2 | |
| 同机身，同秒，没别的证据 | 0.85 | 待确认 |
| 只有同机型、同秒 | 0.75 | 待确认 |

元数据这条路的否决（只作用在这条路上，不影响按名字的分）：机型不同、拍摄时间差超过 2 秒、两台机身（同类序列号不同）、两张（`unique_id`、`shot_count`、亚秒任一不同）。

几种要防的情况：

- 同型号两台机身：序列号不同直接否决，连待确认都不给。两台都没写序列号时只能到「同机型同秒」的待确认。
- 同一秒连拍：每张的快门计数、`ImageUniqueID`、亚秒都不同，兄弟帧被否决，只剩对的那张。原片不在 RAW 源里时，兄弟帧也不会冒充成待确认。
- 计数器回绕（富士满 32768、宾得之类）：自动绑定还要求同机身同秒，回绕回来的那张差了几个月，时间先否决了。
- 写死编号的机身（`ImageUniqueID` 全一样，或亚秒总是 00）：几个候选同时到「同一张」那一档，就只给待确认，不自动绑。

### 对按名字匹配的影响

- 分数、否决、阈值（0.90 / 0.7）都不变；按名字召回的候选，名字那条路的分和现在一样。
- 新增的只有两点：多了一路按时间召回的候选；一个候选可以靠元数据得分。所以按名字自动绑定的结果只会在一种情况下变：另一个 RAW 在元数据上是「同机身同一张」（0.98），说明名字配错了，比如两台同型号机身都拍出了 `DSC_0001` 而且同一时间拍的。
- 名字和元数据指向同一个 RAW 时，分数取高的那个，状态只会升不会降。
- 以前没有候选、显示「未匹配」的照片，现在如果 2 秒内有同机型的 RAW 源，会变成「待确认」。这是这次新增的行为。

### 已有图库

- 已经加过的 RAW 源：缺 `capture_ids` 的行在下次「添加 RAW 源」扫到这个文件夹时当作变了，重读一次（`load_raw_cache_index` 只把读过标识的行当作没变）。
- 已经导入的照片：`_MATCHED_METADATA` 加 `capture_ids`，下次重新导入时缺这个键的照片重读一次（每张一次 ExifTool），之后照旧跳过没变的文件。

## 待定

1. 存储：推荐不升 schema，标识放 `assets.metadata_json`，匹配时按 id 查。另一种是 `raw_metadata_cache` 加列、升到 schema 17（迁移 + 升级测试）：好处是以后能直接按序列号加快门计数建索引召回（能找回改过拍摄时间的 JPG），代价是升级后的图库旧版本打不开。
2. 没有每张编号的机身（佳能单反、松下）：同机身、同秒、亚秒相同，算不算自动绑定？推荐算（0.95）：同一台机身 10 毫秒内拍不出两张，写死亚秒的情况由「不止一个候选」那条兜住。不算的话这些机身改名后每张都要人工确认。
3. 「待确认」现在在检视器里和已绑定一样显示成「RAW 源」，没有任何「待确认」标记，确认只能走 MCP（`raw_pairing`）。只有同机型同秒的 0.75 会让更多照片出现这种「看着像绑上了」的情况。三个选择：照样给待确认；只靠时间的干脆不给；或者这次顺带在检视器里给待确认标一下（要加界面文案）。推荐照样给，检视器标记另开一个改动。
4. 序列号冲突要不要也否决按名字的匹配（两台同型号机身同一天都拍出 `DSC_0001`）？推荐这次不动，保证按名字的结果不变，以后单独做。
5. 改过拍摄时间的 JPG（时区修正）：时间差超过 2 秒就不走元数据这条路。推荐这次不管；要管就需要待定 1 的加列方案。

## 测试

- 单测（`tests/test_raw_source_metadata_match.py`）：改名、放在别的文件夹的 RAW 靠序列号加快门计数自动绑定；同型号另一台机身的同秒 RAW 不绑；同一秒连拍的三张各配各的，原片缺了也不会配到兄弟帧；按名字匹配的现有用例结果不变；缺 `capture_ids` 的 RAW 源和照片会重读。
- e2e（`35-raw-import.spec.js` 加一个用例）：RAW 源文件夹里放一张改了名的 DNG、一张同机型另一台机身的、一张同机身连拍兄弟帧，照片用相机原名；「添加 RAW 源」后照片自动绑定到改了名的那张，检视器里显示它为 RAW 源。夹具是 `luna-*.dng` 的副本，用 ExifTool 写上序列号、`ImageUniqueID` 和亚秒后提交（DNG 里写不进尼康厂商注释）。
