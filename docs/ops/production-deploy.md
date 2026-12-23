# 生产部署手册(production-deploy)

> 生产栈 = `docker/docker-compose.prod.yml`,与 dev/test 完全分离的独立 compose。
> 本文是「换台机器快速起站」的操作序列;部署资产(caddy 配置、compose、env 模板)全部入库。

## 0. 生产栈与测试栈的边界

| | dev | test | prod |
| --- | --- | --- | --- |
| compose | `docker-compose.dev.yml` | `docker-compose.test.yml` | `docker-compose.prod.yml` |
| 服务 | mysql / redis / mailpit / soap-mock | mysql / redis / mailpit / soap-mock / web | mysql / redis / web / caddy(+ 一次性 migrate) |
| 对外端口 | 3307 / 6381 / 8025 / 1025 / 17878 | 3308 / 6382 / 8026 / 9000 | 80 / 443(仅 caddy);web 另开 127.0.0.1:3000 排查口 |
| 种子账号 | `scripts/dev/initdb` 灌 `m1admin/adminpass123` | 同左 | **不挂 initdb**,账号走真实注册 |

**测试专用容器一律不进生产**:

- `mailpit` → 生产接真实 SMTP(`system_config` 的 `smtp.*`,后台「设置」改)
- `soap-mock` → 生产 `soap.url` 指向真实 worldserver 的 SOAP 端点
- `scripts/dev/initdb` → 生产不挂载;业务库结构由 `prisma migrate deploy` 建

## 1. 首次部署(空机器起站)

```bash
git clone <repo> /home/ubuntu/acore-portal && cd /home/ubuntu/acore-portal
cp .env.prod.example .env.prod   # 填 SESSION_SECRET / MYSQL_PASSWORD / SITE_DOMAIN …
docker compose --env-file .env.prod -f docker/docker-compose.prod.yml up -d --build
```

- `--env-file .env.prod` 必须带:compose 的**变量插值**取自 env 文件,`env_file:` 段只管容器内环境变量,两者不是一回事
- `SESSION_SECRET` 用 `openssl rand -hex 32` 生成;`MYSQL_PASSWORD` 与 `.env.prod` 的 `DATABASE_URL` 须一致
- 跨站 SSO（可选）：`.env.prod` 配 `RESOURCES_SSO_ORIGIN`（对端公开源，无尾斜杠）与 `RESOURCES_SSO_SECRET`（与对端一致的断言签名密钥），两项同配同缺；缺省授权入口返回 503
- **数据库密码用 `:?` 强制必填**:漏填时 compose 直接报错退出,不会用弱默认值建库

### 1.1 与旧 WP 栈同机换栈

生产头一回上线时,旧 WordPress 栈还在同一台机上占着 80/443 与宿主机 3306。两栈同机换栈的做法:

| 步骤 | 命令 | 要点 |
| --- | --- | --- |
| ① 取源码 | `curl -sL https://codeload.github.com/<repo>/tar.gz/refs/heads/main \| tar xz` | **不要用 `git clone` 拉大仓**:某些网络下 git 的 smart-HTTP 传 pack 会超时(`Connection timed out`),而 HTTPS 取 tarball 是秒级。增量更新时只覆盖源码,**排除 `workspace/` 与 `.env.prod`**(前者是数据卷) |
| ② 起库 | `up -d mysql redis` | 先只起 db/redis;**caddy 暂不起**(会抢 80/443) |
| ③ 建表 | `--profile migrate run --rm migrate` | 业务库 schema 由 Prisma 迁移建,不挂 initdb |
| ④ 灌源库 | WP dump 导入同实例的 `wp_legacy` schema | 源库与目标库必须**同一 MySQL 实例**(见 §2.1) |
| ⑤ 灌配置 | `system_config` 灌库 | 凭据脚本放宿主 `/tmp` 且 `chmod 600`,**不入库**(本仓是 public) |
| ⑥ 起 web | `up -d web` | web 只绑 `127.0.0.1:3000`,不抢公网口 |
| ⑦ 跑迁移链 | 见 §2.1 | 容器内执行;媒体组要真上传,耗时随件数量级 |
| ⑧ 冒烟 | 见 §4 | 用 `127.0.0.1:3000` 直连验,**不依赖 DNS** |
| ⑨ 切流 | 停旧栈 → `up -d caddy` | **先停旧栈再起 caddy**(同抢 80/443);caddy 自动签发 Let's Encrypt 证书(DNS 已指向本机时) |
| ⑩ 巡检 | 见 §4 | 公网入口全项复验 |

**回滚**:DNS 本就不用改(域名一直指向本机),回滚 = `down` 门户 compose + `up -d` 旧栈 compose,约 1 分钟。
旧栈的容器/卷/库/uploads 一律**保留不删**,它是回滚的最后保险。

**内存**:Next 的**构建峰值内存远高于运行时**,内存偏紧的机器上先加 swap
(`fallocate -l 4G /swapfile` + `swapon` + 写 `/etc/fstab`),否则构建会被 OOM 打断。

### 1.2 老站换栈时必须核对的「对外服务清单」

老 WordPress 栈不只提供网站,还提供**游戏通道的 TCP 代理**。换栈时只盯着 80/443(网站)会漏掉这一层
——漏了就是**全体玩家登录不了**。

| 老栈提供的 | 协议/端口 | 换栈后的归属 |
| --- | --- | --- |
| 网站(HTTP/HTTPS) | 80 / 443 | 门户栈的 **Caddy** |
| **游戏登录通道** | **TCP 3724** | 门户栈的 **game-stream**(nginx stream) |
| **游戏角色数据通道** | **TCP 8086** | 门户栈的 **game-stream**(nginx stream) |
| 排行榜子站 | HTTP 80(`api.lokta.cn`) | 已停用,门户栈回 410 Gone |

> **玩家客户端连的是本站域名的 3724/8086**,由老栈 nginx 的 **stream 块**(TCP 层,不是 HTTP)
> 转发到游戏机。漏掉这一层 = 全体玩家登录不了。定位手段:游戏机 authserver 日志里的
> 源 IP 是**代理机 IP**(stream 层无 PROXY protocol,游戏服看不到玩家真实 IP)。
>
> 换栈前的必查项:**老栈对外监听的所有端口**(`ss -ltnp`),逐条确认新栈的归属。

**game-stream 的上游地址不入库**:走 `GAME_AUTH_UPSTREAM` / `GAME_WORLD_UPSTREAM` 两个环境变量,
值只落在宿主机的 `.env.prod`(600),仓库里只有模板与占位(本仓是 public)。

### 1.3 账号权限的两处额外授权(业务库账号)

`system_config` 里的连接串用的是**业务库账号**(如 `acore_portal`),它默认只对业务库有权限。换栈时另需两条:

```sql
-- ① 迁移链要读源库 wp_legacy(链的每一步都在读它,缺这条会在第一步 SELECT 失败)
GRANT SELECT ON wp_legacy.* TO 'acore_portal'@'%';
-- ② eluna:AC 侧根本没有 eluna 库(老站的 eluna 配置五项全空)。
--    2026-11-20 起 gamedb.eluna 已是**可选依赖**(见下),不建这个空库也能起门户;
--    建它只为兼容仍在跑旧配置的实例,新部署可跳过。
CREATE DATABASE IF NOT EXISTS acore_eluna CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT SELECT ON acore_eluna.* TO 'acore_portal'@'%';
```

> eluna 这条曾是**权宜之计**:AC 无 eluna 库,门户不该因它起不来(启动自检会真连四库)。
> **根因已修(2026-11-20)**:`gamedb.eluna` 改为可选依赖——未配置时启动自检跳过该库、
> 不阻断启动;配了却连不上仍 fail-fast(配错 ≠ 未配置)。后台「脚本库(eluna)」留空即未配置。
> 依赖 eluna 的功能(RAF 招募进度等)在未配置时按降级/空态处理,不得报错拖垮门户。

## 2. 建库与迁移

生产不发布 DB 端口(外部流量只走 caddy;切换期旧 WP 栈还占着宿主机 3306),迁移用一次性服务在容器网络内完成:

```bash
docker compose --env-file .env.prod -f docker/docker-compose.prod.yml --profile migrate run --rm migrate
```

- 该服务**复用 web 镜像**(`image: ${WEB_IMAGE}`):web 镜像已内置 prisma CLI
  (`docker/web/Dockerfile` 的 `/opt/prisma`,版本与 lockfile 锁定的 6.19.3 一致,升级须同步)
- 早前这里是裸 `node:22-slim` + `npx --yes prisma@6.19.3`,**在生产机上现下载** CLI 与引擎:
  国内 npm 链路实测 ~170KB/s,整步耗 15 分 34 秒且全程零输出,`run --rm` 又不留 npm 缓存
  ⇒ 每次发布都重下一次。迁移工具内置后这一步是秒级的,发布链路不再依赖外网
- 宿主无需装 node/pnpm,也无需开放数据库端口

## 2.1 迁移链在生产怎么跑(与上条不同的两件事)

> §2 的 `migrate` 服务只干 `prisma migrate deploy`——它**不是**数据迁移链。
> 数据迁移链(`pnpm migrate:rehearse`,见 `scripts/migrate/README.md`)在生产有两个结构前提:

**① `wp_legacy` 必须与目标库在同一个 MySQL 实例内。**

生产栈**不发布 DB 端口**(外部流量只走 caddy,见 §0),故宿主机上的迁移脚本连不进生产库;
`wp_legacy` 若在宿主机或另一台机器上,链根本够不着它。两个可选解法:

- 把 `wp_legacy` 导进生产 MySQL 实例的独立 schema(推荐;链的连接串指向该实例即可);
- 或在 compose 网络内跑迁移:`migrate` 服务现已**复用 web 镜像**(含仓库代码与生产依赖),
  可直接在该服务内跑迁移链——链自身额外需要的 `dotenv`/`mysql2`/`tsx` 见 ②。

**② 生产迁移链需要一个有仓库与依赖的运行环境。**

生产镜像做的是 `--prod` 瘦身,但**仓库代码与 `scripts/` 是在镜像里的**(`Dockerfile` 的 `COPY . .`;
`.dockerignore` 只排 `docs/`、`specs/`)。真正缺的是**依赖归属**:迁移链要用到的 `dotenv`/`mysql2`/`tsx`
原在 devDependencies,被 `pnpm install --prod` 裁掉(修正:此前本文档写「mysql2/bcrypt/dotenv
虽在生产依赖内」是错的——`bcrypt`/`turndown`/`cos-nodejs-sdk-v5` 确实在,`dotenv`/`mysql2` 不在)。

**现行做法**:已把 `dotenv`/`mysql2`/`tsx` 移进 production 依赖,故迁移链**直接在 web
容器内跑**,宿主机无需 node/pnpm:

```bash
docker compose --env-file .env.prod -f docker/docker-compose.prod.yml \
  exec web node scripts/migrate/rehearse.mjs --yes --with-media
```

前置:`MIGRATE_DATABASE_URL` 指向**目标库**(同实例的正式库),`MIGRATE_SOURCE_SCHEMA=wp_legacy`(源 schema),
`MIGRATE_ADMIN_USERNAME`/`MIGRATE_ADMIN_PASSWORD` 显式给(编排器默认用户名 `cutover-admin`,口令无默认值)。
`tsx` 一并移入是因为生产 crontab 的 `scripts/cron/*.ts` 也需要它(运行时镜像无 pnpm,调用
`./node_modules/.bin/tsx`)。**勿改 §2 的 prisma 迁移服务**,两者职责不同。

**③ 迁移链自己要建管理员(媒体组回填的硬前提)。**

`media_asset.uploaded_by` 是非空外键,而迁移链只导 `role=user` 的存量用户,
**链本身不建管理员**。切换前须先在新站建好管理员账号,或给编排器
`MIGRATE_ADMIN_USERNAME` / `MIGRATE_ADMIN_PASSWORD` 让它代建(口令建完即在后台改密)。

**④ 遗留库在运行时仍被查询(未记录的长期依赖)。**

`src/server/services/stats/traffic.ts` 在**运行时**查 `wp_legacy.wp_statistics_summary_totals` /
`wp_statistics_visitor` / `wp_baiduseo_zhizhu`。旧站下线后这些表消失,站点访问统计区块会空/报错。
切换前须确认:要么把 `wp_legacy` 作为长期只读库保留(不进生产 compose 也得有可达的实例),
要么改 `traffic.ts` 改读自建的 `page_view_event` 表(自建采集已上线,数据源本就在新库)。

**现行做法**:选前者——`wp_legacy` **作为生产 MySQL 实例内的长期只读 schema 保留**
(迁移链的源库与目标库同实例,天然满足)。因此:

- 该 schema **不得被迁移链的 `--fresh` 删除**(`--fresh` 只作用目标 schema,但操作前仍须确认目标库名);
- `wp_statistics_*` / `wp_baiduseo_*` 这些「二期后置池」数据**在门户运行时仍被读**,不是死数据——
  切换后不可从生产实例里删;
- 迁移链的源/目标连接口径:`MIGRATE_DATABASE_URL`=目标库,`MIGRATE_SOURCE_SCHEMA=wp_legacy`。

### 2.2 存量时间修正（一次性回填，2026-11-14）

迁移链早期把 WP 的**站点本地墙钟**（`wp_posts.post_date`，旧站 Asia/Shanghai）直接写进了业务库的
UTC 列，文章发布/论坛发帖/订单创建时间整体偏 8 小时。迁移脚本已改取 `post_date_gmt`
（口径见 `docs/research/01-数据迁移与技术方案.md` §2.1），但**已导入的存量行不会自动更正**——
导入按 legacy 键幂等跳过，须一次性回填：

```bash
# ① 改前备份四张表（回滚保险）
docker compose --env-file .env.prod -f docker/docker-compose.prod.yml \
  exec -T mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --no-tablespaces --skip-add-drop-table acore_portal article forum_thread forum_post shop_order' > backup-tz.sql

# ② 执行修正（脚本以 wp_legacy 的 GMT 真值回填 ⇒ 幂等，重跑零变更）
docker compose --env-file .env.prod -f docker/docker-compose.prod.yml \
  exec -T mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" acore_portal' < scripts/ops/fix-legacy-timezone.sql
```

脚本自带三段输出：改前差量（各列偏置行数）、改后复核（应全为 0）、孤儿行统计
（legacy 键在 WP dump 里找不到的行——正常应为 0，非 0 说明迁移源与当前 WP dump 不是同一份）。
`wp_legacy` 须仍在生产 MySQL 实例内（§2.1 ④ 已把它列为长期只读 schema）——它不在，脚本的 JOIN 取不到真值。

## 3. 业务通道配置(部署后进后台配)

`.env.prod` 只放引导级凭据(宪法 v1.0.2);下列全部存 `system_config`,部署后登录后台 `/admin/settings` 逐组保存,保存即热生效(部分例外见 `backup-restore.md` §6):

| 组 | 关键项 | 生产填法 |
| --- | --- | --- |
| 站点 | `app.url` | `https://<SITE_DOMAIN>` |
| 邮件 | `smtp.host/port/user/password/from` | 真实 SMTP 账号 |
| 游戏库 | `gamedb.auth/characters/world/eluna` | 真实游戏库连接串(只读,勿写 DDL) |
| 商城/游戏通道 | `soap.url` + SOAP 账号 | 真实 worldserver 的 SOAP 端点 |
| 对象存储 | COS 桶/CDN(媒体);备份归档可配 R2(`r2.*`,R2 优先承载) | 生产桶(COS 未配时媒体落本地 `workspace/uploads` 兜底;R2/COS 皆未配 ⇒ 备份不可用,心跳报缺) |
| 主题 | `theme.active` + 两套主题的背景图 | `tbc` / `wlk` |
| 低调模式 | `security.registerEnabled`(后台「安全」→「开放注册」)/ `home.redirectUrl`(后台「首页配置」→「首页跳转地址」)/ `home.siteRedirect` + `home.siteRedirectAllow`(同卡片「全站跳转」「不跳转的路径」) | **代码默认 = 低调态**:注册关闭(接口 403、入口全隐藏)、首页 307 到 `https://db.lokta.cn/`、**全站顶层跳转开**——除后台 `/admin`、登录相关页(登录 / 注册 / 找回 / 重置密码)与默认白名单(论坛 / 资讯 / 文章详情 / 账号中心)外,所有页面打开即 307 到跳转地址;生产不跑 initdb,新环境零配置即低调。要恢复常态:后台把「开放注册」打开、「首页跳转地址」清空(空串 = 显示门户首页,该键缺省反而是跳转)、或只关「全站跳转」开关(首页跳转地址仍单独生效);「不跳转的路径」按英文逗号分隔的路径前缀填写(含子路径)。开发 / CI / 测试栈靠 `init-system-config.sql` 种子置常态 |

> 低调模式(2026-12-23):发布后核对这几项的**库里现值**而不是看代码默认——生产库由历次后台保存写入,升级镜像不会改它们;换镜像后首页 / 子页意外跳转或注册意外关闭,先查 `system_config` 这几行。**`home.siteRedirect` / `home.siteRedirectAllow` 是后加的键,老库缺省 ⇒ 含该版本的发布即全站跳转态**(预期行为,不是事故);要保留某栏目就在后台「不跳转的路径」里加上。后台改这几项最迟约 5 秒在闸门生效(边缘侧短缓存,不用重启);发布后核对:`/hd-client` 307、`/forum` 200、`/admin` 不跳、登录后账号中心可用、`/api/status` 200。

### 3.1 COS 对象的可读性

COS 对象默认**私有**:匿名 GET 返回 403。门户正文里的图是直接引用对象 URL 的
(迁移链按 `image_asset_map` 改写、运行时上传按 `cdnBase` 拼接),所以对象不可读 = **前台图片全挂**
(页面本身 200,图裂,比报错更难发现)。

口径:**逐对象**设 `public-read`,**不把整桶设公有读**——桶内 `backups/db`(数据库备份)与
`media/` 不走上传路径,桶级公有读会一并把它们暴露。

- 迁移链上传已带 `ACL: "public-read"`(`scripts/migrate/cos-upload.mjs`)
- 门户运行时上传已带 `ACL: "public-read"`(`src/server/services/media/library.ts`)
- **存量对象补 ACL**:上传时若未带(历史数据),按 `image_asset_map` 的 `new_url` 逐个
  `putObjectAcl` 补一遍

**完整性体检**(逐对象读 ACL,回答「存量对象是否**全部**可匿名读」):

```bash
sudo -n docker exec acore-portal-prod-web-1 \
  node_modules/.bin/tsx --conditions=react-server scripts/ops/cos-public-read-audit.ts
```

- 桶级已是 `public-read` ⇒ 全部对象继承,直接出结论;
- 桶级私有 ⇒ 逐对象读 ACL,列出仍不可匿名读的对象,退出码 2;
- **只报告不修改**;确认清单无误后显式加 `--fix` 才把对象 ACL 改成 `public-read`;
- 备份前缀(`backups/`)按设计私有,体检默认跳过。
- 排查提醒:CAM 子账号常无 `GetBucket` 列举权限 ⇒ `getBucket` 返回**空列表而不是报错**,
  看起来像「对象不存在」。空列表时先核对列举权限,别直接下结论「对象都没补」。

## 4. 验证清单

```bash
curl -sI https://<SITE_DOMAIN> | head -1                 # 200 + TLS 证书
docker compose -f docker/docker-compose.prod.yml ps       # 四个服务 healthy/running
docker compose -f docker/docker-compose.prod.yml logs --tail 50 web
```

- TLS 证书由 caddy 自动签发并续期;证书与 ACME 账号落在 `workspace/caddy-data`,**容器重建不丢**(丢了会触发 Let's Encrypt 签发频率限制)
- 首页 `data-theme` 属性应与 `theme.active` 一致
- `security.trustedProxyHops` = **1**(生产域名前**无 CDN/WAF**,腾讯云 CVM 直连 Caddy,应用正前方只有 Caddy 一层可信代理;Caddy 会把观测到的对端地址追加到 XFF 尾部,右起第 1 项即真实客户端 IP)
  - 填 0 或大于实际跳数 → 取不到 IP,全站落进 `unknown` 兜底桶(登录 600 次/分钟**全站共享**)→ 撞库防护形同虚设且一个用户失败全站被锁
  - 填小于实际跳数(将来上了 CDN/WAF 则是 2)→ 取到中间代理 IP,同代理用户共用一个桶、攻击者换 IP 即绕过限流
  - 改动入口:后台「安全设置 → 可信代理跳数」;域名链路变更(加 CDN/高防)时必须同步改
- `home.achievementUrl` = `https://rank.lokta.cn/achievement`、`home.achievementScrolling` = `true`(生产首页要带成就嵌入;滚动条默认开是因为嵌入页内容常高于框高,关掉则底部内容既看不见也滚不到。高度固定 68vh,后台不再可配)
- 媒体上传:图片/PDF ≤10MB、视频 mp4/webm ≤50MB;**公网入口的体积闸门在网关侧也要放开**(反代若设了 `client_max_body_size 1m` 会先于应用层返回 413)

## 5. 备份对接

备份机制本体见 `docs/ops/backup-restore.md`(判据、产物、保留期、生命周期、恢复演练)。

生产侧只有两处对接:

- **宿主编排脚本由发布流程同步**——`scripts/cron/backup-run.sh` /
  `scripts/cron/backup-heartbeat-run.sh` 已列入发布资产(`scripts/ci/remote-release.sh` 的 `ASSETS`),
  每次发布随 compose 一起下发到部署根 ⇒ **宿主脚本与镜像同 commit**。
  (早前是首次备份时手工从镜像 `docker cp` 出来的,两份不同源会漂:
  宿主的排除参数过期 ⇒ dump 与判据口径不符 ⇒ 备份恒判失败。)
  助手会话清理的宿主编排脚本 `scripts/cron/assistant-cleanup-run.sh` 同样在 `ASSETS` 内(口径同上)。
  积分对账的宿主编排脚本 `scripts/cron/reconcile-points-run.sh` 亦同;
  边缘日志消费的宿主编排脚本 `scripts/cron/edge-traffic-ingest-run.sh` 亦同(#303 爬虫统计)。
  外部服务流量拉取的宿主编排脚本 `scripts/cron/service-traffic-ingest-run.sh` 亦同。
- **crontab 挂在部署根下**(运维账号家目录的 `logs/` 须可写,cron 不在 docker 组,
  脚本自探 `docker` → `sudo -n docker`):

```cron
30 3 * * * /home/ubuntu/acore-portal/scripts/cron/backup-run.sh >> /home/ubuntu/logs/acore-backup/backup.log 2>&1
30 4 * * * /home/ubuntu/acore-portal/scripts/cron/backup-heartbeat-run.sh >> /home/ubuntu/logs/acore-backup/heartbeat.log 2>&1
# 助手会话超期回收(周频;对话正文落在检查点表,沉睡会话不回收会撑爆业务库)
30 5 * * 0 /home/ubuntu/acore-portal/scripts/cron/assistant-cleanup-run.sh >> /home/ubuntu/logs/acore-assistant/cleanup.log 2>&1
# 积分日终对账(每日;账实一致是积分铁律,差异同步飞书红卡)
30 2 * * * /home/ubuntu/acore-portal/scripts/cron/reconcile-points-run.sh >> /home/ubuntu/logs/acore-reconcile/reconcile-points.log 2>&1
# 边缘日志消费(5 分钟;Caddy access log 边缘窗口短,爬虫流量须及时落库,否则滚动即丢)
*/5 * * * * /home/ubuntu/acore-portal/scripts/cron/edge-traffic-ingest-run.sh >> /home/ubuntu/logs/acore-edge/edge-traffic.log 2>&1
# 外部服务流量拉取(5 分钟;按后台登记的源拉取对方的只读流量导出接口,落库进统计看板)
*/5 * * * * /home/ubuntu/acore-portal/scripts/cron/service-traffic-ingest-run.sh >> /home/ubuntu/logs/acore-service-traffic/service-traffic.log 2>&1
```

> **积分对账的结果同步飞书**(2026-11-19):对账是无人值守的定时任务,
> 每次跑都发一张卡(有差异＝红 / 账实一致＝蓝,兼作「任务确实在跑」的心跳),
> 失败发红卡。通道复用后台「设置 → 通知」的 `notify.feishu*`
> (webhook + 签名密钥 + 启用开关),**未配置时降级为只记日志**
> (日志里会打「未配置通道…,仅记录日志」)——不影响对账结论与退出码
> (0 一致 / 2 有差异 / 1 失败)。差异**只报告不自动修复**:
> 管理员确认后经 `recalculateLedger` 重算账本。
> 手动补跑(不等 cron 的排期):
>
> ```bash
> sudo -n docker exec acore-portal-prod-web-1 \
>   node_modules/.bin/tsx --conditions=react-server scripts/cron/reconcile-points.ts
> ```
>
> `--conditions=react-server` 不可省:飞书卡片与系统配置在 server-only 服务层,
> 缺该条件时模块导入会失败(脚本降级为只记日志,不崩但不发卡)。

> **会话清理的结果同步飞书**(2026-11-18):清理是无人值守的定时任务,
> 每次跑都发一张卡(有回收＝绿 / 无超期＝蓝,兼作「任务确实在跑」的心跳),
> 失败发红卡且退出码非零。通道复用后台「设置 → 通知」的 `notify.feishu*`
> (webhook + 签名密钥 + 启用开关),**未配置时降级为只记日志**
> (日志里会打「未配置通道…,仅记录日志」)——不影响清理本身。
> 手动补跑(不等 cron 的排期):
>
> ```bash
> sudo -n docker exec acore-portal-prod-web-1 \
>   node_modules/.bin/tsx --conditions=react-server scripts/cron/assistant-cleanup.ts
> ```

> **边缘日志消费(#303 爬虫统计,2026-12-03;2026-12-07 改增量游标协议)**:Caddy
> access log(JSON)经 web 容器内脚本从游标偏移**增量读到 EOF** → 聚合落
> `edge_request_agg` → 推进游标(不截断文件);落库失败游标不动(下轮原样重读,不丢不重)。
> 游标文件 `<日志>.cursor` 与日志同目录(共挂卷),滚动文件
> `access-<时间戳>-size.json.gz`(caddy roll 滚出,Caddyfile `roll_size 50mb` 兜底逻辑大小)
> 由消费端落库后删除。告警口径与低频任务相反:
> **只在失败时发红卡**(5 分钟高频,成功发卡等于噪音刷屏);
> 「管道活着」的心跳做进看板——后台「流量」板块爬虫区的
> 「数据更新于」取聚合表 MAX(updated_at),长时间不动即管道停摆
> (crontab 没挂 / 容器起不来 / 脚本被改坏都会静默不跑,先查这里)。
> 数据源目录 `workspace/caddy-logs` 由 prod compose 在 caddy(写)与 web(消费)
> 两个容器共挂,首次发布时 compose 自动创建宿主目录。
> 手动补跑:
>
> ```bash
> sudo -n docker exec acore-portal-prod-web-1 \
>   node_modules/.bin/tsx --conditions=react-server scripts/cron/edge-traffic-ingest.ts
> ```
>
> **首次启用的一次性人工动作(2026-12-03 补课,漏做即管道静默不跑)**:
> 代码/脚本/compose 随发布下发不等于管道已运行,还差两步——
> ① **重建 caddy 容器**:挂载是容器创建时固化的,`compose up -d caddy` 才会吃到
>   新增的 `/logs` 挂载;bind mount 的 Caddyfile 加了 `log` 段后 caddy 进程也
>   **不会自动重载**,旧配置继续跑 ⇒ 日志永不落盘(重建有 1~3 秒线上闪断);
> ② **装宿主 crontab 行**(上文 §5 的 `*/5` 那条)+ 建 `~/logs/acore-edge` 日志目录。
> 两步都做完手动补跑一次 ingest 验证全链(看板爬虫区「数据更新于」开始移动)。
> 教训:**边缘写端(caddy)与消费端(web)的启用动作不在发布脚本覆盖范围内,
> 交付时须对照本节逐项核对,不能只看 CI 绿。**
>
> **truncate 协议 → 增量游标协议的一次性切换(2026-12-07)**:
> 旧「读到 EOF → 截断为 0」协议依赖「caddy 以 O_APPEND 写文件」,被实测证伪——
> truncate 后 caddy 的 fd 写偏移不回卷,继续从旧偏移追加 ⇒ 文件头留下 NUL 稀疏洞,
> 逻辑大小单调增长(生产实测 94MB 逻辑 / 136KB 磁盘,~27MB/天;数据本身没丢没重,
> 只是消费端空扫描逐日恶化)。新版随镜像发布后,**宿主机一次性做**:
> ① `mv workspace/caddy-logs/access.json workspace/caddy-logs/access.json.sparse-old`
>   (caddy 旧 fd 继续写被改名文件,mv 到下一步重建之间的请求行随改名文件丢弃——
>   秒级爬虫统计误差,可接受);
> ② 重建 caddy(加载带 `roll_size` 的新 Caddyfile,新 access.json 从 0 写):
>   `sudo -n docker compose --env-file .env.prod -f docker/docker-compose.prod.yml up -d caddy`
>   (1~3 秒线上闪断);
> ③ 手动补跑一次 ingest 验证:首跑游标不存在 ⇒ 全量消费当前文件后游标落 EOF;
>   或检测到「游标偏移 > 文件大小 / 存在滚动文件」⇒ 游标归零重读——两种时序都收敛到
>   干净状态;看板「数据更新于」开始移动;
> ④ 核对 `access.json.sparse-old` 无增长后删除(内容已全部在聚合表)。
> 游标文件损坏的处理:脚本会失败并红卡,不会静默全量重消费(那会重复计数);
> 人工核对后删除游标文件即认可重消费(接受一轮重复计数)或恢复其内容。

> **外部服务流量拉取(服务流量导出契约 v1 消费侧,2026-12-17;2026-12-21 起看板为业务口径)**:门户按
> 「设置 › 外部服务流量」登记的源,每 5 分钟逐个拉取对方暴露的只读导出接口
> (`GET <url>?from=&to=`,`Authorization: Bearer <token>`;响应只含聚合计数——业务口径
> `business` 段为小时页面 PV / 热门页面 / 功能使用 / 搜索词(词频 + 无结果次数)与北京自然日 PV·UV,
> 不含 IP / 访客维度;旧技术口径小时桶与 UTC 日 UV 仍随契约下发并入库作幂等游标,
> 不再展示),经 zod 校验后**绝对值 upsert** 落 `service_traffic_hourly` / `service_traffic_daily`
> 与业务五表 `service_traffic_biz_hourly` / `_page` / `_feature` / `_term` / `_daily`
> (契约幂等口径:窗口重叠重拉不累加)。窗口不设游标文件:起点从库里推
> (该源最近已入库小时 − 1h,上限回补 48h)。告警口径同边缘日志消费:
> **只在失败时发红卡**(按源列失败原因,不含令牌与响应体);
> 心跳在看板每个源的页内 Tab(`/admin/stats/service/<源 id>`)页头的「更新于」徽标。
> **接入步骤**(代码随发布下发后):
> ① 后台「设置 › 外部服务流量」登记源:服务 id(须与对方响应体 `service` 一致,否则
>   拉取报错不静默串数据)+ 导出地址 + Bearer 令牌(明文落 `system_config` 单键
>   `serviceTraffic.sources`,列表只回掩码、审计不记值);可先点「测试拉取」验证
>   地址 / 令牌 / 契约三件事再接入;可按源设置「看板显示名」(1–24 字符,留空 = Tab 显示源 id);
>   未登记任何源 = 功能未接入,脚本退出 0、看板不出现任何服务 Tab(`/admin/stats/service` 404);
> ② 装宿主 crontab 行(上文 §5 的 `*/5` 那条)+ 建 `~/logs/acore-service-traffic` 日志目录;
> ③ 手动补跑一次验证全链(看板该源 Tab 页头「更新于」开始移动):
>
> ```bash
> sudo -n docker exec acore-portal-prod-web-1 \
>   node_modules/.bin/tsx --conditions=react-server scripts/cron/service-traffic-ingest.ts
> ```
>
> 常见失败:HTTP 401 = 令牌缺失/错误;HTTP 404 = 对方未开启导出;
> 「响应不符合契约」= 对方版本不兼容(消费侧只认 `version === 1`,未知字段剥离、未知 kind 容忍)。
> 聚合行 90 天保留(脚本顺带清理);移除源不删历史行(看板按已配置源过滤,到期自动清理)。
>
> **已接入源**(2026-12-21):
> - `wowdb`:导出地址 `https://db.lokta.cn/api/internal/traffic`(staging `https://db.staging.lokta.cn/...`),
>   令牌由 `make config set-traffic-token` 在 wowdb 侧签发。
> - `acore-ranking`(排行站,PR domonic18/acore-ranking#70):导出地址 `https://rank.lokta.cn/api/internal/traffic`
>   (staging `https://rank.staging.lokta.cn/api/internal/traffic`),令牌明文存本机
>   `~/.acore-ranking/traffic-token.<env>`,对方函数 env 只存 SHA-256 哈希 `TRAFFIC_EXPORT_TOKEN_SHA256`
>   (未配置 = 端点 404 关闭)。**只输出 `business` 段**(技术 `hours`/`days` 恒为空),幂等游标
>   `lastIngestedHour` 取技术表与业务小时表的较晚者,否则游标永不前进、每轮都从 48h 上限重拉;
>   页面键为 `/ranking`、`/character/<角色名>`(小时 Top-200,溢出与未知路径归 `/other`,看板展示
>   「（其他页面）」)等,功能键展示名见 `src/constants/service-traffic.ts`(与 wowdb 共用键语义)。

## 6. 从旧 WP 栈切换

旧站(nginx+php+mysql8+redis)与新栈端口不冲突的前提是**先停旧栈**再起新栈:

1. 停旧栈的 nginx/mysql(释放 80/443/3306),保留其数据目录与 dump 备份
2. 起新栈 → 迁移 → 后台配业务通道
   - 数据迁移链走 `pnpm migrate:rehearse`(权威顺序见 `scripts/migrate/README.md`),
     **不要手工按脚本逐个执行**——顺序错了事后无从发现(内容/论坛导入的 `NOT EXISTS`
     守卫会让"媒体映射未跑就导内容"永久落死链 URL)
   - 切换前先在新站建管理员账号(媒体库回填的 `uploaded_by` 外键需要),
     并配好 COS 五键(`cos.cdnBase` 缺失时链会失败关闭)
3. DNS 切到新机(或先 hosts 指认验证)
4. 观察 404 采集、SOAP 发货、邮件三条关键链路

**回滚**:DNS 指回旧机即可(新栈数据已落 `workspace/mysql-prod`,不停机保留现场)。

## 7. 发布方式:门户与子站是两套形态

两个仓库的部署形态**不同,不要互相套用**:

| | acore-portal(门户) | acore-ranking(子站 rank.lokta.cn) |
| --- | --- | --- |
| 运行时 | 腾讯云 **CVM + Docker Compose** | 腾讯云 **SCF 容器镜像函数** |
| 发布方式 | **人工在服务器上发布**(见 §7.1) | **流水线自动发布**:develop → staging,main → production |
| 配置载体 | 宿主机 `.env.prod` + 库内 `system_config` | 云函数控制台环境变量(流水线不覆盖) |
| 发布动作 | `git pull` + `docker compose up -d --build` | 换函数镜像(`UpdateFunctionCode`,只传 `Code.ImageConfig`) |

子站的流水线细节见子站仓库 `docs/arch/04部署架构.md`(镜像地址带 `@sha256:` 摘要、按摘要拉取)。
门户**不**接腾讯云 SCF:门户是长驻的 Web 服务,依赖 MySQL + Redis + 常驻进程与本地卷
(`workspace/uploads` 兜底、Caddy 证书目录),SCF 的无状态容器模型不契合这套生命周期;
门户也**不需要**镜像部署那套「只换镜像、不动配置」的收敛——它的运行配置本来就在宿主机与 `system_config` 里。

### 7.1 门户的发布流程(CI 自动化,生产发布经审批放行)

**门户的生产发布走流水线**(CI 不可用时的人工兜底走同一份脚本的 `--build-local` 模式):

| 环节 | 谁来做 |
| --- | --- |
| 构建镜像 | CI 的 `docker-release` job(`release-image.yml`):推到 TCR,tag = `main-<提交短号>`(短 tag 不可变 ⇒ 可精确回滚);**同一构建另推 GHCR(`ghcr.io/<owner>/acore-portal`,境外镜像源)**——尽力而为,失败不阻塞国内发布链,但会在 job summary 里告警 |
| **发布到生产** | **人在 GitHub 上批准**:push main 后 `deploy-production` 作业自动进入待部署队列,人点一次批准即发布 |
| 部署动作 | CI 经 SSH 把发布资产同步到生产机(`scripts/deploy.sh` + compose + **`prisma/schema-business` 迁移集**),再跑 `scripts/deploy.sh --env prod --tag <tag>` |

`push main` 后流水线自行推进到 `deploy-production`,**不再有 `workflow_dispatch` 手动触发入口**。
合并进 `main` 的那张发布 PR 的 **head 直接是 `develop`**,不用 `release/*` 中间分支。`main` 的分支保护
**不要求 head up-to-date**(2026-12-22 关掉 strict,必需检查不变):发布合并产生的合并提交只在 `main` 上,
纯拓扑差异、内容零变化,**发布后不再开 `sync/main-into-develop*` 回灌 PR**;开发布 PR 前看一眼
`git diff origin/main...origin/develop`,若 `main` 上有热修复直提的内容(merge commit 合并不会丢它,
但 develop 不吸收就是漂移),先把它合回 `develop` 再发。口径见 AGENTS「发布形态」。
生产发布的这道人工门由 `environment: production` 承担(该环境已配 required reviewer,
批准即放行),它同时提供部署记录与日志。

> **为什么去掉手动 dispatch**:两道人工确认(手动触发 + 审批)同属一人,第二道没有增量
> 安全性;更关键的是手动入口会让「main 已合并但生产没跟上」变成**静默漂移**——
> 实测生产落后 main 23 个提交而无人察觉。push 触发后,每次合并到 main 都
> 留下一条待部署记录,漂移是看得见的待办。作业失败、或待部署被取消时,在 Actions 页对
> 那次 run 选 Re-run all jobs(只重跑失败项可用 Re-run failed jobs),不必另留手动通道。

命名体系与兄弟仓库一致:vars `DEPLOY_HOST` / `DEPLOY_PATH` / `DEPLOY_ROOT`;
secrets `TCR_NAMESPACE` / `TCR_USERNAME` / `TCR_PASSWORD` / `DEPLOY_SSH_KEY` / `DEPLOY_KNOWN_HOSTS`。
**仓库为 public,主机地址与凭据一律不入库。**

部署脚本 `scripts/deploy.sh` 与测试栈**同源一份**(CI 发布与人工兜底也是同一份,只是取镜像的方式不同),按顺序做:

1. **预检**——`.env.prod` 存在、compose 可用、迁移集存在、tag 形态合法(`main|develop)-<短号>`);
2. **钉镜像**——`WEB_IMAGE` 写入 `.env.prod`(回滚目标也落在这里,compose 靠它插值);
3. **拉镜像**——从 TCR 拉该 tag(本地已有同 tag 则跳过,回滚场景下仓库不可达也能起);
4. **迁移先行**——`--profile migrate run --rm migrate` 一次性服务(schema 先到位,§2);
5. **迁移台账断言**——三集合比对:应用集(迁移服务实际会应用的迁移集)⊆ 库内台账
   (`_prisma_migrations` 已完成且未回滚)、镜像集(镜像内 `/app/prisma/schema-business/migrations`)
   ⊆ 应用集、台账无未完成行;任一不满足即**在换容器前**中止;
6. **挂载源断言**——`docker compose config --format json` 取全部 bind 挂载源,
   逐个核对:悬空符号链接(目标已删除)⇒ **在换容器前中止**;
   源路径不存在只提示(compose 会自动创建);
   源存在则与**运行中容器内的目标类型**比对,类型错配(源是文件而目标是目录)才中止;
   **单文件 bind 挂载(Caddyfile / nginx 模板)是合法用法,不得当错**;
7. **滚动 web**——`up -d --wait --no-deps --no-build web`(只换 web,mysql/redis 数据卷原地复用);
8. **健康检查**——`http://127.0.0.1:3000/api/status` 须 200;
9. **落状态**——`.deploy-state`(status / tag / previous_tag / commit);
10. **镜像清理**——同一仓库**只留最近 3 个镜像**(当前版本与回滚目标永不删)。

第 6/7/8 步任一失败 → 把 `WEB_IMAGE` 退回上一版并重新起容器,旧版本继续服务
(数据库不回滚,迁移 forward-only)。

> **为什么要有挂载源断言(2026-11-15 生产事故)**:`workspace/wp-uploads` 是指向**已下线旧栈**
> 的符号链接,链接目标被删后成了悬空链接 ⇒ compose 创建容器时
> `mkdir …: file exists` ⇒ **新容器起不来,回滚也起不来,整站中断**。
> 根因两层:① prod compose 仍挂载已下线栈的目录(已移除该挂载);
> ② 发布脚本换容器前不校验挂载源(现由第 6 步拦下)。
>
> **断言自身的误判也踩过一次(同日)**:初版把「源不是目录」当致命错,而 prod compose 里
> `caddy/Caddyfile`、`nginx-stream/nginx.conf.template` 都是**单文件 bind 挂载** ⇒
> 发布在换容器前被自己的断言拦下(生产无损失,但发布链断)。故判据收敛为
> 「悬空链接 / 类型错配」两类致命,单文件挂载放行;类型比对取**运行中容器内的目标类型**,
> 取不到(容器未运行)就不比对、不误伤。判定逻辑抽成纯函数
> `mount_source_verdict`(deploy.sh 内 `@extract` 标记段),单测 `tests/unit/deploy-mount-check.test.ts`。

#### 7.1.1 远端发布:发布动作不依附 SSH 会话

CI 侧与生产机的全部远端交互收敛在 **`scripts/ci/remote-release.sh` 一份实现**里
(预检 → 同步资产 → 后台发布 → 轮询退出码)。两条硬约束:

1. **远端发布用 `setsid` 后台执行,退出码落独立文件**(`$DEPLOY_PATH/.deploy-exit`),
   CI 侧轮询该文件判定成败并回显远端日志(`$DEPLOY_PATH/.deploy-log`)。
   ⇒ **SSH 断连不会中断发布**,CI 崩了远端照样跑完。
2. **所有 ssh/scp 一律带 `ServerAliveInterval=30` / `ServerAliveCountMax=6`**。
   产线 sshd 是 `clientaliveinterval 0`(不杀空闲会话),而链路上有 15 分钟空闲 TCP 超时
   ⇒ 不带保活时,连接空闲过久会被 RST 掐断。
3. **密钥传「路径」不传 secret 正文**——`remote-release.sh` 的 `DEPLOY_SSH_KEY` /
   `DEPLOY_KNOWN_HOSTS` 是**文件路径**(默认 `~/.ssh/deploy_key`、`~/.ssh/known_hosts`),
   脚本自己预检 `[ -f ... ]`。CI 先把 secret 落盘到那两个默认路径,再调脚本时**不重复注入**。
   传正文的直接死于预检:`✗ 私钥不存在:<密钥正文>`(2026-11-14 生产发布即栽在这)。

> **2026-11-14 生产发布失败(exit 255)的根因**:当时是一条前台 ssh 直跑远端 `deploy.sh`,
> 而迁移步骤在生产机上现下载 prisma CLI(见 §2)——**静默 15 分 34 秒**,
> 期间连接完全空闲 ⇒ 链路 15 分钟超时 RST ⇒ 远端 `deploy.sh` 随 SIGHUP 中断。
> 即「慢」本身不致命,致命的是「慢 + 会话会被掐」。
> 两处根因都已修:迁移工具内置进镜像(迁移步骤秒级)、发布与 SSH 会话解耦。

发布耗时的三个来源(2026-11-14 实测基线):

| 环节 | 当时耗时 | 现在 |
| --- | --- | --- |
| 镜像构建(`docker-release`) | 12 分 42 秒(全量重建) | 依赖层命中本地缓存后 **3~4 分钟**(见 §7.1.2) |
| 迁移步骤(`migrate`) | 15 分 34 秒 | 秒级(工具镜像内置,无外网下载) |
| 换容器 + 健康检查 | ~1 分钟 | 不变 |

排查要点:

- **发布卡住不动**先看远端 `.deploy-log`(不是 Actions 日志——发布是后台跑的,
  Actions 侧只有轮询回显);
- **超时退出码 124** 表示 CI 等满 `MAX_WAIT_SECONDS` 但远端**可能仍在跑**,
  此时**不要重复触发发布**,先查远端日志与 `.deploy-state`;
- **`.env.prod` 的 `WEB_IMAGE` 与运行容器不一致**是发布中断后的正常残留
  (镜像已钉、容器未换),下次发布会自然对齐;中途别手工 `compose up -d web`——
  那是绕过迁移台账断言的裸换容器。

#### 7.1.2 构建缓存:落在常驻 builder,不落在 GitHub 缓存服务

镜像构建的层缓存由**常驻 builder(`ci-builder`容器)的本地层缓存**承担,
`release-image.yml` **不配 `cache-from/cache-to: type=gha`**。

- **为什么不用 GitHub 缓存服务**:该导出要把**整个构建缓存(数 GB)**经本 runner 的
  上行链路推去 GitHub。2026-11-15 实测:写层阶段 **20 分钟零进展** ⇒ 步骤 25 分钟超时
  ⇒ 作业判红——**而镜像早在 3 分 41 秒就推完了**(日志里 `#19 pushing layers 21.3s done`
  之后卡在 `#20 exporting to GitHub Actions Cache`)。单 runner 场景下这份导出纯开销:
  只有换机器才需要它,而本仓只有一个自托管 runner。
- **本地缓存够用**:同一提交的第二次构建**所有步骤瞬间命中**,整体 **2 分 28 秒**
  (日志实证)。缓存跨构建存活的前提是 builder 常驻且**不被 prune**——
  **别对 `ci-builder` 执行 `docker buildx prune`**,会把层缓存一并清掉,下次退回全量重建。
- **不用 `setup-buildx-action`**:它每次另建临时 builder,临时 builder 不保留层 store,
  等于每次从零构建。
- 换架构(arm64 ↔ amd64)时依赖层二进制不同,须各自重建一次,属预期代价。

守卫:`tests/unit/release-pipeline-guard.test.ts`(断言走常驻 builder、且不出现
`type=gha` 缓存读写)。

要点:

- **迁移在换容器之前跑**:新镜像引入的 schema 变更靠一次性 `migrate` 服务,漏跑会读不到新列;
- `.env.prod` 在宿主机且不入库,换容器不丢业务通道凭据;
- **回滚**:首选在 `main` 上 revert 目标提交(走 develop→main 的发布流程)→ 批准后部署 revert
  后的镜像;**分钟级应急**走生产机上的部署脚本直接重发历史 tag
  (`sudo DEPLOY_ROOT=<部署根> DEPLOY_NAMESPACE=<命名空间> bash scripts/deploy.sh --env prod --tag main-<历史短号>`;
  tag 校验只收 `main-*` 前缀,历史 tag 天然合规,旧镜像保留在 TCR 与宿主机)。
  数据库侧的破坏性变更需另备 SQL 回滚脚本(Prisma 迁移 forward-only)。

**人工兜底 = 同一份脚本的本地构建模式**,用于 CI 不可用时的手动发布:

```bash
sudo DEPLOY_ROOT=<部署根> TARGET_COMMIT=<发布提交> \
  bash scripts/deploy.sh --env prod --build-local
```

它现场构建镜像(镜像名 `acore-portal-prod-web:<短号>`),其余语义与 CI 路径完全一致
(台账断言 / 只换 web / 健康检查 / 失败回滚 / 镜像清理);
**不执行任何 git 变更**——只校验发布资产根的 HEAD 已是目标提交且无未提交改动,
拉代码由人做(发布脚本改仓库状态会破坏「回滚 = 回到上一个提交重新构建」这条人工回滚路径的前提)。

### 7.2 为什么生产发布仍需人工批准(自动化的是构建与搬运,不是上线决策)

CI 会**自动构建**镜像并可**自动部署测试栈**,但**生产发布保留人工批准**。
这是有意的,理由与上版(「不发布」)不同——自动化的是搬运,上线决策仍归人:

1. **上线不是「镜像对了」就等于「可以上线」**:门户是全站流量入口,发布窗口还要看
   业务节奏(有没有正在进行的活动/批量发货)。把这一步交给人,是让人保留这个决定权。
2. **生产的爆炸半径不可逆**:测试栈坏了重灌数据即可;生产栈的数据库迁移是 forward-only,
   代码能回滚、**已签发的发货与已扣的积分不能**。人工确认是最后一道闸。
3. **CI 要发布就得拿到宿主机权限**:这条没有消失,只是被收窄了——引入的是**专用 CI 部署密钥**
   (`DEPLOY_SSH_KEY`,只授权到部署目录),不是人的私钥;且它只能执行固化的部署脚本,
   拿不到生产机的交互 shell。
4. **回滚仍需人参与**:Compose 发布没有版本化制品仓的历史语义,回滚 = 重发上一个 tag,
   这个动作本身就要求有人在 GitHub 上点一下(批准),发布与回滚保持同一条路径。

自动化后的门是:`main` 合并 → `docker-release` 构建镜像 + `deploy-production` 进入待部署
→ 人点一次**批准** → 作业跑 §7.1 的同一组命令。

> 「门户 CI 没有 deploy job」指的是**生产栈**。
> **测试栈**已先行自动化,手册见 [staging-deploy.md](staging-deploy.md)。
>
> 两者的镜像来源已统一到「CI 构建 + registry 供镜像」(国内 = TCR,境外 = GHCR,
> `deploy.sh --registry` 切换):
> 测试栈 `push develop` 自动发布,生产栈人工确认后发布。
>
> 生产栈的**发布步骤**已固化为部署脚本(§7.1),
> 但**触发仍由人在服务器上执行**、不接 CI——脚本化的是步骤(校验/构建/迁移/台账断言/健康检查/失败回滚),
> 不是发布时机;「发布与回滚同一条路径」这一条仍然成立。
>
> 生产发布的触发由「`workflow_dispatch` 手动触发」改为
> **「push main 自动进入待部署队列 + `environment: production` 批准」**——`ci.yml` 已删掉
> `workflow_dispatch` 触发与 `deploy_tag` 输入,`deploy-production` 的条件改为
> `push && ref == main`。两道人工确认同属一人、第二道无增量安全性;更重要的是手动入口会让
> 「main 已合并但生产没跟上」静默漂移(push 触发后每次合并都留下一条待部署记录)。
> 人工兜底保留,定位变为「CI 不可用时的手动发布」。
>
> 测试栈 / 生产栈 / CI 发布 / 人工兜底**共用一份
> `scripts/deploy.sh`**——旧的 `scripts/ops/deploy-production.sh` 与 `scripts/ops/deploy-staging.sh`
> 已删(两套流程并存必然漂移:CI 路径原本没有台账断言,兜底路径没有架构闸 / `.deploy-state` / 镜像清理)。
> 取镜像有两种方式:`--tag <tag>` 从 TCR 拉(CI 用),`--build-local` 现场构建(人工兜底用)。
> 迁移台账断言升级为**三集合比对**(应用集 ⊆ 库内台账、镜像集 ⊆ 应用集、台账无未完成行),
> 且 CI 下发资产时**一并带上 `prisma/schema-business`**——迁移集必须与发布镜像同源,
> 否则新镜像要的列没人建(旧资产不同源时会漏跑迁移)。

