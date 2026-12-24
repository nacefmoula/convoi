#!/bin/sh
# Restauration d'une sauvegarde.
#   restaurer.sh essai  [--distant] [numéro]   restaure à part, contrôle tout, puis efface : rien n'est modifié
#   restaurer.sh remise [--distant] [--forcer] [numéro]   la même chose, puis remplace la base et les fichiers (l'API doit être arrêtée)
# --forcer : continue même si des fichiers manquent dans la sauvegarde (ils sont listés).
# Sans numéro : la sauvegarde la plus récente. La base remplacée est gardée 30 jours sous le nom « <base>_avant_restauration_<date> »
# (elle contient des données personnelles : la sauvegarde de nuit l'efface ensuite, voir sauvegarder.sh).
# shellcheck source=deploiement/sauvegarde/commun.sh
. /outils/commun.sh
MODE="${1:-}"; shift || true
case "$MODE" in essai|remise) ;; *) echo "Usage : restaurer.sh essai|remise [--distant] [numéro]"; exit 1 ;; esac
SOURCE="$DEPOT"; NUMERO=latest; FORCER=
for argument in "$@"; do
  case "$argument" in
    --distant) distant || { echo "BACKUP_REMOTE est vide : pas de copie hors du serveur."; exit 1; }; SOURCE="$BACKUP_REMOTE" ;;
    --forcer) FORCER=1 ;;
    -*) echo "Option inconnue : $argument"; exit 1 ;;
    *) NUMERO="$argument" ;;
  esac
done
BASE="$PGDATABASE"; ESSAI="${BASE}_restauration"; ANCIENNE="${BASE}_avant_restauration_$(date +%Y%m%d_%H%M%S)"
DOSSIER="$TRAVAIL/restauration"
PROPRIETAIRE=convoi # le compte de l'API, sans droits d'administrateur
export PGDATABASE=postgres
sql() { psql -X -q -A -t -v ON_ERROR_STOP=1 "$@"; }
nettoyer() { rm -rf "$DOSSIER"; sql -c "DROP DATABASE IF EXISTS \"$ESSAI\" WITH (FORCE)" 2>/dev/null || true; }
trap nettoyer EXIT
nettoyer

# Tout est relu à part avant de remplacer quoi que ce soit : il faut la place d'une copie de plus, et d'une seconde sur un serveur neuf
taille=$(restic -q --no-lock -r "$SOURCE" stats "$NUMERO" --host convoi --mode restore-size --json | sed -n 's/.*"total_size":\([0-9]*\).*/\1/p')
if [ "$MODE" = remise ]; then
  absents=$((${taille:-0} - $(du -sk /fichiers | cut -f1) * 1024))
  [ "$absents" -le 0 ] || taille=$((taille + absents))
fi
libre=$(df -Pk "$TRAVAIL" | awk 'NR == 2 { print $4 }')
[ $((${taille:-0} * 12 / 10240 + 1000000)) -lt "$libre" ] || { echo "Place insuffisante : il faut environ $((${taille:-0} * 12 / 10000000 + 1000)) Mo, $((libre / 1000)) Mo sont libres. Rien n'a été modifié."; exit 1; }

dire "Lecture de la sauvegarde ($NUMERO)..."
restic -q --no-lock -r "$SOURCE" restore "$NUMERO" --host convoi --target "$DOSSIER"
restic --no-lock -r "$SOURCE" snapshots "$NUMERO" --compact | sed -n '3p'
[ -s "$DOSSIER$TRAVAIL/base.dump" ] || { echo "Cette sauvegarde ne contient pas de base."; exit 1; }
mkdir -p "$DOSSIER/fichiers"

dire "Restauration dans une base à part ($ESSAI)..."
sql -c "CREATE DATABASE \"$ESSAI\" OWNER \"$PROPRIETAIRE\"" -c "REVOKE CONNECT ON DATABASE \"$ESSAI\" FROM PUBLIC"
pg_restore --exit-on-error --no-owner --role="$PROPRIETAIRE" --jobs=2 --dbname="$ESSAI" "$DOSSIER$TRAVAIL/base.dump"

dire "Contrôle..."
compter() { sql -d "$ESSAI" -c "SELECT count(*) FROM \"$1\""; }
echo "  tables : $(sql -d "$ESSAI" -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")"
for table in User Driver Truck Mission Waybill Invoice AuditLog FileAsset; do echo "  $table : $(compter "$table")"; done
[ "$(compter User)" -gt 0 ] || { echo "La base restaurée n'a aucun utilisateur : restauration arrêtée."; exit 1; }
# Chaque fichier cité par la base doit exister, à la bonne taille
sql -d "$ESSAI" -F ' ' -c 'SELECT "sizeBytes", "storageKey" FROM "FileAsset"' > "$DOSSIER/liste"
controler_fichiers() { # dossier à contrôler
  manquants=0
  while read -r taille cle; do
    [ -n "$cle" ] || continue
    [ "$(stat -c %s "$1/$cle" 2>/dev/null)" = "$taille" ] || { echo "  fichier manquant ou abîmé : $cle"; manquants=$((manquants + 1)); }
  done < "$DOSSIER/liste"
  echo "  fichiers contrôlés : $(wc -l < "$DOSSIER/liste"), en défaut : $manquants"
  [ "$manquants" = 0 ] || [ -n "$FORCER" ]
}
controler_fichiers "$DOSSIER/fichiers" || { echo "Des fichiers manquent dans cette sauvegarde : arrêt, rien n'a été modifié. Essayez-en une autre, ou ajoutez --forcer pour restaurer sans eux."; exit 1; }

if [ "$MODE" = essai ]; then dire "Essai réussi : cette sauvegarde est utilisable. Rien n'a été modifié."; exit 0; fi

dire "Remise en place..."
# Les fichiers d'abord : un fichier ne change jamais de contenu, le réécrire est sans danger ; aucun n'est effacé
cp -a "$DOSSIER/fichiers/." /fichiers/
controler_fichiers /fichiers || { echo "Les fichiers n'ont pas pu être remis (disque plein ?) : la base n'a pas été modifiée."; exit 1; }
# L'échange se fait d'un seul bloc : coupé au mauvais moment, il laisse la base d'avant en place, jamais un site sans base
set -- -c "ALTER DATABASE \"$ESSAI\" RENAME TO \"$BASE\""
if [ "$(sql -c "SELECT count(*) FROM pg_database WHERE datname = '$BASE'")" = 1 ]; then
  sql -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$BASE'" > /dev/null
  set -- -c "ALTER DATABASE \"$BASE\" RENAME TO \"$ANCIENNE\"" -c "COMMENT ON DATABASE \"$ANCIENNE\" IS '$(date +%F)'" "$@"
fi
sql --single-transaction "$@"
dire "Restauration terminée. La base d'avant est gardée 30 jours sous le nom $ANCIENNE."
