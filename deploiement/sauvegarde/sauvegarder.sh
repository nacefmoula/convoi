#!/bin/sh
# Une sauvegarde : base + fichiers, chiffrée sur le serveur, puis copiée hors du serveur.
#   sauvegarder.sh [étiquette]
# shellcheck source=deploiement/sauvegarde/commun.sh
. /outils/commun.sh
ETIQUETTE="${1:-quotidienne}"
trap 'rm -f "$TRAVAIL/base.dump" "$TRAVAIL/bases"' EXIT

if [ ! -f "$DEPOT/config" ]; then
  dire "Première sauvegarde : création du dépôt chiffré."
  # Création coupée la fois d'avant : la clé est écrite, pas le reste. Sans aucune copie dedans, on repart de zéro.
  [ -n "$(ls -A "$DEPOT/snapshots" 2> /dev/null)" ] || rm -rf "${DEPOT:?}/keys"
  # Même découpage que les copies déjà gardées ailleurs, s'il y en a : elles ne seront pas toutes renvoyées
  { distant && timeout 60 restic -q -r "$DEPOT" init --from-repo "$BACKUP_REMOTE" --copy-chunker-params 2> /dev/null; } || restic -q -r "$DEPOT" init
fi

# La base d'abord, les fichiers ensuite : un fichier est toujours écrit avant la ligne qui le cite
dire "Copie de la base..."
pg_dump --format=custom --compress=0 --file="$TRAVAIL/base.dump"
dire "Copie chiffrée de la base et des fichiers..."
restic -q -r "$DEPOT" backup --host convoi --tag "$ETIQUETTE" "$TRAVAIL/base.dump" /fichiers

ecrire_etat() { # date de la copie sur le serveur, date de la copie ailleurs
  abimees=; [ ! -f "$ABIME" ] || abimees=',"damaged":true'
  printf '{"local":"%s","remote":"%s"%s}\n' "$1" "$2" "$abimees" > "$ETAT.tmp" && chmod 644 "$ETAT.tmp" && mv "$ETAT.tmp" "$ETAT"
}
maintenant() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }
LOCAL=$(maintenant); AILLEURS=off
if distant; then AILLEURS=$(sed -n 's/.*"remote":"\([^"]*\)".*/\1/p' "$ETAT" 2>/dev/null | grep -v off || true); fi
ecrire_etat "$LOCAL" "$AILLEURS"

if [ "$ETIQUETTE" = avant-mise-a-jour ]; then # une mise à jour n'attend ni le ménage ni le réseau
  [ ! -f "$ABIME" ] || { dire "Les copies du serveur sont abîmées : lancez d'abord « ./production.sh refaire-sauvegardes »."; exit 1; }
  dire "Sauvegarde réussie. Copie hors du serveur : la nuit prochaine."
  exit 0
fi

# Les étapes suivantes sont indépendantes : l'échec de l'une n'empêche pas les autres
ECHECS=
etape() { # titre, commande…
  titre="$1"; shift
  "$@" || { dire "ÉCHEC : $titre."; ECHECS="$ECHECS${ECHECS:+, }$titre"; }
}
sql() { psql -X -q -A -t -v ON_ERROR_STOP=1 "$@"; }

# Bases mises de côté par une restauration : effacées au bout de 30 jours (sans date connue, on les compte à partir d'aujourd'hui)
effacer_anciennes_bases() {
  sql -F ' ' -c "SELECT datname, CASE WHEN note IS NULL THEN 'dater' WHEN note::date < current_date - 30 THEN 'effacer' ELSE 'garder' END
    FROM (SELECT datname, shobj_description(oid, 'pg_database') AS note FROM pg_database WHERE starts_with(datname, '${PGDATABASE}_avant_restauration')) b" > "$TRAVAIL/bases" || return 1
  while read -r base action; do
    case "$action" in
      dater) sql -c "COMMENT ON DATABASE \"$base\" IS '$(date +%F)'" || return 1 ;;
      effacer) sql -c "DROP DATABASE \"$base\" WITH (FORCE)" || return 1; dire "Base d'avant une restauration effacée (plus de 30 jours) : $base." ;;
    esac
  done < "$TRAVAIL/bases"
}
etape "effacement des anciennes bases" effacer_anciennes_bases

# Rotation : les copies plus anciennes sont effacées (jamais la dernière, même si les sauvegardes se sont arrêtées)
etape "effacement des anciennes copies du serveur" restic -q -r "$DEPOT" forget --host convoi --group-by host --keep-within "${BACKUP_KEEP_DAYS_LOCAL:-7}d" --prune

# Une fois par semaine, relecture d'un dixième des données, un autre à chaque fois : tout est relu en dix semaines. Des copies abîmées sont relues en entier chaque nuit, et signalées jusqu'à
# leur remplacement : une sauvegarde faite dans un dépôt abîmé peut être inutilisable.
if [ -f "$ABIME" ]; then set -- --read-data; elif [ "$(date +%u)" = 7 ]; then set -- "--read-data-subset=$(($(date +%s) / 604800 % 10 + 1))/10"; else set --; fi
if [ $# -gt 0 ]; then
  if restic -q -r "$DEPOT" check "$@"; then rm -f "$ABIME"; else
    touch "$ABIME"
    dire "ÉCHEC : les copies du serveur sont abîmées. Lancez « ./production.sh refaire-sauvegardes »."
    ECHECS="$ECHECS${ECHECS:+, }contrôle des copies du serveur"
  fi
  ecrire_etat "$LOCAL" "$AILLEURS"
fi

copier_ailleurs() {
  code=0
  # 10 = l'espace répond, mais il est vide : première copie. Toute autre erreur (réseau, clé refusée, espace inconnu) arrête ici, avec
  # son message ; sans « timeout », restic réessaierait un quart d'heure en silence.
  message=$(timeout 60 restic -q -r "$BACKUP_REMOTE" cat config 2>&1 > /dev/null) || code=$?
  if [ "$code" = 10 ]; then
    code=0
    message=$(restic -q -r "$BACKUP_REMOTE" init --from-repo "$DEPOT" --copy-chunker-params 2>&1) || code=$?
    [ "$code" = 0 ] || echo "$message" | head -1
    case "$message" in *"already contains keys"*) dire "L'espace de BACKUP_REMOTE est incomplet : son fichier « config » manque. Si aucune copie n'y est encore arrivée (toute première copie coupée), videz-le chez l'hébergeur et relancez ; sinon n'effacez rien." ;; esac
  elif [ "$code" != 0 ]; then echo "$message" | head -1; fi
  [ "$code" = 0 ] || { dire "Contrôlez BACKUP_REMOTE et ses clés. La copie sur le serveur, elle, est faite."; return 1; }
  restic -q -r "$BACKUP_REMOTE" unlock || return 1 # verrou laissé par une copie coupée, vieux de plus de 30 minutes
  restic -q -r "$BACKUP_REMOTE" copy --from-repo "$DEPOT" || return 1
  AILLEURS=$(maintenant); COPIEE=1
  ecrire_etat "$LOCAL" "$AILLEURS"
}
if distant; then
  dire "Copie hors du serveur..."
  COPIEE=
  etape "copie hors du serveur" copier_ailleurs
  # Rien n'est effacé ailleurs tant que la nouvelle copie n'y est pas
  [ -z "$COPIEE" ] || etape "effacement des anciennes copies hors du serveur" restic -q -r "$BACKUP_REMOTE" forget --host convoi --group-by host --keep-within "${BACKUP_KEEP_DAYS:-30}d" --prune
else
  dire "ATTENTION : aucune copie hors du serveur (BACKUP_REMOTE est vide). Si le serveur est perdu, tout est perdu."
fi

[ -z "$ECHECS" ] || { dire "Sauvegarde faite sur le serveur, mais avec des échecs : $ECHECS."; exit 1; }
dire "Sauvegarde réussie ($ETIQUETTE)."
# Facultatif : un service de surveillance attend ce signal chaque nuit, et prévient par e-mail s'il ne vient pas
[ -z "${BACKUP_PING_URL:-}" ] || wget -q -T 20 -O /dev/null "$BACKUP_PING_URL" || dire "Signal de réussite non envoyé (BACKUP_PING_URL)."
