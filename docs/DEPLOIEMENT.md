# Mettre Convoi en ligne

Ce guide part de zéro : la commande du serveur, puis le site, les sauvegardes et l'application sur les téléphones.
Comptez une demi-journée, attente comprise. Chaque commande se copie telle quelle ; ce qui est entre `<…>` est à remplacer.

**Ce que vous aurez à la fin**

- le site du bureau à l'adresse `https://<votre domaine>`, avec un certificat de sécurité renouvelé tout seul ;
- une base de données vide, prête pour vos vraies données (aucune donnée de démonstration) ;
- une sauvegarde chiffrée chaque nuit, copiée hors du serveur ;
- l'application Android à installer sur les téléphones des conducteurs.

**Sommaire** : [1. À réunir](#1-à-réunir-avant-de-commencer) · [2. Le serveur](#2-commander-le-serveur) · [3. Le domaine](#3-faire-mener-le-domaine-au-serveur) ·
[4. Protéger le serveur](#4-se-connecter-et-protéger-le-serveur) · [5. Docker](#5-installer-docker) · [6. Le code](#6-récupérer-le-logiciel) · [7. Les réglages](#7-remplir-les-réglages) ·
[8. Démarrer](#8-démarrer-et-créer-le-premier-administrateur) · [9. Les sauvegardes](#9-les-sauvegardes) · [10. L'application Android](#10-lapplication-android) ·
[11. Premiers réglages](#11-premiers-réglages-dans-le-site) · [12. Mettre à jour](#12-mettre-à-jour-et-revenir-en-arrière) · [13. En cas de panne](#13-en-cas-de-panne) · [14. À vérifier avant l'ouverture](#14-à-vérifier-avant-louverture)

---

## 1. À réunir avant de commencer

| Quoi | À quoi ça sert | Où |
|---|---|---|
| Un serveur (VPS) de 4 vCores, 8 Go de mémoire, 75 Go de disque | Faire tourner le site | OVHcloud, Scaleway, Hetzner... |
| Un nom de domaine | L'adresse du site | Chez votre fournisseur actuel (`convoi.example`) |
| Une boîte e-mail et ses réglages **SMTP** | Envoyer factures et relances | Chez votre fournisseur d'e-mails |
| Un espace de stockage **compatible S3** | Garder les sauvegardes hors du serveur | Chez un autre fournisseur que le serveur, si possible |
| Un gestionnaire de mots de passe | Garder une copie des secrets | Bitwarden, KeePassXC... |
| Les informations légales de la société | Mentions des factures | SIRET, capital, n° de TVA, IBAN, BIC |

---

## 2. Commander le serveur

1. Chez votre hébergeur, choisissez un VPS de **4 vCores, 8 Go de mémoire, 75 Go de disque**, situé **en France** ou dans l'Union européenne (vos données y resteront).
2. Système : **Ubuntu 24.04 LTS** (ou 26.04 LTS), sans logiciel en plus.
3. À la livraison, un e-mail donne l'**adresse IP** du serveur (exemple : `203.0.113.10`) et le nom d'utilisateur (`ubuntu` chez OVHcloud).

---

## 3. Faire mener le domaine au serveur

Dans l'espace client de votre nom de domaine, rubrique « Zone DNS », ajoutez une ligne :

| Type | Sous-domaine | Cible |
|---|---|---|
| `A` | `app` | l'adresse IP du serveur |

Le site sera alors à l'adresse `app.convoi.example`. Votre site vitrine actuel n'est pas touché.

Si le serveur a aussi une adresse IPv6, ajoutez une ligne `AAAA` avec cette adresse. Sinon, n'ajoutez rien.

Attendez que le changement soit pris en compte (de quelques minutes à quelques heures). Pour vérifier, sur votre ordinateur :

```
ping app.convoi.example
```

L'adresse affichée doit être celle du serveur. **Ne passez pas à l'étape 8 avant** : sans cela, le certificat HTTPS ne peut pas être créé.

---

## 4. Se connecter et protéger le serveur

Depuis votre ordinateur, ouvrez un terminal (sous Windows : « PowerShell »).

**Créer une clé de connexion** (une seule fois ; elle remplace le mot de passe). Acceptez l'emplacement proposé et choisissez une phrase de passe :

```
ssh-keygen -t ed25519
```

**Se connecter une première fois** avec le mot de passe reçu (`ssh ubuntu@<adresse IP>`) : certains hébergeurs demandent aussitôt d'en choisir un autre. Puis `exit`.

**Copier la clé sur le serveur**, puis se reconnecter :

```
ssh-copy-id ubuntu@<adresse IP>
ssh ubuntu@<adresse IP>
```

Sous Windows, `ssh-copy-id` n'existe pas ; utilisez :

```
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh ubuntu@<adresse IP> "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
```

Les commandes suivantes se tapent **sur le serveur**.

**Mises à jour**, y compris celles de sécurité qui s'installeront ensuite toutes seules :

```
sudo apt update && sudo apt upgrade -y
sudo apt install -y unattended-upgrades git
sudo dpkg-reconfigure -plow unattended-upgrades
```

La dernière commande ouvre un écran bleu avec une question : choisissez « Oui » (*Yes*) avec les flèches, puis Entrée.

**Pare-feu** : seuls la connexion au serveur (SSH) et le site (80 et 443) restent ouverts.

```
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

**Interdire la connexion par mot de passe.** Gardez votre fenêtre ouverte, et vérifiez d'abord dans une **deuxième** fenêtre que `ssh ubuntu@<adresse IP>` ne demande plus le mot de passe du serveur. Ensuite seulement :

```
echo "PasswordAuthentication no" | sudo tee /etc/ssh/sshd_config.d/00-cle-seulement.conf
sudo systemctl restart ssh
```

Redémarrez une fois : `sudo reboot`, puis reconnectez-vous une minute plus tard.

---

## 5. Installer Docker

Docker fait tourner le site dans des boîtes séparées. Ces lignes viennent de la [documentation officielle](https://docs.docker.com/engine/install/ubuntu/) :

```
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
```

Déconnectez-vous (`exit`) et reconnectez-vous, puis vérifiez : `docker run --rm hello-world` doit afficher « Hello from Docker! ».

---

## 6. Récupérer le logiciel

Le dépôt est privé : le serveur a besoin de sa propre clé, qui donne le droit de **lire** seulement.

```
ssh-keygen -t ed25519 -f ~/.ssh/convoi -N ""
cat ~/.ssh/convoi.pub
```

Copiez la ligne affichée. Sur GitHub, ouvrez le dépôt : *Settings › Deploy keys › Add deploy key*, collez-la, **sans** cocher « Allow write access ». Puis, sur le serveur :

```
printf 'Host github.com\n  IdentityFile ~/.ssh/convoi\n' >> ~/.ssh/config
git clone --branch valide git@github.com:<compte>/<dépôt>.git ~/Convoi
cd ~/Convoi
```

À la première connexion, une question s'affiche : « *The authenticity of host 'github.com' can't be established* », suivie d'une **empreinte** (*fingerprint*). Elle permet de vérifier que c'est bien GitHub qui répond. Comparez-la à celle-ci :

```
SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU
```

Si elle est identique, tapez `yes` puis Entrée ; la question ne revient plus. Si elle est différente, tapez `no` et arrêtez-vous là : les empreintes officielles sont publiées sur la page « GitHub's SSH key fingerprints » de la documentation de GitHub.

Toutes les commandes suivantes se tapent dans ce dossier. `./production.sh` sans rien derrière affiche la liste de ce qu'il sait faire.

---

## 7. Remplir les réglages

```
./production.sh preparer
nano .env.production
```

La première commande crée le fichier `.env.production` et y tire au hasard les cinq secrets. Dans le fichier, complétez les lignes **À REMPLIR** :

- `DOMAINE` : `app.convoi.example` (sans `https://`) ;
- `ACME_EMAIL` : une adresse que vous lisez ;
- `SMTP_…` et `MAIL_FROM` : les réglages d'envoi donnés par votre fournisseur d'e-mails (l'adresse d'exemple de `MAIL_FROM` est refusée) ;
- `BACKUP_REMOTE`, `BACKUP_ACCESS_KEY`, `BACKUP_SECRET_KEY`, `BACKUP_REGION` : voir l'[étape 9](#9-les-sauvegardes).

Un mot de passe qui contient `$`, `#` ou un espace s'écrit entre apostrophes : `SMTP_PASSWORD='mon$ecret'`.
Dans `nano`, on enregistre avec Ctrl+O puis Entrée, et on quitte avec Ctrl+X.

> **Copiez tout le contenu de `.env.production` dans votre gestionnaire de mots de passe.** Si le serveur est perdu et que `BACKUP_PASSWORD` est perdu avec lui, les sauvegardes sont illisibles, pour tout le monde et pour toujours.

Contrôlez :

```
./production.sh verifier
```

La réponse doit être « Réglages corrects ». Sinon, la liste de ce qui manque s'affiche. La première fois, la commande prépare aussi le logiciel : comptez 5 à 10 minutes.

---

## 8. Démarrer et créer le premier administrateur

```
./production.sh demarrer
```

Ouvrez `https://<votre domaine>` : la page de connexion s'affiche, avec le cadenas. Créez ensuite votre compte :

```
./production.sh admin creer --email <votre e-mail> --prenom "<Prénom>" --nom "<Nom>"
```

Gardez les guillemets : sans eux, un nom en plusieurs mots serait coupé au premier.

Un **code d'activation** s'affiche. Sur le site, cliquez sur **« Première connexion : j'ai un code d'activation »**, saisissez le code et choisissez votre mot de passe. Le code ne sert qu'une fois, pendant 7 jours.

Cette commande ne fonctionne qu'une fois. Les autres comptes se créent dans le site : *Paramètres › Utilisateurs et rôles* pour le bureau, *Conducteurs* pour les conducteurs. Chacun reçoit son code et choisit son mot de passe.

Vous avez perdu votre mot de passe d'administrateur ? `./production.sh admin reinitialiser --email <votre e-mail>`.

---

## 9. Les sauvegardes

Chaque nuit à 2 h 30, la base et tous les fichiers (photos, lettres de voiture, factures) sont chiffrés puis copiés :

- **sur le serveur**, gardés 7 jours : pour réparer vite une erreur ;
- **hors du serveur**, gardés 30 jours : pour repartir si le serveur est perdu.

### Créer l'espace hors du serveur

Chez un fournisseur de stockage « compatible S3 » (OVHcloud Object Storage, Scaleway, Backblaze...) :

1. créez un espace (« bucket » ou « conteneur ») **privé**, par exemple `convoi-sauvegardes`, si possible dans une autre ville que le serveur ;
2. créez un utilisateur ou une clé qui n'a accès qu'à cet espace, et notez la clé d'accès et la clé secrète ;
3. si c'est proposé, activez le « versionnement » de l'espace : un pirate qui prendrait le serveur ne pourrait pas effacer les anciennes copies pour de bon.

Dans `.env.production` (exemple pour OVHcloud, à Gravelines) :

```
BACKUP_REMOTE=s3:https://s3.gra.io.cloud.ovh.net/convoi-sauvegardes
BACKUP_ACCESS_KEY=<clé d'accès>
BACKUP_SECRET_KEY=<clé secrète>
BACKUP_REGION=gra
```

Appliquez avec `./production.sh demarrer`, puis lancez une première sauvegarde :

```
./production.sh sauvegarder
./production.sh sauvegardes --distant
```

### Vérifier qu'une sauvegarde est bonne

À faire le premier jour, puis **une fois par mois**. Rien n'est modifié : la sauvegarde est relue dans une base à part, chaque fichier est contrôlé, puis tout est effacé.

```
./production.sh essai-restauration --distant
```

La dernière ligne doit être « Essai réussi : cette sauvegarde est utilisable ».

Si une sauvegarde manque, l'administrateur le voit sur son tableau de bord, dans « À traiter ». `./production.sh etat` donne aussi la date des dernières copies.

### Des copies sont signalées « abîmées »

Chaque dimanche, une partie des copies du serveur est relue. Si le disque les a abîmées, l'administrateur est prévenu, et aucune mise à jour ne s'installe tant qu'elles ne sont pas remplacées :

```
./production.sh refaire-sauvegardes
```

Une sauvegarde neuve est faite tout de suite, à la place des copies abîmées : les sauvegardes des jours passés ne restent alors que hors du serveur. Vos données et les copies hors du serveur ne sont pas touchées. Si le message revient, le disque du serveur est en cause : prévenez l'hébergeur.

### Remettre une sauvegarde en place

```
./production.sh sauvegardes                 # liste, avec un numéro par sauvegarde
./production.sh restaurer <numéro>          # sans numéro : la plus récente
```

Le site s'arrête pendant l'opération. Les données d'avant ne sont pas effacées : elles restent 30 jours dans une base à part, dont le nom s'affiche à la fin (`convoi_avant_restauration_` suivi de la date et de l'heure), même après plusieurs restaurations de suite.

**Attention aux factures.** Une facture émise après la sauvegarde disparaît, et son numéro serait donné à la suivante. Avant d'en émettre une nouvelle, comparez avec les factures déjà envoyées par e-mail et prévenez votre expert-comptable.

**Attention aux données effacées depuis.** Un conducteur anonymisé, une note RH supprimée ou des positions purgées après la date de la sauvegarde reviennent avec elle. Les durées de conservation s'appliquent de nouveau toutes seules au redémarrage ; en revanche, **refaites à la main les anonymisations** (*Conducteurs*, menu « … », « Anonymiser… »). Tenez-en une petite liste (date et numéro interne, sans le nom), et gardez-la hors du logiciel.

### Le serveur est perdu : repartir ailleurs

1. Refaites les étapes 2 à 6 sur un nouveau serveur.
2. Créez `.env.production` avec la copie gardée dans votre gestionnaire de mots de passe, puis `chmod 600 .env.production`.
3. `./production.sh demarrer`, **sans** créer de compte.
4. `./production.sh restaurer --distant` : la sauvegarde la plus récente est remise en place, avec les comptes et les fichiers.

---

## 10. L'application Android

> **iPhone et iPad : aucune application n'est livrée.** Le code est prévu pour, mais il n'a jamais été compilé ni essayé sur iPhone. Il faudrait un Mac, un compte développeur Apple (payant) et une période d'essai. Les conducteurs qui ont un iPhone utilisent la tablette Android de la cabine.

L'application se fabrique sur un ordinateur de développement (Flutter et le SDK Android installés), **pas sur le serveur**.

### Créer la clé de signature (une seule fois, vous-même)

Android n'accepte une mise à jour que si elle est signée avec la **même clé** que l'application installée. Si elle est perdue, il faudra désinstaller puis réinstaller l'application sur chaque téléphone.

```
mkdir -p ~/cles-convoi && chmod 700 ~/cles-convoi
keytool -genkeypair -v -keystore ~/cles-convoi/convoi-conducteur.jks -alias convoi -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Convoi, O=Convoi, L=Villefranche-sur-Saône, C=FR"
```

Choisissez un mot de passe long quand il est demandé. Créez ensuite le fichier `mobile/android/key.properties` (Git l'ignore, il ne part jamais dans le dépôt) :

```
storeFile=/home/<vous>/cles-convoi/convoi-conducteur.jks
storePassword=<le mot de passe>
keyAlias=convoi
keyPassword=<le même mot de passe>
```

**Sauvegardez la clé** à deux endroits hors de cet ordinateur : le fichier `convoi-conducteur.jks` dans le gestionnaire de mots de passe (pièce jointe) et sur une clé USB rangée au bureau, le mot de passe dans le gestionnaire. Vérifiez que la copie s'ouvre :

```
keytool -list -keystore <chemin de la copie>/convoi-conducteur.jks
```

### Fabriquer l'application

```
cd mobile
./construire-apk.sh app.convoi.example
```

Le script refuse de continuer sans clé, et contrôle le fichier obtenu : bonne signature, connexions chiffrées seulement. L'application se trouve dans `mobile/build/convoi-conducteur-<version>.apk`.

Avant chaque nouvelle version, augmentez la ligne `version:` de `mobile/pubspec.yaml` : `1.0.0+10` devient `1.0.1+11`. Le nombre après le `+` doit toujours grandir.

### Installer sur un téléphone

1. Désinstallez l'application de démonstration si elle est présente (elle est signée avec une autre clé).
2. Envoyez le fichier APK au téléphone (câble USB, ou lien vers un espace privé) et ouvrez-le.
3. Android demande d'autoriser l'installation « depuis cette source » : acceptez pour cette fois, puis retirez l'autorisation après l'installation.
4. Ouvrez l'application : « Première connexion ? Activer mon compte », puis le code remis par le bureau.
5. Accordez la position (« Toujours autoriser »), la caméra et les notifications.

> **À prévoir pour 2027.** Google étend au monde entier la [vérification des développeurs Android](https://support.google.com/android-developer-console/answer/16561738) : une application distribuée hors du Play Store devra venir d'un développeur identifié. La date exacte n'est donnée qu'à l'année près (« 2027 et après »). Créez dès maintenant un compte sur l'Android Developer Console au nom de la société et enregistrez-y l'application (`app.convoi.convoi_conducteur`) avec votre clé, sans quoi les nouvelles installations pourraient être bloquées ou demander des étapes en plus.

---

## 11. Premiers réglages dans le site

Connecté en administrateur, dans cet ordre :

1. *Paramètres › Société* : SIRET, capital, n° de TVA, IBAN, BIC, pénalités de retard, escompte. **Aucune facture ne peut être émise avant** : une facture émise garde son PDF pour toujours.
2. *Paramètres › Utilisateurs et rôles* : un compte par personne du bureau, jamais un compte partagé.
3. *Paramètres › Prix de revient* : les taux publics 2026 sont déjà là, marqués « à vérifier ». Validez-les avec votre expert-comptable et ajoutez vos frais de structure.
4. *Paramètres* : seuils d'alerte des documents, relances, règles des congés.
5. Camions et remorques avec leur kilométrage, puis les conducteurs (date d'entrée et solde de congés de départ), puis les clients.
6. Facultatif : *Comptabilité › Pennylane*, une fois `PENNYLANE_API_TOKEN` rempli. Le jeton se crée dans Pennylane : [*Gestion › Paramètres › Connectivité › Développeurs*](https://pennylane.readme.io/docs/generating-my-api-token.md), avec un accès administrateur, en lecture et écriture ; il ne s'affiche qu'une fois. Notez sa date d'expiration. **Commencez par un dossier d'essai**, avec votre expert-comptable.

**Kilomètres automatiques.** Sans `ORS_API_KEY`, le calcul des distances passe par un serveur public de démonstration, prévu pour les voitures et sans garantie. Pour les poids lourds, créez une clé gratuite sur [openrouteservice.org](https://openrouteservice.org/).

---

## 12. Mettre à jour et revenir en arrière

```
./production.sh mettre-a-jour
```

Le script prépare la nouvelle version (le site continue de tourner), fait une sauvegarde, installe, puis attend que le site réponde. Le site est coupé moins d'une minute, sauf si la base doit être réorganisée : le script l'annonce (« La base est en cours de modification ») et attend jusqu'à 30 minutes. Ne coupez rien pendant ce temps.

**Si la mise à jour échoue, la version d'avant est remise toute seule**, avec vos données d'aujourd'hui. Le message final est « La mise à jour a échoué ; la version … est de nouveau en place et le site répond ». Vous pouvez continuer à travailler : transmettez les messages à la personne qui suit le logiciel.

**Si même la version d'avant ne redémarre pas** (très rare), le script vous propose de remettre la sauvegarde qu'il vient de faire. Tapez `OUI` : seul ce qui a été saisi pendant la mise à jour est perdu. Si vous préférez attendre, notez la commande affichée (`./production.sh restaurer` suivi d'un numéro).

Si un problème apparaît après coup :

```
./production.sh retour-arriere                # le logiciel d'avant, avec les données d'aujourd'hui
./production.sh retour-arriere --avec-base    # le logiciel ET les données d'avant : ce qui a été saisi depuis est perdu
```

Si la mise à jour avait modifié la base, le script vous prévient : quelques écrans de l'ancien logiciel peuvent alors afficher une erreur sur ce qui a été saisi depuis. Dans ce cas, réinstallez la dernière version (`mettre-a-jour`) ou revenez aussi aux données d'avant.

**Connexion au serveur coupée pendant une mise à jour ?** Reconnectez-vous et lancez `./production.sh demarrer` : une mise à jour coupée avant l'installation est annulée toute seule, et le site n'a pas bougé.

**Coupée pendant une restauration ?** Attendez cinq minutes (elle se termine toute seule sur le serveur), puis `./production.sh demarrer` : le site repart sur les données restaurées si elle a abouti, sinon sur celles d'avant. Une base à moitié remise est impossible.

**Une fois par mois**, installez les correctifs de sécurité, même sans nouvelle version du logiciel :

```
./production.sh sauvegarder
./production.sh demarrer                      # base de données, serveur web et images : derniers correctifs (coupure d'une minute environ)
sudo apt update && sudo apt upgrade -y
sudo reboot                                   # le site redémarre tout seul
```

Si le site ne revient pas après ces correctifs (très rare), `./production.sh journaux` dit quel service est en cause ; transmettez ces messages. La sauvegarde faite juste avant garde vos données.

---

## 13. En cas de panne

Commencez toujours par `./production.sh etat`, puis `./production.sh journaux api`.

| Ce que vous voyez | Cause probable | Quoi faire |
|---|---|---|
| Le site ne s'ouvre pas du tout | Domaine ou pare-feu | Étape 3 (`ping`), puis `sudo ufw status` : 80 et 443 doivent être ouverts |
| « Connexion non sécurisée » | Certificat pas encore créé | `./production.sh journaux caddy` ; vérifiez que le domaine mène au serveur, puis `./production.sh arreter` et `./production.sh demarrer` : le certificat est redemandé tout de suite |
| « Configuration de production refusée » | Une ligne de `.env.production` | Le message dit laquelle ; corrigez, puis `./production.sh demarrer` |
| Page 502 après une mise à jour, ou « P3009 » dans les journaux | Mise à jour interrompue (connexion au serveur coupée, par exemple) | `./production.sh retour-arriere` : la version d'avant est remise, sans perte de données. Si la mise à jour a abîmé la base, le script donne la date et le numéro de la sauvegarde faite juste avant, et la commande `./production.sh restaurer` à taper. **Tout ce qui a été saisi après cette date est alors retiré du site** |
| « Service indisponible » (page 502 ou 503) | L'API ou la base est arrêtée | `./production.sh etat`, puis `./production.sh demarrer` : aucune donnée n'est effacée. Si « postgres » reste arrêté, regardez la place sur le disque. Ne remettez pas une sauvegarde pour cela |
| Les e-mails ne partent pas | Réglages SMTP | `./production.sh journaux api` : cherchez « E-mail non envoyé » |
| « Trop d'essais » à la connexion | Protection contre les pirates | Attendre 15 minutes, puis réessayer. Si le mot de passe est oublié, créez aussi un nouveau code d'activation : il ne raccourcit pas l'attente |
| « Le disque du serveur est presque plein » sur le tableau de bord, ou « disque plein » dans les journaux | Beaucoup de photos, ou d'anciennes images Docker | `./production.sh etat`, puis `docker system df`. Tout de suite : `docker builder prune -af` et `sudo journalctl --vacuum-size=200M` libèrent de la place sans toucher à vos données. Ensuite : agrandir le disque chez l'hébergeur. **N'utilisez jamais `docker volume prune`** : vos données sont dans des volumes |
| « L'espace de BACKUP_REMOTE est incomplet » | Toute première copie coupée au mauvais moment | Aucune copie n'y est encore arrivée : videz l'espace chez l'hébergeur, puis `./production.sh sauvegarder`. Sinon, n'effacez rien et faites-vous aider : d'anciennes sauvegardes y sont peut-être encore |
| « Des copies sont abîmées » sur le tableau de bord | Défaut du disque | `./production.sh refaire-sauvegardes` ([étape 9](#9-les-sauvegardes)) |

**Être prévenu d'une panne.** Inscrivez l'adresse `https://<votre domaine>/health` dans un service de surveillance (UptimeRobot, Better Stack...). Elle répond « ok » quand tout va bien (elle signale aussi un disque plein) ; sinon, vous recevez un e-mail.

**Être prévenu d'une sauvegarde manquée.** Créez un contrôle quotidien sur un service comme healthchecks.io, et collez l'adresse qu'il donne dans `BACKUP_PING_URL` (`.env.production`), puis `./production.sh demarrer`. Elle est appelée après chaque sauvegarde réussie ; si elle ne l'est pas, le service vous écrit. Sans cela, un échec ne se voit que sur le tableau de bord de l'administrateur.

**Un téléphone est perdu ou volé** : sur la fiche du conducteur, onglet « Appareils », révoquez l'appareil. Il est déconnecté tout de suite, et ne pourra plus se reconnecter. Le mot de passe du conducteur, lui, marche toujours sur un autre appareil : si quelqu'un a pu le voir, créez aussi un « Nouveau code d'activation » (menu « … » de la fiche) ; l'ancien mot de passe ne sert alors plus à rien.

**Un secret a fui** (`.env.production` lu par quelqu'un) : remplacez `JWT_ACCESS_SECRET` et `JWT_REFRESH_SECRET` par deux nouveaux résultats de `openssl rand -hex 32`, changez le mot de passe SMTP, la clé de stockage et le jeton Pennylane chez leurs fournisseurs, puis `./production.sh demarrer`. Tout le monde devra se reconnecter.

---

## 14. À vérifier avant l'ouverture

- [ ] Le site s'ouvre en `https://`, avec le cadenas, et `http://` y renvoie.
- [ ] `https://<votre domaine>/docs` n'affiche pas la documentation technique, seulement le site.
- [ ] Un e-mail d'essai (un **devis** envoyé à votre propre adresse, pas une facture : une facture émise prend un numéro officiel) arrive bien, et pas dans les indésirables.
- [ ] `./production.sh essai-restauration --distant` se termine par « Essai réussi ».
- [ ] Une surveillance est en place : l'adresse `/health` du site, et `BACKUP_PING_URL` pour les sauvegardes (étape 13).
- [ ] Une copie de `.env.production` et de la clé Android est rangée hors du serveur.
- [ ] Un conducteur s'est connecté sur un vrai téléphone, a démarré un service, scanné une lettre de voiture et terminé son service.
- [ ] Le bouton SOS a été essayé, et l'alerte est bien arrivée au bureau.
- [ ] L'expert-comptable a validé les mentions des factures, le taux des pénalités, les taux du prix de revient et les règles de congés.
- [ ] Les conducteurs et les représentants du personnel ont été informés du suivi GPS (pendant le service seulement, 60 jours), et le registre des traitements (RGPD) est à jour.

### Combien de place prennent les données ?

Les photos sont allégées avant l'envoi (1 600 pixels au plus, qualité 70), sur le téléphone comme sur le site. Mesuré sur six vraies photos de camions : 4,0 Mo en moyenne à la prise de vue, **0,25 Mo envoyé** (de 0,15 à 0,31 Mo).

Exemple, à adapter : 10 conducteurs, 2 missions par jour et 5 photos par mission donnent 25 Mo par jour, soit environ 6,5 Go par an. Les sauvegardes gardées sur le serveur en prennent autant, et l'essai de restauration a besoin d'une troisième copie le temps du contrôle. Un disque de 75 Go suffit donc pour environ trois ans ; `./production.sh etat` affiche la place restante.
