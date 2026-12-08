# 前后台资源争用测量（bench-contention）

复现并汇总 [docs/review/2026-12-05-前后台资源争用梳理.md](../../docs/review/2026-12-05-前后台资源争用梳理.md) 里的各轮实测：在真实图库的 APFS 克隆上运行独立实例（独立 `userData`、随机 MCP 端口、`AFTERFRAME_SIDECAR_TRACE=1`），一边模拟用户持续浏览（点卡片到 Inspector、视频悬停后点卡片、IPC 取 180 张网格页、滚三屏等缩略图、定期取文件夹列表），一边依次施加后台负载并按秒采样进程树资源与网络流量。

**绝不直接打开或修改源图库**：`measure.js` 启动时一律用 `cp -c -R` 克隆一份副本到输出目录，跑完默认清理副本（加 `--keep-clone` 保留）。

## 用法

测打包好的 `.app`（和发布版一致）：

```bash
PATH=$HOME/.nvm/versions/node/v22.23.4/bin:$HOME/.venvs/afterframe-sidecar/bin:$PATH \
node scripts/bench-contention/measure.js \
  --catalog ~/Desktop/NAS/NAS.afcatalog \
  --executable apps/desktop/release/mac-arm64/AfterFrame.app/Contents/MacOS/AfterFrame \
  --net-dir /Volumes/personal_folder \
  --import-dir /Volumes/personal_folder/Export/Nippon \
  --out /tmp/bench-run6
```

测构建好的本地 `dist/`（不打包，适合快速验证）：

```bash
cd apps/desktop && npm run build && cd ../..
PATH=$HOME/.nvm/versions/node/v22.23.4/bin:$HOME/.venvs/afterframe-sidecar/bin:$PATH \
AFTERFRAME_PYTHON=$HOME/.venvs/afterframe-sidecar/bin/python \
node scripts/bench-contention/measure.js \
  --catalog ~/Desktop/NAS/NAS.afcatalog \
  --out /tmp/bench-smoke \
  --quick \
  --phases startup,true_idle,idle,missing
```

汇总结果（输出 Markdown 表格）：

```bash
python3 scripts/bench-contention/analyze.py /tmp/bench-run6
```

## 阶段说明

| 阶段 | 测什么 |
|---|---|
| `startup` | 启动后监视文件夹补扫（A1 / B2）及期间浏览 |
| `true_idle` | 画廊空闲 + 人物页空闲的真实 CPU 与 sidecar 调用次数（C3） |
| `idle` | 无显式后台任务时的持续浏览 |
| `verify` | 整库校验后台任务（A2 / B3） |
| `net_load` | 3 路并行读 NAS 大文件占满链路（结束时按进程组 SIGKILL 彻底清掉，避免旧脚本遗留 `dd`） |
| `visual` | 全库强制重跑视觉分析（验证交互道 C4 内存不再随特征写入上涨） |
| `import` | 导入期间深滚刷新（B4 / B6 / B10） |
| `import_net` | 导入 + 3 路网络读并发 |
| `people` | 先取消未完导入，再触发人物识别（在克隆里默认先删 3,000 条人物索引，实测 `people-worker` 内存 C2） |
| `missing` | Missing 视图每 40 s 刷新一次，同时每 10 s 取文件夹列表（B8 / B11） |
| `cooldown` | 切回全部照片收尾 |

## 输出文件

- `probes.jsonl`：每次点击、视频悬停后点击、网格翻页、滚动缩略图、文件夹列表的耗时与状态
- `events.jsonl`：各阶段起止、首卡时间、补扫 / 校验 / 视觉 / 人物任务结果
- `app.log`：主进程与渲染层日志，含全部 `[sidecar:resident]` 轨迹
- `procs.csv`：每秒进程树各进程 CPU%、`phys_footprint`、`lifetime_max_phys_footprint`、磁盘读写、唤醒次数
- `system.csv`：每秒网卡收发速率、WAL 文件大小、整棵进程树 CPU 与内存总和
