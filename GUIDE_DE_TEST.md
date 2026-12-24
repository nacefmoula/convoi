# Convoi – Guide de test de A à Z

Ce guide est écrit pour vous, client : il explique **ce que fait le logiciel**, puis vous fait **tester chaque fonction pas à pas**,
comme si vous étiez le dirigeant, un employé de bureau ou un conducteur. Aucune connaissance technique n'est nécessaire.

> Tout se passe avec des **données fictives** (« démonstration »). Rien n'est envoyé à de vrais clients, de vrais e-mails
> ou de vrais conducteurs. Vous pouvez tout essayer sans risque.

---

## 0. Comment utiliser ce guide

- Chaque test a un **numéro** (A1, B3, F5…). Notez-le quand vous signalez une anomalie.
- Chaque test dit : **Pourquoi** (à quoi ça sert dans votre métier), **Faites** (les étapes), **Vous devez voir** (le bon résultat).
- Cochez les cases à la fin (§ 12) au fur et à mesure.
- Un écran ou un bouton qui ne ressemble pas à la description n'est pas forcément une erreur : **notez-le quand même**
  (« je m'attendais à… et j'ai vu… »). C'est utile pour améliorer.
- Durée : environ 2 heures pour tout, ou une demi-journée en prenant son temps. On peut tester par morceaux : les parties B à G sont
  indépendantes (sauf mention contraire).

---

## 1. Le logiciel en bref

Convoi a **trois parties** qui échangent entre elles (la base de données est la source unique) :

| Partie | Pour qui | Où | À quoi ça sert |
|---|---|---|---|
| **Back-office** (site web) | Le bureau : exploitation, RH, parc, comptabilité, administrateur | Navigateur, `http://localhost:5173` | Piloter l'activité : conducteurs, camions, missions, factures… |
| **Application conducteur** (mobile) | Les conducteurs | Téléphone ou tablette Android (iPhone : prévu, non testé) | Démarrer son service, voir ses missions, scanner les lettres de voiture, SOS… |
| **API** (serveur) | Personne directement | `http://localhost:3001/api` | Le « cerveau » : vérifie les droits, enregistre tout, envoie les données aux deux autres |

### Les rôles (qui voit et fait quoi)

| Rôle | Ce qu'il fait | Compte de démonstration |
|---|---|---|
| **Administrateur** (SUPER_ADMIN) | Tout, y compris Paramètres, Journal d'audit, réglage de la notation | `admin@convoi.example` |
| **Exploitation** | Carte, affectations, missions, lettres de voiture, messages, SOS, états des lieux ; lit les clients, camions, matériels | `exploitation@convoi.example` |
| **RH** | Conducteurs, documents, congés, notation, rendez-vous, avertissements, planification FCO, notes RH | `rh@convoi.example` |
| **Parc** | Camions, remorques, maintenance, LLD / LOA, matériels | `parc@convoi.example` |
| **Comptabilité** | Clients, contrats, devis, factures, notes de frais, prix de revient ; lit les contrats LLD / LOA | `compta@convoi.example` |
| **Conducteur** | **Uniquement l'application mobile** | `m.martin@`, `k.diallo@`, `l.petit@`, `s.roche@`, `p.garcia@convoi.example` |

**Mot de passe de tous les comptes de démonstration : `Demo1234!`**

### Quelques règles importantes du logiciel (à garder en tête pendant les tests)

1. **Les données appartiennent au conducteur, pas au téléphone.** Un conducteur peut se connecter sur plusieurs appareils.
2. **Le GPS ne suit un conducteur que pendant son service**, et seulement depuis l'appareil qui a démarré le service. Il y a un bouton Pause.
3. **Les alertes d'échéance** (permis, assurance…) partent à J-90, J-60, J-30, J-7 et le jour J. Un document expiré = une alerte, pas un blocage.
4. **Les notations des conducteurs ne sont JAMAIS visibles par le conducteur** (ni dans l'application, ni dans aucune réponse du serveur).
5. **Une facture émise ne se modifie plus** : on la corrige par un avoir. Les numéros se suivent sans trou.
6. **Rien ne se supprime en douce** : chaque création, modification ou suppression est écrite dans le Journal d'audit.
7. **Les droits sont vérifiés par le serveur** : cacher un bouton ne suffit pas, le serveur refuse aussi l'action (c'est ce qu'on teste au § 10).

---

## 2. Préparer le test

### 2.1 Lancer le logiciel (une seule commande)

Ouvrez un terminal dans le dossier du projet et tapez :

```
./demarrer.sh
```

Puis ouvrez : **http://localhost:5173**. (Autres adresses utiles : Swagger – documentation technique de l'API – `http://localhost:3001/docs` ;
Mailpit – la « boîte mail » fictive où arrivent les e-mails de démonstration – `http://localhost:8025`.)

### 2.2 Repartir de données neuves (avant chaque session de test)

```
docker compose down -v && ./demarrer.sh
```

⚠️ Cela **efface la base locale** et recharge les données de démonstration. C'est voulu : tout le monde teste alors sur les mêmes données.

### 2.3 L'application conducteur (mobile)

- **Émulateur Android** : `cd mobile && flutter pub get && flutter run` (l'API est vue à l'adresse `10.0.2.2:3001`).
- **Vrai téléphone** : installez l'APK d'essai (`flutter build apk --release`, puis `mobile/build/app/outputs/flutter-apk/app-release.apk` ; l'adresse se règle sur l'écran « Adresse du serveur ») ou lancez
  `flutter run --dart-define=API_URL=http://<adresse de l'ordinateur>:3001/api` ; le téléphone et l'ordinateur doivent être sur le même Wi-Fi.
- Si vous n'avez pas de téléphone, vous pouvez quand même tester **tout le back-office** (parties C à H) : les données de démonstration
  contiennent déjà un conducteur en service, des missions, des lettres de voiture, une panne, etc.

### 2.4 Ce que contiennent les données de démonstration

| Élément | Contenu |
|---|---|
| Conducteurs | Marc Martin, Karim Diallo, Louis Petit, Sami Roche, Paul Garcia |
| Sami Roche | **déjà en service** : son camion fictif roule de Lyon à Dijon sur la carte |
| Marc Martin / Karim Diallo | une affectation prévue ; ils doivent faire leur **état des lieux** avant de démarrer. **Le parcours de démonstration utilise Marc.** |
| Parc | 8 camions (dont T-4521, T-3310, T-2207, T-5102, T-1198), des remorques (R-1180, R-1145, R-2042…) |
| Boîte « lettres à affecter » | 2 lettres de voiture, dont une avec réserve |
| Commerce | 4 clients (Logistik Est, Brasserie Nord, Matériaux Rhône, Agro Alpes), un devis envoyé, 14 factures (numéros dans l'ordre des dates), un avoir, des règlements ; Brasserie Nord a **une facture en retard et une réglée à moitié** (page Relances) |
| Divers | messages, congés à valider, notes de frais, une panne (T-1198), une demande de maintenance (R-1145) |
| RH | rendez-vous (dont un à clôturer, un absent, un reporté), avertissements, notes RH, 12 mois de notation pour 5 conducteurs |
| Matériels | 10 matériels dont un **extincteur au contrôle échu** (T-4521) et deux contrôles à moins de 30 jours |

---

## 3. PARTIE A – Premiers pas dans le back-office

### A1. Se connecter
**Pourquoi** : chaque employé a son compte, avec ses droits.
**Faites** : sur `http://localhost:5173`, saisissez `admin@convoi.example` / `Demo1234!`.
**Vous devez voir** : l'écran « **Ma journée** » (tableau de bord) et, à gauche, le menu noir avec toutes les rubriques.
*Tentez aussi un mauvais mot de passe : un message d'erreur clair doit apparaître (et après 10 essais en une minute, le blocage temporaire).*

### A1 bis. Première connexion et mot de passe
**Pourquoi** : personne ne choisit le mot de passe à la place de quelqu'un d'autre ; le code remis ne sert qu'une fois.
**Faites** :
1. Connecté en `admin@`, créez un utilisateur (**Paramètres → Utilisateurs et rôles**) et notez son **code d'activation**.
2. Déconnectez-vous. Sur la page de connexion, cliquez sur « **Première connexion : j'ai un code d'activation** ». Saisissez l'e-mail, le code (en minuscules si vous voulez) et le mot de passe `simple` : il est refusé. Choisissez ensuite un vrai mot de passe, deux fois.
3. Une fois connecté, ouvrez le menu à votre nom → **Changer mon mot de passe**.
**Vous devez voir** : après l'étape 2, vous êtes connecté directement ; le même code ne marche plus une seconde fois. Après l'étape 3, l'ancien mot de passe est refusé, vous restez connecté ici, et vos autres navigateurs sont déconnectés.
**Règle du mot de passe** : 8 caractères au moins, avec trois de ces quatre sortes : minuscule, majuscule, chiffre, signe. La même règle vaut dans l'application mobile.
**Essais ratés** : après 10 erreurs sur le **même compte**, il faut attendre 15 minutes (en plus de la limite de 10 essais par minute). Quelqu'un qui s'acharne sur votre compte depuis **un autre lieu** ne vous bloque pas : un réseau où vous vous êtes déjà connecté reste ouvert. Le blocage figure dans le journal d'audit.

### A2. La formation de première ouverture
**Pourquoi** : un nouvel employé doit se débrouiller sans formation en salle.
**Faites** : repérez le bandeau « **Premiers pas** » en haut de « Ma journée » ; cliquez sur **Afficher**.
**Vous devez voir** : une courte liste d'étapes (explorer le menu, etc.) avec une barre de progression. On peut la replier ou la passer.

### A3. Le tableau de bord « Ma journée » et « À traiter »
**Pourquoi** : le matin, on voit tout de suite ce qui attend une action.
**Faites** : regardez les cartes en haut (alertes ouvertes, camions à l'arrêt…) et la liste **À traiter**.
**Vous devez voir** : une liste triée du plus urgent au moins urgent (SOS, GPS coupé, lettres à affecter, documents expirés, contrats, matériels, congés,
rendez-vous à clôturer, notation à faire, factures en retard…). **Chaque rôle ne voit que ce qui le concerne** : reconnectez-vous plus tard avec
`parc@` ou `rh@` pour comparer.

### A4. La cloche, le son et la recherche
**Faites** :
1. Cliquez sur la **cloche** en haut à droite : le volet des notifications s'ouvre (non lues en gras). Marquez une alerte comme lue, puis essayez « Supprimer » (elle ne disparaît que pour vous).
2. Cliquez sur l'icône **haut-parleur** : le son d'alerte est coupé/activé. *Le navigateur oblige à l'activer d'un clic à chaque connexion.*
3. Appuyez sur **Ctrl + K** : la recherche globale (conducteur, camion, mission, facture…).
**Vous devez voir** : la recherche trouve par exemple « Martin » ou « T-4521 » et vous y amène.
**Explication** : toutes les alertes ont le même niveau et le même son ; seul le **SOS** s'affiche en rouge et en tête.

### A4 bis. Connexion coupée
**Pourquoi** : un écran figé ne doit jamais laisser croire que tout va bien ; un SOS ne pourrait plus arriver.
**Faites** (compte `exploitation@`, son activé) : gardez « Ma journée » ouverte et coupez Internet, ou arrêtez l'API. Attendez 20 secondes, puis rétablissez.
**Vous devez voir** : un bandeau jaune « **Connexion perdue depuis…** », avec un son répété chaque minute ; au retour, il disparaît en quelques secondes et toutes les données se remettent à jour. Les autres rôles sont prévenus au bout d'une minute environ, avec un seul son.

### A5. Se déconnecter
**Faites** : menu en haut à droite (votre nom) → Se déconnecter.
**Vous devez voir** : retour à l'écran de connexion. *(La déconnexion du back-office ferme toutes les sessions du compte ; côté conducteur elle ne ferme que l'appareil concerné.)*

---

## 4. PARTIE B – Le conducteur, sur l'application mobile (parcours de Marc)

> Compte : `m.martin@convoi.example` / `Demo1234!`. Gardez le back-office ouvert à côté (connecté en `exploitation@`)
> pour voir en direct ce que fait le conducteur.

### B1. Connexion et formation
**Pourquoi** : le conducteur apprend l'application en 3 minutes et accepte les autorisations en connaissance de cause.
**Faites** : ouvrez l'application, connectez-vous, suivez les écrans d'accueil (vous pouvez « Passer »), puis acceptez la localisation, la caméra et les notifications quand l'application les explique.
**Vous devez voir** : l'écran **Accueil** avec « Ma journée » : prochaine mission, état du service. En bas, 4 onglets : **Accueil, Missions, Lettres, Profil**.
*Plus tard, Profil → « Revoir la formation » relance l'accueil.*

### B2. Voir son affectation et faire l'état des lieux
**Pourquoi** : Marc ne conduit pas le même camion que la dernière fois, l'état des lieux est donc **obligatoire** avant de démarrer.
**Faites** : sur l'Accueil, touchez **Démarrer mon service**. L'application vous demande l'état des lieux du **camion** (T-4521) puis de la **remorque** (R-1180) :
check-list, kilométrage (camion), **4 photos** (avant, arrière, gauche, droite) et **signature**.
**Vous devez voir** : impossible de valider sans les 4 photos et la signature (et sans photo si vous signalez un dégât).
**Essayez** : un kilométrage **plus bas** que le dernier relevé → refusé. Un kilométrage **5 000 km plus haut** → l'application demande confirmation ; confirmé, une alerte « kilométrage inhabituel » part au parc.

### B3. Démarrer le service (et le GPS)
**Faites** : après les états des lieux, touchez **Démarrer mon service**. Autorisez la localisation.
**Vous devez voir** : l'état passe à **En service** ; une notification permanente indique le suivi GPS (Android).
**Dans le back-office (exploitation)** : ouvrez **Carte live** : le camion T-4521 apparaît.
**Explication** : sans GPS, le service ne démarre pas (écran « Localisation requise »), mais congés, documents et missions restent consultables. Le suivi se fait toutes
les 10 s en roulant, 60 s à l'arrêt, et **uniquement depuis cet appareil**.
**Essayez** :
- Bouton **Pause** → le suivi s'arrête (la carte le montre) ; **Reprendre** → il repart.
- **Sans réseau** (mode avion) : touchez **Pause** ou **Terminer** → le suivi s'arrête tout de suite et le bandeau dit, par exemple, « Hors ligne : pause de 12:05 en attente ». Fermez puis rouvrez l'application : l'attente est toujours là. Remettez le réseau → l'envoi part seul, et le bureau voit **l'heure du geste**, pas celle du retour du réseau. *(« Démarrer » demande toujours le réseau.)*
- **Application fermée pendant le service** (balayée des applications récentes) : le suivi s'arrête, le téléphone ne permet pas de faire autrement. Rouvrez-la → le suivi repart et un avis dit « **Suivi coupé de … à …** ». Écran éteint ou autre application ouverte : le suivi continue.

### B4. Dérouler une mission
**Pourquoi** : le conducteur suit sa mission étape par étape, chaque étape est horodatée pour le bureau.
**Faites** : onglet **Missions** → ouvrez la mission du jour. Touchez le bouton d'étape : **En route**, puis **Arrivé au chargement**, puis **Chargé**.
Vous pouvez **appeler** le contact d'un tap et lancer la **navigation** vers l'application GPS du téléphone.
**Vous devez voir** : le bouton change de couleur à chaque étape, avec l'heure. *(Démarrer et livrer exigent un service en cours.)*

### B5. Scanner une lettre de voiture, avec réserve
**Pourquoi** : remplacer le papier ; une **réserve** protège Convoi en cas de marchandise abîmée.
**Faites** : sur la mission, **Scanner la lettre** → prenez les pages en photo → cochez **Réserve**, écrivez le motif (« 2 palettes abîmées ») et ajoutez **au moins une photo** de la réserve → envoyez.
**Vous devez voir** : une réserve **sans motif ou sans photo est refusée**. Les photos sont compressées automatiquement.
Puis touchez **Livré** : un écran de réussite s'affiche, puis retour à l'accueil.
**Dans le back-office** : **Lettres de voiture** → la lettre arrive dans « à affecter », avec la mention **réserve** (voir F1).
**Réseau coupé pendant l'envoi** : touchez de nouveau **Envoyer** au retour du réseau. Une seule lettre arrive au bureau, même si la première était déjà passée. Si deux lettres portent le même numéro (ou, sans numéro, la même mission à moins de deux heures d'écart), le bureau voit « **Doublon possible** » et décide.

### B6. Le bouton SOS
**Pourquoi** : en cas d'accident ou de malaise, le bureau doit être prévenu tout de suite, avec la position.
**Faites** : **appui long d'une seconde** sur le bouton **SOS** ; choisissez la nature (accident, agression, panne, malaise, autre).
**Vous devez voir** : l'envoi est immédiat, sans photo obligatoire ; l'application invite à « ajouter des photos dès que possible » (10 au plus).
Sans réseau, l'appel repart seul toutes les 5 s et n'est annoncé « envoyé » qu'après la réponse du bureau. **Fermer l'écran ne l'arrête pas** (gardez l'application ouverte) : un bandeau rouge le rappelle sur l'accueil et les formulaires, puis « SOS envoyé au bureau » s'affiche.
La situation s'aggrave : **Changer l'urgence** remplace l'appel en attente.
Application arrêtée avant l'envoi : rouverte dans la demi-heure, l'appel repart seul ; plus tard, elle demande « Toujours besoin d'aide ? ». Un ancien SOS pas encore clos n'empêche pas d'en lancer un autre.
**Dans le back-office** : un **bandeau rouge** apparaît tout en haut de toutes les pages, avec le son répété toutes les 15 s tant que personne ne le prend en charge
(voir C4).

### B7. Messages du bureau
**Faites** : (après C5, où le bureau écrit) touchez l'icône **enveloppe** en haut. Ouvrez le message, touchez **Lu et compris**.
**Explication** : « **Reçu** » (le téléphone l'a) est différent de « **Lu et compris** » (le conducteur a confirmé). Au-delà de 10 km/h, les messages ne s'affichent en entier qu'à l'arrêt.

### B8. Congés, notes de frais, panne
- **Congé** : Profil → *Mes démarches* → demander un congé. L'écran montre les jours **acquis, pris, en attente et restants**, avec la mention « Estimation, le bulletin de paie fait foi ». Une demande qui dépasse le solde affiche un avertissement mais **part quand même**. Validation en D4.
- **Note de frais** : Profil → note de frais → **photo du justificatif d'abord**, puis catégorie, montant (5 000 € au plus), date. Validation en F6.
- **Panne** : Accueil → **Déclarer une panne** (sur le camion ou la remorque de l'affectation en cours, photos facultatives). Suite en E4.
**Vous devez voir** : chaque demande part avec un message de confirmation. Un renvoi après coupure **ne crée pas de doublon**.

### B9. Fin de service, écran réduit, mode sombre
- **Terminer** → confirmation → le suivi GPS s'arrête immédiatement.
- **Au-delà de 10 km/h** : l'application passe en **écran réduit** (statut, prochaine adresse, SOS toujours accessible) pour la sécurité routière. L'adresse est celle du **chargement** tant que le camion n'est pas chargé, puis celle de la **livraison**.
- En service, le thème est **sombre**, avec de gros boutons.

### B9 bis. Déverrouiller avec l'empreinte ou le visage
**Pourquoi** : le téléphone du conducteur peut être prêté ou perdu ; l'empreinte ou le visage évite de retaper le mot de passe tout en protégeant la session. L'application **ne lit ni ne garde aucune donnée biométrique** : le système du téléphone répond seulement « reconnu » ou « non reconnu », et cela ne fait que déverrouiller la session déjà enregistrée (ce n'est pas une connexion).
**Préparer l'émulateur (empreinte simulée)** : dans l'émulateur, ouvrez **Réglages Android → Sécurité → Empreinte digitale** (créez d'abord un code PIN d'écran si demandé), puis enregistrez une empreinte : à chaque « Touchez le capteur », dans la barre latérale de l'émulateur **⋯ → Fingerprint → Touch the sensor** (ou en terminal : `adb -e emu finger touch 1`). Pour simuler un **doigt inconnu** : `adb -e emu finger touch 2`.
**Préparer un vrai téléphone** : avoir au moins une empreinte ou un visage enregistré dans les réglages du téléphone.
**Faites** : Profil → carte **Sécurité** → activez **Déverrouiller avec l'empreinte ou le visage** (le système demande une première reconnaissance).
**Vous devez voir** : l'option est **désactivée par défaut** et **n'apparaît pas** si le téléphone n'a aucune empreinte ni visage enregistré.
**Essayez** :
- Fermez complètement l'application et rouvrez-la → la fenêtre du système s'ouvre ; doigt reconnu → vous arrivez sur Ma journée sans retaper le mot de passe.
- Refaites-le en **annulant** ou avec un **doigt inconnu** → l'écran « Application verrouillée » propose **Réessayer** et **Utiliser le mot de passe**. Personne n'est déconnecté. Le mot de passe se vérifie avec le bureau : il faut du réseau.
- Sur cet écran verrouillé, **appui long sur SOS** → l'appel part sans déverrouiller ; après **Fermer**, l'écran verrouillé revient, sans rien montrer d'autre.
- **Changer de compte** (écran verrouillé) → demande confirmation, et refuse tant qu'un service est en cours sur ce téléphone.
- Mettez l'application en arrière-plan **plus de 5 minutes** (ou laissez l'écran sans le toucher 5 minutes) → l'écran « Application verrouillée » revient.
- **En service** : aucun verrouillage, ni après une longue absence ni après 5 minutes sans toucher l'écran : le suivi GPS ne s'interrompt jamais.
- Profil → **Me déconnecter** (ou appareil révoqué par le bureau) → l'option est coupée ; il faudra la réactiver.
*(Après une fermeture complète de l'application pendant un service, l'écran verrouillé s'affiche à la réouverture, mais le suivi GPS repart déjà dessous.)*

### B9 ter. Photos et mémoire du téléphone
**Pourquoi** : une photo ne doit ni se perdre, ni rester sur un téléphone partagé.
**Faites** (Android) : dans **Options pour les développeurs**, activez **Ne pas conserver les activités** ; commencez une note de frais, remplissez-la, puis prenez la photo.
**Vous devez voir** : l'application se rouvre sur la note, déjà remplie, avec la photo : « Photo et réponses retrouvées ». Même chose pour l'état des lieux, la lettre de voiture et la panne ; la photo d'un SOS part toute seule. Désactivez l'option ensuite.
**Explication** : après l'envoi, l'abandon ou la déconnexion, aucune photo de l'application ne reste sur le téléphone.

### B10. Ce que le conducteur NE doit PAS voir
Parcourez tous les écrans de l'application, y compris Profil : **aucune note de notation, aucun avertissement RH, aucune note RH, aucun prix de revient**. C'est volontaire.

---

## 5. PARTIE C – L'exploitation (compte `exploitation@`)

### C1. Carte live
**Pourquoi** : savoir où sont les camions en service.
**Faites** : menu **Exploitation → Carte live**.
**Vous devez voir** : la carte (nécessite Internet pour les fonds OpenStreetMap) avec le camion de Sami Roche qui avance de Lyon vers Dijon. Cliquez sur un camion : conducteur, mission, vitesse. 
**Explication** : **GPS coupé** = plus de position depuis 3 minutes alors que le conducteur est en service (et pas en pause) → alerte rouge.

### C2. Affectations
**Pourquoi** : dire qui roule avec quel camion et quelle remorque, et sur quelle période.
**Faites** :
1. **Affectations → Nouvelle affectation** : choisissez un conducteur, un camion, une remorque (facultative), de/à. Enregistrez.
2. Refaites la même chose avec un camion **déjà affecté** sur la période : le logiciel refuse et montre le conflit ; vous pouvez **forcer** avec un **motif obligatoire**
   (l'ancienne affectation est alors close). Le forçage est écrit dans le journal ; il est refusé si l'autre conducteur est déjà en service.
3. Une affectation faite ici porte « **Fixée par le bureau** » : le conducteur ne peut pas la remplacer par son propre choix (seul le bureau la modifie).
4. Terminez une affectation (bouton **Terminer** ou menu « … »).
**Vous devez voir** : les étiquettes *Prévue / En cours / Terminée / Annulée*. Si un **matériel du camion a un contrôle échu**, une étiquette ambre
« **Contrôle échu : extincteur** » s'affiche (avertissement, **jamais bloquant**) et un message apparaît à l'enregistrement.

### C3. Missions
**Pourquoi** : le bureau crée les missions, le conducteur les voit sur son téléphone.
**Faites** : **Missions → Nouvelle mission** : client, ville et date de chargement, ville et date de livraison, contact (nom, téléphone) au chargement et à la livraison. Laissez-la sans conducteur → elle apparaît dans « À traiter » (« sans conducteur ») ; cliquez **Affecter** pour choisir un conducteur.
**Vous devez voir** : la mission apparaît dans l'onglet **Missions** du conducteur concerné (B4), avec les étapes horodatées au fur et à mesure.
**Conducteur empêché en route** (malade, téléphone perdu) : terminez d'abord son service depuis la carte, puis, dans le menu **…** de la mission, **Confier à un autre conducteur…** (les étapes déjà faites restent) ou **Déclarer livrée…** avec l'heure réelle.
**Vous devez voir** : impossible tant que le premier conducteur est en service ; une heure de livraison dans le futur ou avant la dernière étape est refusée.

### C3 bis. Mètres de plancher et groupage
**Pourquoi** : savoir si la semi est bien remplie, et partager le coût d'un trajet entre plusieurs clients.
**Faites** (compte `exploitation@`) :
1. **Nouvelle mission** : remplissez « Plancher (MPL) » (par exemple 4,8). Le champ est facultatif.
2. Ouvrez la mission : l'encart **Chargement** montre le taux de remplissage (4,8 m sur 13,60 m = 35 %).
3. Créez une seconde mission, même conducteur et même jour, avec 9,6 m. Cliquez **Grouper avec d'autres missions** et choisissez la première.
**Vous devez voir** : une étiquette « Groupage G-2026-000X » sur les deux missions, un remplissage de 14,4 m sur 13,60 m et l'avertissement « capacité dépassée » : il prévient, il ne bloque pas.
**Après la livraison** : les mètres se corrigent encore, par **Corriger le transport**.
**Ensuite** (compte `compta@`) : dans **Résultat de gestion → Par mission**, le trajet n'est compté qu'une fois et partagé selon les mètres de plancher ; la somme des parts égale le coût total, au centime. S'il manque un MPL dans le groupage, le partage se fait à parts égales, avec un avertissement.
**Refusé, avec une explication** : changer le camion, la remorque ou les dates d'une seule mission du groupage. Sortez-la d'abord du groupage. Changer le conducteur, lui, change tout le chargement.
**À vérifier aussi** : les mètres remplis sur la mission sont repris sur la lettre de voiture, le devis (**Ajouter une ligne depuis une mission**) et la facture, écran et PDF. La **longueur utile** d'une remorque (13,60 m par défaut) se change dans sa fiche, avec `parc@`.

### C4. Gérer un SOS
**Faites** : après le SOS du B6, regardez le bandeau rouge → **Voir sur la carte** (panneau de détail : position, nature, photos reçues) → **Prendre en charge** → plus tard, **Clôturer** (note facultative).
**Vous devez voir** : le conducteur voit sur son téléphone « SOS pris en charge » puis « clos ». **Un SOS non clos ne se supprime pas** de la liste des notifications.
**Aussi** : menu **Alertes urgentes** (SOS et GPS coupé).

### C5. Messagerie
**Faites** : **Messagerie → nouveau message** : à un conducteur, plusieurs, ou **tous les conducteurs actifs**. Sujet + texte.
**Vous devez voir** : pour chaque conducteur, l'état **Reçu** puis **Lu et compris** (voir B7). Les messages **confidentiels de la RH** (rendez-vous, avertissements) n'apparaissent **pas** ici.

### C6. États des lieux
**Faites** : **États des lieux** → ouvrez celui de B2.
**Vous devez voir** : check-list, kilométrage, 4 photos, signature, éventuels dégâts. Utile en cas de litige.

### C7. Lettres de voiture (suite en F1) et lecture des clients
Vous pouvez **lire** (pas modifier) les clients pour rattacher les lettres de voiture.

---

## 6. PARTIE D – Conducteurs et RH (compte `rh@`)

### D1. Créer un conducteur et lui donner accès
**Pourquoi** : chaque conducteur reçoit un code d'activation pour créer son mot de passe.
**Faites** : **Conducteurs → Nouveau conducteur** : e-mail, prénom, nom → enregistrez.
**Vous devez voir** : un **code d'activation** (valable 7 jours). Sur le téléphone : écran d'activation → e-mail + code → choisir un mot de passe.
**Explication** : un conducteur **suspendu ou sorti ne peut plus se connecter**. Un conducteur peut avoir plusieurs appareils (onglet **Appareils** de sa fiche : le bureau peut **révoquer** un appareil).

### D2. La fiche conducteur
**Faites** : ouvrez la fiche de Marc Martin. Parcourez les onglets : **Infos, Documents, Affectations, Missions, Appareils, Notes, Avertissements, RDV, Notation, Congés** (et **Coût employeur** pour la compta).
**Vous devez voir** : l'exploitation n'a pas les onglets RH (Notes, Avertissements, RDV, Notation, Congés).
**Conducteur en service** : prenez Sami Roche (déjà en service) et passez-le « Suspendu » ou « Sorti » (**Modifier**). Le logiciel prévient qu'il est en service ; si vous confirmez, son service est terminé, son camion se libère et il ne peut plus se connecter.

### D3. Documents et alertes d'expiration
**Pourquoi** : ne jamais laisser expirer un permis, une FCO, une visite médicale.
**Faites** : onglet **Documents** → ajoutez un document (permis C+E, carte conducteur, FIMO/CQC, FCO, visite médicale, autre) avec **date d'expiration** et **copie** (photo ou PDF, 10 Mo max). Mettez une échéance à **dans 20 jours**.
**Vous devez voir** : statut « Expire bientôt » ; une alerte apparaît dans **Alertes documents** et dans « À traiter » (palier J-30).
**Puis** : **Renouvelez** le document (même type) : l'ancien est **archivé** et l'alerte se ferme toute seule.
**Explication** : les alertes sont créées au palier atteint (J-90, 60, 30, 7, jour J). Une alerte clôturée à la main ne revient pas avant le palier suivant. Un fichier d'un autre type que JPEG/PNG/WEBP/PDF est refusé (le type est vérifié sur le contenu).

### D4. Congés
**Faites** : **Congés** → ouvrez la demande « à valider » (ou celle de B8) → **Valider** ou **Refuser** (motif obligatoire pour refuser/annuler). Essayez le calendrier des congés.
**Vous devez voir** : un congé validé passe dans les jours **pris** ; annulé, il est rendu au conducteur ; les demandes en attente sont déjà déduites du **restant**. Une demande qui dépasse le solde porte l'étiquette « Dépasse le solde » ; elle peut être validée quand même.
**Retour plus tôt que prévu** : sur un congé validé, **Écourter…** : nouveau dernier jour et motif ; les jours non pris reviennent dans le compteur. S'il ne reste que des jours non travaillés, le logiciel propose d'annuler.
**Départ d'un conducteur** : la date de sortie est le **dernier jour du contrat, congés compris**. Si un congé va plus loin, le logiciel le dit avant d'enregistrer.

### D4 bis. Compteur de congés
**Pourquoi** : savoir combien de jours il reste à chacun, sans attendre le bulletin de paie. C'est une **estimation** : le bulletin de paie fait foi.
**Faites** (compte `rh@`) : **Congés → Compteurs**, puis ouvrez Marc Martin (onglet **Congés** de sa fiche).
1. Lisez le **détail du calcul** : solde initial, droits de chaque période, ajustements. 2,5 jours sont ajoutés à la fin de chaque mois travaillé, 30 par an au plus, du 1er juin au 31 mai.
2. **Ajuster** : essayez sans motif (refusé), puis avec un motif : la ligne reste dans l'historique et ne se supprime pas.
3. **Solde initial** : reprenez le solde du dernier bulletin de paie, daté du dernier jour de son mois. Ce qui précède cette date est déjà compris dedans : un congé à cheval ne compte que pour ses jours d'après, et l'année ne dépasse jamais 30 jours. Sans lui, un conducteur embauché depuis plus d'un an porte l'étiquette « Solde initial à saisir ».
4. Ouvrez un arrêt **Maladie** : 2 jours acquis par mois au lieu de 2,5. Cochez « Accident du travail ou maladie professionnelle » : 2,5 de nouveau.
5. **Congés → Règles** : jours ouvrables ou ouvrés, début de la période, jours non pris (gardés par défaut).
6. **Modifier** la fiche → **Date de sortie** : les droits s'arrêtent ce jour-là et le total est arrondi au jour supérieur.
**À vérifier à la main** : une absence du lundi au vendredi compte **6 jours ouvrables** (le samedi compte) ; dimanches et jours fériés ne comptent jamais ; un mois complet = 24 jours du lundi au samedi.
**Droits** : l'exploitation, la comptabilité et le parc ne voient aucun compteur ; chaque conducteur ne voit que le sien.

### D5. Planification FCO
**Pourquoi** : la formation continue (FCO) est obligatoire et ses sessions doivent être planifiées avant l'échéance.
**Faites** : **Planification FCO** → la liste des conducteurs actifs avec leur échéance FCO / FIMO-CQC la plus proche → **Planifier** une session (date, lieu, envoi au conducteur).
**Vous devez voir** : la ligne passe à « session planifiée » ; le conducteur reçoit un message. Quand un document FCO renouvelé est déposé, la ligne le signale ; **Effectuée** relie la session à ce document.

### D6. Rendez-vous
**Pourquoi** : évaluations, visites médicales, FCO… avec accusé de lecture.
**Faites** : **RDV et avertissements → onglet Rendez-vous** (ou onglet RDV de la fiche).
1. **Nouveau rendez-vous**, puis **Envoyer** : le conducteur le reçoit par message ; son « Lu et compris » s'affiche ici (*Non envoyé / Envoyé / Reçu / Lu*).
2. Modifiez un rendez-vous déjà envoyé : un indicateur « modifié depuis l'envoi » apparaît, **Renvoyer** met le conducteur à jour.
3. Ouvrez la pastille **À clôturer** : ce sont les rendez-vous dont la **date est passée**. Trois issues : **Effectué**, **Absent**, **Reporté** (crée un nouveau rendez-vous lié).
4. Un rendez-vous futur ne peut pas être « marqué effectué » (seulement à partir du jour J).
**Vous devez voir** : les rendez-vous à clôturer figurent aussi dans « À traiter » (sans son ni alerte).

### D7. Avertissements
**Faites** : **Avertissements → Nouvel avertissement** : date des faits, motif, document remis le. Vous pouvez l'**envoyer** au conducteur (message confidentiel).
**Vous devez voir** : tant qu'il n'est **pas envoyé**, vous le modifiez ; après l'envoi il est **figé** (verrouillé). On ne le supprime jamais : on l'**archive**.

### D8. Notes RH
**Faites** : onglet **Notes** de la fiche conducteur : ajoutez, modifiez, supprimez une note.
**Vous devez voir** : ces notes n'apparaissent **nulle part ailleurs** (ni fiche vue par l'exploitation, ni liste, ni application). Tout est écrit dans le journal.

### D9. Notation mensuelle
**Pourquoi** : évaluer chaque mois la qualité du travail de chaque conducteur de façon équitable et traçable.
**Faites** :
1. Menu **Notation** : choisissez le mois ; la liste montre chaque conducteur avec « À noter » ou sa note, et l'évolution par rapport au mois d'avant (il n'y a **pas de classement** entre conducteurs).
2. Cliquez **Noter** : **6 critères sur 10** (ponctualité, conduite éco, respect du temps de travail, temps de conduite, communication client, relation avec l'entreprise). Les six sont obligatoires. La **note globale** s'affiche en direct.
3. Calcul vérifié : note globale = somme(note × coefficient) ÷ somme(coefficients), **arrondie à 1 décimale** (la moitié monte). Exemple, tous les coefficients à 1 et les notes 9-7-9-6-8-10 : 49 ÷ 6 = **8,2**.
4. Ouvrez la fiche d'un conducteur → onglet **Notation** : la **courbe sur 12 mois** et le détail.
5. **Corriger** une note : elle **garde les coefficients de sa saisie**. Pour adopter les coefficients actuels : **Recalculer avec les coefficients actuels** (tracé dans le journal).
6. Un mois à venir est refusé.
7. Avec le compte **administrateur** : **Paramètres → Notation** pour régler les coefficients (0 à 10 ; seul l'administrateur peut les modifier).
**Vous devez voir** : à partir du 1er du mois, une tâche « **Notation du mois précédent : N conducteurs à noter** » dans « À traiter » de la RH.
**Test de confidentialité (important)** : avec `m.martin@` sur le mobile, aucune note n'est visible, nulle part.

---

## 7. PARTIE E – Le parc (compte `parc@`)

### E1. Camions et remorques
**Pourquoi** : tenir à jour le parc, ses documents et ses échéances.
**Faites** : **Parc → Camions → Nouveau** (code, immatriculation, marque, modèle, kilométrage…) puis ouvrez la fiche : onglets **Infos, Documents, Matériels, Affectations, États des lieux, Pannes, Maintenance, LLD / LOA** (et **Coûts** pour la compta).
Ajoutez des documents (carte grise, assurance, contrôle technique, tachygraphe) avec échéance : même logique d'alertes qu'en D3.
**Vous devez voir** : les statuts *Disponible, En maintenance, Retiré…* Un véhicule qui a un historique **ne se supprime pas** : on le passe en **Retiré**.
**Essayez** : corriger le **kilométrage** du camion après l'alerte « kilométrage inhabituel » (B2) : l'alerte se ferme.

### E2. Pannes et demandes de maintenance
**Pourquoi** : réparer vite et empêcher un camion en panne de repartir.
**Faites** : **Maintenance** → ouvrez la **panne du T-1198** ; prenez-la en charge ; ajoutez une note ; à la clôture, dites si le véhicule **repart** ou reste immobilisé. Créez aussi une **Nouvelle demande de maintenance**.
**Vous devez voir** : un camion « **Immobilisé** » **bloque le prochain démarrage de service** (pas le service en cours) ; il ne repasse jamais « Disponible » s'il reste une panne immobilisante. L'exploitation voit les pannes sans pouvoir les traiter.

### E3. LLD / LOA (locations longue durée)
**Pourquoi** : suivre les contrats de location, leurs échéances, le loyer et les kilomètres autorisés.
**Faites** :
1. Fiche d'un camion → onglet **LLD / LOA** → saisissez un contrat : LLD ou LOA, organisme, n° de contrat, début, **durée en mois**, **loyer mensuel HT**, kilomètres contractuels (**au total ou par an**), compteur de départ, coût du km supplémentaire, contact.
2. Le logiciel calcule la **fin du contrat** (début + durée − 1 jour). Des **barres de progression** montrent les mois écoulés et les km parcourus.
3. Menu **LLD / LOA** : liste avec le récapitulatif en haut (nombre de contrats, total des loyers mensuels HT, prochaine échéance) et filtres *En cours / Fin dans 90 jours / Échus / Terminés*.
4. **Terminer le contrat** (jamais une suppression) : **Véhicule restitué** (case **« Passer le véhicule en Retiré »** cochée par défaut ; refusée si le véhicule est encore affecté à un conducteur), **Option d'achat levée** (LOA seulement), ou **Prolongation**.
5. Alertes de fin de contrat à **J-90 et J-30**, puis « échu », dans « À traiter ».
**Droits à vérifier** : la **comptabilité** peut **lire** les contrats (volet en lecture seule) mais **pas les modifier**.

### E4. Matériels (sangles, chaînes, extincteurs, transpalettes, gilets)
**Pourquoi** : savoir où est chaque équipement, dans quel état, et ne jamais rater un contrôle réglementaire (extincteur…).
**Faites** : menu **Parc → Matériels**.
1. Les 4 tuiles du haut : matériels suivis, **contrôles échus**, contrôles sous 30 jours, non affectés. Filtres : *Tous / Contrôle à faire / Contrôle échu / Non affectés*, catégorie, recherche.
2. **Nouveau matériel** : catégorie, désignation, n° de série, date d'achat, valeur, état (Neuf / Bon état / Usé / Hors service), **contrôle tous les N mois**, prochain contrôle.
3. Cliquez une ligne : la **fiche** s'ouvre à droite. **Affecter à un véhicule** (camion **ou** remorque) ; **Changer de véhicule** ferme l'ancienne affectation ; l'**historique** reste.
4. **Enregistrer un contrôle** (date réalisée, **document joint** : certificat en PDF/photo, prochain contrôle ou calcul automatique avec la périodicité).
5. **Supprimer le dernier contrôle** (icône corbeille, confirmation) : le prochain contrôle redevient celui d'avant.
6. Passez un matériel **Hors service** : il quitte son véhicule et les alertes s'arrêtent.
7. Passez un **véhicule en « Retiré »** : ses matériels sont **détachés automatiquement** (écrit dans le journal).
**Vous devez voir** : l'extincteur EXT-4521-A en « **Contrôle échu depuis N j** » et une tâche « contrôle échu » dans « À traiter » du parc. L'**exploitation** voit la liste mais **ne peut rien modifier** et ne reçoit pas d'alerte.

---

## 8. PARTIE F – Commerce et comptabilité (compte `compta@`)

### F1. Lettres de voiture : de « à affecter » au client
**Pourquoi** : une lettre scannée par le conducteur doit être rattachée à un client (et son contrat) pour être facturée.
**Faites** (compte `exploitation@` ou `compta@`) : **Lettres de voiture** → la boîte **À affecter** → ouvrez la lettre avec réserve → **Rattacher** à un client (et un contrat s'il existe) et à une mission.
**Vous devez voir** : les pages scannées, la **réserve** (motif + photos), le statut qui passe à « affectée ».
**Lettre reçue en double** : scannez deux fois le même numéro pour le même client (« LV 1 » et « lv-1 » comptent comme un seul numéro). Un avertissement s'affiche, rien n'est bloqué. Au choix :
- **Écarter cette lettre** : un motif est obligatoire. Elle sort des listes à affecter et à facturer, et peut être remise ;
- **Ce sont des lettres différentes** : l'avertissement disparaît pour de bon.

### F2. Clients et contrats
**Faites** : **Clients et contrats → Nouveau client** (nom, adresse, contact, délai de paiement). Ouvrez un client : ajoutez un **contrat** (numéro, libellé, dates, délai de paiement).
**Règle à vérifier** : le délai de paiement est **limité à 30 jours** à compter de l'émission (transport routier de marchandises). Un délai supérieur est refusé.

### F3. Devis → facture
**Pourquoi** : proposer un prix, puis le transformer en facture sans ressaisir.
**Faites** : **Devis → Nouveau devis** : client, lignes (désignation, quantité, prix HT, TVA). Le devis est **numéroté dès sa création** (D-2026-xxxx). Marquez-le **Accepté par le client** (ou Refusé), puis **Convertir en facture**.
**Vous devez voir** : seul un devis **accepté** se convertit, en **brouillon de facture**.
**Quitter sans enregistrer** : changez un texte, puis cliquez sur une autre rubrique : le logiciel demande confirmation. **Rester sur la page** garde votre saisie.

### F4. Facture directe, émission et PDF
**Faites** : **Factures → Nouvelle facture** (ou le brouillon du F3) → lignes → **Émettre**. Variante : dans **Lettres de voiture**, sélectionnez plusieurs lettres **du même client** puis **Générer une facture** : elles sont liées à la facture.
**Vous devez voir** :
- Le brouillon **n'a pas de numéro** ; à l'**émission** il reçoit **F-2026-xxxx** (chronologique, sans trou).
- Une facture émise **n'est plus modifiable**.
- **TVA à 0 %** : une mention d'exonération est obligatoire.
- Le **PDF** contient les mentions légales de votre société et **joint les scans des lettres de voiture** liées. Les mentions inconnues sont marquées « **À COMPLÉTER** » (voir H1).
- Une lettre de voiture ne peut figurer que sur **une seule** facture.
**À deux sur le même brouillon** : ouvrez le même brouillon dans deux navigateurs (`compta@` et `admin@`). Changez le prix dans le premier et enregistrez. Dans le second, sans avoir relu, cliquez **Émettre** : refusé, puis un bandeau propose **Afficher sa version**. La fenêtre d'émission rappelle toujours le **montant TTC** et le client.

### F5. Paiements et avoirs
**Faites** : sur une facture émise → **Enregistrer un paiement** (total ou partiel). Puis **Faire un avoir** (brouillon, puis émission, série **AV-2026-xxxx**).
**Vous devez voir** : le **reste dû** = total − avoirs − règlements (négatif = trop-perçu à rembourser) ; le cumul des avoirs ne dépasse jamais la facture. Après un avoir total, la facture porte l'étiquette « **Annulée par avoir** » et la lettre de voiture redevient facturable. Une facture en retard apparaît dans « À traiter » de la compta.
**Avoir avec un mauvais taux de TVA** : faites un avoir partiel avec un taux absent de la facture : il est refusé. Trois avoirs partiels successifs peuvent solder une facture au centime près.
**Paiement trop élevé** : saisissez plus que le reste dû. Le logiciel demande confirmation, garde le montant exact et affiche « **Trop-perçu à rembourser au client** ». Le bouton devient **Enregistrer un remboursement** ; on ne peut pas rembourser plus que le trop-perçu.
**Connexion coupée** : coupez le Wi-Fi, puis enregistrez un paiement : le logiciel dit que **rien n'a été envoyé**. Si la coupure arrive pendant l'envoi, il dit que c'est **peut-être enregistré** ; cliquer de nouveau n'enregistre pas un second paiement. Même chose pour une facture, un devis, une charge, une mission, un client, un message ou un ajustement de congés.

### F5 bis. Relances des factures
**Pourquoi** : réclamer les factures en retard au bon moment, sans relancer un client qui a payé ou qui conteste.
**Faites** (compte `compta@`) : menu **Commerce → Relances**.
1. **À relancer** montre les factures dont une relance peut partir aujourd'hui (rappel à J+3, relance à J+10, relance ferme à J+20, projet de mise en demeure à J+30).
2. Cliquez **Relancer** : relisez l'objet et le texte, modifiez-les si besoin. Les pénalités et les 40 € sont **indicatifs** : ils ne s'ajoutent que si vous cochez les cases. **Envoyer**.
3. Ouvrez Mailpit (`http://localhost:8025`) : le message est arrivé, la facture est jointe.
**Vous devez voir** :
- l'historique de la facture (bas de sa fiche) : niveau, date, montant réclamé, qui l'a envoyée ;
- le même niveau **ne peut plus repartir** ; le suivant annonce sa date ;
- enregistrez un **paiement partiel**, puis rouvrez la relance : elle réclame seulement le reste dû ; facture payée ou annulée par un avoir : plus aucune relance ;
- **Signaler un litige** (fiche de la facture) : les relances s'arrêtent jusqu'à **Clore le litige** ;
- si la réponse du serveur d'e-mails se perd, la relance reste « **À vérifier** » avec la raison : regardez la boîte d'envoi, puis dites au logiciel si elle est partie. Elle ne repart jamais toute seule. En attendant, elle est rappelée dans « À traiter », sur la page **Relances** (bouton **Vérifier**) et dans la pastille du menu ;
- niveau **Mise en demeure** : un PDF (courrier + copie de la facture) à relire, signer et poster. Le logiciel ne l'envoie **jamais**. Une fois posté, **Marquer comme postée**.
**Prescription** : en transport, une facture impayée ne peut plus être réclamée un an après la livraison. Une alerte arrive dans la cloche et « À traiter » à 9 puis 11 mois.
**Réglages** (compte `admin@`) : **Paramètres → Relances** : délais, textes, taux des pénalités (à valider avec l'expert-comptable), envoi automatique (désactivé au départ).

### F6. Notes de frais
**Faites** : **Notes de frais** → ouvrez la note de Karim (justificatif photo) → saisissez la **TVA** du ticket si vous la connaissez (facultatif : sinon le montant hors taxes est estimé dans le résultat de gestion) → **Valider la note** ou **Refuser** (motif obligatoire) ; puis **Marquer comme remboursées**.
**Vous devez voir** : on ne revient pas en arrière après la décision ; les notes validées attendent leur remboursement dans « À traiter ».

### F6 bis. Charges de la société
**Pourquoi** : garder les dépenses payées par l'entreprise (repas, téléphone, fournitures...) avec leurs justificatifs. Elles sont séparées des notes de frais des conducteurs.
**Faites** (compte `compta@`) : menu **Commerce → Charges** → **Ajouter une charge**.
1. Date, nature, fournisseur, montant TTC, moyen de paiement, « payé par ». La TVA et le commentaire sont facultatifs. Joignez une photo ou un PDF du ticket. **Enregistrer**.
2. Recommencez avec la nature **Autre** sans commentaire : l'écran refuse, le commentaire est obligatoire.
3. Ajoutez une charge **sans justificatif** : elle porte l'étiquette « Justificatif manquant » et arrive dans **À vérifier** et dans « À traiter » du tableau de bord.
4. Ressaisissez la première charge (même date, même montant, même fournisseur, même écrit en majuscules) : l'écran signale un **doublon probable** et demande une confirmation.
5. Ouvrez une charge → **Annuler la charge** : un motif est obligatoire. Elle sort des totaux et reste visible dans **Annulées**. Aucun bouton ne supprime.
**Vous devez voir** :
- onglet **Totaux** : une ligne par nature, une colonne par mois, un total juste ;
- **Exporter en CSV** : un fichier qui s'ouvre dans un tableur, avec les filtres affichés ;
- onglet **Natures** : renommer, ajouter, ne plus proposer ; interrupteur « Comprise dans les frais de structure », sur **oui** au départ ;
- **Résultat de gestion** : une charge d'une nature « comprise » ne change **rien** au résultat (elle est déjà dans les frais de structure). Passez une nature sur **non** : le montant HT de ses charges s'ajoute, une seule fois, sur la ligne « Charges de la société » ;
- compte `exploitation@`, `rh@` ou `parc@` : la rubrique n'existe pas ;
- journal d'audit (compte `admin@`) : création, modification, annulation avec motif et export y figurent.

### F6 ter. Comptabilité : export du mois et liaison Pennylane
**Pourquoi** : transmettre à l'expert-comptable les factures, les avoirs et les charges, sans rien ressaisir.

**Export du mois** (compte `compta@`, toujours disponible) : menu **Commerce → Comptabilité**.
1. Choisissez le mois : les totaux s'affichent, avec le nombre de charges sans justificatif.
2. **Télécharger le ZIP**. **Vous devez voir** : trois tableaux (`factures-et-avoirs.csv`, `reglements.csv`, `charges.csv`), un dossier `factures` avec chaque PDF, un dossier `charges` avec les justificatifs en PDF. Les avoirs sont en négatif.

**Liaison Pennylane** (facultative) : sans jeton sur le serveur, rien ne s'affiche et tout le reste fonctionne. **En démonstration, elle est toujours masquée** : aucune donnée fictive ne peut entrer dans une vraie comptabilité.
Avec un jeton (posé dans le fichier `.env` du serveur, voir `server/.env.example`) :
1. Compte `admin@` → **Tester la connexion** : le nom et le SIREN du dossier s'affichent. Rien n'est envoyé. Un dossier d'une autre société est refusé.
2. Activez la liaison, avec la date de début convenue avec l'expert-comptable. L'envoi automatique reste désactivé tant que vous ne le choisissez pas.
3. Compte `compta@` → **À envoyer** : cochez des documents, **Envoyer la sélection**. Ils passent dans **En attente**, puis **Envoyés**.
4. **Erreurs** : chaque ligne dit pourquoi. Corrigez, puis **Renvoyer**.
5. **Relire les paiements** : le statut lu dans Pennylane s'affiche. Vos règlements ne changent jamais.
**À vérifier** : la facture garde son numéro et son PDF ; une facture envoyée n'est plus proposée ; une charge annulée après l'envoi est signalée.
**Pas encore essayé avec le vrai Pennylane** : les tests utilisent un faux service. Faites le premier essai sur un dossier de test, avec une facture, un avoir et une charge, et vérifiez-les avec l'expert-comptable.

### F7. Prix de revient
**Pourquoi** : savoir combien coûte un transport et à quel prix le vendre (formule du Comité National Routier : coût kilométrique + conducteur + véhicule).
**Faites** : menu **Commerce → Prix de revient** : trois onglets — **Calculateur de trajet** (saisissez un trajet et regardez le coût et le prix de vente conseillé), **Tableau de bord** et **Fiches coûts** (une par véhicule et par conducteur, aussi visibles dans l'onglet **Coûts** / **Coût employeur** de leur fiche). **Paramètres → Prix de revient** règle les taux généraux.
**Vous devez voir** : un loyer modifié par le parc sur un contrat LLD remet la fiche coûts « **à vérifier** » par la compta.

### F7 bis. Kilomètres automatiques depuis les adresses
**Pourquoi** : ne plus chercher la distance à la main. C'est une **estimation** (le GPS donne les km réels) et les **péages ne sont pas calculés**.
**Faites** (avec Internet) : **Missions → Nouvelle mission** : saisissez une adresse et une ville d'enlèvement (ex. « 12 rue des Entrepôts », « Dijon ») et de livraison (ex. « Lyon »). Au bout d'une seconde, **Transport prévu → Kilomètres de l'aller** se remplit, avec la mention « Estimé par itinéraire » et la durée. Modifiez le nombre : la mention devient « Saisi ». Cliquez sur « Calculer par itinéraire » pour revenir à l'estimation. Même chose dans **Prix de revient → Calculateur de trajet** (départ, arrivée).
**Vous devez voir** : une adresse introuvable ou un service qui ne répond pas (coupez Internet) donne un **message clair** sans bloquer : vous saisissez les km à la main et enregistrez normalement. Dans la fiche de la mission, l'origine des km s'affiche sous « Corriger le transport ».
**Droits** : exploitation, compta et administrateur ; jamais le conducteur.

### F8. Résultat de gestion (estimé)
**Pourquoi** : savoir, sur une période, ce que l'entreprise gagne : chiffre d'affaires moins coûts estimés. Outil de gestion, il ne remplace pas la comptabilité officielle (la mention reste à l'écran).
**Faites** (comptes `compta@` ou `admin@`) : menu **Commerce → Résultat de gestion**. Choisissez **Jour / Semaine / Mois / Année**, puis les flèches pour changer de période. Regardez les quatre tuiles (chiffre d'affaires HT, coûts estimés, résultat, encaissé), le tableau « D'où viennent les coûts », puis les onglets **Par camion**, **Par client**, **Par mission**.
**Vous devez voir** :
- le chiffre d'affaires = factures émises HT − avoirs ; une facture qui couvre plusieurs missions se répartit ligne par ligne, et une ligne sans lettre de voiture va dans « Non rattaché » ;
- le résultat avec son signe, son pourcentage et une étiquette (« En perte », « Marge faible », « Positif »), jamais la couleur seule ;
- le coût de chaque mission au prix de revient estimé, avec le gazole du jour de la mission ; « réel » quand les km viennent du GPS (ou ont été corrigés au bureau), « prévu » sinon ;
- « Coût des camions à l'arrêt » : les jours ouvrés où un camion n'a eu ni mission ni service coûtent quand même (loyer, assurance ; le conducteur n'est pas compté) ;
- sous les onglets, l'encart « Livré mais pas encore facturé » : des coûts déjà engagés, hors résultat tant que la facture n'est pas émise ;
- **tous les montants sont hors taxes** (bandeau en haut) : l'encaissé et le reste à encaisser sont ramenés en HT au taux de leur facture ; une note de frais parking ou « autre » compte pour son montant HT (TTC − TVA saisie, sinon TTC / 1,2 avec un avertissement « HT estimé ») ;
- la mention « Carburant et péages : estimés ; le relevé de carte carburant les remplacera » ;
- trois graphiques : répartition des coûts, résultat par camion (barre à droite = gain, à gauche = perte, valeur écrite), tendance sur les six dernières semaines (survolez la courbe), sans semaine antérieure à la première activité ; l'écran s'ouvre sur le mois en cours.
**Pour tester le prévu** (compte `exploitation@`) : **Missions → Nouvelle mission** : en bas du formulaire, « Transport prévu » (kilomètres de l'aller, jours, péages et frais de tout le trajet, et le mode de **retour** : à vide par défaut, chargé ou taux moyen ; le retour est ajouté au calcul à partir des km d'aller et s'affiche sur sa propre ligne dans « Résultat de gestion »). Avec `compta@` ou `admin@`, un menu permet aussi de reprendre un **calcul de trajet** enregistré dans « Prix de revient » : ses valeurs complètent les champs laissés vides.
**Pour tester le réel** : une mission livrée par un conducteur garde les km du GPS, ses jours, son camion et sa remorque. Ouvrez la mission (volet de droite) : tableau **Transport prévu / réel** et bouton **Corriger le transport** (exploitation) ; la compta le fait depuis l'onglet « Par mission » ou l'encart « Livré mais pas encore facturé » (bouton **Transport**). Effacer la valeur réelle revient au prévu.
**Relevé GPS incomplet** (coupure en route, mission reprise par un autre, livrée au bureau sans relevé) : la mission porte l'étiquette « **Km à vérifier** » : les km prévus sont comptés en attendant, et l'écran montre ceux que le GPS a vus. Corrigez le transport pour l'enlever.
**Deux conducteurs, ou deux camions, dans la même journée** : les jours du conducteur se saisissent à part de ceux du camion (**Corriger le transport → Jours du conducteur**). Vide, ce sont les mêmes.
**Chargement groupé étalé** : une mission du lundi au mercredi groupée avec une autre du mardi au jeudi compte 4 jours, du premier départ à la dernière livraison.
**Camion retiré** : passez un camion en « Retiré ». Ses coûts des mois précédents restent dans le résultat.
**Plusieurs missions dans la même journée** : mettez **0 jour** aux suivantes, la journée du camion n'est alors comptée qu'une fois. Même chose quand une mission de plusieurs jours commence le jour où la précédente se termine. Si des jours sont comptés en trop, un avertissement en haut de l'écran donne le camion, les dates et les missions ; il disparaît dès que les jours réels sont corrigés.
**Pour tester le coût d'une intervention** : le parc ouvre une panne ou une demande de maintenance, clique **Clôturer** et renseigne « Coût de l'intervention HT » (facultatif) ; il remplace l'entretien estimé du véhicule dans la période, jamais en plus. Ce coût n'est visible ni de l'exploitation ni du conducteur.
**Données de démonstration** : `./demarrer.sh` charge trois semaines de missions livrées, des factures groupées, une facture sans mission, un avoir, des règlements, deux interventions chiffrées, un camion à l'arrêt (T-1198, immobilisé) et des missions livrées pas encore facturées.
**Droits** : COMPTA et SUPER_ADMIN seulement (le détail laisse deviner les coûts du personnel) ; 403 pour tous les autres rôles et pour le conducteur.

---

## 9. PARTIE G – Administration (compte `admin@`)

### G1. Paramètres de la société
**Faites** : **Paramètres → Société** : raison sociale, forme juridique, capital, SIRET, RCS, n° TVA, adresse, IBAN, BIC, pénalités de retard, escompte, indemnité de recouvrement.
**Vous devez voir** : ces informations apparaissent sur les PDF de factures **émises après** la modification (une facture déjà émise garde son PDF d'origine). Un champ vidé revient à « À COMPLÉTER ».
**Droits** : seul l'administrateur voit et modifie cet onglet.

### G2. Paramètres de notation
**Faites** : **Paramètres → Notation** (voir D9).

### G2 bis. Utilisateurs et rôles
**Faites** : **Paramètres → Utilisateurs et rôles**. Créez un utilisateur « Exploitation » (prénom, nom, e-mail, rôle) : un **code d'activation** s'affiche une seule fois. Changez son rôle (Modifier), désactivez-le, puis réactivez-le. Cliquez sur **Réinitialiser le mot de passe** : un nouveau code s'affiche.
**Vous devez voir** : un compte désactivé ne peut plus se connecter (ses sessions sont fermées) ; après une réinitialisation, l'ancien mot de passe ne marche plus. Sur **votre propre ligne**, aucune action n'est proposée (on ne se retire pas ses droits). Changer un rôle **ferme les sessions** de la personne : elle se reconnecte avec ses nouveaux droits. Un compte conducteur renvoie vers sa fiche (« Voir la fiche »). Il reste **toujours au moins un administrateur actif**, même si deux administrateurs se retirent leurs droits en même temps.
**Journal d'audit** : chaque création, changement de rôle, désactivation y figure.

### G2 ter. Documents : seuils d'alerte et blocage
**Faites** : **Paramètres → Documents**. Pour le permis C+E, décochez « Seuils par défaut » et choisissez J-20, J-5, jour J ; enregistrez. Activez « Bloque » pour la FCO.
**Vous devez voir** : un permis qui expire dans 45 jours n'alerte plus (les autres types gardent J-90, J-60, J-30, J-7, jour J) ; les alertes déjà ouvertes sont recalculées tout de suite. Un conducteur sans FCO valide ne peut plus **démarrer son service** (« FIMO / FCO : document manquant » ou « document expiré »). Recochez « Seuils par défaut » et désactivez le blocage pour revenir à la situation de départ.

### G2 quater. Catégories de frais
**Faites** : **Paramètres → Frais** : ajoutez « Lavage du camion », renommez « Péage » en « Péage autoroute », désactivez « Parking ».
**Vous devez voir** : sur l'application du conducteur (note de frais), la liste reflète ces choix ; une note déjà saisie suit le nouveau nom. Une catégorie déjà utilisée **ne se supprime pas** (on la désactive) ; une catégorie jamais utilisée peut l'être. Dans le résultat de gestion, une catégorie ajoutée s'ajoute aux coûts, sauf si vous cochez qu'elle est **déjà comprise** dans l'estimation (gazole pris à l'étranger, péage, repas) : elle serait sinon comptée deux fois. Si le serveur est injoignable, l'application garde la liste d'origine.

### G2 quinquies. Check-lists d'état des lieux
**Faites** : **Paramètres → États des lieux** : ajoutez « Triangle et lampe présents » au camion, renommez un point de la remorque, changez l'ordre, retirez un point ; enregistrez.
**Vous devez voir** : à l'état des lieux suivant (application), la nouvelle liste s'affiche, dans cet ordre. Les états des lieux déjà faits gardent leurs libellés. Une liste ne peut pas être vide ni contenir deux fois le même point.

### G2 sexies. Modèles de documents
**Faites** : **Paramètres → Modèles de documents** : changez le message d'envoi de la facture (variables `{document}`, `{numero}`, `{client}`), puis envoyez une facture émise (compta). Ajoutez un texte au pied de page des devis. Essayez d'enlever la ligne des **pénalités de retard** du pied de page des factures.
**Vous devez voir** : l'e-mail (Mailpit, http://localhost:8025) reprend votre message ; le PDF d'un devis porte votre texte ; l'enregistrement est **refusé** si une mention légale obligatoire (pénalités, indemnité de recouvrement, escompte) disparaît ou si une variable est inconnue. « Remettre le texte d'origine » restitue les textes d'avant.

### G2 septies. Données personnelles
**Pourquoi** : la loi (RGPD) demande de ne pas garder les données plus longtemps que nécessaire. Les durées proposées sont prudentes ; faites-les valider par un conseil en protection des données.
**Faites** : **Paramètres → Données personnelles**.
1. Changez une durée, enregistrez. L'effacement se fait tout seul, une fois par jour.
2. Ouvrez la fiche d'un conducteur **sorti** → menu **…** → **Anonymiser**. Avant la durée prévue, le logiciel demande une confirmation de plus.
**Vous devez voir** : le nom, les coordonnées, les documents, les notes RH et les messages ont disparu ; les missions, lettres de voiture et factures restent, sans son nom. **Cette action ne s'annule pas** : essayez-la seulement avec des données de démonstration. Un conducteur actif ne propose pas ce menu.
**Note RH supprimée** : son texte disparaît aussi du journal d'audit.

### G3. Journal d'audit
**Pourquoi** : savoir **qui a fait quoi et quand**, en cas de litige.
**Faites** : **Journal d'audit** (visible de l'administrateur seul) : filtrez par date, utilisateur, type d'objet, opération ; exportez en **CSV** (refusé au-delà de 20 000 lignes ; l'export est lui-même journalisé).
**Vous devez voir** : les actions de vos tests (création d'un matériel, recalcul d'une note, affectation forcée…), avec l'« avant / après ». Les **positions GPS n'y figurent jamais**.

---

### G4. Mode production (pour la personne qui installe le site)
**Pourquoi** : la version en ligne ne doit contenir ni donnée ni mot de passe de démonstration, et doit survivre à une panne.
**Faites** : suivez `docs/DEPLOIEMENT.md` sur le serveur, puis cochez sa dernière partie, « À vérifier avant l'ouverture ».
**Vous devez voir** :
- le site refuse de démarrer si un secret manque, est resté à sa valeur d'exemple, ou si un réglage de démonstration est actif ; le message cite la ligne à corriger, jamais sa valeur ;
- la base est vide : aucun conducteur, aucune facture ; seuls les points de contrôle des états des lieux et les taux publics 2026 (« à vérifier ») sont déjà là ;
- une facture ne peut pas être émise tant qu'une mention légale est « À COMPLÉTER » (en démonstration, la mention reste visible sur le PDF) ;
- `./production.sh essai-restauration` se termine par « Essai réussi » ;
- `./production.sh etat` montre la version installée et la date des dernières sauvegardes ; une copie abîmée est annoncée là et dans « À traiter » ;
- `./production.sh restaurer` montre la date de la sauvegarde avant de demander confirmation ; la base actuelle est mise de côté, pas effacée ;
- une mise à jour qui échoue remet toute seule la version d'avant, avec les données d'aujourd'hui, et le dit à la fin ;
- pendant un redémarrage, les visiteurs lisent « Le site revient dans un instant » au lieu d'une page d'erreur ;
- `./controles.sh securite` se termine par « Tout est bon » (pour la personne qui développe ; choix de sécurité expliqués dans `docs/DECISIONS.md`) ;
- si une sauvegarde manque, l'administrateur le lit sur son tableau de bord, dans « À traiter » ;
- l'application Android de production n'a plus le lien « Adresse du serveur », et refuse toute connexion sans HTTPS ; sa version est écrite en bas du profil.
**Photos** : ajoutez une grande photo (plus de 2 Mo) à un camion ou à une charge : elle est réduite à 1 600 pixels avant l'envoi. Un PDF part tel quel.

---

## 10. PARTIE H – Vérifier les droits (très important)

Le serveur refuse ce qui n'est pas autorisé, même si on connaît l'adresse de la page. Testez en vous connectant tour à tour avec chaque compte :

| Test | Compte | À faire | Résultat attendu |
|---|---|---|---|
| H1 | `exploitation@` | Ouvrez `http://localhost:5173/notation`, puis `/journal-audit`, `/factures` | Page refusée ou absente du menu |
| H2 | `rh@` | Ouvrez `/factures`, `/camions`, `/parametres?onglet=societe` ou `?onglet=utilisateurs` | Refusé (les onglets d'administration n'apparaissent pas ; l'API répond 403) |
| H3 | `parc@` | Cherchez les **notes RH**, la **notation**, les **factures** | Introuvable |
| H4 | `compta@` | Ouvrez un contrat LLD / LOA | Lecture seule, aucun bouton de modification |
| H5 | `exploitation@` | Ouvrez **Matériels** | Liste lisible, **aucun** bouton « Nouveau », « Affecter », « Contrôle » |
| H6 | `m.martin@` (mobile) | Cherchez notes, avertissements, notation | **Rien** de tout cela |
| H7 | `m.martin@` | Essayez de vous connecter au **back-office** | Connexion impossible ou aucun accès : le conducteur n'a que l'application mobile |
| H8 | `admin@` | Tout ouvrir | Tout est accessible |

---

## 11. Comportements « réalité » à tester si vous avez le temps

- **Deux appareils pour un conducteur** : connectez le même conducteur sur deux téléphones ; démarrez le service sur l'un ; l'autre peut mettre en pause, reprendre ou terminer, mais **seul le premier envoie le GPS**.
- **Couper le réseau** : mettez le téléphone en mode avion pendant un service. Le bandeau « **Hors ligne : … en attente** » dit ce qui n'est pas encore parti (positions, pause, reprise, fin de service, SOS) ; au retour du réseau, tout part seul, dans l'ordre. (Les autres envois — démarrage, étapes de mission, notes de frais, congés — n'ont pas encore de file d'attente : le **mode hors ligne complet viendra plus tard**.)
- **Camion déjà pris** : essayez de choisir, côté conducteur, un camion déjà affecté à un autre : refusé (l'exploitation peut forcer).
- **Document expiré** : un document expiré donne une alerte, mais **ne bloque pas** le conducteur (sauf si le blocage est activé pour ce type).
- **Session fermée ailleurs** : connectez `exploitation@` sur deux navigateurs, son activé, et déconnectez-vous sur l'un. En moins de 15 secondes, l'autre affiche « **Votre session a été fermée** », prévient qu'il ne reçoit plus les SOS et sonne. Conseil : un compte par personne.
- **À deux sur la même fiche** : ouvrez **Modifier** sur un client dans deux navigateurs ; changez le téléphone dans l'un, le contact dans l'autre : les deux changements sont gardés.
- **Rafraîchissement** : le back-office relit les données toutes les quelques secondes (SOS toutes les 5 s) : pas besoin de recharger la page.

---

## 12. Check-list finale (à cocher)

**Partie A – Premiers pas**
- [ ] A1 Connexion
- [ ] A1 bis Première connexion et mot de passe
- [ ] A2 Formation
- [ ] A3 Tableau de bord et « À traiter »
- [ ] A4 Cloche, son, recherche
- [ ] A4 bis Connexion coupée
- [ ] A5 Déconnexion

**Partie B – Mobile conducteur**
- [ ] B1 Connexion et formation
- [ ] B2 État des lieux
- [ ] B3 Démarrer le service et GPS
- [ ] B4 Mission par étapes
- [ ] B5 Lettre de voiture avec réserve
- [ ] B6 SOS
- [ ] B7 Messages
- [ ] B8 Congé, note de frais, panne
- [ ] B9 Fin de service, écran réduit, mode sombre
- [ ] B9 bis Empreinte ou visage, écran verrouillé et SOS
- [ ] B9 ter Photos retrouvées et effacées
- [ ] B10 Rien de confidentiel visible

**Partie C – Exploitation**
- [ ] C1 Carte live
- [ ] C2 Affectations (dont forçage)
- [ ] C3 Missions
- [ ] C3 bis Mètres de plancher et groupage
- [ ] C4 SOS (prise en charge, clôture)
- [ ] C5 Messagerie
- [ ] C6 États des lieux

**Partie D – RH**
- [ ] D1 Création d'un conducteur
- [ ] D2 Fiche conducteur
- [ ] D3 Documents et alertes
- [ ] D4 Congés
- [ ] D4 bis Compteur de congés
- [ ] D5 Planification FCO
- [ ] D6 Rendez-vous
- [ ] D7 Avertissements
- [ ] D8 Notes RH
- [ ] D9 Notation

**Partie E – Parc**
- [ ] E1 Camions et remorques
- [ ] E2 Pannes et maintenance
- [ ] E3 LLD / LOA
- [ ] E4 Matériels

**Partie F – Commerce**
- [ ] F1 Lettres de voiture
- [ ] F2 Clients et contrats
- [ ] F3 Devis vers facture
- [ ] F4 Facture, émission, PDF
- [ ] F5 Paiements et avoirs
- [ ] F5 bis Relances
- [ ] F6 Notes de frais
- [ ] F6 bis Charges de la société
- [ ] F6 ter Comptabilité : export du mois (et Pennylane si le jeton est posé)
- [ ] F7 Prix de revient
- [ ] F7 bis Kilomètres automatiques depuis les adresses
- [ ] F8 Résultat de gestion (estimé)

**Parties G et H – Administration et droits**
- [ ] G1 Société
- [ ] G2 Notation (paramètres)
- [ ] G2 bis à septies Utilisateurs, documents, frais, états des lieux, modèles, données personnelles (paramètres)
- [ ] G3 Journal d'audit
- [ ] G4 Mode production (à l'installation du site)
- [ ] H1 à H8 Droits par rôle

---

## 13. Signaler une anomalie

Pour chaque problème, notez :
1. Le **numéro du test** (par exemple « E4, étape 4 »).
2. Le **compte** utilisé et l'écran (back-office ou mobile).
3. Ce que vous **attendiez** et ce que vous avez **vu** (une capture d'écran aide beaucoup).
4. Si le problème se reproduit en repartant de données neuves (§ 2.2).

## 14. Ce qui n'est pas encore dans cette version (prévu plus tard)

Notifications « push » sonores sur téléphone fermé, mode hors ligne complet, facturation électronique, double authentification,
publication sur les stores (App Store / Google Play), exports CSV (sauf le journal d'audit), archivage automatique des notifications lues après 30 jours.
L'application iPhone est prévue (code compatible) mais **n'a pas été testée**.
