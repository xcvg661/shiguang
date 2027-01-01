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

## 更新（不用重新构建）

代码推送到 GitHub 后，GitHub Actions 会自动构建镜像并发布到 `ghcr.io/xcvg661/shiguang:latest`。NAS 上只需要：

```bash
docker compose pull
docker compose up -d
```

因为镜像在私有仓库里，NAS 第一次拉取前要先登录一次（之后不用再登）：

```bash
# 去 GitHub 生成一个 classic PAT，只勾 read:packages 权限
docker login ghcr.io -u 你的GitHub用户名 -p 你的PAT
```

也可以直接发给 NAS 上的 AI：

> 帮我把 NAS 上的食光容器更新到最新版：进入食光的 compose 项目目录（或飞牛 Docker 界面的 Compose 项目），先确认 `docker-compose.yml` 里用的是镜像 `ghcr.io/xcvg661/shiguang:latest`（不是本地 build）；如果 `docker pull ghcr.io/xcvg661/shiguang:latest` 提示没有权限，先提示我配置 GitHub 的 read:packages 令牌登录 ghcr.io。然后执行 `docker compose pull && docker compose up -d`，最后访问 `http://127.0.0.1:8787/api/config` 确认返回正常，并告诉我新的版本。数据目录不要动。


## Android App（APK）

到 [Releases](https://github.com/xcvg661/shiguang/releases/latest) 下载 `shiguang-v0.3.0.apk` 安装（Android 8.0+，需允许"安装未知来源应用"）。

1. 首次打开：填 NAS 地址（局域网 `http://192.168.1.10:8787`，外网填 HTTPS 域名）→ 登录
2. 设置 → 连接 → 授权 Health Connect → 立即同步
3. 之后打开 App 或回到前台，会自动读取最近 30 天的 Health Connect 数据

- 读取：体重、体脂、步数、活动消耗（体脂秤 / 手表写进 Health Connect 的数据）
- 只读，不写回 Health Connect；不申请后台权限
- 活动消耗会加到当日热量预算：目标 + 活动消耗 − 已摄入
- Health Connect 在 Android 14+ 是系统内置；Android 9–13 需先安装 Health Connect
- 网页版和 APK 共用同一个后端与账号，数据实时一致

## AI 配置

App 内 设置 → AI 服务：内置 Kimi / DeepSeek / 通义 / 智谱 / OpenAI / 硅基流动 预设，任何 OpenAI 兼容接口都可以。填 Base URL + Key + 模型名，点"测试连通"。拍照识别需要填视觉模型（Kimi 用 `moonshot-v1-8k-vision-preview`）。

## 每日总结推送

App 内 设置 → 数据与接入 → 生成 API 令牌，然后：

```bash
curl -X POST http://NAS地址:8787/api/inbox/summary \
  -H "Authorization: Bearer 你的令牌" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-12-31","title":"今日总结","content":"## 饮食\n摄入 1850 kcal，蛋白质达标。"}'
```

content 支持 Markdown。总结会出现在首页卡片和"总结"页。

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
