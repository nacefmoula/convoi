const checklist = (items: string[]) => items.map((label, i) => ({ code: `C${i + 1}`, label }));

/** Points de contrôle de départ de l'état des lieux, modifiables dans Paramètres › États des lieux. */
export const DEFAULT_CHECKLISTS = {
  truck: checklist(['Pneus et feux OK', 'Cabine propre', 'Niveaux vérifiés', 'Extincteur et gilet présents']),
  trailer: checklist(['Pneus et feux OK', 'Bâche et portes en bon état', 'Béquilles et attelage OK', 'Sangles présentes']),
};
