#!/bin/sh
# Première création de la base seulement (lancé par l'image de PostgreSQL). L'API a son propre compte, « convoi » : propriétaire de sa base,
# mais sans aucun droit d'administrateur sur PostgreSQL. Le compte « postgres » sert aux sauvegardes et aux restaurations.
set -eu
psql -X -q -v ON_ERROR_STOP=1 -U postgres -v secret="$API_DB_PASSWORD" <<'SQL'
CREATE ROLE convoi LOGIN PASSWORD :'secret' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE convoi OWNER convoi;
REVOKE CONNECT ON DATABASE convoi FROM PUBLIC;
SQL
