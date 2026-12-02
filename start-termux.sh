#!/data/data/com.termux/files/usr/bin/bash
set -e

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[1/3] Menginstall Node.js di Termux..."
  pkg update -y && pkg install -y nodejs
fi

if [ ! -d "node_modules/qrcode" ] || [ ! -d "node_modules/jsqr" ]; then
  echo "[2/3] Menginstall dependensi..."
  npm install --omit=dev
fi

NODE_FLAGS=""
if ! node -e "require('node:sqlite')" >/dev/null 2>&1; then
  if node --experimental-sqlite -e "require('node:sqlite')" >/dev/null 2>&1; then
    NODE_FLAGS="--experimental-sqlite"
  else
    echo "[ERROR] Versi Node.js Anda belum mendukung node:sqlite. Jalankan: pkg upgrade -y nodejs"
    exit 1
  fi
fi

echo "=================================================="
echo "  RayyFitness Server Lokal di HP (Termux)"
echo "=================================================="
echo "Buka di Chrome HP: http://localhost:3000"
echo "Tekan Ctrl+C untuk menghentikan server."
echo ""

if command -v termux-open-url >/dev/null 2>&1; then
  (sleep 1 && termux-open-url "http://localhost:3000") &
fi

exec node $NODE_FLAGS server.js
