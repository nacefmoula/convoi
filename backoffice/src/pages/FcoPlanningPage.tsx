import { Button, Flex } from 'antd';
import { CalendarClock, CalendarPlus, GraduationCap, Send } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, emptyToNull, useApi } from '../api';
import { AckCell, AppointmentFormModal } from '../components/appointments';
import { useAppointmentActions } from '../components/AppointmentsPanel';
import { PersonCell } from '../components/DriverCells';
import FigureTile from '../components/FigureTile';
import { useFilters } from '../components/filters';
import { Chips, DataTable, DocumentTag, PageHeader, RowActions, StatusTag } from '../components/ui';
import { dateTime, day } from '../format';
import { APPOINTMENT_STATUS } from '../labels';
import type { FcoRow, FcoSummary } from '../types';

type View = 'all' | 'due' | 'unplanned' | 'planned';
const VIEWS: { value: View; label: string }[] = [
  { value: 'due', label: 'À échéance' },
  { value: 'unplanned', label: 'À planifier' },
  { value: 'planned', label: 'Session planifiée' },
  { value: 'all', label: 'Tous' },
];
const EMPTY: Record<View, string> = {
  all: 'Aucun conducteur actif.',
  due: 'Aucune FCO ni FIMO / CQC à renouveler prochainement.',
  unplanned: 'Rien à planifier : chaque échéance proche a sa session.',
  planned: 'Aucune session planifiée.',
};
const DOC = { FCO: 'FCO', FIMO_CQC: 'FIMO / CQC' } as const;

/**
 * Planification FCO (W19) : les conducteurs avec l'échéance de leur FCO et de leur FIMO / CQC, la plus proche d'abord.
 * Une session est un rendez-vous de type FCO, envoyé au conducteur ; quand son document est renouvelé, on la marque effectuée
 * (elle est alors reliée au nouveau document).
 */
export default function FcoPlanningPage() {
  const filters = useFilters<{ view: View }>('fco', { view: 'due' });
  const { view } = filters.values;
  const query = useApi<{ summary: FcoSummary; items: FcoRow[] }>('/fco-planning', { params: { view }, every: 60 });
  const all = useApi<{ summary: FcoSummary }>('/fco-planning', { params: { view: 'all' }, every: 60 }).data?.summary;
  const actions = useAppointmentActions();
  const [planning, setPlanning] = useState<string[] | null>(null);

  return (
    <>
      <PageHeader title="Planification FCO" subtitle="Échéances de la FCO et de la FIMO / CQC. Les sessions sont des rendez-vous envoyés aux conducteurs.">
        <Button type="primary" icon={<CalendarPlus />} onClick={() => setPlanning([])}>Planifier une session</Button>
      </PageHeader>
      <div className="figures">
        <FigureTile icon={<GraduationCap />} tone={all?.expired ? 'red' : 'blue'} title="Échues" value={all?.expired} note="FCO ou FIMO / CQC expirée" />
        <FigureTile icon={<CalendarClock />} tone={all?.expiring ? 'gold' : 'blue'} title="À renouveler" value={all?.expiring} note="Échéance proche" />
        <FigureTile icon={<CalendarPlus />} tone={all?.toPlan ? 'gold' : 'blue'} title="À planifier" value={all?.toPlan} note="Sans session prévue" />
        <FigureTile icon={<Send />} tone="blue" title="Sessions planifiées" value={all?.planned} />
      </div>
      <DataTable<FcoRow & { id: string }>
        query={query}
        items={query.data?.items.map((r) => ({ ...r, id: r.driver.id }))}
        filters={filters}
        emptyIcon={GraduationCap}
        empty={EMPTY[view]}
        toolbar={<Chips<View> value={view} onChange={(value) => filters.set({ view: value })} options={VIEWS} />}
        columns={[
          { title: 'Conducteur', render: (_, r) => <Link to={`/conducteurs/${r.driver.id}?onglet=documents`}><PersonCell person={r.driver.user} /></Link> },
          {
            title: 'Échéance suivie',
            render: (_, r) => r.due
              ? (
                <Flex vertical gap={4} align="start">
                  <span><strong>{DOC[r.due.type]}</strong> <span className="tabular">le {day(r.due.expiresAt)}</span></span>
                  <DocumentTag status={r.due.status} daysLeft={r.due.daysLeft} />
                  {r.documents.filter((d) => d.expiresAt && d.type !== r.due?.type).map((d) => <span key={d.id} className="muted">{DOC[d.type]} le {day(d.expiresAt)}</span>)}
                </Flex>
              )
              : <span className="muted">Aucun document FCO ni FIMO / CQC</span>,
          },
          {
            title: 'Session',
            render: (_, r) => r.session
              ? (
                <Flex vertical gap={4} align="start">
                  <span className="tabular">{dateTime(r.session.scheduledAt)}</span>
                  {r.session.overdue && <StatusTag labels={APPOINTMENT_STATUS} value="OVERDUE" />}
                  {r.session.postponedFrom && <span className="muted">Report du {dateTime(r.session.postponedFrom.scheduledAt)}</span>}
                  {r.session.location && <span className="muted">{r.session.location}</span>}
                  <AckCell ack={r.session.ack} changed={r.session.changedSinceSent} />
                  {r.renewedDocument && <StatusTag tone="green">Document renouvelé ({DOC[r.renewedDocument.type as 'FCO']} jusqu'au {day(r.renewedDocument.expiresAt)})</StatusTag>}
                </Flex>
              )
              : <span className="muted">Aucune</span>,
          },
          {
            title: '',
            align: 'right',
            render: (_, r) => {
              const session = r.session;
              if (!session) return <Button size="small" type="primary" icon={<CalendarPlus />} onClick={() => setPlanning([r.driver.id])}>Planifier</Button>;
              return (
                <RowActions menu={[
                  ...(session.overdue ? [] : [{ key: 'postpone', label: 'Reporter la session', onClick: () => actions.close(session) }]),
                  { key: 'cancel', label: 'Annuler la session', danger: true, onClick: () => actions.cancel(session) },
                ]}>
                  {session.overdue
                    ? <Button size="small" type="primary" onClick={() => actions.close(session)}>Clôturer</Button>
                    : <Button size="small" icon={<Send />} onClick={() => void actions.send(session)}>{session.sentAt ? 'Renvoyer' : 'Envoyer'}</Button>}
                  {!session.overdue && session.canComplete && <Button size="small" type={r.renewedDocument ? 'primary' : 'default'} onClick={() => actions.complete(session)}>Effectuée</Button>}
                </RowActions>
              );
            },
          },
        ]}
      />
      <AppointmentFormModal
        open={!!planning}
        onClose={() => setPlanning(null)}
        pending={actions.pending}
        driverIds={planning ?? undefined}
        kind="FCO"
        onSubmit={({ driverIds, send, ...values }) => actions.run(
          () => api.post('/appointments', { ...emptyToNull(values), driverIds, send: !!send }),
          send ? 'Session planifiée et envoyée' : 'Session planifiée',
        )}
      />
      {actions.cancelModal}
      {actions.closeModal}
    </>
  );
}
