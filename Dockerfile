# 阶段 1：构建前端
FROM node:22-alpine AS webbuild
WORKDIR /app/web
COPY web/package.json ./
RUN npm install --no-fund --no-audit
COPY web/ ./
RUN npm run build

# 阶段 2：运行时（零第三方依赖，node:sqlite 内置）
FROM node:22-alpine
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
ENV SG_IMAGE_VERSION=$APP_VERSION
WORKDIR /app
COPY server/ ./server/
COPY --from=webbuild /app/web/dist ./web/dist
ENV NODE_ENV=production
ENV DATA_DIR=/data
VOLUME /data
EXPOSE 8787
# 默认入口为守护进程（负责版本选择、切换与失败回滚，不需要 docker.sock）
CMD ["node", "--experimental-sqlite", "server/bootstrap.mjs"]
