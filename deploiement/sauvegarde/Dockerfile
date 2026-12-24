# Sauvegarde : même version de PostgreSQL que la base (pg_dump), et restic (copies chiffrées, sans doublon).
FROM postgres:16-alpine
# Même numéro d'utilisateur que l'API (1000) : les fichiers se lisent et se remettent sans droits d'administrateur
RUN apk add --no-cache restic tzdata && adduser -D -H -u 1000 sauvegarde && mkdir -p /fichiers /sauvegardes /etat && chown sauvegarde /fichiers /sauvegardes /etat
COPY --chmod=755 *.sh /outils/
USER sauvegarde
ENTRYPOINT []
CMD ["/outils/chaque-nuit.sh"]
