#!/usr/bin/env bash
# Lance la démonstration en local : base de données, boîte e-mail, API et back-office.
#   ./demarrer.sh              mode habituel (back-office sur :5173, Swagger sur /docs)
#   ./demarrer.sh --en-ligne   une seule adresse (API + back-office sur le port de l'API), à exposer
#                              avec un tunnel Cloudflare ; mot de passe via DEMO_PASSWORD
set -euo pipefail
cd "$(dirname "$0")"

ONLINE=false
case "${1:-}" in
  "") ;;
  --en-ligne) ONLINE=true ;;
  *) echo "Option inconnue : $1 (seule --en-ligne existe)" >&2; exit 1 ;;
esac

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
if ! $ONLINE && [ -n "$(ss -Hltn "sport = :5173")" ]; then
  echo "Le port 5173 (back-office) est déjà utilisé : fermez l'autre programme, puis relancez." >&2
  exit 1
fi

# 3. PostgreSQL et Mailpit
docker compose up -d --wait

# 3 bis. Démo en ligne : mot de passe public et limites, fixés avant le seed
if $ONLINE; then
  if [ -z "${DEMO_PASSWORD:-}" ]; then
    DEMO_PASSWORD="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 14)"
    echo "DEMO_PASSWORD absent : mot de passe tiré au hasard pour cette session."
  fi
  export DEMO_PASSWORD DEMO_ONLINE=true
  export AUTH_RATE_LIMIT="${AUTH_RATE_LIMIT:-5}"   # 5 tentatives de connexion par minute et par adresse
fi

# 4. API
cd server
npm install --no-audit --no-fund
npx prisma generate
npx prisma migrate deploy
npm run seed
npm run seed:cost   # prix de revient : taux 2026 « à vérifier » et fiches fictives (sans effet sur l'existant)
npm run seed:rentabilite   # résultat de gestion : missions livrées, factures, interventions chiffrées (après seed:cost)

# 4 bis. Démo en ligne : le back-office est compilé (adresse /api relative) et servi par l'API elle-même
if $ONLINE; then
  (cd ../backoffice && npm install --no-audit --no-fund && npm run build)
  npm run build
  echo
  echo "Démo en ligne : http://localhost:$PORT  (back-office)  —  API : http://localhost:$PORT/api"
  echo "Comptes : admin@convoi.example, exploitation@, rh@, parc@, compta@convoi.example"
  echo "Mot de passe : $DEMO_PASSWORD"
  echo "Tunnel (autre terminal) : cloudflared tunnel --url http://localhost:$PORT"
  echo
  export DEMO_GPS="${DEMO_GPS:-true}"
  exec npm run start
fi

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
