import { Alert, Button, Descriptions, Drawer, Flex, Form, Input } from 'antd';
import { Palmtree } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi, type Params } from '../api';
import { count, dateTime, day, days, driverName, fullName } from '../format';
import { LEAVE_STATUS, LEAVE_TYPE } from '../labels';
import type { Leave } from '../types';
import { PersonCell } from './DriverCells';
import type { Filters } from './filters';
import { FormModal, Loaded, PagedTable, required, RowActions, rowLink, StatusTag } from './ui';

type Refusal = { id: string; step: 'reject' | 'cancel' };

/** Demande ouverte, gardée dans l'adresse : ?demande=... */
function useOpened() {
  const [search, setSearch] = useSearchParams();
  const open = (id: string | null) => setSearch((previous) => {
    if (id) previous.set('demande', id);
    else previous.delete('demande');
    return previous;
  }, { replace: true });
  return { opened: search.get('demande'), open };
}

/** Demandes de congé ; le détail et la décision s'ouvrent à droite (`LeaveDrawer`). */
export default function LeaveTable({ params, filters, toolbar, empty = 'Aucune demande de congé.' }: { params?: Params; filters?: Filters<object>; toolbar?: ReactNode; empty?: string }) {
  const { open } = useOpened();
  return (
    <PagedTable<Leave>
      path="/leaves"
      params={params}
      every={20}
      filters={filters}
      toolbar={toolbar}
      emptyIcon={Palmtree}
      empty={empty}
      onRow={rowLink(({ id }) => open(id))}
      columns={[
        { title: 'Conducteur', render: (_, l) => <PersonCell person={l.driver.user} detail={LEAVE_TYPE[l.type]} /> },
        { title: 'Période', render: (_, l) => <>{day(l.startDate)} → {day(l.endDate)}<div className="muted">Demandé le {dateTime(l.createdAt)}</div></> },
        { title: 'Jours ouvrés', align: 'right', render: (_, l) => Number(l.days) },
        { title: 'Statut', render: (_, l) => <StatusTag labels={LEAVE_STATUS} value={l.status} /> },
        { title: 'Décision', render: (_, l) => (l.decidedBy ? <>{fullName(l.decidedBy)}<div className="muted">{dateTime(l.decidedAt)}</div></> : '-') },
        { title: '', align: 'right', render: (_, l) => l.status === 'PENDING' && <RowActions><Button size="small" onClick={() => open(l.id)}>Traiter</Button></RowActions> },
      ]}
    />
  );
}

/** Détail de la demande ouverte, à placer une fois dans la page. */
export function LeaveDrawer() {
  const { opened, open } = useOpened();
  const [refusing, setRefusing] = useState<Refusal | null>(null);
  const { run, pending } = useAction();
  const reject = refusing?.step === 'reject';
  return (
    <>
      <Drawer title="Demande de congé" size={480} open={!!opened} onClose={() => open(null)} destroyOnHidden>
        {opened && <Detail id={opened} onRefuse={setRefusing} />}
      </Drawer>
      <FormModal<{ note: string }>
        title={reject ? 'Refuser la demande' : 'Annuler ce congé validé'} open={!!refusing} onClose={() => setRefusing(null)} pending={pending} okText={reject ? 'Refuser' : 'Annuler le congé'}
        onSubmit={({ note }) => run(() => api.post(`/leaves/${refusing!.id}/${refusing!.step}`, { note }), reject ? 'Demande refusée' : 'Congé annulé, jours recrédités')}
      >
        <Form.Item name="note" label="Motif" extra="Le conducteur le verra dans l'application." rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </FormModal>
    </>
  );
}

function Detail({ id, onRefuse }: { id: string; onRefuse: (refusal: Refusal) => void }) {
  const query = useApi<Leave>(`/leaves/${id}`);
  const { run, pending } = useAction();
  return (
    <Loaded query={query}>
      {(leave) => {
        const waiting = leave.status === 'PENDING';
        const balance = Number(leave.driver.leaveBalance);
        const left = balance - Number(leave.days);
        const paid = leave.type === 'CONGES_PAYES';
        const { absent = 0, missions = 0 } = leave.impact ?? {};
        return (
          <Flex vertical gap="middle">
            <Flex justify="space-between" align="center"><strong style={{ fontSize: 16 }}>{driverName(leave.driver)}</strong><StatusTag labels={LEAVE_STATUS} value={leave.status} /></Flex>
            <Descriptions column={1} size="small" items={[
              { label: 'Type', children: LEAVE_TYPE[leave.type] },
              { label: 'Période', children: `${day(leave.startDate)} → ${day(leave.endDate)}` },
              { label: 'Durée', children: `${days(Number(leave.days))} ouvrés` },
              ...(paid ? [{ label: 'Solde', children: waiting ? `${days(balance)}, ${left < 0 ? 'insuffisant' : `il restera ${days(left)}`}` : days(balance) }] : []),
              { label: 'Commentaire', children: leave.comment || '-' },
              ...(leave.decidedBy ? [{ label: waiting ? '' : 'Traitée par', children: `${fullName(leave.decidedBy)}, le ${dateTime(leave.decidedAt)}` }] : []),
              ...(leave.decisionNote ? [{ label: 'Motif', children: leave.decisionNote }] : []),
            ]} />
            {missions > 0 && <Alert type="warning" showIcon title={`${count(missions, 'mission')} déjà ${missions > 1 ? 'données' : 'donnée'} à ce conducteur sur la période`} description="Prévenez l'exploitation avant de valider." />}
            {absent > 0 && <Alert type="warning" showIcon title={`${count(absent, 'autre conducteur')} déjà ${absent > 1 ? 'absents' : 'absent'} sur la période`} />}
            <Flex gap="small" justify="end">
              {waiting && <Button onClick={() => onRefuse({ id, step: 'reject' })}>Refuser</Button>}
              {waiting && <Button type="primary" loading={pending} disabled={paid && left < 0} onClick={() => void run(() => api.post(`/leaves/${id}/approve`, {}), 'Congé validé')}>Valider le congé</Button>}
              {leave.status === 'APPROVED' && <Button danger onClick={() => onRefuse({ id, step: 'cancel' })}>Annuler ce congé</Button>}
            </Flex>
          </Flex>
        );
      }}
    </Loaded>
  );
}
