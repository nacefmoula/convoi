# Sauvegarde : même version de PostgreSQL que la base (pg_dump, pg_restore), et restic (copies chiffrées, sans doublon).
FROM postgres:16-alpine
# Cette valeur change chaque semaine (./production.sh) : les correctifs du système sont alors repris
ARG CORRECTIFS=
# gosu (changement de compte au démarrage de PostgreSQL) ne sert pas ici.
# Même numéro d'utilisateur que l'API (1000) : les fichiers se lisent et se remettent sans droits d'administrateur
RUN echo "Correctifs du système : $CORRECTIFS" && apk upgrade --no-cache && apk add --no-cache restic tzdata && rm /usr/local/bin/gosu \
  && adduser -D -H -u 1000 sauvegarde && mkdir -p /fichiers /sauvegardes /etat && chown sauvegarde /fichiers /sauvegardes /etat
COPY --chmod=755 *.sh /outils/
USER sauvegarde
ENTRYPOINT []
CMD ["/outils/chaque-nuit.sh"]
