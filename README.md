# 食光 Shiguang

自托管的饮食记录与营养分析 App。数据全部存在你自己的 NAS 上，一个 Docker 容器跑起前后端。

- **记饮食**：AI 文字 / 拍照识别 / 食物库（1619 条《中国食物成分表》）/ 扫码（Open Food Facts）/ 手动 / 一键复用常吃
- **AI 只出候选卡**，你确认后才写入；AI Key 存后端，所有设备共用一套
- **营养分析**：今日热量环 + 蛋白/碳水/脂肪进度，7/14/30/90 天趋势图
- **体重**：手动补录；Android App 从 Health Connect 自动同步体重 / 体脂 / 步数 / 活动消耗
- **每日总结收件箱**：NAS 上的 AI / 飞书机器人 / n8n 一条 curl 即可把总结推进 App
- 多账号、注册开关、个人 API 令牌、数据导出

## 快速部署（飞牛 fnOS / 任意 x86 NAS）

需要 Docker + Docker Compose。

```bash
git clone https://github.com/xcvg661/shiguang.git
cd shiguang
cp .env.example .env      # 改端口、填 AI Key（也可以之后在 App 设置页填）
docker compose up -d --build
```

浏览器打开 `http://NAS地址:8787`，注册第一个账号（自动成为管理员）。

- 数据全部落在 `./data/`（SQLite + 照片），备份 = 拷贝这个目录
- 想从外网访问：在 fnOS 的反向代理里把域名指到 8787 端口即可；HTTPS 由反代终止
- 手机：浏览器直接访问并"添加到主屏幕"，PWA 全屏使用

### 给 NAS 上的 AI 部署（提示词模板）

把下面这段发给 NAS 上的 AI 即可：

> 在飞牛 NAS 上用 Docker 部署这个应用：
> 1. 在 Docker 项目的 compose 配置里新增一个服务，源码仓库 `https://github.com/xcvg661/shiguang`（私有仓库，需先配置 GitHub 访问权限；也可以把仓库 zip 下载到 NAS 目录后在该目录执行 compose）
> 2. 复制 `.env.example` 为 `.env`，端口默认 8787，AI 相关变量可留空（之后在 App 设置里填）
> 3. 把 `./data` 卷映射到 NAS 上想存数据的目录
> 4. `docker compose up -d`，等容器起来后访问 `http://NAS_IP:8787` 验证能打开登录页
> 5. 注册第一个账号，它会自动成为管理员

## 更新

### 在 App 里一键更新服务器（v0.7.0 起，参照 NextTodo 免 Docker 方案）

设置 → 连接与更新 → 「服务器更新」：

- **检查服务器更新**：查询 GitHub 最新 Release 版本号
- **一键更新服务器**：只下载几百 KB 的程序更新包（`server/` + 网页）并做 SHA-256 校验，**升级前自动备份数据库**，随后由内置守护进程在原容器内切换代码并重启服务；新版本启动失败会**自动恢复数据库备份并退回旧版本**
- **不需要 docker.sock、不重建容器、不操作 Docker**，数据在挂载目录里不动
- App 更新包与网页也随 Release 提供（`shiguang-server-<版本>.tar.gz` + `SHA256SUMS.txt`）

`docker-compose.yml` 不需要任何特殊挂载，但建议使用 host 网络：

```yaml
services:
  shiguang:
    image: ghcr.io/xcvg661/shiguang-app:latest
    network_mode: host        # 部分 AI 接口只有 IPv6 记录，bridge 网络无 IPv6 出口会报 ENETUNREACH
    volumes:
      - ./data:/data
    restart: unless-stopped
```

> 为什么要 host 网络：一些 AI 中转/自建网关的域名只解析到 IPv6。Docker 默认 bridge 网络没有 IPv6 出口，容器内调用会失败并报 `ENETUNREACH`；改用 host 网络后容器直接使用宿主机网络栈（含 IPv6），服务端口仍是你设置的 8787。
> 如果你的环境不方便用 host 网络，也可以继续用 `ports: ["8787:8787"]`，但要确保所填 AI 接口域名能解析到 IPv4。

### 命令行更新

```bash
docker compose pull
docker compose up -d
```

镜像公开，不需要登录。`latest` 只跟随正式发版标签（`v*`）。如果手动升级到了比数据目录里下载过的版本更新的镜像，启动时会自动使用镜像里的版本并清理旧目录。






## Android App（APK）

到 [Releases](https://github.com/xcvg661/shiguang/releases/latest) 下载 `shiguang-v0.9.0.apk` 安装（Android 8.0+，需允许"安装未知来源应用"）。仓库为公开，下载不需要登录。

## 界面与功能说明

- **应用更新入口唯一**：手机 App 的「检查更新」只在 设置 → 连接与更新 里；其它设置标签下不再重复出现
- **Health Connect**：支持 24 类指标（睡眠含深睡/浅睡/REM/清醒分期、心率、静息心率、HRV、血氧、呼吸频率、体温、皮肤温度、血压、体重、体脂、瘦体重、骨量、身体水分、基础代谢、身高、VO2max、步数、活动/总消耗、距离、楼层、运动记录）。支持「取消授权」（撤销全部权限）和「系统权限页」（逐项勾选）。数据在「趋势 → 健康指标」按组展示，带趋势小图
- **每日总结收纳**：按分类（预设 每日总结 / 工作 / 健康 / 日报，也可自定义分类名）、按月文件夹折叠收纳；支持分类筛选、关键词搜索、最新/最早排序、「按月收纳 / 平铺」切换；详情里可改分类和标题

### 外部推送每日总结的接口（带分类）

```bash
curl -X POST http://NAS地址:8787/api/inbox/summary \
  -H "Authorization: Bearer 令牌" \
  -H "Content-Type: application/json" \
  -d '{"date":"2027-01-02","title":"工作总结","category":"工作","content":"## 工作\n- 完成了 A 模块"}'
```

`category` 可填 `每日总结`（或 `general`）、`工作`（或 `work`）、`健康`（或 `health`）、`日报`（或 `daily_report`），也支持任意自定义分类名。不传时会按标题和内容关键词自动归类。

### 应用内自动更新

- App 打开时会自动查询 GitHub 最新 Release（走网页跳转，不受 API 限流影响），发现新版本弹出更新提示（每天最多提示一次）
- 在弹窗里点「立即更新」，App 会自动下载 APK（有进度条）并调起系统安装界面，点「安装」即可覆盖升级，数据不丢
- 也可在 设置 → 应用更新 → 检查更新 手动检查；旁边显示当前版本号
- **服务器也能在 App 内更新**：设置 → 连接与更新 → 检查服务器更新 / 一键更新服务器
- 首次安装 v0.7.x 需手动覆盖一次，之后的版本都可以在 App 里直接升（入口：设置 → 连接与更新 → 应用更新）



1. 首次打开：填 NAS 地址（局域网 `http://192.168.1.10:8787`，外网填 HTTPS 域名）→ 登录
2. 设置 → 连接与更新 → 授权 Health Connect → 立即同步
3. 之后打开 App 或回到前台，会自动读取最近 30 天的 Health Connect 数据

- 读取：体重、体脂、步数、活动消耗（体脂秤 / 手表写进 Health Connect 的数据）
- 只读，不写回 Health Connect；不申请后台权限
- 活动消耗会加到当日热量预算：目标 + 活动消耗 − 已摄入
- Health Connect 在 Android 14+ 是系统内置；Android 9–13 需先安装 Health Connect
- 网页版和 APK 共用同一个后端与账号，数据实时一致

## AI 配置

App 内 设置 → AI 服务：内置 Kimi / DeepSeek / 通义 / 智谱 / OpenAI / 硅基流动 预设，任何 OpenAI 兼容接口都可以。填 Base URL + Key 后，可点「拉取模型列表」从服务商直接拉取模型，在下拉框里选文本模型和视觉模型（也可手填），再点"测试连通"。接口地址兼容只填根域名、带 `/v1` 或直接粘贴 `.../chat/completions` 完整地址。

拉取模型/测试连通直接用表单里填的内容，不必先保存；失败时会明确指出原因（Key 无效 401/403、地址格式不对、域名解析失败、连接超时、证书校验失败、接口没有模型列表等），并列出尝试过的完整地址和每条的失败原因。

## AI 对话与饮食总结

### 后台生成总结（v0.9.0）

总结页点「生成 / 重新生成」后，AI 调用在**服务器后台**进行，页面只负责轮询进度：

- 点击立刻返回，不会卡住页面；**切到别的页面、退出 App、锁屏都不影响**服务端继续生成
- 回到总结页如果还在生成，会显示「后台生成中…」并接着轮询；生成完自动刷新列表并打开结果
- 生成过程中可以点「停止生成」：服务端会中断模型请求，任务标记为已停止，不会写入不完整的内容；之后可再点生成重新开始
- 同一用户同一天正在生成时重复点击会复用同一个任务，不会重复调用 AI
- 任务状态只存在服务进程内存里：NAS 服务重启后任务会消失，重新点一次即可
- 相关接口：`POST /api/ai/summary/start`（开始，返回 job）、`GET /api/ai/summary/job?date=`（查询）、`POST /api/ai/summary/cancel`（停止）；旧的同步接口 `POST /api/ai/summary` 保留

### Intervals.icu（训练与体能数据）

设置 → **连接与更新 → Intervals.icu**：填 Athlete ID（如 `i778068`）和 API Key，点「测试连接」确认。

- 值在 intervals.icu 网页 → 右上角头像 → **Settings → API** 里（Athlete ID 和 API Key 各一个）
- 认证方式：HTTP Basic，用户名固定 `API_KEY`，密码填 API Key
- 接入后，每日简报会额外带上：**CTL 体能 / ATL 疲劳 / TSB 状态 / Ramp**、**睡眠评分与睡眠质量**、**训练记录（项目、时长、平均心率、负荷、强度系数）**、**FTP / 阈值心率**
- **每个指标只保留一个权威来源（去重）**：
  - Health Connect 有 → 只取 HC：睡眠时长、深睡/REM 分期、HRV、静息心率、血氧、步数、体重、体脂、VO2max
  - 只有 Intervals 有 → 只取 Intervals：睡眠评分/睡眠质量、CTL 体能 / ATL 疲劳 / TSB 状态 / Ramp、准备度、训练负荷/强度系数、FTP / 阈值心率
  - HC 当天没读到（比如没打开 App 同步）→ 该项自动回退用 Intervals 的当日值，不编造
  - 同一指标不会再出现两个来源的数字；7 天均值也按同样规则合并（HC 有均值就取 HC，没有才用 Intervals）
- 拉取结果缓存 10 分钟，避免每次对话都请求外网；保存新配置会立即清缓存
- 未配置或请求失败时，总结照常生成，只是不含这些字段，不会报错

### OpenGym（力量训练明细）

设置 → **连接与更新 → OpenGym**：填地址（`http://192.168.1.8:8095`）、用户名、密码，点「测试连接」。

- 服务端用账号密码登录换取 `gymsid` 会话（约 90 天有效），自动缓存、快到期或 401 时自动重登
- 只读取训练记录（`state.workouts`）：近 10 日训练 + 最近 3 次的**具体动作、组数、次数、重量**（动作名自动转中文）
- **不再读取 OpenGym 的体重**（它本来就来自 Health Connect，去重后体重只以 HC 为准）
- 训练记录会与 Intervals 的训练统计**按日期合并去重**：同一天同一场力量训练只列一行（Intervals 提供时长/平均心率/负荷/强度系数，OpenGym 提供训练名/动作数/总容量/动作明细），不重复列两遍
- OpenGym 独有的 Power/负荷/CTL 之类字段没有，这些仍只来自 Intervals；未配置或失败时不影响其它部分

底部栏 5 个标签：首页 / 趋势 / ＋（居中）/ 总结 / 设置。「问 AI」入口在**首页总结卡的「问 AI」按钮**、**总结页顶部「问 AI」按钮**和**总结详情底部「针对这天问 AI」**。

「**问 AI**」对话：自动带上当天的饮食记录、营养目标、体重活动、**Health Connect 健康数据**（睡眠与深睡/浅睡/REM 分期、心率/静息心率/HRV、血氧、步数活动、体重体脂、身体水分等）、以及当天已有的总结作为上下文。每天一个独立对话，存在手机本地，可清空。

「**总结**」标签只显示**饮食总结**（工作/健康/日报等其他分类不再出现在这里）：选日期点「生成饮食总结」，AI 依据当天记录与健康数据输出**带 Markdown 表格**的总结，固定五节：**📊 今日概览**（表格：指标/今日/目标/状态）、**🌙 健康与作息**（表格：指标/今日/参考/提示）、**✅ 亮点**、**⚠️ 需要注意**、**🍽 明日建议**；同一天再次生成会覆盖同一条。界面支持渲染 Markdown 表格（含横向滚动、隔行底色）和有序列表。

底栏固定在布局底部（flex 布局、非 fixed 定位），内容在 `.page` 容器内滚动；切换底部标签自动滚回顶部。

首页底部卡片显示当天的饮食总结入口。`/api/inbox/summary` 推送的其他分类仍会存进数据库，但不在 App 界面展示。

**总结的存储位置**（两处同步保存）：
1. **数据库**：NAS 数据目录里的 SQLite 数据库 `data/shiguang.db` 的 `summaries` 表（`content` 列是 Markdown 原文）。App 界面读的是这里。
2. **Markdown 文件**：每个有饮食总结的日期都会在 `data/summaries/<日期>.md` 生成一个 `.md` 文件（同一天多条用 `---` 分隔合并）。新建、重新生成、删除总结都会同步更新对应文件；服务启动时也会把库里已有总结补导出一次。工作、健康等非饮食分类的推送不会写到这个文件夹。

数据目录通过容器卷挂载到宿主机 `/vol1/1000/docker/shiguang/data`（即 `docker-compose.yml` 里的 `./data`），数据不在镜像/容器层，升级重建不会丢。

**目录里其余内容**：
- `data/snapshots/`：自更新前的数据库备份（`before-<版本>.db`），**最多保留 7 份**（每次备份后和服务启动时自动清理最旧的），可用环境变量 `SNAPSHOT_KEEP` 调整。
- `data/versions/`：自更新下载的程序目录（不是数据），**最多保留 3 个**（可用 `VERSION_KEEP` 调整；正在运行的版本、正在试运行的版本不会被删；未下载完的 `.part` 目录超 1 小时也会清掉）。

## MCP 与个人访问令牌（供 AI 客户端直接调用数据）

设置 → **数据与接入**：

- **个人访问令牌**：长期有效（可设用途备注），与 MCP 和普通 HTTP API 通用。撤销后立即失效。
- **MCP 地址**：`http(s)://你的地址/mcp`（Streamable HTTP，无状态）。点「**一键生成 MCP 配置（含新令牌）**」可直接复制带令牌的 `mcpServers` 配置，粘到 Claude Code / Cursor / Cherry Studio / LM Studio 等客户端。
- 手动配置示例：

```json
{
  "mcpServers": {
    "shiguang": {
      "type": "http",
      "url": "https://你的域名/mcp",
      "headers": { "Authorization": "Bearer 你的个人访问令牌" }
    }
  }
}
```

提供的 9 个工具：`get_day`（某天营养与目标）、`get_nutrition_range`（近段营养与均值）、`search_foods`（食物库）、`get_weights`（体重体脂）、`get_health_metrics`（Health Connect 睡眠/HRV/心率/血氧等）、`get_summaries`（历史总结正文）、`get_profile`（档案与目标）、`log_food`（记录饮食）、`push_summary`（推送分类总结）。

## 每日总结推送

也可以走 MCP 的 `push_summary` 工具，或传统 HTTP：App 内 设置 → 数据与接入 → 生成个人访问令牌，然后：

```bash
curl -X POST http://NAS地址:8787/api/inbox/summary \
  -H "Authorization: Bearer 你的令牌" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-31","title":"今日总结","content":"## 饮食\n摄入 1850 kcal，蛋白质达标。"}'
```

content 支持 Markdown。总结会出现在首页卡片和"总结"页（按分类、按月收纳）。想指定分类可加 `"category":"工作"` 等。

## 本地开发

```bash
node --experimental-sqlite server/index.js   # 后端 :8787
cd web && npm install && npm run dev          # 前端 :5173（已配代理）
```

食物库种子数据来自《中国食物成分表 第6版》的开源整理（[ylpduxinghua/china-food-composition-data](https://github.com/ylpduxinghua/china-food-composition-data)），用 `scripts/convert-foods.mjs` 转换；扫码数据来自 [Open Food Facts](https://world.openfoodfacts.org/)（ODbL）。

## 技术栈

- 后端：Node 22 + `node:sqlite`（内置，零第三方依赖），单容器同时 serve API 与前端静态文件
- 前端：React 18 + Vite，PWA
- 镜像：`node:22-alpine`，两阶段构建

## Roadmap

- [ ] Android App（Capacitor 套壳 + Health Connect 体重/体脂自动同步 + 原生扫码）
- [ ] MCP server（让本地 AI 直接读写饮食数据）
- [ ] 活动消耗联动（Health Connect 步数动态调整每日预算）
