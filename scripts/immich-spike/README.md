# Immich 阶段 0 实测脚本

[docs/immich-integration-research.md](../../docs/immich-integration-research.md) 第 8 节的数字是这几个脚本跑出来的。只用 `fetch`，不引 `@immich/sdk`（AGPL）。测试账号、asset id 和下载的图放在 `$TMPDIR/immich-spike`（`IMMICH_SPIKE_DIR` 可改），不进仓库。

## 起一台本机 Immich（不带机器学习）

```bash
mkdir -p "$TMPDIR/immich-compose" && cd "$TMPDIR/immich-compose"
curl -fsSL -o docker-compose.yml https://github.com/immich-app/immich/releases/download/v3.4.2/docker-compose.yml
curl -fsSL -o example.env https://github.com/immich-app/immich/releases/download/v3.4.2/example.env
sed -e "s/^IMMICH_VERSION=.*/IMMICH_VERSION=v3.4.2/" -e "s/^DB_PASSWORD=.*/DB_PASSWORD=$(openssl rand -hex 12)/" example.env > .env
sed -i '' -e "s/restart: always/restart: 'no'/" -e "s/'2283:2283'/'127.0.0.1:2283:2283'/" docker-compose.yml
docker compose -p af-immich-spike up -d immich-server
```

关掉了自动重启，Postgres 还没就绪时 server 会直接退出：等几秒再 `docker start immich_server`，`curl http://127.0.0.1:2283/api/server/version` 有返回就好了。镜像约 2 GB。

## 跑

```bash
cd scripts/immich-spike
node setup.mjs ../.. [真机 RAW 或视频…]   # 建测试管理员、关机器学习、传内置样片
node probe.mjs [要看尺寸的文件名…]         # 登录 vs API key、全量/增量同步、取图尺寸、各类写回
node tagprobe.mjs                         # 打标签在同步流里留下什么
node bulk.mjs 20000                       # 传 2 万张小图（并发 6，约 1 分钟）
node fullsync.mjs                         # 全量同步耗时、增量、翻页对照
```

`probe.mjs` 会往服务器里写东西（星级、相册、人物、回收站），想重来就把服务器和数据一起删掉。

## 收拾

```bash
cd "$TMPDIR/immich-compose" && docker compose -p af-immich-spike down -v
docker rmi ghcr.io/immich-app/immich-server:v3.4.2
rm -rf "$TMPDIR/immich-compose" "$TMPDIR/immich-spike"
```

Postgres 和 Valkey 的镜像用 `docker images` 找到后一起删。
