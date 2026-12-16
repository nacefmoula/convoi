import { Button } from 'antd';
import { Siren } from 'lucide-react';
import { useNavigate } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { driverName, fromNow } from '../format';
import { SOS_NATURE } from '../labels';
import type { Alert, Page } from '../types';

/** Bandeau rouge sur toutes les pages tant qu'un SOS n'est pas pris en charge. */
export default function SosBanner() {
  const exploitation = useCan('EXPLOITATION');
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const { data } = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, enabled: exploitation, every: 5, background: true });
  return data?.items.filter(({ type, status }) => type === 'SOS' && status === 'OPEN').map((sos) => (
    <div key={sos.id} className="sos-banner" role="alert">
      <Siren aria-hidden />
      <strong>SOS {sos.driver ? driverName(sos.driver) : sos.title}</strong>
      <span>{sos.sosNature ? SOS_NATURE[sos.sosNature] : 'Urgence'}, {fromNow(sos.createdAt)}</span>
      <span style={{ marginLeft: 'auto' }} />
      <Button onClick={() => void navigate(`/carte?sos=${sos.id}`)}>Voir sur la carte</Button>
      <Button ghost loading={pending} onClick={() => void run(() => api.post(`/alerts/${sos.id}/take`), 'SOS pris en charge')}>Prendre en charge</Button>
    </div>
  ));
}
