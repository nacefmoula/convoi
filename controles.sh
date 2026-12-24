#!/usr/bin/env bash
# Contrôles de qualité et de sécurité, sur un poste ou sur GitHub. Aucun ne modifie le code ni n'envoie quoi que ce soit à l'extérieur.
#   ./controles.sh code               types, règles d'écriture et tests rapides (API, back-office, mobile)
#   ./controles.sh securite           failles, secrets oubliés, scripts, Dockerfile
#   ./controles.sh sauvegardes        essais réels de sauvegarde et de restauration (Docker, une minute)
#   ./controles.sh image <nom>        failles d'une image Docker déjà construite
#   ./controles.sh sonar              SonarQube en local, sur http://localhost:9010 (2 Go de mémoire, 3 minutes)
#   ./controles.sh sonar-arret        arrête SonarQube et efface ses données
set -uo pipefail
cd "$(dirname "$0")" || exit 1

echecs=()
etape() { # titre, commande…
  local titre="$1"; shift
  printf '\n== %s\n' "$titre"
  if "$@"; then echo "   réussi"; else echo "   ÉCHEC"; echecs+=("$titre"); fi
}
bilan() {
  echo
  if [ ${#echecs[@]} = 0 ]; then echo "Tout est bon."; else printf 'À corriger : %s\n' "${echecs[@]}"; exit 1; fi
}
# Un outil dans Docker, avec le projet en lecture seule. Le second dossier : l'historique Git, qui peut être ailleurs (git worktree).
GIT=$(git rev-parse --path-format=absolute --git-common-dir)
outil() {
  docker run --rm --security-opt label=disable -v "$PWD:/projet:ro" -v "$GIT:$GIT:ro" -w /projet \
    -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0='*' "$@" # Git refuse sinon un dossier qui a un autre propriétaire
}
dans() { (cd "$1" && shift && "$@"); }

code() {
  etape 'API : types' dans server npm run -s typecheck
  etape 'API : règles' dans server npm run -s lint
  etape 'Back-office : règles' dans backoffice npm run -s lint
  etape 'Back-office : tests' dans backoffice npm test
  etape 'Back-office : construction' dans backoffice npm run -s build
  if command -v flutter > /dev/null; then
    etape 'Mobile : analyse' dans mobile flutter analyze
    etape 'Mobile : tests' dans mobile flutter test
  else echo 'Flutter absent : application mobile non contrôlée.'; fi
  etape "API : tests" ./outils/tests-api.sh
}

SCRIPTS=(production.sh demarrer.sh controles.sh outils/*.sh mobile/construire-apk.sh deploiement/api-demarrage.sh deploiement/sauvegarde/*.sh)
SEMGREP=(typescript javascript react nodejs expressjs jwt owasp-top-ten security-audit sql-injection command-injection xss secrets dockerfile docker-compose github-actions)
TRIVY=(aquasec/trivy:latest --quiet --timeout 60m --cache-dir /cache)
cache() { docker volume create convoi-trivy > /dev/null; }

securite() {
  cache
  etape "Secrets, dans tout l'historique (Gitleaks)" outil ghcr.io/gitleaks/gitleaks:latest git /projet --redact --no-banner --config /projet/.gitleaks.toml
  etape 'Failles du code (Semgrep)' outil semgrep/semgrep:latest semgrep scan --metrics=off --error --quiet "${SEMGREP[@]/#/--config=p/}" .
  etape 'Failles des bibliothèques et réglages (Trivy)' outil -v convoi-trivy:/cache "${TRIVY[@]}" fs --scanners vuln,misconfig,secret --include-dev-deps --exit-code 1 --ignorefile .trivyignore.yaml --skip-dirs '**/node_modules' .
  etape 'Failles des bibliothèques (OSV)' outil ghcr.io/google/osv-scanner:latest scan source \
    --lockfile /projet/server/package-lock.json --lockfile /projet/backoffice/package-lock.json --lockfile /projet/mobile/pubspec.lock
  etape 'Scripts (ShellCheck)' outil koalaman/shellcheck:stable -x "${SCRIPTS[@]}"
  for fichier in Dockerfile deploiement/sauvegarde/Dockerfile; do
    etape "$fichier (hadolint)" outil hadolint/hadolint:latest-alpine hadolint --config .hadolint.yaml "$fichier"
  done
  etape 'Automatisation GitHub (actionlint)' outil rhysd/actionlint:latest -color=false
}

image() {
  cache
  # Seules les failles qui ont une correction : les autres ne dépendent pas de nous
  etape "Image $1 (Trivy)" docker run --rm -v /var/run/docker.sock:/var/run/docker.sock:ro --security-opt label=disable -v "$PWD/.trivyignore.yaml:/ignorer.yaml:ro" -v convoi-trivy:/cache \
    "${TRIVY[@]}" image --scanners vuln --ignore-unfixed --severity MEDIUM,HIGH,CRITICAL --exit-code 1 --ignorefile /ignorer.yaml "$1"
}

case "${1:-}" in
  code) code; bilan ;;
  securite) securite; bilan ;;
  image) [ -n "${2:-}" ] || { echo "Nom de l'image ?"; exit 1; }; image "$2"; bilan ;;
  sauvegardes) exec ./outils/tests-sauvegarde.sh ;;
  sonar|sonar-arret) exec ./outils/sonar.sh "$1" ;;
  *) sed -n '2,8s/^# \{0,1\}//p' "$0"; exit 1 ;;
esac
