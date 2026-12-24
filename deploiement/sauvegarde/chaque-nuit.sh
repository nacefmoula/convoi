#!/bin/sh
# Sauvegarde tous les jours à BACKUP_TIME (heure de Paris). La première se fait dès que le premier compte existe : une erreur
# de réglage se voit le jour de l'installation. Avant, la base est vide : sur un serveur de remplacement, une sauvegarde vide
# passerait devant la bonne.
set -u
HEURE="${BACKUP_TIME:-02:30}"
case "$HEURE" in
  [01][0-9]:[0-5][0-9]|2[0-3]:[0-5][0-9]) ;;
  *) echo "BACKUP_TIME illisible ($HEURE) : sauvegarde à 02:30. Écrivez l'heure ainsi : 02:30"; HEURE=02:30 ;;
esac
if [ ! -f /etat/sauvegarde.json ]; then
  until [ "$(psql -X -Atc 'SELECT count(*) > 0 FROM "User"' 2>/dev/null)" = t ]; do sleep 20; done
  /outils/sauvegarder.sh installation || echo "ÉCHEC de la première sauvegarde : voir le message ci-dessus."
fi
while true; do
  maintenant=$(date +%s)
  prochaine=$(date -d "$(date +%Y-%m-%d) $HEURE" +%s)
  [ "$prochaine" -gt "$maintenant" ] || prochaine=$((prochaine + 86400))
  sleep $((prochaine - maintenant)) &
  wait $!
  if ! /outils/sauvegarder.sh; then
    echo "ÉCHEC de la sauvegarde : nouvel essai dans une heure."
    sleep 3600
    /outils/sauvegarder.sh || echo "ÉCHEC du second essai : l'administrateur est prévenu sur son tableau de bord."
  fi
done
