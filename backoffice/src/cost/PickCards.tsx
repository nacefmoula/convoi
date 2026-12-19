import { Input } from 'antd';
import { Search } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

export interface Pick {
  value: string;
  title: string;
  detail?: ReactNode;
  icon: ReactNode;
}

/** Au-delà, un champ de recherche aide à trouver la bonne carte. */
const MANY = 8;

/**
 * Choix en cartes : de vrais boutons radio, donc utilisables au clavier (flèches) et lus par un lecteur d'écran.
 * À placer dans un `Form.Item` (value / onChange).
 */
export default function PickCards({ value, onChange, options, label, big }: {
  value?: string;
  onChange?: (value: string) => void;
  options: Pick[];
  label: string;
  /** Grandes cartes illustrées (choix du retour). */
  big?: boolean;
}) {
  const name = useId();
  const [q, setQ] = useState('');
  const shown = options.filter((o) => o.value === value || o.title.toLowerCase().includes(q.trim().toLowerCase()) || String(o.detail ?? '').toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className={big ? 'picks picks-big' : 'picks'} role="radiogroup" aria-label={label}>
      {options.length > MANY && <Input className="picks-search" size="small" allowClear prefix={<Search />} placeholder="Chercher" aria-label={`Chercher : ${label}`} value={q} onChange={(e) => setQ(e.target.value)} />}
      {shown.map((o) => (
        <label key={o.value} className="pick">
          <input type="radio" name={name} checked={o.value === (value ?? '')} onChange={() => onChange?.(o.value)} />
          <span className="pick-icon" aria-hidden>{o.icon}</span>
          <span className="pick-text"><strong>{o.title}</strong>{o.detail && <span>{o.detail}</span>}</span>
        </label>
      ))}
      {!shown.length && <p className="muted">Aucun résultat.</p>}
    </div>
  );
}
