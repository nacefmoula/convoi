# DESIGN_PREMIUM.md — Le niveau « waouh » sans risque
Complète DESIGN.md, ONBOARDING.md et MOBILE_DESIGN.md. Règle d'or : on ne rajoute pas de fonctions ; on rend irréprochables les moments que le client verra.

## 1. Principes retenus (Apple HIG, Uber Freight, transporteurs)
- **Clarté, déférence, profondeur (Apple)** : l'interface sert le contenu sans le concurrencer ; hiérarchie nette ; peu de bordures, d'ombres et de dégradés ; la couleur d'accent signale ce qui est interactif.
- **Retour clair à chaque geste (Apple)** : toute action donne un signal visible (état du bouton, changement de contenu, confirmation) et, sur les actions importantes, un retour haptique léger.
- **Cohérence par composants réutilisables (Uber Freight)** : un seul bouton, une seule carte, une seule pastille de statut, partout, avec les mêmes marges. Les incohérences viennent de composants qui se ressemblent presque.
- **Concevoir avec les conducteurs** : tester avec de vrais conducteurs de Convoi avant la version finale (gants, soleil, mauvais réseau). À proposer au client comme étape suivante.
- **Hors ligne d'abord** pour les apps de conducteurs professionnelles (positions, preuves de livraison).

## 2. Les 8 moments à rendre parfaits (dans l'ordre de la démo)
1. **Ouverture de l'app** : écran de lancement avec le logo, transition douce vers « Ma journée ». Pas de flash blanc en mode sombre.
2. **Ma journée** : une seule carte héros (prochaine mission), grosse typographie, un seul bouton principal. Squelettes de chargement (pas de roue qui tourne).
3. **Démarrer le service** : retour haptique, animation courte (≤ 250 ms) de passage « En service », indicateur GPS discret.
4. **Étapes de mission** : le bouton unique « étape suivante » change de libellé et de couleur à chaque étape ; l'heure apparaît dans « Avancement » avec une petite animation d'entrée.
5. **Lettre de voiture** : cadrage guidé, bouton de capture énorme, aperçu net, réserve en un tap, confirmation « Envoyée au bureau ».
6. **Livraison terminée** : écran de réussite sobre (coche animée, résumé, heure), puis retour à la prochaine mission.
7. **SOS** : appui long avec jauge de progression visible, vibration, confirmation claire ; côté back-office, bannière rouge + son.
8. **Back-office « Ma journée »** : « À traiter » en tête, compteurs justes, centre de notifications fiable (section 4), carte en direct.

## 3. Règles de finition (à appliquer partout)
- **États vides** : une phrase utile + une action (« Aucune mission aujourd'hui. Consultez vos congés »).
- **Erreurs humaines** : dire ce qui s'est passé et quoi faire, jamais un code technique.
- **Animations** : 150–250 ms, courbes douces, désactivées si « réduire les animations » est actif.
- **Retour haptique** : léger sur validation, plus marqué sur SOS et fin de service.
- **Tirer pour rafraîchir** sur les listes ; glissement latéral pour actions secondaires (jamais pour les actions destructrices sans confirmation).
- **Typographie** : Inter, 3 tailles de titre maximum, corps ≥ 16 sp, chiffres tabulaires pour heures/km.
- **Icônes** : un seul jeu (Lucide), épaisseur constante.
- **Accessibilité** : cibles ≥ 48 dp (56 dp conduite), contraste ≥ 4,5:1, statut = couleur + icône + texte.

## 4. Centre de notifications du back-office (bonnes pratiques)
- Le **badge** indique le nombre de non lues, et il baisse dès qu'on ouvre ou marque une notification (même source de vérité pour la cloche, le menu et la liste).
- **Lue / non lue** : un seul signal discret (point + titre en gras → normal quand lue).
- Actions : « Tout marquer comme lu », « Supprimer » par ligne, « Supprimer les lues ». Filtres : Toutes / Non lues.
- Les alertes critiques (SOS) ne disparaissent pas tant qu'elles ne sont pas traitées.
- Archivage automatique des lues après 30 jours (après la démo).
- Chaque utilisateur a son propre état de lecture (vérifier le modèle de données).

## 5. Outils utiles
