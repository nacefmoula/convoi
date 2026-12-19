import { useQueryClient } from '@tanstack/react-query';
import { Button, Tooltip } from 'antd';
import { Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useApi } from '../api';
import { useCan } from '../auth';
import { enableSound, muteSound, play, useSound } from '../sound';
import type { Alert, Page } from '../types';

const BEAT = 5; // secondes
const SOS_EVERY = 3; // battements entre deux rappels d'un SOS

/** Battement donné par un « worker » : dans un onglet caché, le navigateur ralentirait un minuteur ordinaire à un par minute. */
function useBeat(onBeat: () => void) {
  const latest = useRef(onBeat);
  useEffect(() => {
    latest.current = onBeat;
  });
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${BEAT * 1000})`], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = () => latest.current();
    return () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
  }, []);
}

/** Son à chaque nouvelle alerte, répété tant qu'un SOS attend. Affiche la demande d'activation à la connexion. */
export default function AlertSound() {
  const visible = useCan('EXPLOITATION', 'RH', 'PARC', 'COMPTA');
  return visible ? <Watch /> : null;
}

function Watch() {
  const client = useQueryClient();
  const sound = useSound();
  const params = { pageSize: 200 };
  const { data } = useApi<Page<Alert>>('/alerts', { params });
  const open = data?.items.filter(({ status }) => status === 'OPEN');
  const sos = open?.some(({ type }) => type === 'SOS') ?? false;

  const known = useRef<Set<string>>(undefined);
  useEffect(() => {
    if (!open) return;
    const ids = open.map(({ id }) => id);
    if (known.current && ids.some((id) => !known.current!.has(id))) play();
    known.current = new Set([...(known.current ?? []), ...ids]);
  });

  const beats = useRef(0);
  useBeat(() => {
    if (document.hidden) void client.invalidateQueries({ queryKey: ['/alerts', params] });
    beats.current = sos ? beats.current + 1 : 0;
    if (beats.current >= SOS_EVERY) {
      beats.current = 0;
      play();
    }
  });

  if (sound !== 'ask') return null;
  return (
    <div className="sound-ask" role="status">
      <VolumeX aria-hidden />
      <span>Le navigateur attend votre accord pour le son des alertes et des SOS.</span>
      <Button type="primary" icon={<Volume2 />} onClick={() => void enableSound()}>Activer le son</Button>
      <Button type="text" onClick={muteSound}>Rester en silence</Button>
    </div>
  );
}

/** Dans l'en-tête : couper ou rétablir le son. */
export function SoundButton() {
  const visible = useCan('EXPLOITATION', 'RH', 'PARC', 'COMPTA');
  const on = useSound() === 'on';
  if (!visible) return null;
  const label = on ? 'Couper le son des alertes' : 'Activer le son des alertes';
  return (
    <Tooltip title={label}>
      <Button type="text" shape="circle" icon={on ? <Volume2 /> : <VolumeX />} aria-label={label} aria-pressed={on} onClick={on ? muteSound : () => void enableSound()} />
    </Tooltip>
  );
}
