#!/bin/sh
# Liste des sauvegardes : numéro, date, étiquette.   liste.sh [--distant]
export LECTURE_SEULE=1
# shellcheck source=deploiement/sauvegarde/commun.sh
. /outils/commun.sh
SOURCE="$DEPOT"
if [ "${1:-}" = --distant ]; then
  distant || { echo "BACKUP_REMOTE est vide : pas de copie hors du serveur."; exit 1; }
  SOURCE="$BACKUP_REMOTE"
elif [ ! -f "$DEPOT/config" ]; then
  echo "Aucune sauvegarde pour le moment : la première se fait dans la minute qui suit la création du premier compte."; exit 0
fi
restic --no-lock -r "$SOURCE" snapshots --host convoi --compact
