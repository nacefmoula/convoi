/**
 * Surveillance de la liaison avec le serveur, battement par battement (5 s). Sans dépendance : vérifiée par `test/connexion.test.mjs`.
 * On compare l'heure de la dernière lecture réussie des alertes ; tant qu'elle ne bouge pas, le silence dure.
 */
export interface Watch {
  /** Heure (ms) de la dernière lecture réussie vue au battement précédent ; 0 = aucune. */
  at: number;
  /** Battements écoulés sans nouvelle lecture réussie. */
  beats: number;
}

/** Trois battements (15 s) pour l'exploitation, qui reçoit les SOS ; une minute pour les autres rôles, qui relisent moins souvent. */
export const silenceLimit = (exploitation: boolean) => (exploitation ? 3 : 12);

const SOUND_EVERY = 12; // une minute
const RETRY_EVERY = 3; // 15 s : une liaison lente a le temps de répondre

export function beat(watch: Watch, updatedAt: number, exploitation: boolean) {
  if (updatedAt !== watch.at) return { watch: { at: updatedAt, beats: 0 }, lost: false, retry: false, sound: false };
  const beats = watch.beats + 1;
  const over = beats - silenceLimit(exploitation);
  return {
    watch: { at: watch.at, beats },
    lost: over >= 0,
    /** Remplacer la demande restée bloquée. */
    retry: over >= 0 && over % RETRY_EVERY === 0,
    /** À la coupure ; répété chaque minute pour l'exploitation seulement. */
    sound: over === 0 || (exploitation && over > 0 && over % SOUND_EVERY === 0),
  };
}
