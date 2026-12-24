// Chargement d'une mission : mètres de plancher (MPL), taux de remplissage de la remorque et groupage de plusieurs missions.
import { Alert, Button, Form, Select } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { meters, period } from '../format';
import type { LoadGroupInfo, Mission, Page } from '../types';
import { BLUE, GOLD } from '../tokens';
import { FormModal, StatusTag, useConfirm } from './ui';

/** Barre de remplissage ; la valeur est toujours écrite. Une capacité dépassée est un avertissement (or), jamais un blocage. */
function FillBar({ load }: { load: NonNullable<Mission['load']> }) {
  const text = `${meters(load.totalMeters)} sur ${meters(load.capacityMeters)}`;
  return (
    <div className="lease-progress">
      <div className="lease-progress-text">
        <span>{load.trailerCode ? `Remorque ${load.trailerCode}` : 'Semi standard'}</span>
        <span className="tabular">{text} · {load.fillPercent} %</span>
      </div>
      <div className="lease-bar" role="progressbar" aria-label="Remplissage" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, load.fillPercent)} aria-valuetext={`${text}, ${load.fillPercent} %`}>
        <div className="lease-bar-fill" style={{ width: `${Math.min(100, load.fillPercent)}%`, background: load.over ? GOLD : BLUE }} />
      </div>
    </div>
  );
}

/** Dans le volet d'une mission. `onOpen` : ouvrir une autre mission du même chargement. */
export function LoadPanel({ mission, onOpen }: { mission: Mission; onOpen: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const canEdit = useCan('EXPLOITATION') && mission.status !== 'CANCELLED';
  const { run } = useAction();
  const confirm = useConfirm();
  const { load } = mission;
  const group = load?.group;
  return (
    <div>
      {mission.loadingMeters == null && !group && <span className="muted">Mètres de plancher non renseignés.</span>}
      {load && load.totalMeters > 0 && <FillBar load={load} />}
      {load?.warnings.map((text) => <Alert key={text} type="warning" showIcon title={text} style={{ marginTop: 8 }} />)}
      {group && (
        <div style={{ marginTop: 8 }}>
          <strong>Chargement groupé {group.reference}</strong>
          {group.missions.map((m) => (
            <div key={m.id}>
              {m.id === mission.id ? <span>{m.reference}</span> : <Button type="link" size="small" style={{ padding: 0 }} onClick={() => onOpen(m.id)}>{m.reference}</Button>}
              <span className="muted"> · {m.client} · {m.route} · {m.loadingMeters == null ? 'mètres à renseigner' : meters(m.loadingMeters)}</span>
            </div>
          ))}
          <div className="muted">Le coût du trajet est compté une seule fois, puis partagé selon les mètres de plancher.</div>
        </div>
      )}
      {canEdit && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <Button size="small" onClick={() => setEditing(true)}>{group ? 'Modifier le groupage' : 'Grouper avec d’autres missions'}</Button>
          {group && (
            <Button size="small" onClick={() => confirm(`Dégrouper ${group.reference} ?`, 'Les missions restent : chacune retrouve son propre coût.', () => run(() => api.delete(`/load-groups/${group.id}`), 'Missions dégroupées'))}>
              Dégrouper
            </Button>
          )}
        </div>
      )}
      {editing && <GroupModal mission={mission} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** Choix des missions à réunir : même conducteur, donc même camion. */
function GroupModal({ mission, onClose }: { mission: Mission; onClose: () => void }) {
  const { run, pending } = useAction();
  const group: LoadGroupInfo | null | undefined = mission.load?.group;
  // Autour des mêmes dates : un groupage est un même trajet
  const { data, isFetching } = useApi<Page<Mission>>('/missions', { params: {
    pageSize: 200, ...(mission.driverId ? { driverId: mission.driverId } : { status: 'DRAFT' }),
    from: dayjs(mission.pickupAt).subtract(7, 'day').toISOString(), to: dayjs(mission.deliveryAt).add(7, 'day').toISOString(),
  } });
  const free = (data?.items ?? []).filter((m) => m.id !== mission.id && m.status !== 'CANCELLED' && (!m.loadGroupId || m.loadGroupId === mission.loadGroupId) && (mission.driverId || !m.driverId));
  const save = ({ others }: { others: string[] }) => {
    const missionIds = [mission.id, ...others];
    return run(() => (group ? api.put(`/load-groups/${group.id}`, { missionIds }) : api.post('/load-groups', { missionIds })), 'Chargement enregistré');
  };
  return (
    <FormModal<{ others: string[] }> title={`Grouper ${mission.reference}`} open onClose={onClose} pending={pending} width={640} onSubmit={save}
      initialValues={{ others: group?.missions.filter((m) => m.id !== mission.id).map((m) => m.id) ?? [] }}>
      <p className="muted" style={{ marginTop: 0 }}>
        Réunissez les missions transportées par le même camion, pendant le même trajet. Chacune garde les kilomètres du trajet complet : le coût n’est compté qu’une fois.
      </p>
      <Form.Item name="others" label="Avec ces missions" rules={[{ required: true, type: 'array', min: 1, message: 'Choisissez au moins une mission' }]}
        extra={mission.driverId ? 'Seules les missions du même conducteur sont proposées.' : 'Seules les missions sans conducteur sont proposées.'}>
        <Select mode="multiple" loading={isFetching} placeholder="Missions" optionFilterProp="label"
          options={free.map((m) => ({ value: m.id, label: `${m.reference} · ${m.client.name} · ${m.pickupCity} → ${m.deliveryCity} · ${period(m.pickupAt, m.deliveryAt)}${m.loadingMeters == null ? '' : ` · ${meters(m.loadingMeters)}`}` }))} />
      </Form.Item>
    </FormModal>
  );
}

/** Étiquettes de la liste : chargement groupé et capacité dépassée. */
export const LoadTags = ({ mission: { load } }: { mission: Mission }) => (
  <>
    {load?.group && <StatusTag tone="blueLight">Groupé {load.group.reference}</StatusTag>}
    {load?.over && <StatusTag tone="gold">Plancher dépassé ({load.fillPercent} %)</StatusTag>}
  </>
);
