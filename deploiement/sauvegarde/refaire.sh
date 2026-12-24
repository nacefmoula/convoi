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
/outils/sauvegarder.sh refaite || { [ -f "$DEPOT/config" ] || { rm -rf "$DEPOT"; mv "$DEPOT-abime" "$DEPOT"; touch "$ABIME"; }; exit 1; }
rm -rf "$DEPOT-abime"
