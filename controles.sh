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
# Images des outils, figées par leur empreinte : une version piratée publiée depuis ne se lance pas toute seule. Pour en changer :
# « docker pull <image> », puis recopier l'empreinte affichée (Digest).
GITLEAKS=ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f
SEMGREP=semgrep/semgrep@sha256:2408c330d17e5454690bb878ecbe48161ca20dca131c763128f0dc4b01e27d40
TRIVY=aquasec/trivy@sha256:2416d1f74045b57274df1a340eee6b510cacd73c66a6ccb8da092b117eb7d222
OSV=ghcr.io/google/osv-scanner@sha256:d643fe87a1690564aad3675d994a2b602b03ac8284f54ee832b2222d0c0c2612
SHELLCHECK=koalaman/shellcheck@sha256:c9a9cafadb136460fb5a362f6d111427486be1762adb3493d80a56a53c1cc00f
HADOLINT=hadolint/hadolint@sha256:4bddb3dfc0f5183dfd32ddd0d63b4371a472b1845dd967aef63bc2cd7a89a480
ACTIONLINT=rhysd/actionlint@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667

# Un outil dans Docker ne voit qu'une copie du code suivi par Git, en lecture seule : ni les fichiers .env, ni la clé de l'application.
# « isole » lui coupe aussi Internet ; « connecte » est pour ceux qui téléchargent leurs listes de failles.
COPIE=''
copier() {
  COPIE="$(mktemp -d)"; chmod 755 "$COPIE"; trap 'rm -rf "$COPIE"' EXIT
  git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' f; do [ ! -f "$f" ] || printf '%s\0' "$f"; done | tar --null -T - -cf - | tar -xf - -C "$COPIE"
}
connecte() { docker run --rm --cap-drop ALL --security-opt no-new-privileges:true --security-opt label=disable -v "$COPIE:/projet:ro" -w /projet "$@"; }
isole() { connecte --network none "$@"; }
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

SCRIPTS=(production.sh demarrer.sh controles.sh outils/*.sh mobile/construire-apk.sh deploiement/api-demarrage.sh deploiement/base/*.sh deploiement/sauvegarde/*.sh)
REGLES=(typescript javascript react nodejs expressjs jwt owasp-top-ten security-audit sql-injection command-injection xss secrets dockerfile docker-compose github-actions)
FAILLES=(--quiet --timeout 60m --cache-dir /cache)

securite() {
  local historique; historique=$(git rev-parse --path-format=absolute --git-common-dir)
  copier
  docker volume create convoi-trivy > /dev/null
  # L'historique est lu depuis le dossier de Git, dont Git exige sinon que nous soyons propriétaire
  etape "Secrets, dans tout l'historique (Gitleaks)" isole -v "$historique:/historique:ro" -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0='*' \
    "$GITLEAKS" git /historique --redact --no-banner --config /projet/.gitleaks.toml
  etape 'Failles du code (Semgrep)' connecte "$SEMGREP" semgrep scan --metrics=off --error --quiet --no-git-ignore "${REGLES[@]/#/--config=p/}" .
  etape 'Failles des bibliothèques et réglages (Trivy)' connecte -v convoi-trivy:/cache "$TRIVY" "${FAILLES[@]}" fs --scanners vuln,misconfig,secret --include-dev-deps --exit-code 1 --ignorefile .trivyignore.yaml .
  etape 'Failles des bibliothèques (OSV)' connecte "$OSV" scan source \
    --lockfile /projet/server/package-lock.json --lockfile /projet/backoffice/package-lock.json --lockfile /projet/mobile/pubspec.lock
  etape 'Scripts (ShellCheck)' isole "$SHELLCHECK" -x "${SCRIPTS[@]}"
  for fichier in Dockerfile deploiement/sauvegarde/Dockerfile; do
    etape "$fichier (hadolint)" isole "$HADOLINT" hadolint --config .hadolint.yaml "$fichier"
  done
  etape 'Automatisation GitHub (actionlint)' isole "$ACTIONLINT" -color=false .github/workflows/controles.yml
}

image() {
  copier
  docker volume create convoi-trivy > /dev/null
  # L'image est donnée dans un fichier : l'outil n'a pas accès à Docker
  docker save "$1" -o "$COPIE/image.tar" || { echo "Image introuvable : $1"; exit 1; }
  chmod 644 "$COPIE/image.tar"
  # Seules les failles qui ont une correction : les autres ne dépendent pas de nous
  etape "Image $1 (Trivy)" connecte -v convoi-trivy:/cache "$TRIVY" "${FAILLES[@]}" image --input image.tar --scanners vuln --ignore-unfixed --severity MEDIUM,HIGH,CRITICAL --exit-code 1 --ignorefile .trivyignore.yaml
}

case "${1:-}" in
  code) code; bilan ;;
  securite) securite; bilan ;;
  image) [ -n "${2:-}" ] || { echo "Nom de l'image ?"; exit 1; }; image "$2"; bilan ;;
  sauvegardes) exec ./outils/tests-sauvegarde.sh ;;
  sonar|sonar-arret) exec ./outils/sonar.sh "$1" ;;
  *) sed -n '2,8s/^# \{0,1\}//p' "$0"; exit 1 ;;
esac
