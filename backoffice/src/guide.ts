import type { Role } from './types';

/** Aide d'une page : à quoi elle sert, comment s'en servir, et ce que chaque rôle peut y faire. */
export interface Guide {
  /** Une phrase : à quoi sert la page. Reprise dans « Mes outils ». */
  purpose: string;
  /** Trois gestes au plus, avec les mots des boutons. */
  steps: string[];
  tip?: string;
  /** Précision selon le rôle, quand les droits diffèrent. */
  roles?: Partial<Record<Role, string>>;
  /** Gestes propres à un rôle qui ne peut pas faire les `steps` (lecture seule). */
  roleSteps?: Partial<Record<Role, string[]>>;
}

/** Une entrée par rubrique du menu (`/camions`), plus une par fiche (`/camions/*`). */
export const GUIDES: Record<string, Guide> = {
  '/': {
    purpose: 'Tout ce qui vous attend aujourd’hui, sur un seul écran.',
    steps: ['Regardez les chiffres du jour : un clic ouvre la liste.', 'Traitez les tâches de « À traiter », du haut vers le bas.', 'La cloche, en haut à droite, garde vos notifications.'],
    roles: {
      EXPLOITATION: 'vous suivez les conducteurs en service, les missions du jour et les lettres de voiture à rattacher.',
      RH: 'vous suivez les documents à renouveler, les congés et les rendez-vous.',
      PARC: 'vous suivez les camions à l’arrêt, les pannes et les contrôles à faire.',
      COMPTA: 'vous suivez les factures à encaisser, les notes de frais et les lettres à facturer.',
      SUPER_ADMIN: 'vous voyez le travail de tous les services.',
    },
  },
  '/carte': {
    purpose: 'Voir où sont les camions en service, en direct.',
    steps: ['Choisissez un conducteur dans la liste ou sur la carte.', 'Son trajet, son camion et sa mission s’affichent.', 'Appelez-le ou écrivez-lui depuis la fiche.'],
    tip: 'La position est suivie seulement pendant le service : rien n’est enregistré en pause, ni hors service.',
  },
  '/affectations': {
    purpose: 'Décider quel conducteur roule avec quel camion et quelle remorque.',
    steps: ['Cliquez sur « Nouvelle affectation ».', 'Choisissez le conducteur, le camion, la remorque et les dates.', 'Le conducteur retrouve son camion dans l’application.'],
    tip: 'Une affectation faite au bureau est fixée : le conducteur ne peut pas la remplacer.',
    roles: { PARC: 'vous consultez les affectations ; l’exploitation les modifie.' },
    roleSteps: { PARC: ['Filtrez par camion.', 'Regardez qui roule avec, et jusqu’à quand.', 'Planifiez l’entretien en dehors de ces dates.'] },
  },
  '/missions': {
    purpose: 'Créer les transports et les confier à un conducteur.',
    steps: ['Cliquez sur « Nouvelle mission » : client, enlèvement, livraison.', 'Affectez un conducteur : il la reçoit dans l’application.', 'Suivez chaque étape : en route, arrivé, chargé, livré.'],
    tip: 'Plusieurs clients dans la même remorque ? Ouvrez une mission, puis « Grouper avec d’autres missions » : le coût du trajet est partagé selon les mètres de plancher.',
  },
  '/etats-des-lieux': {
    purpose: 'Retrouver les photos et les contrôles faits à la prise d’un véhicule.',
    steps: ['Filtrez par camion ou par remorque.', 'Ouvrez un état des lieux pour voir les photos et la signature.', 'Comparez avec le précédent en cas de dégât.'],
    tip: 'Le conducteur le fait dans l’application dès qu’il change de véhicule.',
  },
  '/alertes-urgentes': {
    purpose: 'Réagir aux SOS et aux GPS coupés.',
    steps: ['« Prendre en charge » dit aux collègues que vous vous en occupez.', 'Appelez le conducteur, regardez sa position et ses photos.', 'Clôturez quand la situation est réglée.'],
    tip: 'Un SOS s’affiche aussi en rouge en haut de toutes les pages.',
  },
  '/messagerie': {
    purpose: 'Écrire aux conducteurs et savoir qui a lu.',
    steps: ['Choisissez un, plusieurs ou tous les conducteurs.', 'Écrivez un message court : il sonne dans l’application.', 'Suivez les « Lu et compris » dans la liste.'],
  },
  '/conducteurs': {
    purpose: 'Le répertoire des conducteurs : coordonnées, documents, accès à l’application.',
    steps: ['Cherchez un conducteur par son nom ou son matricule.', 'Ouvrez sa fiche d’un clic sur la ligne.', 'Pour un nouveau, créez-le puis donnez-lui son code d’activation.'],
  },
  '/conducteurs/*': {
    purpose: 'Tout sur un conducteur, rangé par onglets.',
    steps: ['« Documents » : ajoutez une copie et sa date d’expiration.', '« Appareils » : retirez l’accès d’un téléphone perdu.', 'Les actions moins courantes sont dans « … ».'],
  },
  '/alertes-documents': {
    purpose: 'Voir quels permis, cartes et visites médicales arrivent à échéance.',
    steps: ['Choisissez une période : 30, 60 ou 90 jours.', 'Cliquez sur « Renouveler » pour ajouter le nouveau document.', 'L’alerte se ferme toute seule.'],
  },
  '/planification-fco': {
    purpose: 'Planifier les formations obligatoires avant leur échéance.',
    steps: ['Repérez les conducteurs « À planifier ».', 'Fixez une session et envoyez-la au conducteur.', 'Après la formation, déposez le nouveau document.'],
  },
  '/conges': {
    purpose: 'Répondre aux demandes de congés et suivre les compteurs.',
    steps: ['Ouvrez une demande « En attente ».', 'Validez-la, ou refusez-la avec un motif.', '« Compteurs » montre les jours acquis, pris, en attente et restants.'],
    tip: 'Une demande qui dépasse le solde est signalée, jamais bloquée. Le compteur est une estimation : le bulletin de paie fait foi.',
  },
  '/notation': {
    purpose: 'Noter chaque conducteur une fois par mois, sur six critères.',
    steps: ['Choisissez le mois.', 'Cliquez sur « Noter » et donnez une note sur 10 par critère.', 'Suivez l’évolution dans la fiche du conducteur.'],
    tip: 'Les conducteurs ne voient jamais ces notes dans l’application.',
  },
  '/rdv-avertissements': {
    purpose: 'Convoquer un conducteur ou enregistrer un avertissement.',
    steps: ['Créez le rendez-vous ou l’avertissement.', 'Envoyez-le : le conducteur le reçoit en message privé.', 'Suivez son « Lu et compris », puis clôturez le rendez-vous.'],
    tip: 'Un avertissement envoyé ne se modifie plus.',
  },
  '/camions': {
    purpose: 'La liste des camions : disponibilité, kilométrage, documents.',
    steps: ['Filtrez par statut pour voir ceux qui peuvent rouler.', 'Ouvrez une fiche d’un clic sur la ligne.', 'Ajoutez un camion avec « Nouveau camion ».'],
    roles: { EXPLOITATION: 'vous consultez la liste ; le parc la modifie.' },
    roleSteps: { EXPLOITATION: ['Filtrez la liste pour trouver ce que vous cherchez.', 'Ouvrez une ligne pour voir le détail.', 'Une erreur ? Signalez-la au parc, qui peut la corriger.'] },
  },
  '/camions/*': {
    purpose: 'Tout sur un camion : documents, matériels, pannes, coûts et location.',
    steps: ['Mettez à jour le statut et le kilométrage.', 'Ajoutez les documents avec leur échéance.', '« Pannes » garde l’historique des interventions.'],
    roles: { EXPLOITATION: 'vous consultez la fiche ; le parc la modifie.' },
    roleSteps: { EXPLOITATION: ['Regardez le statut et le conducteur actuel.', 'Vérifiez les échéances dans « Documents ».', 'Retrouvez les pannes et les états des lieux passés.'] },
  },
  '/remorques': {
    purpose: 'La liste des remorques : disponibilité et documents.',
    steps: ['Filtrez par statut pour voir celles qui peuvent rouler.', 'Ouvrez une fiche d’un clic sur la ligne.', 'Une remorque qui a servi ne se supprime pas : passez-la en « Retiré ».'],
    roles: { EXPLOITATION: 'vous consultez la liste ; le parc la modifie.' },
    roleSteps: { EXPLOITATION: ['Filtrez la liste pour trouver ce que vous cherchez.', 'Ouvrez une ligne pour voir le détail.', 'Une erreur ? Signalez-la au parc, qui peut la corriger.'] },
  },
  '/remorques/*': {
    purpose: 'Tout sur une remorque : documents, matériels, pannes, coûts et location.',
    steps: ['Mettez à jour le statut.', 'Ajoutez les documents avec leur échéance.', '« Pannes » garde l’historique des interventions.'],
    roles: { EXPLOITATION: 'vous consultez la fiche ; le parc la modifie.' },
    roleSteps: { EXPLOITATION: ['Regardez le statut et le conducteur actuel.', 'Vérifiez les échéances dans « Documents ».', 'Retrouvez les pannes et les états des lieux passés.'] },
  },
  '/materiels': {
    purpose: 'Savoir où sont les sangles, extincteurs et transpalettes, et quand les contrôler.',
    steps: ['Enregistrez un matériel avec sa périodicité de contrôle.', 'Affectez-le à un camion ou à une remorque.', 'Après un contrôle, saisissez-le : la date suivante se calcule.'],
    roles: { EXPLOITATION: 'vous consultez la liste ; le parc la modifie.' },
    roleSteps: { EXPLOITATION: ['Filtrez la liste pour trouver ce que vous cherchez.', 'Ouvrez une ligne pour voir le détail.', 'Une erreur ? Signalez-la au parc, qui peut la corriger.'] },
  },
  '/maintenance': {
    purpose: 'Traiter les pannes et les demandes d’entretien des conducteurs.',
    steps: ['Ouvrez un signalement et prenez-le en charge.', 'Suivez la réparation.', 'À la clôture, dites si le véhicule peut repartir.'],
    tip: 'Un véhicule immobilisé ne peut pas démarrer un nouveau service.',
    roles: { EXPLOITATION: 'vous voyez les signalements ; le parc les traite.' },
    roleSteps: { EXPLOITATION: ['Repérez les véhicules immobilisés.', 'Prévoyez un autre camion pour les missions concernées.', 'Suivez la réparation jusqu’à la clôture.'] },
  },
  '/lld-loa': {
    purpose: 'Suivre les contrats de location : loyers, kilomètres et dates de fin.',
    steps: ['Repérez les contrats qui finissent dans 90 jours.', 'Comparez les km parcourus aux km prévus.', 'Ouvrez le contrat pour le prolonger, le rendre ou l’acheter.'],
    roles: { COMPTA: 'vous consultez les contrats ; le parc les modifie.' },
    roleSteps: { COMPTA: ['Repérez les contrats qui finissent dans 90 jours.', 'Contrôlez le loyer mensuel de chaque véhicule.', 'Ouvrez un contrat pour lire son détail.'] },
  },
  '/lettres-de-voiture': {
    purpose: 'Les lettres scannées par les conducteurs, de la réception à la facture.',
    steps: ['Ouvrez une lettre « À affecter ».', 'Rattachez-la à son client et à sa mission.', 'Elle passe alors dans « À facturer ».'],
    roles: { EXPLOITATION: 'vous rattachez les lettres au bon client.', COMPTA: 'vous facturez les lettres déjà rattachées.' },
    roleSteps: { COMPTA: ['Choisissez « À facturer ».', 'Cochez les lettres d’un même client.', 'Cliquez sur « Générer une facture » : les scans y sont joints.'] },
  },
  '/clients': {
    purpose: 'Le répertoire des clients et de leurs contrats.',
    steps: ['Ouvrez un client d’un clic sur la ligne.', 'Complétez son adresse, son SIRET et son délai de paiement.', 'Ajoutez ses contrats dans sa fiche.'],
    roles: { EXPLOITATION: 'vous consultez les clients ; la comptabilité les modifie.' },
    roleSteps: { EXPLOITATION: ['Cherchez un client dans la liste.', 'Ouvrez sa fiche pour voir ses coordonnées.', 'Choisissez-le ensuite dans une mission ou une lettre de voiture.'] },
  },
  '/clients/*': {
    purpose: 'Les coordonnées d’un client, son délai de paiement et ses contrats.',
    steps: ['Vérifiez l’adresse et le SIRET : ils figurent sur les factures.', 'Ajoutez un contrat avec ses dates.', 'Un client qui a déjà servi se rend inactif, il ne se supprime pas.'],
    roles: { EXPLOITATION: 'vous consultez la fiche ; la comptabilité la modifie.' },
    roleSteps: { EXPLOITATION: ['Retrouvez l’adresse et le contact.', 'Consultez ses contrats et leurs dates.', 'Une erreur ? Signalez-la à la comptabilité.'] },
  },
  '/devis': {
    purpose: 'Proposer un prix à un client avant le transport.',
    steps: ['Créez le devis et ses lignes.', 'Envoyez-le au client.', 'S’il accepte, transformez-le en facture en un clic.'],
  },
  '/devis/*': {
    purpose: 'Préparer un devis, l’envoyer et suivre la réponse du client.',
    steps: ['Ajoutez les lignes : désignation, quantité, prix HT.', 'Reliez une ligne à un calcul de trajet pour voir votre marge.', 'Notez la réponse : accepté ou refusé.'],
    tip: 'La marge est interne : elle n’apparaît jamais sur le devis du client.',
  },
  '/factures': {
    purpose: 'Facturer les transports et suivre les paiements.',
    steps: ['Créez une facture, ou partez d’un devis accepté.', 'Émettez-la : elle reçoit son numéro.', 'Enregistrez les paiements pour suivre le reste dû.'],
    tip: '« À encaisser » montre ce que les clients vous doivent encore.',
  },
  '/relances': {
    purpose: 'Réclamer les factures en retard, au bon moment et sans jamais relancer deux fois.',
    steps: ['« À relancer » montre les factures dont une relance peut partir.', 'Cliquez sur « Relancer » : relisez le message, il réclame le reste dû du jour.', 'Envoyez : la facture est jointe et l’envoi reste dans l’historique.'],
    tip: 'Un client conteste ? Signalez un litige : les relances s’arrêtent jusqu’à sa clôture. La mise en demeure est un PDF à relire, signer et poster : le logiciel ne l’envoie jamais.',
  },
  '/factures/*': {
    purpose: 'Préparer une facture, l’émettre et enregistrer ses paiements.',
    steps: ['Tant qu’elle est en brouillon, tout se modifie.', 'L’émission fixe le numéro et le PDF.', 'Enregistrez chaque paiement reçu.'],
    tip: 'Une facture émise ne se modifie plus : on la corrige par un avoir.',
  },
  '/notes-de-frais': {
    purpose: 'Vérifier les dépenses des conducteurs et les rembourser.',
    steps: ['Ouvrez une note et regardez le justificatif.', 'Validez-la, ou refusez-la avec un motif.', 'Marquez-la remboursée une fois payée.'],
  },
  '/charges': {
    purpose: 'Suivre les dépenses payées par la société, avec leurs justificatifs.',
    steps: ['Ajoutez la charge et la photo (ou le PDF) du ticket.', '« À vérifier » montre les justificatifs manquants et les doublons probables.', 'Lisez les totaux par mois et par nature, ou exportez la liste.'],
    tip: 'Une charge « comprise dans les frais de structure » est suivie ici, mais pas ajoutée au résultat de gestion : elle y est déjà. Les dépenses des conducteurs restent dans « Notes de frais ».',
  },
  '/comptabilite': {
    purpose: 'Transmettre les factures, les avoirs et les charges à l’expert-comptable.',
    steps: ['Choisissez le mois.', 'Vérifiez les totaux affichés.', 'Téléchargez le ZIP : des tableaux et tous les PDF.'],
    tip: 'Rien n’est modifié ici : c’est une copie pour la comptabilité. Avec Pennylane, un document déjà envoyé n’est jamais envoyé une deuxième fois.',
  },
  '/prix-de-revient': {
    purpose: 'Savoir ce que coûte vraiment un transport, pour le vendre au bon prix.',
    steps: ['Répondez aux 4 questions du calculateur.', 'Lisez le prix de revient, mis à jour à chaque réponse.', 'Choisissez une marge : le prix à proposer s’affiche.'],
    tip: 'Le prix de revient comprend le carburant, l’entretien, le conducteur, le camion et les péages.',
  },
  '/resultat-de-gestion': {
    purpose: 'Savoir si l’activité gagne ou perd de l’argent, par mission et par camion.',
    steps: ['Choisissez la période : jour, semaine, mois ou année.', 'Comparez le chiffre d’affaires aux coûts estimés.', 'Repérez les missions et les camions en perte.'],
    tip: 'C’est une estimation : elle ne remplace pas la comptabilité.',
  },
  '/parametres': {
    purpose: 'Régler ce qui sert partout : société, comptes, alertes et taux.',
    steps: ['Commencez par « Société » : ces mentions figurent sur les factures.', 'Ouvrez l’onglet du sujet à régler.', 'Enregistrez : le changement vaut pour tout le bureau.'],
    roles: { COMPTA: 'vous réglez les taux du prix de revient ; l’administrateur règle le reste.' },
    roleSteps: { COMPTA: ['Choisissez l’année.', 'Vérifiez les taux et le prix du gazole.', 'Enregistrez : les prochains calculs s’en servent.'] },
  },
  '/journal-audit': {
    purpose: 'Retrouver qui a fait quoi, et quand.',
    steps: ['Filtrez par date, par personne ou par type d’objet.', 'Ouvrez une ligne pour voir l’avant et l’après.', 'Exportez la liste pour la garder.'],
    tip: 'Le journal ne se modifie pas.',
  },
};

/** Clé du guide d'une adresse : `/camions/12` -> `/camions/*`. */
export const guideKey = (pathname: string): string => {
  const [, first = '', detail] = pathname.split('/');
  return detail ? `/${first}/*` : `/${first}`;
};
