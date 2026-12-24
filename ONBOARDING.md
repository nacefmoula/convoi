# Convoi – Guide de première ouverture (formation intégrée)

À lire avec DESIGN.md. Objectif : qu'un conducteur ou un employé de bureau sache utiliser
l'outil sans formation en salle, en 3 minutes, et puisse revoir la formation à tout moment.

## Principes

1. **Court et sautable.** Chaque étape a « Passer » ; rien n'est bloquant sauf les
   autorisations indispensables (localisation, caméra, notifications) pour le conducteur.
2. **Expliquer avant de demander.** Avant chaque fenêtre d'autorisation du système, un
   écran Convoi explique pourquoi et quand elle sert. On ne demande jamais une autorisation
   sans contexte (sinon le conducteur refuse et l'application ne marche pas).
3. **Apprendre en faisant.** Après les écrans d'accueil, des bulles d'aide pointent les
   vrais boutons, la première fois qu'on arrive sur chaque écran (aide contextuelle).
4. **Une fois, puis à la demande.** L'état « déjà vu » est enregistré par compte (côté
   serveur) et par appareil. Profil > « Revoir la formation » relance tout.
5. **Mêmes mots que l'application.** Les libellés de la formation sont exactement ceux
   des boutons.

---

## A. Application conducteur

### A1. Déclenchement
- Après la première connexion réussie (activation du compte), avant l'accueil.
- Relance : Profil > Aide > « Revoir la formation », et « Rejouer » sur chaque bulle.
- Champ `onboardingCompletedAt` et liste `tipsSeen` sur le compte (API `/me/onboarding`).

### A2. Écrans d'accueil (5 écrans maximum, glisser ou « Suivant »)
Illustrations simples aux couleurs Convoi (icônes Lucide grand format dans un rond doux),
indicateur de progression en points, bouton « Passer » en haut à droite.

1. **Bienvenue chez Convoi, [Prénom]**
   « Cette application remplace le papier : vos missions, vos lettres de voiture, vos
   frais et vos congés au même endroit. » Bouton : « Commencer ».
2. **Votre service en 3 gestes**
   « 1. Choisissez votre camion et votre remorque. 2. Faites l'état des lieux si c'est
   un nouveau camion. 3. Appuyez sur Démarrer mon service. » Visuel : 3 étapes.
3. **Vos missions**
   « Le bureau vous envoie vos missions. À la livraison, scannez la lettre de voiture
   signée et signalez une réserve si la marchandise est abîmée. »
4. **En cas d'urgence**
   « Le bouton rouge SOS est en bas de l'écran, et en haut des formulaires. Appui long d'une seconde : votre
   position et l'alerte partent au bureau. Ajoutez des photos ensuite si vous pouvez. »
5. **Votre vie privée**
   « Vous êtes localisé uniquement pendant votre service, jamais chez vous ni pendant
   vos pauses. Appuyez sur Pause pour suspendre le suivi. Vos positions sont effacées
   après 60 jours. » Lien : « En savoir plus ».

### A3. Autorisations expliquées (écran Convoi, puis fenêtre du système)
Une autorisation par écran, dans cet ordre, au moment où elle sert si possible :

| Autorisation | Écran d'explication | Si refusée |
| --- | --- | --- |
| Localisation « Toujours » | « Pour que le bureau vous voie sur la carte pendant votre service, même écran éteint. Jamais hors service. » | Écran « Localisation requise » au démarrage du service, bouton « Ouvrir les réglages » avec le chemin exact |
| Notifications | « Pour recevoir les messages du bureau avec un son, même téléphone verrouillé. » | Bandeau or sur l'accueil « Notifications désactivées », lien réglages |
| Caméra | Demandée au premier scan ou état des lieux : « Pour photographier le camion et scanner les lettres de voiture. » | Message clair + lien réglages |
| Économie de batterie (Android) | « Pour que le suivi ne s'arrête pas en route, autorisez Convoi à fonctionner en arrière-plan. » | Bandeau or dans Profil |

### A4. Bulles d'aide (coach marks) la première fois sur chaque écran
Fond assombri, bouton réel mis en valeur, bulle avec texte court, « Compris » et
« Passer l'aide ». Jamais pendant la conduite (au-delà de 10 km/h : reportées).

| Écran | Élément pointé | Texte |
| --- | --- | --- |
| Accueil | Carte « Mon service » | « Votre statut et votre camion. Démarrez et terminez votre service ici. » |
| Accueil | Bouton SOS | « En cas d'urgence : appui long d'une seconde. » |
| Accueil | Barre d'état (GPS / réseau) | « Vert : tout fonctionne. Un nuage barré : hors ligne, vos envois partiront plus tard. » |
| Démarrer le service | Choix du camion | « Choisissez votre tracteur. Un camion déjà pris par un collègue n'apparaît pas. » |
| État des lieux | Compteur de photos | « 4 photos : avant, arrière, gauche, droite. Ajoutez une photo pour chaque dégât. » |
| Missions | Première mission | « Touchez une mission pour voir l'adresse et l'heure. » |
| Scan | Bouton « + Page » | « Une photo par page de la lettre de voiture. Cadrez bien le document. » |
| Livraison | Case « Réserve » | « Cochez si le destinataire a écrit une réserve. Photo et motif obligatoires. » |
| Profil | Documents | « Vos papiers et leurs dates. Un document bientôt expiré passe en or. » |

### A5. Service d'essai (facultatif mais recommandé)
À la fin des écrans d'accueil : « Voulez-vous faire un essai de 2 minutes ? »
- Mode **Démo** clairement signalé (bandeau or « Mode essai : rien n'est envoyé au bureau »).
- Mission fictive « Essai : Dépôt → Client test », faux camion « ESSAI-01 ».
- Le conducteur démarre le service, prend une photo, scanne une feuille quelconque,
  coche une réserve, termine. Aucune donnée réelle envoyée, aucune position enregistrée.
- Fin : « Bravo, vous êtes prêt. » + coche + bouton « Aller à l'accueil ».

### A6. Aide permanente
Profil > Aide :
- « Revoir la formation »
- Fiches courtes (une par tâche, 3 à 5 étapes illustrées) : démarrer mon service,
  faire un état des lieux, scanner une lettre de voiture, déclarer une panne,
  demander un congé, ajouter une note de frais, que faire en cas de SOS.
- « Appeler l'exploitation » (numéro paramétré dans le back-office).

---

## B. Back-office web

### B1. Bienvenue (première connexion de chaque compte)
Fenêtre centrée, logo, « Bienvenue, [Prénom] », rôle affiché, 3 points adaptés au rôle,
boutons « Faire la visite (2 min) » et « Plus tard ».

| Rôle | 3 points de bienvenue |
| --- | --- |
| Exploitation | Suivre les conducteurs sur la carte · Créer et affecter les missions · Rattacher les lettres de voiture |
| RH | Créer les conducteurs et leurs accès · Suivre les documents et leurs échéances · Gérer congés, RDV et avertissements |
| Parc | Gérer camions et remorques · Suivre les documents des véhicules · Traiter pannes et maintenance |
| Comptabilité | Clients et contrats · Devis et factures · Factures avec lettres de voiture jointes |
| Super-administrateur | Les comptes et les rôles · Les informations de la société pour les factures · Les paramètres d'alertes |

### B2. Visite guidée (bulles successives, 5 à 7 étapes par rôle)
Bibliothèque : `react-joyride` (ou équivalent), aux couleurs Convoi, numéro d'étape
« 2 / 6 », boutons « Précédent », « Suivant », « Terminer », touche Échap pour quitter.
Étapes communes : menu latéral, recherche Ctrl+K, cloche d'alertes, « À traiter » du
tableau de bord, menu utilisateur (où retrouver l'aide). Puis étapes du rôle, par
exemple pour l'exploitation : Carte live (liste + carte), bouton « Nouvelle mission »,
boîte « Lettres de voiture à affecter », bandeau SOS (expliqué avec un exemple fictif).

### B3. Liste « Premiers pas » (checklist)
Carte repliable en haut du tableau de bord tant qu'elle n'est pas terminée, avec barre
de progression. Chaque tâche est un lien direct et se coche toute seule quand c'est fait.
Exemple pour le super-administrateur :
1. Compléter les informations de la société (mentions de facture)
2. Créer les comptes du bureau
3. Créer un premier conducteur et lui donner son code d'activation
4. Ajouter un camion et une remorque
5. Créer une première mission
Exemple pour l'exploitation : affecter une mission · ouvrir la carte live · rattacher
une lettre de voiture.

### B4. Aide contextuelle
- Petite icône « ? » à côté des titres de pages complexes (factures, affectations),
  avec une explication de 2 lignes et un lien vers la fiche d'aide.
- États vides pédagogiques : « Aucune mission. Créez la première avec Nouvelle mission :
  le conducteur la verra aussitôt dans son application. »
- Menu utilisateur > « Aide et formation » : revoir la visite, fiches par tâche,
  raccourcis clavier.

---

## C. Mesure

Enregistrer (sans données personnelles) : formation terminée / passée, à quelle étape on
abandonne, service d'essai fait ou non. Sert à raccourcir ce qui n'est pas lu.

## D. Ordre de réalisation

1. Mobile : écrans d'accueil (A2) + autorisations expliquées (A3). Indispensable : sans
   autorisations bien demandées, l'application ne fonctionne pas.
2. Back-office : fenêtre de bienvenue (B1) + checklist « Premiers pas » (B3).
3. Mobile : bulles d'aide (A4) et aide permanente (A6).
4. Back-office : visite guidée (B2) et aide contextuelle (B4).
5. Mobile : service d'essai (A5).
