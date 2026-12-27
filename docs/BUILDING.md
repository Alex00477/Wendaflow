# 构建 Wendaflow

## 环境

- Node.js 22.19+（内置的 Pi 需要这个版本；也满足 Vite 的要求）
- npm

安装依赖并验证：

```bash
npm ci
npm run test:quick-thought
npm run build
```

开发模式：

```bash
npm run app
```

## 部署

`npm run build` 生成 `dist/` 静态文件。公开部署见 [deployment/PUBLIC_WEB.md](../deployment/PUBLIC_WEB.md)，个人云存储见 [deployment/PERSONAL_CLOUD.md](../deployment/PERSONAL_CLOUD.md)。

## Obsidian 桌面插件

在仓库根目录执行 `npm ci` 后，运行 `npm run test:obsidian` 和 `npm run build:obsidian`。安装包输出到 `release/wendaflow-obsidian-1.0.0.zip`，解包目录为 `release/wendaflow/`。安装插件无需构建网页或启动网页后端。

[已验证的安装包](obsidian/downloads/wendaflow-obsidian-1.0.0.zip) · [运行要求与构建说明](obsidian/implementation-v1.0.md) · [隔离宿主验收](obsidian/acceptance-v1.0.md)

## 服务端与管理端

- `notification-server/`：通知服务端。
- `notification-manager/`：服务端管理桌面应用及 PostgreSQL 部署文件。

部署前复制 `.env.example` 并生成新的随机密钥。不要使用示例值，也不要把 `.env` 提交到仓库。
