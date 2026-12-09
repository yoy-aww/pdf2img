#!/usr/bin/env bash
# 远程部署脚本（在 43.153.148.187 上执行）
# 用法: bash deploy/install.sh
set -euo pipefail

APP_DIR="${APP_DIR:-$HOME/pdf2img}"
NODE_MAJOR=20

echo "==> 检查依赖..."

# Python 3.10+ 与 PyMuPDF
if ! command -v python3 >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y python3 python3-pip python3-venv
fi

python3 -m venv "$APP_DIR/venv" 2>/dev/null || true
# shellcheck disable=SC1091
source "$APP_DIR/venv/bin/activate"
pip install --quiet --upgrade pip
pip install --quiet -r "$APP_DIR/engine/requirements.txt"
deactivate

# Node 20 via nvm (if not present)
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  echo "==> 安装 Node 20 通过 nvm..."
  if ! command -v nvm >/dev/null && [ ! -s "$HOME/.nvm/nvm.sh" ]; then
    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
  fi
  export NVM_DIR="$HOME/.nvm"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
  nvm install 20
  nvm use 20
  nvm alias default 20
fi

# System packages for production build
if command -v apt-get >/dev/null; then
  sudo apt-get install -y build-essential
fi

echo "==> 依赖就绪"
echo "    python3: $(python3 --version)"
echo "    node:    $(node -v)"