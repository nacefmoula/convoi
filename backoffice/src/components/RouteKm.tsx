import { Button, Form, Input } from 'antd';
import { Route } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, errorText } from '../api';
import { useCan } from '../auth';
import type { KmSource } from '../types';

/** Réponse de `POST /routing/estimate` : toujours 200, `ok: false` avec un message si le service ne répond pas. */
type Estimate =
  | { ok: true; km: number; durationMinutes: number; from: string; to: string; provider: string; cached: boolean }
  | { ok: false; reason: string; message: string };

type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'done'; estimate: Estimate };

/** « 2 h 05 » */
const duration = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;

/** Origine des km : mention affichée sous le champ (« estimé par itinéraire » ou « saisi »). */
export const KM_SOURCE_LABEL: Record<KmSource, string> = { ROUTE: 'estimé par itinéraire', MANUAL: 'saisi' };

/** Champ de km qui retient que la valeur a été tapée à la main. */
function TrackedInput({ id, value, onChange, onManual, render }: {
  id?: string;
  value?: number | null;
  onChange?: (value: number | null) => void;
  onManual: () => void;
  render: (props: { id?: string; value?: number | null; onChange: (value: number | null) => void }) => ReactNode;
}) {
  return <>{render({ id, value, onChange: (next) => { onManual(); onChange?.(next); } })}</>;
}

/**
 * Km de l'aller d'un trajet, proposés d'après les deux adresses. Une distance d'itinéraire est une ESTIMATION (les km
 * réels viennent du GPS) et les péages ne sont pas calculés. Jamais bloquant : si le service ne répond pas, un message
 * l'explique et la saisie manuelle reste possible.
 *
 * À placer dans un `Form` Ant Design qui contient aussi un champ caché `sourceName` (« ROUTE » ou « MANUAL »).
 * Le calcul démarre seul quand les adresses changent, tant que les km sont vides ou déjà estimés ; une valeur tapée n'est jamais écrasée
 * sans un clic sur « Calculer par itinéraire ».
 */
export default function RouteKm({ name, sourceName, label, origin, destination, render }: {
  name: string;
  sourceName: string;
  label: string;
  origin: string;
  destination: string;
  render: (props: { id?: string; value?: number | null; onChange: (value: number | null) => void }) => ReactNode;
}) {
  const form = Form.useFormInstance();
  const allowed = useCan('EXPLOITATION', 'COMPTA'); // les droits du calcul : l'API reste seule juge
  const source = Form.useWatch(sourceName, form) as KmSource | null | undefined;
  const km = Form.useWatch(name, form) as number | null | undefined;
  const [state, setState] = useState<State>({ kind: 'idle' });
  const latest = useRef(0);
  const estimated = useRef(''); // trajet dont les km viennent d'être estimés
  const from = origin.trim();
  const to = destination.trim();
  const ready = allowed && from.length >= 2 && to.length >= 2;

  const estimate = async () => {
    const attempt = ++latest.current;
    setState({ kind: 'loading' });
    let result: Estimate;
    try {
      result = await api.post<Estimate>('/routing/estimate', { origin: from, destination: to });
    } catch (error) {
      result = { ok: false, reason: 'UNAVAILABLE', message: `${errorText(error)} Vous pouvez saisir les km à la main.` };
    }
    if (attempt !== latest.current) return; // une demande plus récente a pris le relais
    setState({ kind: 'done', estimate: result });
    if (!result.ok) return;
    estimated.current = `${from}|${to}`;
    form.setFieldsValue({ [name]: result.km, [sourceName]: 'ROUTE' });
  };

  // Les adresses changent : on recalcule après une pause, sauf si les km ont été saisis à la main
  const manual = km != null && source !== 'ROUTE';
  useEffect(() => {
    if (!ready || manual) {
      latest.current++;
      estimated.current = '';
      // eslint-disable-next-line react-hooks/set-state-in-effect -- l'estimation affichée ne vaut plus
      setState({ kind: 'idle' });
      return;
    }
    if (estimated.current === `${from}|${to}`) return; // « Calculer par itinéraire » vient de le faire
    const timer = setTimeout(() => void estimate(), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seules les adresses déclenchent un nouveau calcul
  }, [from, to, ready, manual]);

  const note = (() => {
    if (state.kind === 'loading') return 'Calcul de l’itinéraire…';
    if (state.kind === 'done' && !state.estimate.ok) return <span role="alert">{state.estimate.message}</span>;
    if (state.kind === 'done' && state.estimate.ok) {
      return `Estimé par itinéraire : ${state.estimate.km} km, environ ${duration(state.estimate.durationMinutes)} (${state.estimate.from} → ${state.estimate.to}). Modifiable. Péages non calculés.`;
    }
    if (km != null && source) return `${KM_SOURCE_LABEL[source][0].toUpperCase()}${KM_SOURCE_LABEL[source].slice(1)}${source === 'ROUTE' ? ' (estimation, le GPS fait foi pour les km réels). Péages non calculés.' : '.'}`;
    return ready ? undefined : allowed ? 'Renseignez les deux adresses pour estimer les km par itinéraire. Les péages ne sont pas calculés.' : undefined;
  })();

  return (
    <>
      <Form.Item name={sourceName} hidden><Input type="hidden" /></Form.Item>
      <Form.Item
        label={label}
        htmlFor={name}
        extra={(
          <>
            {note}
            {ready && manual && state.kind !== 'loading' && (
              <Button type="link" size="small" icon={<Route />} onClick={() => void estimate()}>Calculer par itinéraire</Button>
            )}
            {ready && !manual && state.kind === 'done' && !state.estimate.ok && (
              <Button type="link" size="small" onClick={() => void estimate()}>Réessayer</Button>
            )}
          </>
        )}
      >
        <Form.Item name={name} noStyle>
          <TrackedInput onManual={() => form.setFieldValue(sourceName, 'MANUAL')} render={render} />
        </Form.Item>
      </Form.Item>
    </>
  );
}
