# PDF 转图片

本地/线上 PDF → PNG / JPEG 服务。上传 PDF，选择格式与 DPI，浏览器内逐页预览、单页下载或 ZIP 打包。

- 渲染引擎：PyMuPDF（Python 3.10+）
- 后端：Node.js + Express + TypeScript
- 前端：React 18 + Vite + antd
- 部署：PM2 + Nginx，Node 静态托管前端

## 结构

```
pdf2img/
├── client/          React 前端
├── server/          Express 后端
├── engine/          Python 渲染脚本（PyMuPDF）
├── deploy/          部署脚本
└── ecosystem.config.cjs   PM2 配置
```

## 本地运行

```bash
# 1) Python 依赖
python -m pip install -r engine/requirements.txt

# 2) 前端
cd client && npm install && npm run build && cd ..

# 3) 后端
cd server && npm install && npm run dev
```

访问 http://localhost:3001

## API

- `POST /api/convert` — multipart: `file, format, dpi, jpegQuality, pageStart, pageEnd`
  返回 `{jobId, files, pageCount, totalPages, format, dpi, bytes, expiresAt}`
- `GET /api/preview/:jobId/:file` — 单页图片 inline 预览
- `GET /api/zip/:jobId` — 打包下载
- `GET /api/job/:jobId` — 任务元信息
- `GET /api/health` — 健康检查

任务结果保存 5 分钟。

## 部署

```bash
# 远程服务器上
bash deploy/setup-remote.sh
```

需要 Node 20+（通过 nvm 自动安装）、Python 3.10+、pm2、git。

后端端口 `3012`，Nginx 反代端口 `8896`，前端静态文件托管在 `/var/www/pdf2img`。
Nginx vhost: `deploy/pdf2img.nginx.conf`（安装到 `/www/server/panel/vhost/nginx/`）。

## 环境变量

- `PORT` (默认 3012)
- `PDF2IMG_PYTHON` (Python 可执行文件路径，默认 python3)
- `PDF2IMG_ENGINE_PATH` (engine/render.py 绝对路径)
- `PDF2IMG_CONCURRENCY` (并发渲染数，默认 2)