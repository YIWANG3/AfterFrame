# 图库切换和外部目录同步评审

2026-12-23，Antigravity 桌面应用「AfterFrame 图库同步设计审查」对话。评审对象为 `codex/catalog-history-sync` 相对 `1f23f341` 的工作树。先审[设计](../catalog-history-sync.md)，再审代码，最后复核修复。评审只读代码，自动化检查另行运行。

## 设计阶段

- [x] **CONFIRMED** 直接连接启用 WAL 的外部 SQLite 可能创建辅助文件。[`snapshot()`](../../services/sidecar/src/media_workspace/external/snapshot.py) 拒绝活动锁、非空 WAL 或回滚日志。只在私有临时目录打开数据库，确认前核对内容摘要和媒体清单。
- [x] **CONFIRMED** 普通导入记录的扫描根和媒体授权范围均大于外部目录选择。[`_index()`](../../services/sidecar/src/media_workspace/external/sync.py) 分批处理精确文件，关闭根注册。[`allowlist.js`](../../apps/desktop/electron/media/allowlist.js) 按关联文件的规范路径授权，无须逐个访问磁盘。501 个文件与同目录无关文件的回归测试见 [test_catalog_sources.py](../../tests/test_catalog_sources.py)。
- [x] **CONFIRMED** 预览期间可能切库，确认时目标也可能已发生本地编辑。[`catalogSources.js`](../../apps/desktop/electron/ipc/catalogSources.js) 绑定发起窗口、图库路径、目录身份及切换代数。单次确认后令牌作废。应用前在事务中重新读取目标值。A → B → A 仍拒绝旧令牌。
- [x] **CONFIRMED** 同一原片的多个版本、合并的 RAW+JPG 及不同来源可能争用成员和元数据。[`project()`](../../services/sidecar/src/media_workspace/external/projection.py) 汇总所有版本，合集只加入可见素材，独立记录贡献方。保留用户改名和手动成员。不删除本地合集。色标原值只在版本记录中保存，关键词以层级路径显示。
- [x] **CONFIRMED** 仅依赖文件大小和修改时间无法阻止已移除的素材被同步回来。映射独立于素材存续，找不到已映射的素材就跳过。重复副本合并也排除已映射项。来源贡献的标签独立记录，保留其他来源和用户的标签。
- [x] **PLAUSIBLE** 重选改名或复制的源目录可能重复导入。以文档 UUID 或全部文件全局 ID 的摘要检查重复绑定，对同一路径换库再检查已知 ID。目录已分叉、没有稳定 ID 时无法完全自动判断。保留人工核对这类源的限制。

## 代码阶段的五项反馈

1. [x] **CONFIRMED** 初次未评级可能清空 XMP 星级，本地单方面修改可能重复报告冲突。区分缺列、空值、零和实际评级，记录上次来源值与上次应用值。[`raw_pairs.reconcile`](../../services/sidecar/src/media_workspace/db/raw_pairs.py) 同时复制值和归属。
2. [x] **CONFIRMED** 单张照片未成功索引，可能导致同批其他照片的映射也回滚。[`_apply()`](../../services/sidecar/src/media_workspace/external/sync.py) 按实际索引结果计数，跳过坏图并保存其他项的来源关系。模拟解码器跳过单张文件后，重试只新增一张。
3. [x] **CONFIRMED** 使用硬链接发布托管副本不能适配所有移动盘。[`copy_original()`](../../services/sidecar/src/media_workspace/external/managed.py) 改用独占创建，完成后核对内容，重试复用已完成的副本。先验证同步版本和预览清单，再复制。异常或校验失败时，只清理设备号和非零文件编号仍匹配的本次副本。未在实际 exFAT 或 SMB 设备上测试。
4. [x] **CONFIRMED** 旧图库长任务可能占住新图库的导入序列。[`pipeline.catalogChanged()`](../../apps/desktop/electron/pipeline.js) 更换队列时重置调度状态，原来排队的请求仍检查所属图库。测试在旧任务未结束时启动新库导入。
5. [x] **CONFIRMED** 仅改过设置的空图库无法从历史打开，普通目录可能被当作新库。[`checkExisting()`](../../apps/desktop/electron/catalogHistory.js) 识别设置文件和空的内置子目录。打开已有库不创建目录，检查 `catalog_info` 后再切换。**REFUTED** 直接放行只有 `catalog.db` 的目录这一建议不适用。[`CatalogPaths.db_path`](../../services/sidecar/src/media_workspace/catalog.py) 只读取 `catalog.sqlite3`，放行只会另建空库。

## 界面复核

Antigravity 在同一桌面对话中确认第 1、2、4、5 项已解决，认可拒绝只有 `catalog.db` 的目录。第 3 项追加了写入中断、摘要错误、他人替换目标文件和过期预览四个场景。重新读取最新的 `managed.py` 与测试后，评审确认该项没有剩余阻断。另采纳文件编号为零时不自动清理的建议。进程被强制终止时，未完成的文件可能保留。若文件内容不符，重试仍拒绝覆盖。

## CI 回归复查

- [x] **CONFIRMED** [首次 CI](https://github.com/YIWANG3/AfterFrame/actions/runs/51282769162) 中，macOS 的音频播放控件异常，Windows 切到新图库后仍显示旧播放器。[App.jsx](../../apps/desktop/src/App.jsx) 中同级的 `CatalogSources` 和 `AudioPlayer` 使用相同的图库路径作为 React key。给同步面板的 key 加上 `sources:` 前缀，让两个组件在切库时分别卸载。重新构建后运行 `npx playwright test e2e/178-audio.spec.js --workers=1`，原有 4 项测试全部通过，未修改用例。
- [x] **CONFIRMED** Antigravity 在同一桌面对话中复核通过，并指出同时打开语义搜索时也存在相同的 key。`semanticCatalog` 取自当前图库路径，语义搜索现在使用 `semantic:` 前缀，避免在菜单直接切库时和播放器冲突。

## 验证范围

浏览器桥之外的桌面功能使用独立测试目录和合成图片。[历史图库](../../apps/desktop/e2e/222-catalog-history.spec.js)和[外部来源](../../apps/desktop/e2e/223-catalog-sources.spec.js)覆盖原生菜单、预览、确认、同步、解除关联和切库。未读取个人 Lightroom 或 Capture One 图库，也未对外部应用发出写入指令。

### 本地运行结果

- `npm run build:native --prefix apps/desktop` 重建过期的 Swift 辅助程序。`npm run check` 通过。Python 运行 967 项，跳过 1 项。Electron 通过 1,557 项，跳过 1 项。渲染端 292 个测试文件共 6,717 项通过。生产构建成功。
- 补充中断复制测试后，`PYTHONPATH=services/sidecar/src:tests python3 -m unittest test_catalog_sources test_raw_pairs test_schema_migrations` 运行 54 项，全部通过。补上文件编号为零的保护后，另对复制清理用例、Ruff 和 mypy 做了复查，均通过。
- 最初并行构建与运行桌面测试时碰到两次超时。完成构建后，单独运行下列 9 个测试文件，35 项全部通过，用时 1.8 分钟。

```sh
cd apps/desktop
npx playwright test \
  e2e/05-catalog.spec.js e2e/15-welcome.spec.js e2e/17-watched-dirs.spec.js \
  e2e/38-legacy-catalog.spec.js e2e/81-xmp-sidecar-rating.spec.js \
  e2e/93-raw-jpg-pairs.spec.js e2e/205-catalog-storage.spec.js \
  e2e/222-catalog-history.spec.js e2e/223-catalog-sources.spec.js --workers=2
```

### 桌面界面

以下截图来自隔离的测试图库。重新运行 `222-catalog-history` 和 `223-catalog-sources` 的 4 个用例，全部通过。

[图库历史和重新定位](assets/catalog-history-sync/catalog-history.png) · [Lightroom 导入预览](assets/catalog-history-sync/lightroom.png) · [Capture One 托管原片选项](assets/catalog-history-sync/capture-one.png)
