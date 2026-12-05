#!/usr/bin/env bash
# setup-vps.sh — prepara a VPS (Ubuntu/Debian) para rodar o agente-vps-v2.
# Uso: sudo bash setup-vps.sh
set -euo pipefail

echo "=== agente-vps-v2: setup da VPS ==="

# ── 1. Dependências de sistema ──────────────────────────────────
apt-get update -qq
apt-get install -y --no-install-recommends \
  xvfb \
  fonts-liberation \
  libnss3 \
  libatk1.0-0 \
  libatk-bridge2.0-0 \
  libcups2t64 \
  libdrm2 \
  libxkbcommon0 \
  libxcomposite1 \
  libxdamage1 \
  libxrandr2 \
  libgbm1 \
  libasound2t64 \
  libpango-1.0-0 \
  libcairo2 \
  libx11-xcb1 \
  ca-certificates \
  curl \
  unzip

# ── 2. Node.js 20 (via NodeSource) ─────────────────────────────
if ! command -v node &>/dev/null || [[ "$(node -v)" != v20* && "$(node -v)" != v22* ]]; then
  echo "Instalando Node.js 20..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
echo "Node: $(node -v) | npm: $(npm -v)"

# ── 3. Diretório do agente ──────────────────────────────────────
AGENT_DIR="/opt/agente-vps-v2"
mkdir -p "$AGENT_DIR"

if [[ -f "$AGENT_DIR/package.json" ]]; then
  echo "Arquivos já em $AGENT_DIR — pulando cópia"
else
  SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
  echo "Copiando de $SCRIPT_DIR para $AGENT_DIR"
  cp -r "$SCRIPT_DIR"/* "$AGENT_DIR"/
fi

cd "$AGENT_DIR"
npm ci --omit=dev 2>/dev/null || npm install --omit=dev

# ── 4. Instalar browsers do Patchright ──────────────────────────
npx patchright install chromium
echo "Chromium do Patchright instalado"

# ── 5. Criar pastas de mídia ───────────────────────────────────
mkdir -p midias/perfil midias/story perfis

# ── 6. config.json ──────────────────────────────────────────────
if [[ ! -f config.json ]]; then
  cp config.exemplo.json config.json
  echo "ATENÇÃO: edite $AGENT_DIR/config.json com seu token e dados"
fi

# ── 7. Xvfb como serviço ───────────────────────────────────────
cat > /etc/systemd/system/xvfb.service <<'UNIT'
[Unit]
Description=Xvfb virtual display :99
After=network.target

[Service]
ExecStart=/usr/bin/Xvfb :99 -screen 0 1920x1080x24 -ac -nolisten tcp
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now xvfb.service
echo "Xvfb :99 rodando"

# ── 8. Serviço do agente ────────────────────────────────────────
cat > /etc/systemd/system/agente-vps-v2.service <<UNIT
[Unit]
Description=ScaleMaster agente-vps-v2
After=network.target xvfb.service
Requires=xvfb.service

[Service]
Type=simple
WorkingDirectory=$AGENT_DIR
Environment=DISPLAY=:99
ExecStart=/usr/bin/node supervisor.mjs
Restart=on-failure
RestartSec=10
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable agente-vps-v2.service
echo "Serviço agente-vps-v2 criado (enable, não started)"
echo ""
echo "=== Setup concluído ==="
echo "Próximos passos:"
echo "  1. Edite $AGENT_DIR/config.json"
echo "  2. Coloque fotos em $AGENT_DIR/midias/perfil/ e stories em $AGENT_DIR/midias/story/"
echo "  3. sudo systemctl start agente-vps-v2"
echo "  4. sudo journalctl -fu agente-vps-v2"
