#!/usr/bin/env bash
# =========================================================
# pdf2img 一次性部署脚本（在 43.153.148.187 上执行）
# 幂等：重复执行会 git pull + 重建 + pm2 reload，不破坏已有数据
# 用法: bash deploy/setup-remote.sh
# =========================================================
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/yoy-aww/pdf2img.git}"
REMOTE_DIR="${REMOTE_DIR:-$HOME/pdf2img}"
APP_PORT=3012
NGINX_PORT=8896
NGINX_VHOST="/www/server/panel/vhost/nginx/pdf2img.conf"
STATIC_DIR="/var/www/pdf2img"

log()  { echo -e "\033[0;32m[$(date '+%H:%M:%S')]\033[0m $*"; }
warn() { echo -e "\033[0;33m[WARN]\033[0m $*"; }
err()  { echo -e "\033[0;31m[ERROR]\033[0m $*"; }

# 加载 nvm（有则用，无则依赖系统 node）
export NVM_DIR="$HOME/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  . "$NVM_DIR/nvm.sh"
  nvm use default >/dev/null 2>&1 || nvm use node >/dev/null 2>&1 || true
fi
if ! command -v node >/dev/null; then
  err "Node 不可用，请先安装 nvm + node 20+"
  exit 1
fi
log "Node $(node -v) / Python $(python3 --version 2>&1 | awk '{print $2}')"

# ==================== 1. 拉取代码 ====================
log "== [1/7] 拉取代码 =="
if [ -d "$REMOTE_DIR/.git" ]; then
  cd "$REMOTE_DIR"
  git pull --ff-only 2>&1 | tail -2
else
  mkdir -p "$REMOTE_DIR"
  git clone "$REPO_URL" "$REMOTE_DIR"
  cd "$REMOTE_DIR"
fi

# ==================== 2. Python 依赖 ====================
log "== [2/7] Python venv + PyMuPDF =="
if [ ! -d "$REMOTE_DIR/venv" ]; then
  python3 -m venv "$REMOTE_DIR/venv"
fi
"$REMOTE_DIR/venv/bin/pip" install --quiet --upgrade pip
"$REMOTE_DIR/venv/bin/pip" install --quiet -r "$REMOTE_DIR/engine/requirements.txt"
log "   PyMuPDF OK"

# ==================== 3. 前端构建 ====================
log "== [3/7] 前端构建 =="
cd "$REMOTE_DIR/client"
npm install --silent --registry=https://registry.npmmirror.com 2>&1 | tail -1
npm run build 2>&1 | tail -3

mkdir -p "$STATIC_DIR"
cp -r "$REMOTE_DIR/client/dist/"* "$STATIC_DIR/"
chmod -R 755 "$STATIC_DIR"
log "   静态文件 -> $STATIC_DIR"

# ==================== 4. 后端依赖 ====================
log "== [4/7] 后端依赖 =="
cd "$REMOTE_DIR/server"
npm install --silent --registry=https://registry.npmmirror.com 2>&1 | tail -1

# ==================== 5. PM2 启动 ====================
log "== [5/7] PM2 启动 =="
cd "$REMOTE_DIR"
pm2 delete pdf2img 2>/dev/null || true
pm2 start ecosystem.config.cjs
pm2 save

# ==================== 6. Nginx vhost ====================
log "== [6/7] Nginx vhost ($NGINX_PORT -> $APP_PORT) =="
if [ -d /www/server/panel/vhost/nginx ]; then
  cp "$REMOTE_DIR/deploy/pdf2img.nginx.conf" "$NGINX_VHOST"
  nginx -t 2>&1 | tail -1
  nginx -s reload
  log "   nginx 已重载"
else
  warn "未找到宝塔 vhost 目录，跳过 nginx 配置（可用 IP:$APP_PORT 直访）"
fi

# ==================== 7. 健康检查 ====================
log "== [7/7] 健康检查 =="
sleep 2
node -e "fetch('http://127.0.0.1:${APP_PORT}/api/health').then(r=>r.json()).then(d=>{console.log('   backend :', JSON.stringify(d)); process.exit(d.ok?0:1)}).catch(e=>{console.error('   backend ERR:', e.message); process.exit(1)})" || exit 1
node -e "fetch('http://127.0.0.1:${NGINX_PORT}/').then(r=>{console.log('   nginx   :', r.status); process.exit(r.status===200?0:1)}).catch(e=>{console.error('   nginx ERR:', e.message); process.exit(1)})" || exit 1

log ""
log "✅ 部署完成"
log "   后端:  http://127.0.0.1:${APP_PORT}  (PM2: pdf2img)"
log "   前端:  http://43.153.148.187:${NGINX_PORT}"
log "   日志:  pm2 logs pdf2img"