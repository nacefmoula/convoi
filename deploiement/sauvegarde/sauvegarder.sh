#!/bin/sh
# Une sauvegarde : base + fichiers, chiffrée sur le serveur, puis copiée hors du serveur.
#   sauvegarder.sh [étiquette]
# shellcheck source=deploiement/sauvegarde/commun.sh
. /outils/commun.sh
ETIQUETTE="${1:-quotidienne}"
trap 'rm -rf "$TRAVAIL"/base.dump' EXIT

[ -f "$DEPOT/config" ] || { dire "Première sauvegarde : création du dépôt chiffré."; restic -q -r "$DEPOT" init; }

# La base d'abord, les fichiers ensuite : un fichier est toujours écrit avant la ligne qui le cite
dire "Copie de la base..."
pg_dump --format=custom --compress=0 --file="$TRAVAIL/base.dump"
dire "Copie chiffrée de la base et des fichiers..."
restic -q -r "$DEPOT" backup --host convoi --tag "$ETIQUETTE" "$TRAVAIL/base.dump" /fichiers

ecrire_etat() { printf '{"local":"%s","remote":"%s"}\n' "$1" "$2" > "$ETAT.tmp" && chmod 644 "$ETAT.tmp" && mv "$ETAT.tmp" "$ETAT"; }
maintenant() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }
ancien=$(sed -n 's/.*"remote":"\([^"]*\)".*/\1/p' "$ETAT" 2>/dev/null || true)
LOCAL=$(maintenant)
if distant; then ecrire_etat "$LOCAL" "$(echo "$ancien" | grep -v off || true)"; else ecrire_etat "$LOCAL" off; fi

# Base mise de côté par une restauration : effacée au bout de 30 jours (sans date connue, on les compte à partir d'aujourd'hui)
sql() { psql -X -q -A -t -v ON_ERROR_STOP=1 "$@"; }
ANCIENNE="${PGDATABASE}_avant_restauration"
case "$(sql -c "SELECT CASE WHEN shobj_description(oid, 'pg_database') IS NULL THEN 'dater' WHEN shobj_description(oid, 'pg_database')::date < current_date - 30 THEN 'effacer' END FROM pg_database WHERE datname = '$ANCIENNE'")" in
  dater) sql -c "COMMENT ON DATABASE \"$ANCIENNE\" IS '$(date +%F)'" ;;
  effacer) sql -c "DROP DATABASE \"$ANCIENNE\" WITH (FORCE)"; dire "Base d'avant la restauration effacée (plus de 30 jours)." ;;
esac

# Rotation : les copies plus anciennes sont effacées (jamais la dernière, même si les sauvegardes se sont arrêtées)
restic -q -r "$DEPOT" forget --host convoi --group-by host --keep-within "${BACKUP_KEEP_DAYS_LOCAL:-7}d" --prune
# Une fois par semaine : relecture d'une partie des données pour vérifier qu'elles ne sont pas abîmées
[ "$(date +%u)" != 7 ] || restic -q -r "$DEPOT" check --read-data-subset=10%

if [ "$ETIQUETTE" = avant-mise-a-jour ]; then
  dire "Copie hors du serveur : la nuit prochaine, avec la sauvegarde quotidienne." # une mise à jour n'attend pas le réseau
elif distant; then
  dire "Copie hors du serveur..."
  # 10 = l'espace répond, mais il est vide : première copie. Toute autre erreur (réseau, clé refusée, espace inconnu) arrête ici, avec
  # son message ; sans « timeout », restic réessaierait un quart d'heure en silence.
  code=0; message=$(timeout 60 restic -q -r "$BACKUP_REMOTE" cat config 2>&1 > /dev/null) || code=$?
  [ "$code" = 0 ] || [ "$code" = 10 ] || echo "$message" | head -1
  [ "$code" != 10 ] || { code=0; restic -q -r "$BACKUP_REMOTE" init --from-repo "$DEPOT" --copy-chunker-params || code=$?; }
  [ "$code" = 0 ] || { dire "ÉCHEC de la copie hors du serveur : contrôlez BACKUP_REMOTE et ses clés. La copie sur le serveur, elle, est faite."; exit 1; }
  restic -q -r "$BACKUP_REMOTE" copy --from-repo "$DEPOT"
  restic -q -r "$BACKUP_REMOTE" forget --host convoi --group-by host --keep-within "${BACKUP_KEEP_DAYS:-30}d" --prune
  ecrire_etat "$LOCAL" "$(maintenant)"
else
  dire "ATTENTION : aucune copie hors du serveur (BACKUP_REMOTE est vide). Si le serveur est perdu, tout est perdu."
fi
dire "Sauvegarde réussie ($ETIQUETTE)."
