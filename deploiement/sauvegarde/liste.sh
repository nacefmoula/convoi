#!/bin/sh
# Liste des sauvegardes : numéro, date, étiquette.   liste.sh [--distant] [--derniere | numéro]
LECTURE_SEULE=1
# shellcheck source=deploiement/sauvegarde/commun.sh
. /outils/commun.sh
SOURCE="$DEPOT"; CHOIX=
for argument in "$@"; do
  case "$argument" in
    --distant) distant || { echo "BACKUP_REMOTE est vide : pas de copie hors du serveur."; exit 1; }; SOURCE="$BACKUP_REMOTE" ;;
    --derniere) CHOIX="--latest=1" ;;
    --forcer) ;;
    *) CHOIX="$argument" ;;
  esac
done
if [ "$SOURCE" = "$DEPOT" ] && [ ! -f "$DEPOT/config" ]; then
  echo "Aucune sauvegarde pour le moment : la première se fait dans la minute qui suit la création du premier compte."; exit 0
fi
# shellcheck disable=SC2086
restic --no-lock -r "$SOURCE" snapshots --host convoi --group-by host --compact $CHOIX
