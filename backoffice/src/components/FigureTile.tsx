import type { ReactNode } from 'react';
import type { Tone } from '../tokens';
import { IconBadge } from './ui';

/** Tuile de chiffre clé en haut d'une liste (même mise en page que « .figures »). Non cliquable. */
export default function FigureTile({ icon, tone, title, value, note }: { icon: ReactNode; tone: Tone; title: string; value?: ReactNode; note?: ReactNode }) {
  return (
    <div className="figure" style={{ cursor: 'default' }}>
      <IconBadge tone={tone}>{icon}</IconBadge>
      <span>
        <span className="figure-title">{title}</span>
        <span className="figure-value">{value ?? '-'}</span>
        <span className="muted">{note}</span>
      </span>
    </div>
  );
}
