import { Button, Form, Input } from 'antd';
import { CalendarClock, CalendarPlus, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, changed, emptyToNull, useAction } from '../api';
import { dateTime, day } from '../format';
import { APPOINTMENT_KIND, APPOINTMENT_STATUS } from '../labels';
import type { Appointment } from '../types';
import { AckCell, AppointmentFormModal, CloseAppointmentModal } from './appointments';
import { PersonCell } from './DriverCells';
import { useFilters } from './filters';
import { Chips, FormModal, ObjectCell, PagedTable, RowActions, StatusTag, useConfirm } from './ui';

type View = 'UPCOMING' | 'OVERDUE' | 'DONE' | 'ALL';
const VIEWS: { value: View; label: string }[] = [
  { value: 'UPCOMING', label: 'À venir' },
  { value: 'OVERDUE', label: 'À clôturer' },
  { value: 'DONE', label: 'Effectués' },
  { value: 'ALL', label: 'Tous' },
];
/** Filtre envoyé à l'API pour chaque vue : la date départage « à venir » et « à clôturer ». */
const PARAMS: Record<View, { status?: string; when?: string }> = { UPCOMING: { when: 'upcoming' }, OVERDUE: { when: 'overdue' }, DONE: { status: 'DONE' }, ALL: {} };

/** Clôturer (effectué, absent, reporté), annuler, envoyer : actions d'un rendez-vous, partagées avec la planification FCO. */
export function useAppointmentActions() {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [cancelling, setCancelling] = useState<Appointment | null>(null);
  const [closing, setClosing] = useState<Appointment | null>(null);
  return {
    pending,
    run,
    send: (a: Appointment) => run(() => api.post(`/appointments/${a.id}/send`), a.sentAt ? 'Rendez-vous renvoyé au conducteur' : 'Rendez-vous envoyé au conducteur'),
    complete: (a: Appointment) => confirm(
      'Marquer ce rendez-vous comme effectué ?',
      a.kind === 'FCO' ? 'Il est relié au document FCO ou FIMO / CQC renouvelé du conducteur, s\'il en a déposé un depuis la planification.' : 'Il passe dans les rendez-vous effectués.',
      () => run(() => api.post(`/appointments/${a.id}/complete`, {}), 'Rendez-vous effectué'),
    ),
    /** Rendez-vous échu : effectué, absent ou reporté. Encore à venir : seulement reporté. */
    close: (a: Appointment) => setClosing(a),
    cancel: (a: Appointment) => setCancelling(a),
    closeModal: (
      <CloseAppointmentModal
        appointment={closing}
        postponeOnly={!closing?.overdue}
        pending={pending}
        onClose={() => setClosing(null)}
        onSubmit={({ outcome, note, scheduledAt, location, reason, send }) => {
          const id = closing!.id;
          if (outcome === 'DONE') return run(() => api.post(`/appointments/${id}/complete`, {}), 'Rendez-vous effectué');
          if (outcome === 'ABSENT') return run(() => api.post(`/appointments/${id}/absent`, emptyToNull({ note: note?.trim() ?? null })), 'Rendez-vous clos : conducteur absent');
          return run(() => api.post(`/appointments/${id}/postpone`, emptyToNull({ scheduledAt, location: location?.trim() ?? null, reason: reason?.trim() ?? null, send: !!send })), 'Rendez-vous reporté : le nouveau rendez-vous est créé');
        }}
      />
    ),
    cancelModal: (
      <FormModal<{ reason?: string }>
        title="Annuler le rendez-vous"
        okText="Annuler le rendez-vous"
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        pending={pending}
        onSubmit={({ reason }) => run(() => api.post(`/appointments/${cancelling!.id}/cancel`, emptyToNull({ reason: reason?.trim() ?? null })), 'Rendez-vous annulé')}
      >
        <Form.Item name="reason" label="Motif (facultatif)"><Input.TextArea rows={2} maxLength={300} /></Form.Item>
      </FormModal>
    ),
  };
}

/**
 * Rendez-vous RH. Sur la fiche d'un conducteur (`driverId`) ou pour tous les conducteurs.
 * Chaque rendez-vous peut être envoyé au conducteur comme message : son « Lu et compris » s'affiche dans la colonne Accusé.
 */
export default function AppointmentsPanel({ driverId }: { driverId?: string }) {
  const filters = useFilters<{ view: View }>(`rdv-${driverId ?? 'tous'}`, { view: 'UPCOMING' });
  const { view } = filters.values;
  // Lien « À traiter » du tableau de bord : ?vue=OVERDUE ouvre directement les rendez-vous à clôturer
  const [search] = useSearchParams();
  const wanted = search.get('vue');
  useEffect(() => {
    if (wanted === 'OVERDUE') filters.set({ view: 'OVERDUE' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  const actions = useAppointmentActions();
  const [editing, setEditing] = useState<Appointment | 'new' | null>(null);
  const appointment = editing && editing !== 'new' ? editing : null;

  return (
    <>
      <PagedTable<Appointment>
        path="/appointments"
        params={{ driverId, ...PARAMS[view] }}
        every={30}
        filters={filters}
        emptyIcon={CalendarClock}
        empty={view === 'UPCOMING' ? 'Aucun rendez-vous à venir.' : view === 'OVERDUE' ? 'Aucun rendez-vous à clôturer.' : 'Aucun rendez-vous.'}
        emptyAction={<Button type="primary" icon={<CalendarPlus />} onClick={() => setEditing('new')}>Nouveau rendez-vous</Button>}
        toolbar={(
          <>
            <Chips<View> value={view} onChange={(value) => filters.set({ view: value })} options={VIEWS} />
            <Button type="primary" icon={<CalendarPlus />} onClick={() => setEditing('new')}>Nouveau rendez-vous</Button>
          </>
        )}
        columns={[
          { title: 'Rendez-vous', render: (_, a) => {
            // Textes sur une ligne (complets en survol) : la colonne d'actions reste visible
            const detail = [APPOINTMENT_KIND[a.kind], a.location].filter(Boolean).join(', ');
            return <ObjectCell icon={CalendarClock} title={<span className="ellipsis" style={{ display: 'block', maxWidth: 240 }} title={a.subject}>{a.subject}</span>} detail={<span className="ellipsis" style={{ display: 'block', maxWidth: 240 }} title={detail}>{detail}</span>} />;
          },
        },
          ...(driverId ? [] : [{ title: 'Conducteur', render: (_: unknown, a: Appointment) => <PersonCell person={a.driver.user} /> }]),
          { title: 'Date', render: (_, a) => <span className="tabular">{dateTime(a.scheduledAt)}</span> },
          {
            title: 'Statut',
            render: (_, a) => (
              // Notes sur une ligne chacune (texte complet en survol) pour que la colonne d'actions reste visible
              <div style={{ maxWidth: 190 }}>
                <StatusTag labels={APPOINTMENT_STATUS} value={a.overdue ? 'OVERDUE' : a.status} />
                {[
                  a.status === 'CANCELLED' ? a.cancelReason : null,
                  a.status === 'ABSENT' || a.status === 'POSTPONED' ? a.closeNote : null,
                  a.postponedTo ? `Reporté au ${day(a.postponedTo.scheduledAt)}` : null,
                  a.postponedFrom ? `Report du ${day(a.postponedFrom.scheduledAt)}` : null,
                ].filter(Boolean).map((note) => <div key={note} className="muted ellipsis" title={note ?? undefined}>{note}</div>)}
              </div>
            ),
          },
          { title: 'Accusé du conducteur', render: (_, a) => <AckCell ack={a.ack} changed={a.changedSinceSent} /> },
          {
            title: '',
            align: 'right',
            render: (_, a) => a.status !== 'PLANNED' ? null : a.overdue ? (
              // Échu : on ne l'envoie plus, on le clôture
              <RowActions
                menu={[
                  { key: 'edit', label: 'Modifier', onClick: () => setEditing(a) },
                  { key: 'cancel', label: 'Annuler le rendez-vous', danger: true, onClick: () => actions.cancel(a) },
                ]}
              >
                <Button size="small" type="primary" onClick={() => actions.close(a)}>Clôturer</Button>
              </RowActions>
            ) : (
              <RowActions
                menu={[
                  { key: 'edit', label: 'Modifier', onClick: () => setEditing(a) },
                  ...(a.canComplete ? [{ key: 'done', label: 'Marquer effectué', onClick: () => actions.complete(a) }] : []),
                  { key: 'postpone', label: 'Reporter', onClick: () => actions.close(a) },
                  { key: 'cancel', label: 'Annuler le rendez-vous', danger: true, onClick: () => actions.cancel(a) },
                ]}
              >
                <Button size="small" icon={<Send />} type={a.sentAt && !a.changedSinceSent ? 'default' : 'primary'} loading={actions.pending} onClick={() => void actions.send(a)}>
                  {a.sentAt ? 'Renvoyer' : 'Envoyer'}
                </Button>
              </RowActions>
            ),
          },
        ]}
      />
      <AppointmentFormModal
        open={!!editing}
        onClose={() => setEditing(null)}
        pending={actions.pending}
        appointment={appointment}
        driverIds={driverId ? [driverId] : undefined}
        onSubmit={({ driverIds, send, ...values }, opened) => actions.run(
          () => (appointment ? api.patch(`/appointments/${appointment.id}`, changed(opened, values)) : api.post('/appointments', { ...emptyToNull(values), driverIds, send: !!send })),
          appointment ? 'Rendez-vous modifié' : send ? 'Rendez-vous créé et envoyé' : 'Rendez-vous créé',
        )}
      />
      {actions.cancelModal}
      {actions.closeModal}
    </>
  );
}
