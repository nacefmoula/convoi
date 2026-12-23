import { useQueryClient } from '@tanstack/react-query';
import { Button } from 'antd';
import { WifiOff } from 'lucide-react';
import { useRef, useState } from 'react';
import { useApi } from '../api';
import { useCan } from '../auth';
import { beat, type Watch } from '../connection';
import { time } from '../format';
import { play } from '../sound';
import type { Alert, Page } from '../types';
import { BEAT, useBeat } from './useBeat';

/**
 * Le bureau ne reçoit plus rien (Internet coupé, serveur arrêté) : sans ce bandeau, l'écran garderait ses anciennes données sans le dire,
 * et un SOS passerait inaperçu. La règle (délais, son, nouvel essai) est dans `connection.ts` ; la lecture surveillée est celle du bandeau SOS.
 */
export default function ConnectionBanner() {
  const exploitation = useCan('EXPLOITATION');
  const client = useQueryClient();
  const params = { pageSize: 200 };
  const { dataUpdatedAt, refetch } = useApi<Page<Alert>>('/alerts', { params, every: exploitation ? BEAT : 20 });
  const [lostSince, setLostSince] = useState<number | null>(null);
  const watch = useRef<Watch>({ at: 0, beats: 0 });
  const [opened] = useState(() => Date.now());

  useBeat(() => {
    const step = beat(watch.current, dataUpdatedAt, exploitation);
    watch.current = step.watch;
    if (step.retry) void refetch();
    if (step.sound) play();
    if (step.lost && !lostSince) setLostSince(dataUpdatedAt || opened);
    if (!step.lost && lostSince) {
      setLostSince(null);
      void client.invalidateQueries(); // tout l'écran se remet à jour dès le retour
    }
  });

  if (!lostSince) return null;
  return (
    <div className="lost-banner" role="alert">
      <WifiOff aria-hidden />
      <strong>Connexion perdue depuis {time(new Date(lostSince).toISOString())}</strong>
      <span>{exploitation ? 'Les SOS et les alertes n’arrivent plus. En attendant, joignez les conducteurs par téléphone.' : 'Ce que vous voyez à l’écran n’est plus à jour.'}</span>
      <span style={{ marginLeft: 'auto' }} />
      <Button onClick={() => void refetch()}>Réessayer</Button>
    </div>
  );
}
