#!/bin/sh
# Démarrage de l'API en production : la configuration est contrôlée d'abord, puis la base est mise à niveau, puis l'API démarre.
set -eu
node -e "try { require('./dist/common/env.js').validateEnv(process.env) } catch (error) { console.error(error.message); process.exit(1) }"
node_modules/.bin/prisma migrate deploy
exec node dist/main.js
