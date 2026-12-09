#!/usr/bin/env bash
# 一次性部署到远程服务器（在 43.153.148.187 上执行）
# 用法: bash deploy/setup-remote.sh
# 幂等：重复执行不会破坏已有状态
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/yoy-aww/pdf2img.git}"
REMOTE_DIR="${REMOTE_DIR:-$HOME/pdf2img}"
PORT=3001

echo "==> [1/6] 系统包..."
if command -v apt-get >/dev/null; then
  sudo apt-get update -y
  sudo apt-get install -y git python3 python3-pip python3-venv build-essential curl
else
  echo "    非 Debian 系，请手动准备 git/python3"
fi

echo "==> [2/6] 拉代码..."
if [ -d "$REMOTE_DIR/.git" ]; then
  cd "$REMOTE_DIR" && git fetch --all && git reset --hard origin/master
else
  mkdir -p "$REMOTE_DIR"
  git clone "$REPO_URL" "$REMOTE_DIR"
  cd "$REMOTE_DIR"
fi
mkdir -p "$REMOTE_DIR/logs" "$REMOTE_DIR/uploads"

echo "==> [3/6] Python venv + PyMuPDF..."
python3 -m venv "$REMOTE_DIR/venv"
"$REMOTE_DIR/venv/bin/pip" install --upgrade pip
"$REMOTE_DIR/venv/bin/pip" install -r "$REMOTE_DIR/engine/requirements.txt"

echo "==> [4/6] Node 20 (via nvm)..."
if [ ! -s "$HOME/.nvm/nvm.sh" ]; then
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
fi
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh"
nvm install 20 && nvm alias default 20 && nvm use 20
# Ensure tsx and pm2 available globally
nvm exec 20 npm install -g tsx pm2 --silent

echo "==> [5/6] 前端构建 + 后端依赖..."
cd "$REMOTE_DIR/client"
nvm exec 20 npm install --silent
nvm exec 20 npm run build
cd "$REMOTE_DIR/server"
nvm exec 20 npm install --omit=dev --silent

echo "==> [6/6] 启动 PM2..."
cd "$REMOTE_DIR"
nvm exec 20 pm2 delete pdf2img 2>/dev/null || true
nvm exec 20 pm2 start ecosystem.config.cjs
nvm exec 20 pm2 save

echo ""
echo "==> 完成"
echo "    进程: nvm exec 20 pm2 status"
echo "    日志: nvm exec 20 pm2 logs pdf2img"
echo "    端口: $PORT"
sleep 3
curl -sS http://127.0.0.1:$PORT/api/health && echo