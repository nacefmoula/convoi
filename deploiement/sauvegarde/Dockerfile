# Sauvegarde : même version de PostgreSQL que la base (pg_dump), et restic (copies chiffrées, sans doublon).
FROM postgres:16-alpine
RUN apk add --no-cache restic tzdata
COPY *.sh /outils/
RUN chmod +x /outils/*.sh
ENTRYPOINT []
CMD ["/outils/chaque-nuit.sh"]
