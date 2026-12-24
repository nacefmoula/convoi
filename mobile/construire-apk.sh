#!/usr/bin/env bash
# Fabrique l'application Android de production : signée avec la clé de l'entreprise, HTTPS seulement, adresse du serveur fixée.
#   ./construire-apk.sh app.mon-entreprise.fr
# Avant la première fois : créer la clé de signature (docs/DEPLOIEMENT.md, « L'application Android »).
# Avant chaque nouvelle version : augmenter « version » dans pubspec.yaml (1.0.1+11 : numéro affiché, puis numéro qui doit toujours grandir).
set -euo pipefail
cd "$(dirname "$0")"

domaine="${1:-}"
domaine="${domaine#https://}"; domaine="${domaine%/}"
[[ "$domaine" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "Usage : ./construire-apk.sh <domaine>   (exemple : app.mon-entreprise.fr)" >&2; exit 1; }
[ -f android/key.properties ] || { echo "Clé de signature absente : android/key.properties (voir docs/DEPLOIEMENT.md, « L'application Android »)." >&2; exit 1; }

complet="$(sed -n 's/^version: *//p' pubspec.yaml)"
version="${complet%%+*}"
sortie="build/app/outputs/flutter-apk/app-release.apk"
rm -f "$sortie"
# Gradle ne laisse rien tourner après cette fabrication (mémoire), sans toucher à ceux des autres projets du poste :
# « gradlew --stop » arrêterait TOUS les démons Gradle de la même version, fabrications en cours comprises.
export GRADLE_OPTS="${GRADLE_OPTS:-} -Dorg.gradle.daemon=false"
flutter build apk --release --target-platform "${PLATEFORMES:-android-arm,android-arm64}" \
  --dart-define=PRODUCTION=true --dart-define="API_URL=https://$domaine/api" --dart-define="APP_VERSION=$version"

# Contrôle du fichier obtenu : signature, connexions non chiffrées, version
sdk="$(sed -n 's/^sdk.dir=//p' android/local.properties)"
outils="$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)"
signature="$("$outils/apksigner" verify --print-certs "$sortie")"
! grep -q 'CN=Android Debug' <<< "$signature" || { echo "Signé avec la clé de test : fichier refusé." >&2; exit 1; }
manifeste="$("$outils/aapt2" dump xmltree --file AndroidManifest.xml "$sortie")"
grep -q 'usesCleartextTraffic.*=false' <<< "$manifeste" || { echo "Les connexions non chiffrées sont encore permises : fichier refusé." >&2; exit 1; }
! grep -q 'debuggable.*=true' <<< "$manifeste" || { echo "Version de débogage : fichier refusé." >&2; exit 1; }

fichier="build/convoi-conducteur-$version.apk"
cp "$sortie" "$fichier"
echo
echo "Application prête : mobile/$fichier ($(du -h "$fichier" | cut -f1), version $complet)"
echo "Serveur           : https://$domaine"
grep -m1 'SHA-256' <<< "$signature" | sed 's/^/Signature         : /'
echo "Empreinte         : $(sha256sum "$fichier" | cut -d' ' -f1)"
