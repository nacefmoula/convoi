# Convoi – Guide UI/UX (back-office et application conducteur)

À lire avant toute tâche d'interface. Ce guide prime sur les choix par défaut d'Ant Design
et de Flutter. Il reste fidèle à la charte Convoi (logo, bleu, rouge, or, noir).

---

## 1. Principes

1. **Chaque écran répond à « que dois-je faire maintenant ? ».** Un chiffre ou une alerte
   correspond à une personne qui doit agir : un écart de mission concerne l'exploitation,
   une panne concerne le parc, un document expiré concerne la RH. On affiche l'action
   à côté de l'information (bouton « Planifier FCO », « Affecter », « Relancer »).
2. **L'exception d'abord, le normal en retrait.** Ce qui va bien est discret (gris, vert
   léger). Ce qui demande une action ressort (or, rouge). Si tout est rouge, plus rien
   ne l'est : le rouge est réservé à l'expiré, au SOS, à la réserve et au GPS coupé.
3. **Jamais la couleur seule.** Tout statut = couleur + icône + texte. Les daltoniens
   (environ 8 % des hommes) et les écrans de cabine en plein soleil doivent comprendre.
4. **Une seule façon de faire chaque chose.** Mêmes statuts, mêmes libellés, mêmes icônes,
   mêmes emplacements de boutons sur tous les écrans, web et mobile.
5. **La carte et la liste ensemble.** L'exploitation travaille avec une liste à côté d'une
   carte en direct, pas sur deux pages séparées.
6. **Mobile : lisible en 2 secondes.** Le conducteur comprend l'état de l'écran d'un coup
   d'œil, avec de grosses cibles tactiles et presque rien à lire pendant la conduite.

---

## 2. Identité et couleurs

### Logo
- `logo-convoi.png` sur fond clair, `logo-convoi-blanc.png` sur fond noir ou bleu.
- Zone de protection autour du logo : au moins la hauteur du « J ».
- Jamais déformé, recoloré ou posé sur une photo chargée.

### Palette (tokens)

| Token | Valeur | Usage |
| --- | --- | --- |
| `brand.blue` | #123CA3 | Actions principales, liens, élément actif, en-têtes de marque |
| `brand.blue.hover` | #0E3087 | Survol du bleu |
| `brand.blue.soft` | #E8EDF8 | Fonds d'éléments sélectionnés, badges « en cours » |
| `brand.red` | #E51B24 | Expiré, SOS, réserve, GPS coupé, suppression |
| `brand.red.soft` | #FDECEC | Fond des alertes rouges |
| `brand.gold` | #C99724 | Bientôt expiré (J-xx), avertissement, accents de marque |
| `brand.gold.soft` | #FAF3E3 | Fond des alertes or |
| `brand.gold.text` | #8A6514 | Texte or lisible sur fond clair (contraste AA) |
| `ink` | #111111 | Texte principal, menu latéral |
| `ink.2` | #4B5563 | Texte secondaire |
| `ink.3` | #8A93A3 | Texte tertiaire, placeholders |
| `line` | #E5E7EB | Bordures, séparateurs |
| `bg.page` | #F5F6F8 | Fond de page du back-office |
| `bg.card` | #FFFFFF | Cartes, tableaux, panneaux |
| `success` | #1F8A4C | Valide, livré, payé (usage discret) |
| `success.soft` | #E7F5EC | Fond des statuts positifs |
| `neutral.soft` | #F1F2F4 | Brouillon, inactif, hors service |

Règles :
- Le bleu est la couleur d'action. Un seul bouton principal bleu par zone.
- L'or sert aussi d'accent de marque (barre de l'élément actif, filet sous un titre),
  avec parcimonie.
- Texte or : toujours `brand.gold.text` sur fond clair, jamais #C99724 en petit texte.
- Le vert ne sert qu'aux statuts positifs, jamais aux boutons.

### Mode sombre (application mobile, et plus tard back-office)
- Fond #0F1115, surfaces #171A21, bordures #262B35, texte #F3F4F6 / #A7B0C0.
- Bleu d'action `brand.blue.dark` : **#4469D6**. Rouge #FF4D55. Or #E0B048.
  Dérogation à la charte (bleu #123CA3), pour le contraste : texte blanc dessus 4,96:1 (≥ 4,5:1), contre le fond #0F1115 3,81:1
  et contre les surfaces #171A21 3,51:1 (≥ 3:1). L'ancien #4C74E0 donnait seulement 4,3:1 avec du blanc.
  Un bleu aussi sombre ne suffit pas pour du TEXTE bleu sur surface sombre (3,51:1) : les boutons-texte et les étiquettes « bleu »
  y prennent #9DB4F5 (7:1 sur #1B2747).

---

## 3. Typographie

- Police : **Inter** (installée localement, `@fontsource/inter` côté web, asset Flutter).
- Chiffres tabulaires (`font-variant-numeric: tabular-nums`) pour montants, kilométrages,
  heures et plaques, afin que les colonnes s'alignent.

| Rôle | Web | Mobile | Graisse |
| --- | --- | --- | --- |
| Titre de page | 24 px | 26 sp | 600 |
| Titre de section / carte | 16 px | 20 sp | 600 |
| Corps | 14 px | 17 sp | 400 |
| Secondaire | 13 px | 15 sp | 400 |
| Légende / libellé de colonne | 12 px, majuscules espacées +0.4 px | 13 sp | 500 |
| Grand chiffre (KPI) | 32 px | 40 sp | 600 |

---

## 4. Espacements, formes, ombres

- Grille de 4 px : 4, 8, 12, 16, 24, 32, 48.
- Rayons : 8 px (champs, boutons, cartes), 12 px (grands panneaux), pastilles 999 px.
- Ombre de carte : `0 1px 2px rgba(17,17,17,.06), 0 1px 3px rgba(17,17,17,.04)`.
  Pas d'ombre lourde. Les modales seules ont une ombre marquée.
- Densité back-office : lignes de tableau de 48 px (confortable) avec option « compact »
  à 40 px. Ne pas aérer au point de perdre la vue d'ensemble : un dispatcher doit voir
  au moins 12 à 15 lignes sans défiler sur un écran 1080p.

---

## 5. Système de statuts (composant unique `StatusTag`)

Toujours : pastille ou icône + libellé + couleur. Mêmes valeurs sur le web et le mobile.

| Famille | Statut | Couleur | Icône | Libellé |
| --- | --- | --- | --- | --- |
| Document | Valide | success | check | Valide |
| | Bientôt expiré | gold | clock | J-12 (nombre de jours) |
| | Expiré | red | alert-triangle | Expiré |
| | À planifier (FCO) | gold | calendar | À planifier |
| Conducteur | En service | blue | truck (pastille pleine) | En service |
| | En pause | gold | pause | Pause |
| | Hors service | neutral | moon | Hors service |
| | GPS coupé | red | signal-off | GPS coupé |
| Mission | À affecter | gold | user-plus | À affecter |
| | Prévue | blue (clair) | calendar | Prévue |
| | En cours | blue | navigation | En cours |
| | Livrée | success | check-circle | Livrée |
| | Annulée | neutral | x | Annulée |
| Lettre de voiture | À affecter | gold | inbox | À affecter |
| | Avec réserve | red | alert-octagon | Réserve |
| Facture | Brouillon | neutral | file | Brouillon |
| | Émise | blue | send | Émise |
| | En retard | red | clock-alert | En retard (J+x) |
| | Payée | success | check | Payée |
| Alerte | SOS | red, plein, icône blanche | siren | SOS |

Le SOS est le seul statut affiché en **plein** (fond rouge, texte blanc). Tous les autres
sont en fond doux + texte foncé de la même famille.

---

## 6. Iconographie

- Une seule bibliothèque : **Lucide** (web : `lucide-react`, Flutter : `lucide_icons`).
  Trait 1,75 px, 16 px dans le texte, 20 px dans les menus, 24 px sur mobile.
- Une icône = un sens, partout : camion = véhicule/service, document = papiers,
  boîte de réception = lettres de voiture, sirène = SOS, euro = facturation.

---

## 7. Back-office : structure

### Coquille
- **Menu latéral** 248 px, fond `ink`, logo blanc en haut (hauteur 40 px).
  Sections : Exploitation · Conducteurs & RH · Parc · Commerce · Administration, avec
  petits titres de section en `ink.3`, majuscules. Élément actif : fond blanc à 8 %,
  texte blanc, **barre or de 3 px à gauche**. Repliable en icônes (72 px).
  Rubriques non disponibles : masquées (section repliée « Bientôt » tout en bas).
  Pastille de compteur à droite des rubriques qui ont du travail en attente
  (Lettres de voiture 2, Alertes 7, Missions à affecter 1).
- **En-tête** 64 px, blanc, filet `line` en bas : fil d'Ariane, recherche globale
  (raccourci ⌘K / Ctrl+K : conducteur, camion, plaque, mission, facture), cloche
  d'alertes, menu utilisateur (nom, rôle, déconnexion).
- **Bandeau SOS** : si un SOS est ouvert, bandeau rouge plein sous l'en-tête sur toutes
  les pages, avec conducteur, nature, heure et bouton « Voir sur la carte ». Ne disparaît
  qu'à la prise en charge. C'est la seule alerte qui interrompt.

### En-tête de page
Titre + sous-titre d'une ligne (ce que montre la page, avec un chiffre : « 6 conducteurs,
2 documents à renouveler »), filtres rapides en pastilles en dessous, bouton principal
à droite (un seul bleu).

### Tableau de bord (W2) : « Ma journée »
1. Ligne de 4 à 5 cartes KPI : icône dans un rond doux, grand chiffre, libellé, tendance
   ou précision (« dont 1 expiré »), toute la carte cliquable vers la liste filtrée.
2. **« À traiter »** en premier, à gauche : liste d'actions classées (SOS, GPS coupé,
   lettres à affecter, documents expirés, missions sans conducteur), chacune avec son
   bouton d'action direct.
3. **Missions du jour** : frise horaire simple (heure, Lyon → Dijon, conducteur, statut).
4. Mini-carte live à droite, cliquable vers la carte complète.
Pas de camemberts décoratifs.

### Carte live / Exploitation (W3) : vue partagée
- Gauche (380 px) : liste des conducteurs filtrable (En service / Pause / Hors GPS /
  Alertes), chaque ligne : avatar, nom, camion + remorque, mission en cours, statut,
  « il y a 12 s ». Survol d'une ligne = marqueur mis en avant ; clic = zoom + panneau
  de détail (mission, trajet du jour, appeler, envoyer un message).
- Droite : carte plein écran, fond de carte clair et désaturé (CARTO Positron ou
  OSM avec filtre gris léger) pour que les marqueurs ressortent. Marqueur = pastille
  avec code camion, couleur du statut, flèche de direction si en mouvement.
  GPS coupé = marqueur gris barré + halo rouge. SOS = marqueur rouge pulsé.
- Rafraîchissement doux : les marqueurs glissent, la liste ne saute pas.
  Indicateur « Mis à jour il y a 4 s » discret.

### Tableaux (toutes les listes)
- Barre d'outils : recherche, filtres en pastilles, bouton « Effacer les filtres »,
  sélecteur de colonnes, export (plus tard), densité.
- En-têtes collants, libellés de colonne en légende (12 px, `ink.2`).
- Première colonne = l'objet, riche : avatar ou icône + nom en gras + info secondaire
  en gris dessous (e-mail, plaque, client). Moins de colonnes, plus de sens.
- Trajets toujours sous la forme « Lyon → Grenoble » avec horaires dessous.
- Montants et chiffres alignés à droite, chiffres tabulaires.
- Une action principale visible par ligne (« Affecter », « Rattacher »), les autres
  dans un menu « … ». Ligne entière cliquable vers la fiche.
- Sélection multiple : barre d'actions groupées qui apparaît en bas avec le nombre de
  lignes sélectionnées ; confirmation pour toute suppression.
- Filtres conservés quand on revient sur la page.
- États vides : illustration légère (icône Lucide 40 px dans un rond doux), une phrase,
  un bouton (« Aucune lettre à affecter. Tout est à jour. »).
- Chargement : squelettes de lignes, pas de spinner plein écran.

### Fiches (conducteur W5, camion W13)
- En-tête de fiche : photo ou avatar, nom, statut, infos clés en ligne (matricule,
  téléphone, camion actuel), actions à droite.
- Bandeau d'attention sous l'en-tête si un document est expiré ou bientôt expiré.
- Onglets ensuite. Documents en cartes ou tableau avec échéance colorée et aperçu de
  la copie au survol.

### Formulaires
- Une colonne, libellés au-dessus, champs larges. Regroupés en sections titrées.
- Validation au moment de quitter le champ, message sous le champ, en français clair.
- Bouton principal en bas à droite, « Annuler » à gauche de lui.
- Panneau latéral (drawer) pour créer rapidement sans quitter la liste.

### Facture (W24)
- Mise en page qui ressemble au PDF : en-tête société, client, lignes, totaux à droite.
- Lettres de voiture liées en vignettes cliquables.
- Statut et actions en haut (Émettre, PDF, Envoyer, Enregistrer un paiement, Avoir).

---

## 8. Application conducteur

### Règles d'or
- Lisible en **2 secondes**, réponse au toucher en moins de 0,25 s, indicateur de
  chargement au-delà de 2 s.
- Cibles tactiles : **56 dp minimum**, 64 dp pour les actions principales,
  espacement de 12 dp entre deux cibles. Utilisable avec des gants.
- Texte de corps 17 sp minimum, contraste AA, aucune information en gris clair.
- Un écran = une tâche. Pas de longs formulaires : étapes courtes, photos d'abord.
- Le bouton principal toujours au même endroit : en bas, pleine largeur, dans la zone
  du pouce (téléphone) ou à portée de main côté conducteur (tablette en paysage).

### Thème
- Mode sombre **par défaut en service**, automatique la nuit ; mode clair au choix.
- Barre d'état de l'application en haut, toujours visible : statut de service (pastille),
  GPS (actif / coupé), réseau (en ligne / hors ligne + nombre d'éléments en attente).

### Accueil (M4)
- Carte « Mon service » en haut : statut, camion + remorque, durée du service,
  bouton Pause / Fin.
- « Prochaine étape » en grand : mission en cours, adresse, heure, bouton
  « J'arrive / Livré ».
- Alertes personnelles (document J-12) en bandeau or, cliquable.
- Bouton **SOS** rouge, rond, toujours visible en bas à droite, appui long d'une
  seconde pour éviter les déclenchements accidentels, retour vibrant.

### Mode conduite (au-delà de 10 km/h)
- Écran réduit : statut, prochaine destination, heure prévue, bouton SOS. Rien d'autre.
- Texte très gros (prochaine destination 28 sp), aucune liste, aucun défilement,
  aucune animation.
- Les messages arrivent en son + bandeau « Nouveau message, lisible à l'arrêt ».

### Parcours photo (état des lieux, scan, réserve)
- Caméra plein écran avec cadre guide (« Face avant du camion »), compteur d'étapes
  (2 / 4), vignettes en bas, reprise possible.
- Scan de lettre de voiture : détection du cadre, recadrage auto, « + Page ».
- Signature sur toute la largeur de l'écran.

### Hors ligne
- Bandeau neutre « Hors ligne : 3 éléments seront envoyés au retour du réseau ».
- Chaque élément en attente a une petite icône nuage barré, qui devient une coche
  une fois envoyé. Ne jamais faire croire qu'un envoi a réussi.

### Tablette (paysage)
- Navigation en rail vertical à gauche (au lieu des onglets du bas).
- Deux colonnes : liste à gauche, détail à droite.

### Retours
- Succès : coche + vibration courte + message de 2 s (« Lettre de voiture envoyée »).
- Erreur : message clair + action (« Pas de réseau, envoi automatique plus tard »).

---

## 9. Microcopie (français)

- Vouvoiement côté conducteur, ton direct et respectueux. Phrases courtes.
- Verbes d'action sur les boutons : « Démarrer mon service », « Envoyer la lettre »,
  pas « OK » ni « Valider ».
- Dates : « aujourd'hui 14:00 », « demain 07:30 », « mar. 17/12 ». Durées : « il y a 2 min ».
- Montants : « 2 646,00 € », espaces insécables. Kilométrage : « 412 380 km ».
- Messages d'erreur : ce qui s'est passé + quoi faire, jamais de code technique.

---

## 10. Mouvement

- Transitions 150 à 200 ms, ease-out. Rien qui clignote, sauf le marqueur SOS (pulsation
  lente) et le bandeau SOS.
- Respecter « réduire les animations » du système.

---

## 11. Accessibilité (critères minimum)

- Contraste AA (4,5:1 texte, 3:1 éléments graphiques).
- Navigation clavier complète du back-office, focus visible (anneau bleu 2 px).
- Libellés accessibles sur toutes les icônes seules.
- Jamais la couleur seule (voir § 5).

---

## 12. Références

Inspirations à étudier : Onfleet (liste de routes à côté de la carte, affectation en
action principale), Samsara et Webfleet (outil conducteur « sans distraction »),
Linear (densité, raccourcis, finesse), Dashdoc (vocabulaire transport français).
Guides : Android for Cars « Driving UX » (lisibilité en 2 s, cibles tactiles), WCAG 2.1
critère 1.4.1 (couleur non utilisée seule).
