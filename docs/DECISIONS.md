# Choix techniques et de sécurité

Pour la personne qui suit le logiciel. Chaque choix : ce qui est en place, pourquoi, et quand le revoir.

## 1. Un seul relais devant l'application : Caddy

**En place.** Caddy reçoit tout ce qui vient d'Internet (ports 80 et 443) et le transmet à l'API, qui n'écoute que sur le serveur lui-même (`127.0.0.1`). La base de données n'a aucun port ouvert et aucun accès à Internet.

**Pourquoi.** Il obtient et renouvelle seul le certificat HTTPS, avec peu de réglages à surveiller. Ajouter un second relais (Nginx, Traefik) ou un répartiteur de charge n'apporterait rien avec un seul serveur, sinon une pièce de plus à mettre à jour.

**À revoir** s'il y a un jour plusieurs serveurs.

## 2. HTTPS partout, en TLS 1.2 et 1.3

**En place.** Le site en `http://` renvoie vers `https://`. Les versions plus anciennes de TLS sont refusées. Le navigateur retient pendant un an qu'il doit passer par HTTPS (HSTS). L'application Android de production refuse une adresse en `http://`.

**Pas fait, volontairement.** HSTS ne couvre pas les autres sous-domaines (`includeSubDomains`) : le site vitrine de l'entreprise pourrait en dépendre.

## 3. Pas de mTLS (certificat sur chaque appareil)

Le mTLS demande à chaque téléphone et à chaque poste de présenter son propre certificat avant toute connexion.

**Pourquoi non :**

- **Le SOS passe avant.** Un certificat expiré, effacé ou mal installé bloquerait toute l'application, SOS compris, sur le bord de la route.
- **Il faudrait gérer un certificat par appareil**, téléphones personnels compris : installation, renouvellement, révocation. Sans outil de gestion de flotte (MDM), personne ne pourrait le faire correctement.
- **Entre l'API et la base, il ne protégerait rien de plus.** Les deux tournent sur le même serveur, dans un réseau interne fermé. Qui peut écouter ce réseau contrôle déjà le serveur.

**Ce qui protège à la place :** un appareil se révoque un par un, le jeton de renouvellement ne sert qu'une fois (un jeton volé se détecte et ferme la session), les essais de mot de passe sont limités, et les droits sont vérifiés par l'API à chaque demande.

**À revoir** si l'entreprise fournit tous les téléphones et les gère avec un MDM, ou si la base passe sur un autre serveur. Dans ce second cas, exiger une connexion chiffrée et vérifiée vers la base (`sslmode=verify-full`).

## 4. Connexion par mot de passe, sans double authentification

**En place.** 8 caractères et 3 familles au minimum, blocage après 10 échecs, code d'activation à usage unique pour le premier mot de passe.

**Limite connue.** Un mot de passe deviné ou volé suffit pour entrer. La double authentification est prévue plus tard. D'ici là : un compte par personne, et un mot de passe long et unique pour les administrateurs.

## 5. Fichiers sur le disque du serveur

**En place.** Photos, scans et PDF sont dans un volume du serveur, inclus dans chaque sauvegarde, et lus seulement à travers l'API, qui vérifie les droits.

**À revoir** au-delà d'environ 40 Go : l'interface `StorageService` permet de passer à un stockage S3 sans toucher au reste.

## 6. Conteneurs sans droits d'administrateur

**En place.** L'API, les sauvegardes et la base tournent chacune sous un compte ordinaire, sans aucun privilège Linux au-delà du strict nécessaire (`cap_drop: [ALL]`), et sans pouvoir en gagner (`no-new-privileges`). Dans PostgreSQL, l'API a son propre compte, propriétaire de sa seule base ; le compte d'administrateur ne sert qu'aux sauvegardes. L'API, Caddy et les sauvegardes ne peuvent écrire que dans leurs volumes (`read_only`).

**Pourquoi.** Une faille dans l'un d'eux ne donne pas la main sur le serveur ni sur les autres.

## 7. Contrôles du code

| Outil | Ce qu'il cherche |
| --- | --- |
| ESLint, `tsc`, `flutter analyze` | Erreurs de code |
| Tests (`node --test`, `flutter test`) | Régressions |
| SonarQube Community, en local | Défauts, doublons, complexité |
| Semgrep | Failles dans notre code |
| Trivy, OSV, `npm audit` | Failles connues dans les bibliothèques et les images |
| Gitleaks | Secrets oubliés, dans tout l'historique |
| ShellCheck, hadolint, actionlint | Scripts, Dockerfile, automatisation |
| OWASP ZAP | Site en marche, vu de l'extérieur |

`./controles.sh` les lance sur un poste ; GitHub relance les mêmes à chaque envoi, sauf SonarQube et ZAP. **SonarQube reste local** : sa version en ligne enverrait le code à un tiers.

**Ce que le serveur installe.** La branche `valide` n'avance que lorsque tous ces contrôles ont réussi sur `main` ; elle ne se pousse jamais à la main. Si l'abonnement GitHub le permet, protégez `main` et `valide` (*Settings › Rules*) pour que ce soit impossible autrement.

Dans `server/package.json`, `overrides` remplace quatre bibliothèques indirectes par leur version corrigée (`effect`, `deepmerge-ts`, `glob`, `minimatch`). À retirer quand Prisma et NestJS les auront mises à jour.

## 8. Back-office en un seul fichier JavaScript

**En place.** Environ 660 Ko à télécharger à la première visite, puis gardés par le navigateur jusqu'à la version suivante (le nom du fichier change avec son contenu).

**Pourquoi.** Découpé page par page, le site demanderait des morceaux disparus aux bureaux restés ouverts pendant une mise à jour : une page qui ne s'ouvre plus, peut-être pendant un SOS. Un outil ouvert toute la journée gagne peu à être découpé.

## 9. Colonnes gardées mais inutilisées

`Device.refreshTokenHash` (remplacée par la table `Session`), `Appointment.acknowledgedAt` et `Warning.acknowledgedAt` (l'accusé se lit sur le message), `Driver.leaveBalance` (remplacée par le compteur de congés). Les supprimer empêcherait `retour-arriere` de remettre une ancienne version. **À supprimer** par une migration quand aucune version antérieure à celle-ci ne risque plus d'être remise.
