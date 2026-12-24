# PRIX_DE_REVIENT.md — Module « Prix de revient » (spécification)
Demande client du 17/12/2026. À montrer dimanche matin. Accès : SUPER_ADMIN et COMPTA uniquement (données sensibles : salaires, marges).
Avertissement à afficher dans l'écran : « Estimation de gestion. Les taux sociaux et fiscaux doivent être validés par votre expert-comptable. »

## 1. Méthode : la formule « trinôme » du CNR (référence du métier)
Le Comité National Routier décompose le coût d'un transport en trois termes :
- **CK — terme kilométrique (€/km)** : carburant + pneumatiques + entretien-réparations.
- **CC — terme conducteur** : salaire brut + charges patronales + frais de déplacement. Convoi raisonne en **jours** : coût conducteur / jour = coût annuel / jours travaillés (220 par défaut, paramétrable). Prévoir aussi un coût horaire (coût annuel / heures annuelles) pour plus tard.
- **CJ — terme journalier véhicule (€/jour)** : LOA/LLD tracteur + remorque, assurance, taxes (taxe à l'essieu…), stationnement, frais de structure (bureau, logiciel, comptable…) ramenés au véhicule.

**Coût d'un transport = CK × km totaux (en charge + à vide) + (CC + CJ) × jours mobilisés + péages + frais spécifiques du trajet.**

## 2. Données à saisir (back-office)
### 2.1 Paramètres entreprise (une fiche, historisée par année)
- Jours travaillés/an (220), heures/an.
- Frais de structure annuels (total, réparti sur le nombre de camions actifs).
- Taux de kilomètres à vide moyen de l'entreprise (défaut 15 %, à mesurer ensuite).
- Carburant : mode « live » ou « manuel », TVA récupérable (oui), remboursement partiel TICPE gazole (€/hl, paramétrable, à vérifier), remise carte carburant (%).
- Barème frais de route (CCN transport routier, IDCC 16) : repas, casse-croûte, découcher, grand déplacement — pré-remplis, modifiables, avec l'année et la source.
- Table des cotisations patronales (section 4).

### 2.2 Fiche coûts camion (une par tracteur, une par remorque)
- Mode de détention : LOA / LLD / achat (si achat : prix, durée d'amortissement, valeur résiduelle → €/an).
- Loyer mensuel, durée, date de fin (alerte de fin de contrat, cohérent avec W27).
- Assurance annuelle, taxes annuelles.
- Consommation (L/100 km) ; km annuels prévus.
- Pneus : coût d'un train complet et durée de vie (km) → €/km.
- Entretien-réparations : budget annuel OU €/km ; + **coûts réels** issus du module Maintenance existant (comparaison prévu/réel).

### 2.3 Fiche coûts conducteur (sur la fiche conducteur existante)
- Salaire brut mensuel, heures supplémentaires structurelles, primes (ancienneté, 13e mois, autres) → brut annuel.
- Avantages annuels (mutuelle part employeur, tickets, etc.).
- Frais de déplacement annuels estimés (nb de repas, découchers… × barème) OU saisie directe.
- Taux AT/MP propre à l'entreprise.
- Résultat : **coût employeur annuel** détaillé ligne par ligne, puis **coût par jour**.

## 3. Écrans
1. **Paramètres** → onglet « Prix de revient » (sections 2.1 et 4).
2. **Camion** → onglet « Coûts » : CK et CJ calculés, détail.
3. **Conducteur** → onglet « Coût employeur » : détail des cotisations, coût/an, coût/jour.
4. **Calculateur de trajet** (nouvel écran « Prix de revient » dans Commerce) : départ, arrivée, km aller (saisie ; calcul d'itinéraire plus tard), camion, conducteur, jours, péages, frais de route, **mode de retour** (section 5). Affiche : détail CK / CC / CJ / péages / frais, **prix de revient**, prix proposé, **marge en € et %**, seuil de rentabilité au km.
5. **Tableau de bord** : prix de revient au km et par jour, par camion et global ; évolution mensuelle (réel vs prévu quand les données réelles existent).
6. **Devis** : chaque ligne de transport peut être reliée à un calcul ; le devis affiche prix de revient, prix, marge ; alerte rouge si marge < 0, orange sous un seuil paramétrable. Le prix de revient n'apparaît **jamais** dans le PDF envoyé au client.

## 4. Charges patronales en détail
- Table paramétrable (année, libellé, taux employeur, assiette : totalité / plafonnée PMSS / tranche 1 / tranche 2, plafond) pré-remplie avec les taux 2026 (maladie, vieillesse plafonnée et déplafonnée, allocations familiales, AT/MP, FNAL, CSA, chômage, AGS, Agirc-Arrco T1/T2 + CEG/CET, formation, taxe d'apprentissage, prévoyance…).
- Calcul mensuel avec plafonds, puis annuel.
- La réduction générale des cotisations (dispositif dégressif, remplace la réduction Fillon en 2026) est complexe : champ « réductions/allègements (€/an) » saisi à partir du bulletin ou de l'expert-comptable. Pas de calcul automatique tant qu'il n'est pas validé.
- Chaque valeur montre sa source et sa date ; bouton « dupliquer pour l'année suivante ».

## 5. Aller-retour (bonne pratique)
Le CNR compte **tous** les kilomètres, en charge et à vide. Trois modes par trajet :
1. **Retour à vide** (défaut, le plus prudent pour une entreprise jeune) : le retour est entièrement dans le prix de revient de l'aller.
2. **Retour chargé** : le retour est rattaché à une autre mission/devis ; le coût est réparti au prorata des km (ou des jours) entre les deux.
3. **Taux moyen** : on applique le taux de km à vide de l'entreprise (ex. 15 %) au lieu du retour réel — utile pour une grille tarifaire.
L'écran affiche toujours les deux chiffres : « coût aller seul » et « coût aller + retour ».

**Dans le résultat de gestion** (coût réel d'une mission, `server/src/modules/profitability/mission-costing.ts`, fonction `missionTrip`) : chaque mission porte son mode de retour (`returnMode`, à vide par défaut) et ses km sont ceux de l'**aller**. Le retour repose toujours sur ces km d'aller (les km GPS s'arrêtent à la livraison, ils ne disent rien du retour) :
- **à vide** : autant de km au retour qu'à l'aller (km totaux = 2 x aller) ;
- **taux moyen** : km totaux = km en charge / (1 - taux), le taux étant celui des paramètres de l'année (15 % par défaut) ;
- **chargé** : le coût du trajet complet (aller + retour de même longueur) est réparti avec l'autre chargement au prorata des km (`returnLoadedKm`, vide = autant que l'aller, donc moitié-moitié).
Jours et péages de la mission couvrent tout le trajet : rien n'est ajouté pour le retour. Le retour s'affiche sur une ligne à part (« Retour à vide : 68 km »). Une mission créée depuis un calcul de trajet reprend km d'aller, mode de retour, jours et péages : elle refait le total du calcul (au centime près en retour chargé).
Exemple refaisable à la main (CK 0,55 €/km, CC 190 €/j, CJ 140 €/j, péages 45 €, 1 jour) : 68 km d'aller à vide = 136 km x 0,55 = 74,80 + 190 + 140 + 45 = **449,80 €**. Au taux moyen de 15 % : 68 / 0,85 = 80 km x 0,55 = 44,00 + 375 = **419,00 €**. En retour chargé avec un chargement de 68 km : la moitié de 449,80 = **224,90 €**.

## 5 bis. Kilomètres automatiques depuis les adresses (estimation)
Dans le formulaire de **mission** et dans le **calculateur de trajet**, les km de l'**aller** sont proposés d'après les deux adresses (`POST /api/routing/estimate`, EXPLOITATION, COMPTA et administrateur). Le champ se remplit tout seul, reste **modifiable**, et porte la mention « **estimé par itinéraire** » ou « **saisi** » (`Mission.plannedKmSource`, `outKmSource` du calcul). Une valeur tapée à la main n'est jamais écrasée sans un clic sur « Calculer par itinéraire ».
- **La distance d'itinéraire est une ESTIMATION.** Elle ne remplace pas le relevé réel : **le GPS du conducteur reste la référence pour les km réels** (`actualKm`, figé à la livraison), et le résultat de gestion prend toujours le réel avant le prévu.
- **Les péages ne sont pas calculés** : ils restent à saisir (l'écran le rappelle).
- Services : géocodage des adresses françaises par la **Géoplateforme** de l'IGN (data.geopf.fr/geocodage, Base Adresse Nationale, gratuite, sans clé ; elle remplace l'API Adresse, dont l'arrêt est annoncé) ; itinéraire par le **serveur public OSRM** pour la démonstration (profil voiture, sans garantie de service). Les deux sont derrière des interfaces remplaçables (`server/src/modules/routing/`). Pour la production : **OpenRouteService, profil poids lourd** (`driving-hgv`), activé par la variable d'environnement **`ORS_API_KEY`** (optionnelle, jamais dans le dépôt ; `ORS_URL` pour changer l'adresse). Sans clé, c'est OSRM.
- Jamais bloquant : délai maximal de **5 s** pour tout le calcul (`ROUTING_TIMEOUT_MS`), puis message clair (« trop long », « indisponible », « adresse introuvable ») et saisie manuelle possible. Les résultats sont gardés en mémoire 30 jours par couple d'adresses (casse, accents et espaces ignorés) ; les échecs ne sont pas gardés. Au plus 30 calculs par minute, pour ménager les services publics.
- Adresses des services remplaçables pour les tests : `GEOCODER_URL`, `ROUTING_URL`, `ORS_URL`. Les tests de l'API ne contactent jamais Internet.

## 6. Carburant en direct
- Source officielle gratuite : jeu de données « Prix des carburants en France – flux instantané v2 » (data.economie.gouv.fr), mis à jour toutes les 10 minutes.
- Tâche planifiée (1×/jour, ou bouton « actualiser ») : prix moyen du **gazole** sur une zone paramétrable (défaut : départements 38 et 69 autour de Villefranche-sur-Saône) + moyenne nationale ; stockage historisé (date, zone, prix TTC, nombre de stations).
- Calcul : TTC → HT (TVA récupérable) − remboursement TICPE − remise carte = **prix de revient du litre**.
- Repli : si la source ne répond pas, garder la dernière valeur avec sa date et un bandeau « prix du JJ/MM » ; saisie manuelle toujours possible (prix de la carte carburant).
- Ne jamais bloquer un calcul à cause de la source externe.

## 7. Règles techniques
- Moteur de calcul = fonctions pures côté serveur, en **centimes entiers** (pas de flottants pour l'argent), arrondi au centime à l'affichage.
- Tests unitaires sur un exemple chiffré complet (fixé dans les tests) + cas limites (0 km, retour chargé, plafond PMSS dépassé).
- Toutes les tables nouvelles sont additives (aucune donnée existante modifiée).
- AuditLog : modifications de paramètres et de fiches coûts (sans GPS).
- Seed : données **fictives** plausibles pour 2 camions et 2 conducteurs de démo.
