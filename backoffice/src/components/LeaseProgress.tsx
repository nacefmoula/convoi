import { BLUE, GOLD, RED } from '../tokens';

/**
 * Barre d'avancement d'un contrat : durée écoulée ou kilomètres parcourus.
 * Le texte dit toujours la valeur (jamais la couleur seule) ; `pace` est le point où l'on devrait en être (part de la durée écoulée),
 * pour voir d'un coup d'œil si les kilomètres vont plus vite que le temps.
 */
export default function LeaseProgress({ label, value, max, unit, pace, compact }: {
  label: string;
  value: number;
  max: number;
  unit: string;
  /** Part de la durée déjà écoulée, de 0 à 1 : trait repère sur la barre. */
  pace?: number;
  compact?: boolean;
}) {
  const ratio = max > 0 ? value / max : 0;
  // Dépassé : rouge. Plus vite que le temps (plus de 10 points d'avance) : or. Sinon bleu.
  const tone = ratio > 1 ? RED : pace !== undefined && ratio > pace + 0.1 ? GOLD : BLUE;
  const state = ratio > 1 ? ', dépassé' : tone === GOLD ? ', en avance sur la durée' : '';
  const text = `${new Intl.NumberFormat('fr-FR').format(value)} / ${new Intl.NumberFormat('fr-FR').format(max)} ${unit}`;
  return (
    <div className={compact ? 'lease-progress compact' : 'lease-progress'}>
      <div className="lease-progress-text">
        <span>{compact ? text : label}</span>
        <span className="tabular">{compact ? `${Math.round(ratio * 100)} %` : `${text} · ${Math.round(ratio * 100)} %${state}`}</span>
      </div>
      <div className="lease-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(ratio * 100))} aria-valuetext={`${text}${state}`}>
        <div className="lease-bar-fill" style={{ width: `${Math.min(100, ratio * 100)}%`, background: tone }} />
        {pace !== undefined && <div className="lease-bar-pace" style={{ left: `${Math.min(100, pace * 100)}%` }} title="Part de la durée écoulée" />}
      </div>
    </div>
  );
}
