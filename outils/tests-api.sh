#!/usr/bin/env bash
# Tests de l'API en parallèle, sur une base jetable (environ une minute et demie). Rien n'est lu ni écrit dans la base de travail.
#   ./outils/tests-api.sh                      tous les tests
#   ./outils/tests-api.sh facturation frais    seulement ces fichiers de server/test
#   COUVERTURE=1 ./outils/tests-api.sh         mesure aussi la part du code vérifiée (server/coverage)
# EN_PARALLELE : nombre de fichiers à la fois (la moitié des cœurs du poste, 6 au plus).
set -euo pipefail
cd "$(dirname "$0")/../server"

id="convoi-tests-$$"
sorties=$(mktemp -d)
# shellcheck disable=SC2329 # appelée à la sortie du script
nettoyer() {
  docker rm -f "$id-base" "$id-courrier" > /dev/null 2>&1 || true
  rm -rf -- "$sorties"
}
trap nettoyer EXIT

port() { docker port "$1" "$2" | head -1 | sed 's/.*://'; }
docker run -d --rm --name "$id-base" --tmpfs /var/lib/postgresql/data -p 127.0.0.1::5432 \
  -e POSTGRES_USER=convoi -e POSTGRES_PASSWORD=essai -e POSTGRES_DB=convoi_test \
  postgres:16-alpine -c max_connections=300 -c fsync=off -c synchronous_commit=off > /dev/null
docker run -d --rm --name "$id-courrier" -p 127.0.0.1::1025 -p 127.0.0.1::8025 axllent/mailpit:latest > /dev/null

npm run -s build
if [ -n "${COUVERTURE:-}" ]; then
  rm -rf coverage
  export NODE_V8_COVERAGE="$sorties/v8"
fi
until docker exec "$id-base" pg_isready -q -h 127.0.0.1 -U convoi -d convoi_test; do sleep 0.3; done

# Chaque fichier de tests a son schéma et son port : aucun ne voit les données d'un autre. Ports tirés au hasard : deux séries peuvent tourner ensemble
premier=$((20000 + RANDOM % 120 * 100))
base="postgresql://convoi:essai@127.0.0.1:$(port "$id-base" 5432)/convoi_test?schema=essai_"
SMTP_PORT=$(port "$id-courrier" 1025)
TEST_MAILPIT_URL="http://127.0.0.1:$(port "$id-courrier" 8025)"
export base premier sorties SMTP_PORT TEST_MAILPIT_URL
fichiers=("${@/%/.test.mjs}")
[ $# -gt 0 ] || mapfile -t fichiers < <(cd test && ls -- *.test.mjs)
moitie=$(($(nproc) / 2))
code=0
printf '%s\n' "${fichiers[@]}" | nl -w1 -s' ' | xargs -P "${EN_PARALLELE:-$((moitie > 6 ? 6 : moitie < 1 ? 1 : moitie))}" -L1 bash -c '
  if TEST_DATABASE_URL="$base$0" TEST_PORT=$((premier + $0)) node --test --test-reporter=spec "test/$1" > "$sorties/$1.txt" 2>&1
  then echo "réussi  $1"; else echo "ÉCHEC   $1"; cat "$sorties/$1.txt"; exit 1; fi' || code=1
cat "$sorties"/*.txt | awk '/^ℹ pass /{p += $3} /^ℹ (fail|cancelled) /{f += $3} END{printf "Tests réussis : %d ; échecs : %d\n", p, f}'

if [ -n "${COUVERTURE:-}" ]; then
  unset NODE_V8_COVERAGE
  npx c8 report --temp-directory "$sorties/v8" --include 'src/**' --exclude-after-remap --all --src src --reporter lcovonly --reporter text-summary
fi
exit $code
