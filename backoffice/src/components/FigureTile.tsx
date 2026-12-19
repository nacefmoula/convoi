import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Tone } from '../tokens';
import { IconBadge } from './ui';

/** Carte de chiffre clé : libellé sur une ligne, chiffre, précision. Cliquable si `to` est donné. */
export default function FigureTile({ icon, tone, title, value, note, to, long }: {
  icon: ReactNode;
  tone: Tone;
  title: string;
  value?: ReactNode;
  note?: ReactNode;
  to?: string;
  /** Valeur longue (« 0,5605 €/km ») : écrite plus petit. */
  long?: boolean;
}) {
  const content = (
    <>
      <span className="figure-title"><IconBadge tone={tone}>{icon}</IconBadge><span title={title}>{title}</span></span>
      <span className={long ? 'figure-value is-long' : 'figure-value'}>{value ?? '-'}</span>
      <span className="muted">{note}</span>
    </>
  );
  return to ? <Link to={to} className="figure">{content}</Link> : <div className="figure">{content}</div>;
}
