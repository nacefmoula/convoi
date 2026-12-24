#!/usr/bin/env bash
# SonarQube sur le poste : rien ne part à l'extérieur. Lancé par ./controles.sh sonar | sonar-arret
# Pour la part du code vérifiée par les tests, lancer d'abord : COUVERTURE=1 ./outils/tests-api.sh
set -euo pipefail
cd "$(dirname "$0")/.."
nom=convoi-sonarqube
adresse=http://localhost:9010
# Images figées par leur empreinte, comme dans controles.sh
SONARQUBE=sonarqube@sha256:823d10b1fb7b1524c9abd339f13caefbe52a5d1e26f5b3d436099b0aa7e941dc
ANALYSEUR=sonarsource/sonar-scanner-cli@sha256:8bb84373f00346f9a579adb7ccb2999f8cd050ab7167fa9ae08a16069de03c84

if [ "${1:-}" = sonar-arret ]; then
  docker rm -fv "$nom" > /dev/null 2>&1 || true
  docker volume rm convoi-sonar-donnees > /dev/null 2>&1 || true
  echo "SonarQube arrêté, ses données sont effacées."
  exit 0
fi

if [ -z "$(docker ps -q --filter "name=^$nom$")" ]; then
  echo "Démarrage de SonarQube (une à deux minutes)…"
  docker rm -fv "$nom" > /dev/null 2>&1 || true
  docker run -d --name "$nom" -p 127.0.0.1:9010:9000 -v convoi-sonar-donnees:/opt/sonarqube/data -e SONAR_ES_BOOTSTRAP_CHECKS_DISABLE=true -e SONAR_TELEMETRY_ENABLE=false \
    -e SONAR_WEB_JAVAOPTS='-Xmx384m -Xms128m' -e SONAR_CE_JAVAOPTS='-Xmx768m -Xms128m' -e SONAR_SEARCH_JAVAOPTS='-Xmx512m -Xms512m' "$SONARQUBE" > /dev/null
fi
pret() { [[ "$(curl -fs "$adresse/api/system/status" 2> /dev/null)" == *'"UP"'* ]]; }
for _ in $(seq 100); do
  pret && break
  sleep 3
done
pret || { echo "SonarQube n'a pas démarré : docker logs $nom"; exit 1; }

# Compte d'origine : SonarQube n'écoute que sur ce poste et ses données sont effacées à l'arrêt
api() { curl -fsS -u admin:admin "$@"; }
jeton=$(api -X POST "$adresse/api/user_tokens/generate" --data-urlencode "name=analyse-$(date +%s)" -d type=GLOBAL_ANALYSIS_TOKEN | sed 's/.*"token":"\([^"]*\)".*/\1/')

docker run --rm --network host --security-opt label=disable --user "$(id -u):$(id -g)" -v "$PWD:/usr/src:ro" -e SONAR_HOST_URL="$adresse" -e SONAR_TOKEN="$jeton" \
  "$ANALYSEUR" -Dsonar.working.directory=/tmp/scannerwork -Dsonar.userHome=/tmp/sonar -Dsonar.scm.disabled=true -Dsonar.qualitygate.wait=true || { echo "Analyse refusée ou objectif de qualité manqué : voir $adresse"; exit 1; }
echo "Résultat : $adresse/dashboard?id=Convoi (admin / admin)"
