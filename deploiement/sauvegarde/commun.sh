# shellcheck shell=sh disable=SC2034
# Réglages communs aux scripts de sauvegarde (lu par les autres, ne se lance pas seul).
set -eu
umask 077
DEPOT=/sauvegardes/depot      # copies chiffrées, sur le serveur
TRAVAIL=/sauvegardes/travail  # fichiers temporaires, effacés à la fin
ETAT=/etat/sauvegarde.json    # lu par l'API, qui prévient l'administrateur en cas de retard ou de copies abîmées
ABIME=/etat/abimees           # présent tant que les copies du serveur sont abîmées
export RESTIC_CACHE_DIR=/sauvegardes/cache RESTIC_FROM_PASSWORD="$RESTIC_PASSWORD"

dire() { echo "$(date '+%d/%m/%Y %H:%M:%S') $*"; }
distant() { [ -n "${BACKUP_REMOTE:-}" ]; }

mkdir -p "$TRAVAIL"
export TMPDIR="$TRAVAIL" # sur le disque, pas en mémoire
[ -z "${LECTURE_SEULE:-}" ] || return 0
# Une seule opération à la fois : la nuit, à la main ou avant une mise à jour
exec 9> /sauvegardes/verrou
essais=0
until flock -n 9; do
  [ "$essais" -gt 0 ] || dire "Une autre sauvegarde est en cours : attente..."
  essais=$((essais + 1))
  [ "$essais" -lt 360 ] || { dire "Toujours occupé après une heure : abandon."; exit 1; }
  sleep 10
done
# Ce verrou garantit que personne d'autre n'écrit : celui qu'une opération coupée aurait laissé dans le dépôt est levé
[ ! -f "$DEPOT/config" ] || restic -q -r "$DEPOT" unlock --remove-all
