#!/bin/sh
# Dernières sauvegardes réussies, sur le serveur et ailleurs (heure de Paris).
LECTURE_SEULE=1
# shellcheck source=deploiement/sauvegarde/commun.sh
. /outils/commun.sh
date_de() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p" "$ETAT" 2>/dev/null || true; }
lisible() { if [ -n "$1" ]; then date -d "@$(date -u -D '%Y-%m-%dT%H:%M:%SZ' -d "$1" +%s)" '+%d/%m/%Y à %H:%M'; else echo jamais; fi; }
echo "  sur le serveur : $(lisible "$(date_de local)")"
if distant; then echo "  hors du serveur : $(lisible "$(date_de remote | grep -v off || true)")"; else echo "  hors du serveur : aucune copie (BACKUP_REMOTE est vide)"; fi
[ ! -f "$ABIME" ] || echo "  ATTENTION : les copies du serveur sont abîmées, lancez « ./production.sh refaire-sauvegardes »."
