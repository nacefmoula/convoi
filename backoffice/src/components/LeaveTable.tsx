import { Alert, Button, Descriptions, Flex, Form, Input, Switch } from 'antd';
import { Palmtree } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi, type Params } from '../api';
import { count, dateTime, day, days, driverName, fullName, toDay } from '../format';
import { LEAVE_STATUS, LEAVE_TYPE, LEAVE_UNIT } from '../labels';
import type { Leave } from '../types';
import { PersonCell } from './DriverCells';
import type { Filters } from './filters';
import { DayPicker, FormModal, Loaded, PagedTable, required, RowActions, rowLink, SidePanel, StatusTag } from './ui';

type Refusal = { id: string; step: 'reject' | 'cancel' };
type Shorten = Pick<Leave, 'id' | 'startDate' | 'endDate'>;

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
        { title: 'Durée', align: 'right', render: (_, l) => <>{days(l.days)}<div className="muted">{LEAVE_UNIT[l.unit ?? 'OUVRES']}</div></> },
        { title: 'Statut', render: (_, l) => <Flex gap={4} wrap><StatusTag labels={LEAVE_STATUS} value={l.status} />{l.excess && <StatusTag tone="gold">Dépasse le solde</StatusTag>}</Flex> },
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
  const [shortening, setShortening] = useState<Shorten | null>(null);
  const reject = refusing?.step === 'reject';
  return (
    <>
      <SidePanel title="Demande de congé" size={480} open={!!opened} onClose={() => open(null)} destroyOnHidden>
        {opened && <Detail id={opened} onRefuse={setRefusing} onShorten={setShortening} />}
      </SidePanel>
      <FormModal<{ note: string }>
        title={reject ? 'Refuser la demande' : 'Annuler ce congé validé'} open={!!refusing} onClose={() => setRefusing(null)} pending={pending} okText={reject ? 'Refuser' : 'Annuler le congé'}
        onSubmit={({ note }) => run(() => api.post(`/leaves/${refusing!.id}/${refusing!.step}`, { note }), reject ? 'Demande refusée' : 'Congé annulé, jours rendus au conducteur')}
      >
        <Reason />
      </FormModal>
      <FormModal<{ endDate: string; note: string }>
        title="Écourter ce congé" open={!!shortening} onClose={() => setShortening(null)} pending={pending} okText="Écourter"
        onSubmit={(values) => run(() => api.post(`/leaves/${shortening!.id}/shorten`, values), 'Congé écourté, jours rendus au conducteur')}
      >
        <Form.Item name="endDate" label="Nouveau dernier jour de congé" rules={required} extra="Les jours suivants ne sont plus pris. Pour un arrêt maladie : choisissez la veille de l'arrêt, le conducteur pourra ensuite l'envoyer.">
          <DayPicker min={toDay(shortening?.startDate) ?? undefined} max={shortening ? new Date(Date.parse(shortening.endDate) - 86_400_000).toISOString().slice(0, 10) : undefined} />
        </Form.Item>
        <Reason />
      </FormModal>
    </>
  );
}

const Reason = () => (
  <Form.Item name="note" label="Motif" extra="Le conducteur le verra dans l'application." rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
);

function Detail({ id, onRefuse, onShorten }: { id: string; onRefuse: (refusal: Refusal) => void; onShorten: (leave: Shorten) => void }) {
  const query = useApi<Leave>(`/leaves/${id}`);
  const { run, pending } = useAction();
  return (
    <Loaded query={query}>
      {(leave) => {
        const waiting = leave.status === 'PENDING';
        const { counter, excess, driver: { leftOn } } = leave;
        const { absent = 0, missions = 0 } = leave.impact ?? {};
        return (
          <Flex vertical gap="middle">
            <Flex justify="space-between" align="center"><strong style={{ fontSize: 16 }}>{driverName(leave.driver)}</strong><StatusTag labels={LEAVE_STATUS} value={leave.status} /></Flex>
            <Descriptions column={1} size="small" items={[
              { label: 'Type', children: LEAVE_TYPE[leave.type] },
              { label: 'Période', children: `${day(leave.startDate)} → ${day(leave.endDate)}` },
              { label: 'Durée', children: `${days(leave.days)} ${LEAVE_UNIT[leave.unit ?? 'OUVRES']}` },
              ...(counter ? [{ label: 'Compteur', children: counter.from ? `Acquis ${days(counter.acquired)}, pris ${days(counter.taken)}, en attente ${days(counter.pending)}, restant ${days(counter.remaining)}` : 'Date d’entrée manquante : compteur impossible' }] : []),
              { label: 'Commentaire', children: leave.comment || '-' },
              ...(leave.decidedBy ? [{ label: waiting ? '' : 'Traitée par', children: `${fullName(leave.decidedBy)}, le ${dateTime(leave.decidedAt)}` }] : []),
              ...(leave.decisionNote ? [{ label: 'Motif', children: leave.decisionNote }] : []),
            ]} />
            {excess && (
              <Alert type="warning" showIcon title={`Dépasse le solde de ${days(excess.days)}`}
                description={`Solde avant cette demande : ${days(excess.available)}. Prévu au ${day(leave.startDate)} : ${days(excess.projected)}, avec les droits acquis d’ici là. Vous pouvez valider quand même.`} />
            )}
            {leftOn && leave.endDate > leftOn && (waiting || leave.status === 'APPROVED') && (
              <Alert type="warning" showIcon title={`Au-delà de la date de sortie (${day(leftOn)})`} description="Les jours d’après ne sont pas décomptés. Corrigez la date de sortie si le contrat va plus loin, sinon écourtez ou annulez ce congé." />
            )}
            {counter?.toVerify && <Alert type="info" showIcon title="Compteur à vérifier" description={counter.from ? 'Aucun solde initial : les congés pris avant le logiciel ne sont pas connus. Saisissez le solde du bulletin de paie.' : 'Renseignez la date d’entrée dans la fiche du conducteur.'} />}
            {missions > 0 && <Alert type="warning" showIcon title={`${count(missions, 'mission')} déjà ${missions > 1 ? 'données' : 'donnée'} à ce conducteur sur la période`} description="Prévenez l'exploitation avant de valider." />}
            {absent > 0 && <Alert type="warning" showIcon title={`${count(absent, 'autre conducteur')} déjà ${absent > 1 ? 'absents' : 'absent'} sur la période`} />}
            {leave.type === 'MALADIE' && leave.status !== 'REJECTED' && leave.status !== 'CANCELLED' && (
              <Flex gap="small" align="center">
                <Switch id="lie-au-travail" checked={leave.workRelated} loading={pending} onChange={(workRelated) => void run(() => api.put(`/leaves/${id}/work-related`, { workRelated }), 'Arrêt mis à jour')} />
                <label htmlFor="lie-au-travail">Accident du travail ou maladie professionnelle<span className="muted" style={{ display: 'block' }}>Le salarié acquiert alors 2,5 jours de congés par mois, au lieu de 2.</span></label>
              </Flex>
            )}
            <Flex gap="small" justify="end">
              {waiting && <Button onClick={() => onRefuse({ id, step: 'reject' })}>Refuser</Button>}
              {waiting && <Button type="primary" loading={pending} onClick={() => void run(() => api.post(`/leaves/${id}/approve`, {}), 'Congé validé')}>Valider le congé</Button>}
              {leave.status === 'APPROVED' && leave.startDate < leave.endDate && <Button onClick={() => onShorten(leave)}>Écourter…</Button>}
              {leave.status === 'APPROVED' && <Button danger onClick={() => onRefuse({ id, step: 'cancel' })}>Annuler ce congé</Button>}
            </Flex>
          </Flex>
        );
      }}
    </Loaded>
  );
}
