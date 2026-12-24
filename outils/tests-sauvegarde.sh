#!/usr/bin/env bash
# Essais réels des sauvegardes : vrais PostgreSQL, restic et scripts, dans des conteneurs et des volumes jetables (une minute).
#   ./outils/tests-sauvegarde.sh [image]     image : celle de la sauvegarde, construite ici si elle n'est pas donnée
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
NOM="convoi-essai-sauvegarde-$$"
IMAGE="${1:-}"
[ -n "$IMAGE" ] || { IMAGE="$NOM"; docker build --quiet --tag "$IMAGE" deploiement/sauvegarde > /dev/null; }
VOLUMES=(fichiers sauvegardes etat ailleurs)
menage() {
  docker rm -f "$NOM-pg" > /dev/null 2>&1 || true
  for v in "${VOLUMES[@]}"; do docker volume rm -f "$NOM-$v" > /dev/null 2>&1 || true; done
  docker network rm "$NOM" > /dev/null 2>&1 || true
  [ "$IMAGE" != "$NOM" ] || docker image rm "$IMAGE" > /dev/null 2>&1 || true
}
trap menage EXIT
docker network create "$NOM" > /dev/null
docker run -d --name "$NOM-pg" --network "$NOM" -e POSTGRES_PASSWORD=essai -e API_DB_PASSWORD=essai \
  --security-opt label=disable -v "$PWD/deploiement/base:/docker-entrypoint-initdb.d:ro" --tmpfs /var/lib/postgresql/data postgres:16-alpine > /dev/null

REMOTE=/ailleurs/depot
lancer() { # commande… (mêmes restrictions qu'en production) ; ECRIRE=1 : comme le service « restauration »
  docker run --rm --init --network "$NOM" --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
    -v "$NOM-fichiers:/fichiers$([ -n "${ECRIRE:-}" ] || echo :ro)" -v "$NOM-sauvegardes:/sauvegardes" -v "$NOM-etat:/etat" -v "$NOM-ailleurs:/ailleurs" \
    -e TZ=Europe/Paris -e PGHOST="$NOM-pg" -e PGUSER=postgres -e PGPASSWORD=essai -e PGDATABASE=convoi -e RESTIC_PASSWORD=essai-de-sauvegarde \
    -e BACKUP_REMOTE="$REMOTE" -e BACKUP_TIME="${HEURE:-02:30}" "$IMAGE" "$@" 2>&1
}
sql() { docker exec -i "$NOM-pg" psql -X -q -A -t -v ON_ERROR_STOP=1 -U "${QUI:-postgres}" -d "${BASE:-convoi}" "$@"; }
dossier() { docker run --rm --user 0 -v "$NOM-sauvegardes:/s" -v "$NOM-etat:/etat" -v "$NOM-ailleurs:/ailleurs" -v "$NOM-fichiers:/fichiers" "$IMAGE" sh -c "$1"; }

rates=0
titre=''
essai() { titre="$1"; }
bilan() { # à appeler juste après le contrôle
  # shellcheck disable=SC2319
  if [ "$?" = 0 ]; then echo "réussi  $titre"; else echo "ÉCHEC   $titre"; echo "${sortie:-}" | tail -15; rates=$((rates + 1)); fi
}
contient() { grep -q -- "$1" <<< "$sortie"; }
faire() { code=0; sortie="$("$@")" || code=$?; }

attendre() { for _ in $(seq 200); do ! "$@" > /dev/null 2>&1 || return 0; sleep 0.3; done; echo "Rien au bout d'une minute : $*"; exit 1; }
docker image inspect "$IMAGE" > /dev/null || exit 1
attendre docker exec "$NOM-pg" psql -h 127.0.0.1 "postgresql://convoi:essai@127.0.0.1/convoi" -c 'SELECT 1'
for table in User Driver Truck Mission Waybill Invoice AuditLog; do echo "CREATE TABLE \"$table\" (id int);"; done | QUI=convoi sql
QUI=convoi sql -c 'CREATE TABLE "FileAsset" ("sizeBytes" int, "storageKey" text)' -c 'INSERT INTO "User" VALUES (1)' -c "INSERT INTO \"FileAsset\" VALUES (6, 'a/photo.jpg')"
dossier 'chown 1000 /ailleurs; mkdir -p /fichiers/a; echo photo > /fichiers/a/photo.jpg; chown -R 1000 /fichiers'

essai "première sauvegarde, sur le serveur et ailleurs"
faire lancer /outils/sauvegarder.sh installation
[ "$code" = 0 ] && contient 'Sauvegarde réussie' && grep -qE '"local":"20[^"]+","remote":"20[^"]+"\}' <<< "$(dossier 'cat /etat/sauvegarde.json')"; bilan

essai "verrou laissé par une opération coupée : la sauvegarde suivante passe quand même"
docker run -d --name "$NOM-verrou" -v "$NOM-sauvegardes:/sauvegardes" -e RESTIC_PASSWORD=essai-de-sauvegarde "$IMAGE" sh -c '(cat /dev/zero | head -c 200000000; sleep 60) | restic --cache-dir /tmp/c -r /sauvegardes/depot backup --stdin' > /dev/null
verrou_pose() { [ -n "$(dossier 'ls /s/depot/locks')" ]; }
attendre verrou_pose
docker rm -f "$NOM-verrou" > /dev/null
[ -n "$(dossier 'ls /s/depot/locks')" ]
faire lancer /outils/sauvegarder.sh
[ "$code" = 0 ] && contient 'Sauvegarde réussie'; bilan

essai "copie ailleurs impossible : signalée, la copie sur le serveur est faite et sa date le dit"
REMOTE=/fichiers/interdit faire lancer /outils/sauvegarder.sh
[ "$code" = 1 ] && contient 'copie hors du serveur'; bilan

essai "deux restaurations de suite : aucune base remplacée n'est perdue"
sql -c 'INSERT INTO "User" VALUES (2)'
ECRIRE=1 faire lancer /outils/restaurer.sh remise; un=$code; sleep 1
sql -c 'INSERT INTO "User" VALUES (3), (4)'
ECRIRE=1 faire lancer /outils/restaurer.sh remise --distant
gardees="$(sql -c "SELECT datname FROM pg_database WHERE datname LIKE 'convoi_avant_restauration%' ORDER BY 1")"
comptes="$(for base in $gardees convoi; do BASE="$base" sql -c 'SELECT count(*) FROM "User"'; done | tr '\n' ' ')"
proprietaire="$(sql -c "SELECT string_agg(DISTINCT tableowner, ' ') FROM pg_tables WHERE schemaname = 'public'")"
[ "$un$code$proprietaire" = 00convoi ] && [ "$comptes" = '2 3 1 ' ]; bilan

essai "bases mises de côté : effacées après 30 jours, pas avant"
sql -c "COMMENT ON DATABASE \"$(head -1 <<< "$gardees")\" IS '2020-01-01'"
faire lancer /outils/sauvegarder.sh
[ "$code" = 0 ] && [ "$(sql -c "SELECT string_agg(datname, ' ') FROM pg_database WHERE datname LIKE 'convoi_avant%'")" = "$(tail -1 <<< "$gardees")" ]; bilan

essai "copies abîmées : signalées chaque nuit, mise à jour refusée, puis remplacées sur demande"
# shellcheck disable=SC2016
dossier 'for f in $(find /s/depot/data -type f); do chmod 644 $f; dd if=/dev/zero of=$f bs=1 count=64 conv=notrunc 2>/dev/null; done; touch /etat/abimees'
faire lancer /outils/sauvegarder.sh; nuit=$code
grep -q '"damaged":true' <<< "$(dossier 'cat /etat/sauvegarde.json')"; signale=$?
faire lancer /outils/sauvegarder.sh avant-mise-a-jour; maj=$code
faire lancer /outils/etat.sh; contient 'refaire-sauvegardes'; dit=$?
REMOTE=/fichiers/interdit faire lancer /outils/refaire.sh; refait=$code # même si la copie ailleurs échoue
[ -z "$(dossier 'ls /s | grep abime')" ] || refait=reste
faire lancer /outils/restaurer.sh essai
[ "$nuit$signale$maj$dit$refait$code" = 101010 ] && ! grep -q damaged <<< "$(dossier 'cat /etat/sauvegarde.json; ls /etat /s')"; bilan

essai "restauration depuis l'autre copie, sans numéro"
faire lancer /outils/restaurer.sh essai --distant
[ "$code" = 0 ] && contient 'Essai réussi'; bilan

essai "heure illisible : pas de sauvegardes en boucle"
HEURE=2h30 faire lancer timeout 4 /outils/chaque-nuit.sh
[ "$(grep -c 'Copie de la base' <<< "$sortie")" = 0 ] && contient 'BACKUP_TIME illisible'; bilan

essai "dates lisibles pour la commande « etat »"
faire lancer /outils/etat.sh
[ "$(grep -cE ': [0-9]{2}/[0-9]{2}/20[0-9]{2} à [0-9]{2}:[0-9]{2}$' <<< "$sortie")" = 2 ]; bilan

echo
if [ "$rates" = 0 ]; then echo 'Sauvegardes : tout est bon.'; else echo "Sauvegardes : $rates essai(s) en échec."; exit 1; fi
