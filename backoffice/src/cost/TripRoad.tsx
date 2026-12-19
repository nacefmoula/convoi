import { Truck } from 'lucide-react';
import type { ReturnMode } from './types';

export interface Stop {
  label: string;
  /** Réponse déjà donnée, en quelques mots. */
  answer?: string;
  done: boolean;
}

/** La route du calculateur : quatre bornes kilométriques, une par question. Le camion s'arrête à la question ouverte. */
export default function TripRoad({ stops, step, onStep }: { stops: Stop[]; step: number; onStep: (step: number) => void }) {
  const at = `${((step + 0.5) / stops.length) * 100}%`;
  return (
    <nav className="road" aria-label="Étapes du calcul">
      <div className="road-line" aria-hidden><span style={{ width: at }} /></div>
      <span className="road-truck" aria-hidden style={{ left: at }}><Truck /></span>
      <ol>
        {stops.map(({ label, answer, done }, i) => (
          <li key={label}>
            <button type="button" className={done ? 'stop stop-done' : 'stop'} aria-current={i === step ? 'step' : undefined} onClick={() => onStep(i)}>
              <span className="borne" aria-hidden>{i + 1}</span>
              <span className="stop-text"><strong>{label}</strong><span>{answer ?? 'À compléter'}</span></span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Dessin d'un type de retour : l'aller en haut (toujours chargé), le retour en bas. */
export function ReturnDrawing({ mode }: { mode: ReturnMode }) {
  return (
    <svg className="return-drawing" viewBox="0 0 132 54" aria-hidden>
      <path className="go" d="M14 16H112" />
      <path className="go" d="M106 11l7 5-7 5" />
      <rect className="load" x="50" y="6" width="28" height="13" rx="2.5" />
      <path className={mode === 'CHARGE' ? 'back' : 'back back-empty'} d="M118 40H20" />
      <path className="back" d="M26 35l-7 5 7 5" />
      {mode === 'CHARGE' && <rect className="load-other" x="52" y="31" width="28" height="13" rx="2.5" />}
      {mode === 'VIDE' && <rect className="load-none" x="52" y="31" width="28" height="13" rx="2.5" />}
      {mode === 'TAUX_MOYEN' && <><rect className="load-none" x="52" y="31" width="28" height="13" rx="2.5" /><text x="66" y="41.5" textAnchor="middle">%</text></>}
      <circle cx="8" cy="28" r="5" /><circle cx="124" cy="28" r="5" />
    </svg>
  );
}
