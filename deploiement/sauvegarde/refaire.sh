#!/bin/sh
# Copies du serveur abîmées : elles sont mises de côté, puis une sauvegarde neuve est faite. Rien n'est touché dans la base ni les
# fichiers du site, ni dans les copies hors du serveur.
# shellcheck source=deploiement/sauvegarde/commun.sh
. /outils/commun.sh
[ -f "$ABIME" ] || { echo "Les copies du serveur ne sont pas signalées comme abîmées : rien à refaire."; exit 0; }
rm -rf "$DEPOT-abime"
[ ! -d "$DEPOT" ] || mv "$DEPOT" "$DEPOT-abime"
rm -f "$ABIME"
flock -u 9
resultat=0
/outils/sauvegarder.sh refaite || resultat=$?
# La copie neuve du serveur suffit pour effacer les abîmées, même si la copie ailleurs a échoué ; sans elle, tout est remis comme avant
if restic -q --no-lock -r "$DEPOT" snapshots --host convoi --json 2>/dev/null | grep -q short_id; then
  rm -rf "$DEPOT-abime"
else
  rm -rf "$DEPOT"
  mv "$DEPOT-abime" "$DEPOT"
  touch "$ABIME"
fi
exit "$resultat"
