# Image de production : API NestJS qui sert aussi le back-office compilé.
# Construite sur le serveur par ./production.sh ; voir docs/DEPLOIEMENT.md.
# Les paquets téléchargés sont gardés d'une construction à l'autre (cache) : une coupure de réseau ne fait pas tout recommencer.

FROM node:22-alpine AS site
WORKDIR /app
COPY backoffice/package.json backoffice/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --prefer-offline --fetch-retries=5
COPY backoffice/ ./
RUN npm run build

FROM node:22-alpine AS compilation
WORKDIR /app
RUN apk add --no-cache openssl
COPY server/package.json server/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --prefer-offline --fetch-retries=5
COPY server/ ./
RUN npx prisma generate && npm run build

FROM node:22-alpine AS bibliotheques
WORKDIR /app
RUN apk add --no-cache openssl
COPY server/package.json server/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund --prefer-offline --fetch-retries=5
COPY server/prisma ./prisma
RUN npx prisma generate

# Ce qui tourne vraiment : sans npm ni outil de construction, inutiles ici et souvent touchés par des failles
FROM node:22-alpine
WORKDIR /app
# Cette valeur change chaque semaine (./production.sh) : les correctifs du système sont alors repris
ARG CORRECTIFS=
RUN echo "Correctifs du système : $CORRECTIFS" && apk upgrade --no-cache && apk add --no-cache openssl \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn*
# Aucune donnée de l'entreprise ne part chez l'éditeur de l'outil de base de données
ENV NODE_ENV=production CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
COPY server/package.json ./
COPY server/prisma ./prisma
COPY --from=bibliotheques /app/node_modules ./node_modules
COPY --from=compilation /app/dist ./dist
COPY --from=site /app/dist ./site
COPY deploiement/api-demarrage.sh ./demarrage.sh
# Dossiers des volumes : ils prennent ce propriétaire à leur création
RUN mkdir -p /donnees/fichiers /donnees/etat && chown -R node:node /donnees
ENV UPLOAD_DIR=/donnees/fichiers BACKUP_STATUS_FILE=/donnees/etat/sauvegarde.json BACKOFFICE_DIST=/app/site PORT=3001
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=60s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["sh", "demarrage.sh"]
