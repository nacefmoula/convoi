# MOBILE_DESIGN.md — Application conducteur Convoi
Complète DESIGN.md et ONBOARDING.md. À lire avant toute modification de `mobile/`.
Objectif : une app professionnelle, lisible et utilisable sur tout appareil (petit téléphone, grand téléphone, tablette de cabine en paysage, pliable), claire ou sombre, texte agrandi.

## 1. Règles d'adaptation (sources : docs Flutter + Material 3 + Android large screens)

1. **Mesurer la fenêtre, pas l'appareil.** Utiliser `MediaQuery.sizeOf(context)` (fenêtre entière) ou `LayoutBuilder` (espace local). Ne JAMAIS tester « est-ce une tablette ». Le mode multi-fenêtre et le pliable rendent la taille physique trompeuse.
2. **Trois classes de largeur (Material 3)** : Compact < 600 dp, Medium 600–840 dp, Expanded ≥ 840 dp. Créer UN helper `WindowSize` (enum compact/medium/expanded) et l'utiliser partout. Aucun nombre de colonnes codé en dur : `SliverGridDelegateWithMaxCrossAxisExtent` ou calcul depuis la largeur.
3. **Navigation adaptative** : barre en bas en Compact ; rail latéral en Medium/Expanded (3 à 7 destinations, même place sur tous les écrans). Mêmes destinations partout.
4. **Dispositions canoniques** : liste-détail (missions : liste à gauche, détail à droite sur tablette, écrans séparés sur téléphone) ; panneau secondaire (carte + infos) ; flux simple en Compact. Tout ce qui est visible en Expanded doit rester atteignable en Compact (un tap de plus, jamais supprimé).
5. **Ne pas verrouiller l'orientation.** Tablette de cabine = souvent paysage. Conserver l'état à la rotation, au redimensionnement et au pliage (service en cours, brouillon d'état des lieux, formulaire de congé).
6. **Largeur de lecture maximale** : sur grand écran, contenu centré avec `maxWidth` (≈ 640 dp pour formulaires, ≈ 1100 dp pour tableaux de bord) au lieu d'étirer.
7. **Boîtes de dialogue** : plein écran en Compact, modale centrée en Medium/Expanded.
8. **SafeArea partout** (encoche, barre de gestes, coins arrondis), clavier qui ne masque jamais le champ actif ni le bouton d'envoi (`resizeToAvoidBottomInset`, défilement).
9. **Découper les widgets** : un écran = un petit nombre de widgets réutilisables (carte mission, ligne document, bandeau d'état) ; pas de gros `build` de 400 lignes.

## 2. Accessibilité et confort (non négociable)

- Cibles tactiles ≥ 48×48 dp (Android) / 44 pt (iOS), 8 dp d'espace entre deux cibles ; 56 dp pour les actions de conduite et de cabine (gants, secousses).
- Contraste texte ≥ 4,5:1 (3:1 pour grand texte), y compris soleil direct et mode sombre ; ne jamais coder un statut par la couleur seule (couleur + icône + texte).
- **Texte agrandi** : l'app doit rester correcte à l'échelle système 1,3× et utilisable à 2,0× (pas de texte coupé, pas de débordement jaune/noir Flutter, défilement possible).
- Libellés pour lecteur d'écran (`Semantics`) sur tout bouton-icône ; ordre de focus logique.
- Mode sombre complet (jamais de blanc pur éclatant la nuit) + suivi du réglage système.
- Mouvement réduit respecté ; retour tactile (vibration légère) sur actions critiques.
- Formulaires : libellé toujours visible (pas seulement un placeholder), erreur sous le champ, clavier adapté (numérique pour km, e-mail…), saisie sans accent facile.
- Conformité : l'Acte européen sur l'accessibilité est en vigueur depuis juin 2025 ; viser WCAG 2.2 AA pour les écrans principaux.

## 3. Sécurité routière (spécifique conducteur)

- Au-dessus de 10 km/h : écran réduit (grosses infos : mission en cours, prochaine étape, SOS, pause) ; saisie et photos bloquées.
- Aucune interaction nécessitant la lecture prolongée en roulant ; messages lus à l'arrêt.
- Écran allumé pendant le service (`wakelock`), luminosité confortable, mode « conduite » sombre automatique la nuit.

## 4. Fonctionnalités des apps conducteurs de qualité (à retenir)

Les apps les mieux notées par les chauffeurs ne sont pas celles qui ont le plus de fonctions : ce sont celles qui rendent les gestes quotidiens (documents, informations clés) fluides et fiables, même hors ligne.

**P0 — pour la démo de vendredi (déjà largement présent, à fiabiliser et à rendre adaptatif)**
- Écran d'accueil « Ma journée » : service (démarrer/pause/fin), prochaine mission, alertes, messages non lus.
- Missions : liste + détail (adresses, horaires, contact, consignes, bouton navigation GPS externe, appel d'un tap).
- Lettre de voiture : scan photo avec recadrage automatique, réserves, signature.
- État des lieux : 4 photos + signature, brouillon conservé.
- SOS (appui long) toujours accessible.
- Mode hors ligne visible : bandeau « Hors ligne – X actions en attente », file d'envoi, reprise automatique.

**P1 — après la démo (valeur forte)**
- Notifications push (nouvelle mission, message, alerte document) avec son/vibration ; canaux Android par importance.
- Navigation poids lourd (lien vers une app dédiée avec les coordonnées de livraison) et ETA partagée avec l'exploitation.
- Statuts de mission en un geste (en route → arrivé → chargé → livré) avec horodatage automatique.
- Partage d'un lien de suivi au client (page publique, sans compte).
- Coffre de documents du conducteur (permis, FCO, carte conducteur) avec échéances et rappels.
- Notes de frais avec photo du justificatif et catégories.
- Temps de conduite / repos : affichage et rappels (lecture des données du tachygraphe seulement si une intégration est décidée, pas de saisie manuelle fantaisiste).
- Recherche rapide, favoris (adresses fréquentes), historique des missions.
- Biométrie pour rouvrir l'app, verrouillage auto, déconnexion par appareil.
- Langues (FR par défaut ; prévoir i18n : RO, PL, PT… utiles pour chauffeurs étrangers), tailles de texte réglables dans l'app.

**P2 — plus tard**
- Raccourcis écran d'accueil / widgets, commande vocale simple (« j'ai fini la livraison »).
- Retours qualité conducteur (suggestions), conseils d'éco-conduite si données disponibles.
- Mode kiosque pour tablette de cabine (verrouillée sur l'app).

## 5. Matrice de tests (obligatoire avant livraison)

Émulateurs/configs à vérifier (une seule instance à la fois, la machine manque de mémoire) :
1. Petit téléphone 360×640, échelle de texte 1,0 et 2,0.
2. Téléphone courant ~412×915, clair puis sombre.
3. Tablette 10" en paysage (1280×800) : rail + liste-détail.
4. Redimensionnement à chaud / rotation pendant un service actif : l'état est conservé.
5. Écran de saisie avec clavier ouvert : bouton d'envoi visible.

Préférer des **tests de widgets à plusieurs tailles** (`tester.view.physicalSize`, `textScaleFactor`) et quelques captures d'essai plutôt que des parcours complets à l'émulateur : c'est plus rapide et bien moins coûteux.

## 6. Définition de « terminé »

- Aucun `RenderFlex overflow` dans la matrice de tests.
- Aucune cible tactile < 48 dp (test automatisé via `meetsGuideline(androidTapTargetGuideline)` et `labeledTapTargetGuideline`).
- Contraste vérifié sur les 6 statuts principaux en clair et sombre.
- `flutter analyze` propre, tests existants toujours verts.
- Captures avant/après dans `docs/captures/responsive/`.
