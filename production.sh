#!/usr/bin/env bash
# Pilotage de la production (voir docs/DEPLOIEMENT.md). À lancer sur le serveur, dans le dossier du projet.
set -euo pipefail
cd "$(dirname "$0")"

REGLAGES=.env.production
ETAT=deploiement/etat

aide() {
  cat <<'AIDE'
Usage : ./production.sh <commande>

  preparer                  crée .env.production avec des secrets tirés au hasard
  verifier                  contrôle les réglages, sans rien démarrer
  demarrer                  construit et démarre le site
  arreter                   arrête le site (aucune donnée n'est effacée)
  etat                      ce qui tourne, la version, la place sur le disque, les sauvegardes
  journaux [service]        derniers messages (api, caddy, postgres, sauvegarde)

  admin creer --email … --prenom … --nom …     premier administrateur
  admin reinitialiser --email …                nouveau code pour un administrateur bloqué

  sauvegarder               fait une sauvegarde tout de suite
  refaire-sauvegardes       remplace les copies du serveur signalées comme abîmées
  sauvegardes [--distant]   liste les sauvegardes (--distant : celles hors du serveur)
  essai-restauration [--distant] [numéro]      contrôle une sauvegarde sans rien modifier
  restaurer [--distant] [--forcer] [numéro]    remet une sauvegarde en place (--forcer : même si des fichiers y manquent)

  mettre-a-jour [version]   sauvegarde, puis installe la dernière version (ou celle indiquée)
  retour-arriere [--avec-base]   revient à la version d'avant (--avec-base : et aux données d'avant)
AIDE
}

dire() { printf '\n== %s\n' "$*"; }
erreur() { printf 'ERREUR : %s\n' "$*" >&2; exit 1; }

compose() {
  CADDYFILE_EMPREINTE="$(sha256sum deploiement/Caddyfile 2>/dev/null | cut -c1-12 || true)" docker compose --env-file "$REGLAGES" -f docker-compose.prod.yml "$@"
}
valeur() { compose config --format json 2>/dev/null | sed -n "s/^ *\"$1\": \"\(.*\)\",\{0,1\}$/\1/p" | head -1; }
version_du_code() { git rev-parse --short=10 HEAD 2>/dev/null || echo local; }
lire() { cat "$ETAT/$1" 2>/dev/null || true; }
# La version qui tourne vraiment (et non celle notée) : juste même si une mise à jour a été interrompue
version_en_place() {
  local image; image="$(docker inspect -f '{{.Config.Image}}' "$(compose ps -aq api 2>/dev/null)" 2>/dev/null || true)"
  if [ -n "$image" ]; then echo "${image##*:}"; else lire version; fi
}
noter() { mkdir -p "$ETAT"; printf '%s\n' "$2" > "$ETAT/$1"; }

exiger_reglages() {
  [ -f "$REGLAGES" ] || erreur "$REGLAGES n'existe pas : lancez d'abord « ./production.sh preparer »."
  CONVOI_VERSION="$(version_en_place)"
  export CONVOI_VERSION="${CONVOI_VERSION:-$(version_du_code)}"
}

# Une seule opération à la fois ; une mise à jour coupée avant la bascule est annulée, une coupure après la bascule est traitée plus loin
exclusif() {
  mkdir -p "$ETAT"
  exec 8> "$ETAT/verrou"
  flock -n 8 || erreur "Une autre opération est en cours sur ce serveur : attendez qu'elle se termine."
  local avant; avant="$(lire maj_en_cours)"
  [ -n "$avant" ] && [ "$avant" = "$CONVOI_VERSION" ] || return 0
  git checkout --quiet --detach "$avant"
  rm -f "$ETAT/maj_en_cours"
  echo "La dernière mise à jour a été coupée avant l'installation : elle est annulée, la version $avant reste en place."
}

confirmer() {
  [ "${CONVOI_OUI:-}" = 1 ] && return 0
  local reponse; read -r -p "$1 Tapez OUI pour continuer : " reponse || true
  [ "$reponse" = OUI ] || erreur "Abandon : cette action n'a pas été faite."
}

preparer() {
  [ ! -f "$REGLAGES" ] || erreur "$REGLAGES existe déjà : il contient vos secrets, il n'est pas remplacé."
  (
    umask 077
    while IFS= read -r ligne; do
      case "$ligne" in *=a_generer) echo "${ligne%a_generer}$(openssl rand -hex 32)" ;; *) echo "$ligne" ;; esac
    done < .env.production.example > "$REGLAGES"
  )
  echo "$REGLAGES créé, avec cinq secrets tirés au hasard."
  echo "Complétez maintenant les lignes « À REMPLIR » : nano $REGLAGES"
  echo "Gardez-en une copie hors de ce serveur : sans BACKUP_PASSWORD, aucune sauvegarde ne peut être relue."
}

# L'image de l'API contrôle elle-même les réglages, avec les règles du démarrage
verifier() {
  compose config --quiet || erreur "Réglages incomplets (voir ci-dessus)."
  [ "$(stat -c %a "$REGLAGES")" = 600 ] || { chmod 600 "$REGLAGES"; echo "Droits de $REGLAGES corrigés (lisible par vous seul)."; }
  local heure; heure="$(sed -n "s/^BACKUP_TIME=[\"']\{0,1\}\([^\"' ]*\).*/\1/p" "$REGLAGES" | tail -1)"
  [[ "${heure:-02:30}" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || erreur "BACKUP_TIME : heure attendue sous la forme 02:30 (deux chiffres, deux-points, deux chiffres)."
  local reglage jours
  for reglage in BACKUP_KEEP_DAYS_LOCAL BACKUP_KEEP_DAYS; do
    jours="$(sed -n "s/^$reglage=[\"']\{0,1\}\([^\"' ]*\).*/\1/p" "$REGLAGES" | tail -1)"
    [[ "${jours:-1}" =~ ^[1-9][0-9]{0,3}$ ]] || erreur "$reglage : un nombre de jours est attendu (1 au moins)."
  done
  grep -Eq "^BACKUP_REMOTE=[\"']?[^\"' ]" "$REGLAGES" || echo "ATTENTION : BACKUP_REMOTE est vide, les sauvegardes ne quittent pas ce serveur. S'il est perdu, tout est perdu."
  images_presentes || construire
  mkdir -p "$ETAT"
  compose run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile > "$ETAT/caddy.log" 2>&1 || {
    grep -i error "$ETAT/caddy.log" | tail -2 >&2
    erreur "Réglage du serveur web refusé (message ci-dessus) : contrôlez DOMAINE et ACME_EMAIL dans $REGLAGES."
  }
  compose run --rm --no-deps -T api node -e "try { require('./dist/common/env.js').validateEnv(process.env); console.log('Réglages corrects.') } catch (error) { console.error(error.message); process.exit(1) }"
}

images_presentes() { docker image inspect "Convoi-api:$CONVOI_VERSION" "Convoi-sauvegarde:$CONVOI_VERSION" > /dev/null 2>&1; }

construire() {
  dire "Construction de la version $CONVOI_VERSION (quelques minutes la première fois)"
  # CONVOI_HORS_LIGNE=1 : réutilise les images de base déjà présentes, si le téléchargement est impossible ou trop lent
  if [ "${CONVOI_HORS_LIGNE:-}" = 1 ]; then compose build; return; fi
  local correctifs; correctifs="CORRECTIFS=$(date +%G-%V)"
  # Base de données et serveur web : derniers correctifs de sécurité
  compose pull --quiet postgres caddy || echo "Correctifs de la base et du serveur web non téléchargés : les images déjà présentes sont gardées."
  compose build --pull --build-arg "$correctifs"
}

# Une modification de la base est-elle en train de se faire ?
base_en_travaux() {
  [ "$(compose exec -T postgres psql -U convoi -d convoi -Atc 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL' 2>/dev/null)" = 1 ]
}

# Attend que l'API réponde : 2 minutes au plus, moins si elle s'arrête en boucle, et jusqu'à 30 minutes si elle modifie la base
# (une grosse base peut demander du temps). En cas d'échec, montre pourquoi.
attendre() {
  local essai travaux='' conteneur arrets depart
  conteneur="$(compose ps -aq api)"
  depart="$(docker inspect -f '{{.RestartCount}}' "$conteneur" 2>/dev/null)" || depart=0 # les arrêts d'une panne passée ne comptent pas
  for essai in $(seq 900); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$conteneur" 2>/dev/null)" != healthy ] || return 0
    arrets="$(docker inspect -f '{{.RestartCount}}' "$conteneur" 2>/dev/null)" || arrets="$depart"
    [ $((arrets - depart)) -lt 3 ] || break
    if [ "$essai" -ge 60 ] && [ $((essai % 15)) = 0 ]; then
      if base_en_travaux; then
        [ -n "$travaux" ] || echo "La base est en cours de modification : cela peut durer plusieurs minutes, ne coupez rien."
        travaux=1
      elif [ -z "$travaux" ]; then break
      else travaux= # finie : encore 30 secondes pour démarrer
      fi
    fi
    sleep 2
  done
  compose logs --tail 40 api >&2
  return 1
}

# Le site répond-il maintenant, serveur web compris ? (réponse immédiate, sans attendre ni rien afficher)
repond() { [ -n "$(compose ps -q --status running caddy 2>/dev/null)" ] && compose exec -T api node -e "fetch('http://127.0.0.1:3001/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" > /dev/null 2>&1; }

demarrer() {
  CONVOI_VERSION="$(version_du_code)"; export CONVOI_VERSION
  # Sans Internet (panne chez l'hébergeur), le site redémarre avec la version déjà construite
  construire || { images_presentes && echo "Construction impossible (Internet coupé ?) : la version déjà construite est utilisée."; } || erreur "Construction impossible (messages ci-dessus)."
  verifier
  lancer_version || erreur "L'API ne démarre pas (messages ci-dessus)."
  dire "Le site est démarré : $(valeur PUBLIC_URL)"
  local admins
  admins="$(compose exec -T postgres psql -U convoi -d convoi -Atc "SELECT count(*) FROM \"User\" WHERE role = 'SUPER_ADMIN'")"
  [ "$admins" != 0 ] || echo "Créez le premier administrateur : ./production.sh admin creer --email … --prenom … --nom …"
}

etat() {
  dire "Version $CONVOI_VERSION"
  compose ps --format 'table {{.Service}}\t{{.Status}}'
  dire "Contrôle de santé (depuis le serveur)"
  compose exec -T api node -e "fetch('http://127.0.0.1:3001/api/health').then(async (r) => console.log(r.status, await r.text()), (e) => console.log('pas de réponse', e.message))" || true
  dire "Dernières sauvegardes"
  compose exec -T sauvegarde /outils/etat.sh || true
  dire "Disque"
  df -h --output=size,used,avail,pcent . | sed 's/^/  /'
}

restaurer() {
  if [ "${CONVOI_OUI:-}" != 1 ]; then
    local choix=--derniere argument; for argument in "$@"; do case "$argument" in --*) ;; *) choix= ;; esac; done
    dire "Sauvegarde qui sera remise en place"
    compose up -d postgres
    compose --profile outils run --rm -T restauration /outils/liste.sh ${choix:+"$choix"} "$@" || erreur "Cette sauvegarde n'a pas pu être lue : ./production.sh sauvegardes"
  fi
  confirmer "Les données actuelles seront remplacées par celles de cette sauvegarde : tout ce qui a été saisi depuis sera retiré du site."
  dire "Arrêt de l'API"
  compose up -d postgres
  compose stop api
  local resultat=0
  compose --profile outils run --rm -T restauration /outils/restaurer.sh remise "$@" || resultat=$?
  dire "Redémarrage de l'API"
  compose up -d
  attendre || erreur "L'API ne redémarre pas (messages ci-dessus)."
  [ "$resultat" = 0 ] || erreur "La restauration a échoué : les données d'avant sont toujours en place."
  rm -f "$ETAT/a_restaurer"
  echo "Restauration terminée. Chacun doit se reconnecter si son mot de passe a changé depuis cette sauvegarde."
}

# Prépare une version déjà récupérée par Git : le site continue de tourner pendant ce temps
preparer_version() {
  git checkout --quiet --detach "$1" || return 1
  CONVOI_VERSION="$(version_du_code)"; export CONVOI_VERSION
  # Au retour arrière, l'image de l'ancienne version est encore là : pas besoin d'Internet ni d'attendre
  { images_presentes || construire; } && (verifier)
}

lancer_version() { compose up -d --remove-orphans && attendre && noter version "$CONVOI_VERSION" && rm -f "$ETAT/a_restaurer" "$ETAT/maj_en_cours"; }

# Une modification de la base qui échoue est annulée en entier par PostgreSQL, mais Prisma en garde la trace et refuse ensuite tout
# démarrage (erreur P3009), même celui de l'ancienne version. On note qu'elle est annulée : aucune donnée n'est touchée.
debloquer_base() {
  local base=(compose exec -T postgres psql -U postgres -d convoi -Atc) noms nom
  noms="$("${base[@]}" 'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL' 2> /dev/null)" || return 0
  [ -n "$noms" ] || return 0
  compose stop api
  # Une modification trop longue continuerait seule dans la base : elle est arrêtée, donc annulée, elle aussi
  "${base[@]}" "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'convoi' AND pid <> pg_backend_pid() AND application_name <> 'pg_dump'" > /dev/null
  for nom in $noms; do
    echo "Modification de la base annulée : $nom"
    compose run --rm --no-deps -T api node_modules/.bin/prisma migrate resolve --rolled-back "$nom" > /dev/null || return 1
  done
}

# Numéro et date de la dernière sauvegarde « avant-mise-a-jour » (la date se montre toujours avant de remplacer des données)
sauvegarde_avant_mise_a_jour() {
  compose exec -T sauvegarde sh -c 'restic -r /sauvegardes/depot snapshots --host convoi --tag avant-mise-a-jour --latest 1 --json' |
    sed -n 's/.*"time":"\([0-9]*\)-\([0-9]*\)-\([0-9]*\)T\([0-9]*:[0-9]*\).*"short_id":"\([0-9a-f]*\)".*/\5 \3\/\2\/\1 à \4/p'
}

# L'ancienne version ne démarre plus à cause d'une mise à jour : propose la sauvegarde faite juste avant (la version d'avant est déjà choisie)
dernier_recours() {
  local numero date; read -r numero date <<< "$(sauvegarde_avant_mise_a_jour || true)"
  [ -n "$numero" ] || erreur "L'ancienne version ne redémarre pas non plus : voir docs/DEPLOIEMENT.md, « En cas de panne »."
  dire "L'ancienne version ne redémarre pas non plus : la base a été abîmée par la mise à jour"
  noter a_restaurer "$numero" # retenu : une nouvelle tentative de mise à jour sauvegarderait la base abîmée
  echo "La sauvegarde du $date, faite juste avant la mise à jour, remet le site en marche. Pour le faire plus tard : ./production.sh restaurer $numero"
  confirmer "Remettre la sauvegarde du $date maintenant ? Tout ce qui a été saisi depuis cette date sera perdu."
  CONVOI_OUI=1 restaurer "$numero"
  noter version "$CONVOI_VERSION"
}

# Remet la version indiquée. Second argument « sain » : le site marchait avant l'installation, une base illisible vient donc de la mise à jour
reprendre() {
  dire "La version $CONVOI_VERSION ne démarre pas : retour à $1"
  debloquer_base || true
  git checkout --quiet --detach "$1"
  export CONVOI_VERSION="$1"
  if lancer_version; then return 0; fi
  [ "${2:-}" = sain ] || erreur "La version $1 ne redémarre pas non plus : voir docs/DEPLOIEMENT.md, « En cas de panne »."
  dernier_recours
}

annuler_preparation() { git checkout --quiet --detach "$1"; rm -f "$ETAT/maj_en_cours"; }

mettre_a_jour() {
  [ -z "$(git status --porcelain --untracked-files=no)" ] || erreur "Des fichiers du projet ont été modifiés sur ce serveur (git status) : la mise à jour les écraserait."
  local libre; libre="$(df --output=avail -k . | tail -1)"
  [ "$libre" -gt 5000000 ] || erreur "Moins de 5 Go libres sur le disque : faites de la place avant de mettre à jour."
  git fetch --quiet --tags origin
  local branche cible avant="$CONVOI_VERSION"
  branche="$(sed -n 's/^CONVOI_BRANCHE=//p' "$REGLAGES")"
  cible="$(git rev-parse --verify --quiet "${1:-origin/${branche:-main}}^{commit}")" || erreur "Version introuvable : ${1:-origin/${branche:-main}}. La branche « valide » n'existe qu'après des contrôles réussis sur GitHub (onglet Actions)."
  if [ -z "${1:-}" ] && [ "$(git rev-parse --short=10 "$cible")" != "$avant" ] && git merge-base --is-ancestor "$cible" "$avant" 2> /dev/null; then
    erreur "La version en place ($avant) est plus récente que la dernière version validée : rien à installer. Pour revenir en arrière : ./production.sh retour-arriere."
  fi
  local pareil=; [ "$(git rev-parse --short=10 "$cible")" != "$avant" ] || pareil=1
  local sain=sain
  if ! repond; then
    sain=
    [ -z "$pareil" ] || erreur "La version $avant est déjà la dernière, mais le site ne répond pas. $(conseil)"
    [ -z "$(lire a_restaurer)" ] || erreur "Le site ne répond pas. $(conseil)"
    # La sauvegarde faite avant l'installation doit être celle d'un site qui marche
    echo "Le site ne répond pas : remettez-le en marche avant de le mettre à jour. $(conseil)"
    confirmer "Installer quand même la nouvelle version ?"
  elif [ -n "$pareil" ]; then
    echo "Déjà à jour ($avant)."
    return 0
  fi
  # La construction d'abord, la sauvegarde ensuite : elle contient ainsi tout ce qui a été saisi jusqu'au dernier moment
  noter maj_en_cours "$avant" # si la connexion au serveur est coupée, la commande suivante remet le code en accord avec le site
  preparer_version "$cible" || { annuler_preparation "$avant"; erreur "La nouvelle version n'a pas pu être préparée (messages ci-dessus). Rien n'a changé : la version $avant tourne toujours."; }
  dire "Sauvegarde avant la mise à jour"
  compose exec -T sauvegarde /outils/sauvegarder.sh avant-mise-a-jour || { annuler_preparation "$avant"; erreur "La sauvegarde a échoué : la mise à jour n'est pas faite, la version $avant tourne toujours."; }
  local plus_ancienne; plus_ancienne="$(lire precedente)"
  noter precedente "$avant" # avant l'installation : le retour arrière reste possible si la connexion au serveur est coupée
  dire "Installation de la version $CONVOI_VERSION"
  if ! lancer_version; then
    reprendre "$avant" "$sain"
    noter precedente "$plus_ancienne"
    erreur "La mise à jour a échoué ; la version $avant est de nouveau en place et le site répond. Transmettez les messages ci-dessus à la personne qui suit le logiciel."
  fi
  menage
  dire "Mise à jour terminée : $avant remplacée par $CONVOI_VERSION"
}

# Que faire quand le site ne répond pas. Une sauvegarde n'est conseillée que si une mise à jour ratée a abîmé la base : la remettre efface
# tout ce qui a été saisi depuis. La version n'est notée qu'une fois le site debout : si elle diffère, la mise à jour a été coupée.
conseil() {
  local precedente numero; precedente="$(lire precedente)"; numero="$(lire a_restaurer)"
  if [ -n "$numero" ]; then
    echo "La dernière mise à jour a abîmé la base : remettez la sauvegarde faite juste avant, ./production.sh restaurer $numero"
  elif [ -n "$precedente" ] && [ "$precedente" != "$CONVOI_VERSION" ] && [ "$(lire version)" != "$CONVOI_VERSION" ]; then
    echo "La mise à jour a été interrompue : revenez à la version d'avant, ./production.sh retour-arriere"
  else
    echo "Commencez par ./production.sh demarrer (aucune donnée n'est effacée). S'il ne répond toujours pas : docs/DEPLOIEMENT.md, « En cas de panne »."
  fi
}

# Combien de modifications de la base la version indiquée ne connaît-elle pas ?
modifications_de_la_base() {
  local connues; connues="$(git ls-tree --name-only "$1" server/prisma/migrations/ | sed 's|.*/||')"
  compose exec -T postgres psql -U convoi -d convoi -Atc 'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL' 2>/dev/null | grep -vxFc -- "$connues" || true
}

retour_arriere() {
  local precedente actuelle="$CONVOI_VERSION"; precedente="$(lire precedente)"
  if [ -z "$precedente" ] || [ "$precedente" = "$actuelle" ]; then
    repond || erreur "Aucune version précédente connue sur ce serveur, et le site ne répond pas. $(conseil)"
    erreur "Aucune version précédente connue sur ce serveur. Si la dernière mise à jour a échoué, la version d'avant ($actuelle) est déjà en place."
  fi
  [ -z "$(git status --porcelain --untracked-files=no)" ] || erreur "Des fichiers du projet ont été modifiés sur ce serveur (git status)."
  local numero='' date='' coupee=''
  [ "$(lire version)" = "$actuelle" ] || coupee=1 # la version n'est notée qu'une fois le site debout
  if [ "${1:-}" = --avec-base ]; then
    read -r numero date <<< "$(sauvegarde_avant_mise_a_jour || true)"
    [ -n "$numero" ] || erreur "La sauvegarde d'avant la mise à jour n'existe plus (gardée quelques jours) : utilisez « ./production.sh sauvegardes »."
    confirmer "Retour à la version $precedente ET aux données du $date, avant la mise à jour : tout ce qui a été saisi depuis sera perdu."
  else
    local ajouts; ajouts="$(modifications_de_la_base "$precedente")"
    [ "$ajouts" = 0 ] || echo "ATTENTION : la base a été modifiée depuis la version $precedente ($ajouts modification(s)). Des écrans de cette version peuvent afficher une erreur sur ce qui a été saisi depuis. Dans ce cas : ./production.sh mettre-a-jour, ou retour-arriere --avec-base."
    confirmer "Retour à la version $precedente (les données ne changent pas)."
  fi
  debloquer_base || true # mise à jour interrompue en plein milieu
  preparer_version "$precedente" || { git checkout --quiet --detach "$actuelle"; erreur "Le retour arrière a échoué : la version $precedente n'a pas pu être préparée."; }
  if [ -n "$numero" ]; then
    CONVOI_OUI=1 restaurer "$numero" # la base d'abord : l'ancienne version peut ne pas démarrer sur celle d'aujourd'hui
    noter version "$CONVOI_VERSION"
  elif ! lancer_version; then
    if [ -n "$coupee" ]; then
      dernier_recours
    else
      reprendre "$actuelle"
      erreur "Le retour arrière a échoué ; la version $actuelle est de nouveau en place."
    fi
  fi
  rm -f "$ETAT/precedente"
  dire "Version $CONVOI_VERSION en place. Une nouvelle mise à jour réinstallera la dernière version."
}

# Garde l'image en place et la précédente ; efface les autres versions de l'application, rien d'autre
menage() {
  local garder; garder=" $(lire version) $(lire precedente) "
  for nom in Convoi-api Convoi-sauvegarde; do
    docker image ls "$nom" --format '{{.Tag}}' | while read -r etiquette; do
      case "$garder" in *" $etiquette "*) ;; *) docker image rm "$nom:$etiquette" > /dev/null 2>&1 || true ;; esac
    done
  done
}

principal() {
  local commande="${1:-aide}"; shift || true
  case "$commande" in
    aide|-h|--help) aide; return ;;
    preparer) preparer; return ;;
  esac
  exiger_reglages
  case "$commande" in demarrer|arreter|restaurer|mettre-a-jour|retour-arriere) exclusif ;; esac
  case "$commande" in
    verifier) verifier ;;
    demarrer) demarrer ;;
    arreter) compose down ;;
    etat) etat ;;
    journaux) compose logs --tail 200 --timestamps "$@" ;;
    admin) compose exec -T api node dist/cli/administrateur.js "$@" ;;
    sauvegarder) compose exec -T sauvegarde /outils/sauvegarder.sh manuelle ;;
    refaire-sauvegardes) compose exec -T sauvegarde /outils/refaire.sh ;;
    sauvegardes) compose exec -T sauvegarde /outils/liste.sh "$@" ;;
    essai-restauration) compose exec -T sauvegarde /outils/restaurer.sh essai "$@" ;;
    restaurer) restaurer "$@" ;;
    mettre-a-jour) mettre_a_jour "$@" ;;
    retour-arriere) retour_arriere "$@" ;;
    *) aide; erreur "Commande inconnue : $commande" ;;
  esac
}

# Tout le fichier est lu avant d'être exécuté : une mise à jour peut le remplacer sans danger
principal "$@"; exit
