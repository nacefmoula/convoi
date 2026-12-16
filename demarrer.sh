#!/usr/bin/env bash
# Lance la démonstration en local : base de données, boîte e-mail, API et back-office.
set -euo pipefail
cd "$(dirname "$0")"

# 1. Configuration locale, avec des secrets aléatoires au premier lancement
if [ ! -f server/.env ]; then
  sed -e "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$(openssl rand -hex 32)|" \
      -e "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=$(openssl rand -hex 32)|" \
      server/.env.example > server/.env
  chmod 600 server/.env
  echo "server/.env créé."
fi

# 2. Les ports de l'API et du back-office doivent être libres
PORT="${PORT:-$(grep -E '^PORT=' server/.env | cut -d= -f2 || true)}"
PORT="${PORT:-3001}"
if [ -n "$(ss -Hltn "sport = :$PORT")" ]; then
  echo "Le port $PORT est déjà utilisé." >&2
  docker ps --filter "publish=$PORT" --format '  Conteneur Docker concerné : {{.Names}}' >&2
  echo "Libérez-le, ou lancez : PORT=3002 ./demarrer.sh" >&2
  exit 1
fi
export PORT
if [ -n "$(ss -Hltn "sport = :5173")" ]; then
  echo "Le port 5173 (back-office) est déjà utilisé : fermez l'autre programme, puis relancez." >&2
  exit 1
fi

# 3. PostgreSQL et Mailpit
docker compose up -d --wait

# 4. API
cd server
npm install --no-audit --no-fund
npx prisma generate
npx prisma migrate deploy
npm run seed

# 5. Back-office, arrêté en même temps que l'API
(cd ../backoffice && npm install --no-audit --no-fund)
(cd ../backoffice && API_URL="http://127.0.0.1:$PORT" exec node node_modules/vite/bin/vite.js --clearScreen false) &
BACKOFFICE=$!
trap 'kill "$BACKOFFICE" 2>/dev/null || true' EXIT

echo
echo "Back-office : http://localhost:5173  (admin@convoi.example / Demo1234!)"
echo "API     : http://localhost:$PORT/api"
echo "Swagger : http://localhost:$PORT/docs"
echo "Mailpit : http://localhost:8025"
echo
# Fait avancer le camion fictif sur la carte (DEMO_GPS=false ./demarrer.sh pour l'arrêter)
export DEMO_GPS="${DEMO_GPS:-true}"
npm run start:dev
