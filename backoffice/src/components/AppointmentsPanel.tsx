import { Button, Form, Input } from 'antd';
import { CalendarClock, CalendarPlus, Send } from 'lucide-react';
import { useState } from 'react';
import { api, emptyToNull, useAction } from '../api';
import { dateTime } from '../format';
import { APPOINTMENT_KIND, APPOINTMENT_STATUS } from '../labels';
import type { Appointment } from '../types';
import { AckCell, AppointmentFormModal } from './appointments';
import { PersonCell } from './DriverCells';
import { useFilters } from './filters';
import { Chips, FormModal, ObjectCell, PagedTable, RowActions, StatusTag, useConfirm } from './ui';

type View = 'PLANNED' | 'DONE' | 'CANCELLED' | 'ALL';
const VIEWS: { value: View; label: string }[] = [
  { value: 'PLANNED', label: 'À venir' },
  { value: 'DONE', label: 'Effectués' },
  { value: 'CANCELLED', label: 'Annulés' },
  { value: 'ALL', label: 'Tous' },
];

/** Annuler, marquer effectué, envoyer : actions d'un rendez-vous, partagées avec la planification FCO. */
export function useAppointmentActions() {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [cancelling, setCancelling] = useState<Appointment | null>(null);
  return {
    pending,
    run,
    send: (a: Appointment) => run(() => api.post(`/appointments/${a.id}/send`), a.sentAt ? 'Rendez-vous renvoyé au conducteur' : 'Rendez-vous envoyé au conducteur'),
    complete: (a: Appointment) => confirm(
      'Marquer ce rendez-vous comme effectué ?',
      a.kind === 'FCO' ? 'Il est relié au document FCO ou FIMO / CQC renouvelé du conducteur, s\'il en a déposé un depuis la planification.' : 'Il passe dans les rendez-vous effectués.',
      () => run(() => api.post(`/appointments/${a.id}/complete`, {}), 'Rendez-vous effectué'),
    ),
    cancel: (a: Appointment) => setCancelling(a),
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
  const filters = useFilters<{ view: View }>(`rdv-${driverId ?? 'tous'}`, { view: 'PLANNED' });
  const { view } = filters.values;
  const actions = useAppointmentActions();
  const [editing, setEditing] = useState<Appointment | 'new' | null>(null);
  const appointment = editing && editing !== 'new' ? editing : null;

  return (
    <>
      <PagedTable<Appointment>
        path="/appointments"
        params={{ driverId, status: view === 'ALL' ? undefined : view }}
        every={30}
        filters={filters}
        emptyIcon={CalendarClock}
        empty={view === 'PLANNED' ? 'Aucun rendez-vous à venir.' : 'Aucun rendez-vous.'}
        emptyAction={<Button type="primary" icon={<CalendarPlus />} onClick={() => setEditing('new')}>Nouveau rendez-vous</Button>}
        toolbar={(
          <>
            <Chips<View> value={view} onChange={(value) => filters.set({ view: value })} options={VIEWS} />
            <Button type="primary" icon={<CalendarPlus />} onClick={() => setEditing('new')}>Nouveau rendez-vous</Button>
          </>
        )}
        columns={[
          { title: 'Rendez-vous', render: (_, a) => <ObjectCell icon={CalendarClock} title={a.subject} detail={[APPOINTMENT_KIND[a.kind], a.location].filter(Boolean).join(', ')} /> },
          ...(driverId ? [] : [{ title: 'Conducteur', render: (_: unknown, a: Appointment) => <PersonCell person={a.driver.user} /> }]),
          { title: 'Date', render: (_, a) => <span className="tabular">{dateTime(a.scheduledAt)}</span> },
          {
            title: 'Statut',
            render: (_, a) => (
              <>
                <StatusTag labels={APPOINTMENT_STATUS} value={a.status} />
                {a.status === 'CANCELLED' && a.cancelReason && <div className="muted">{a.cancelReason}</div>}
              </>
            ),
          },
          { title: 'Accusé du conducteur', render: (_, a) => <AckCell ack={a.ack} changed={a.changedSinceSent} /> },
          {
            title: '',
            align: 'right',
            render: (_, a) => a.status !== 'PLANNED' ? null : (
              <RowActions
                menu={[
                  { key: 'edit', label: 'Modifier', onClick: () => setEditing(a) },
                  { key: 'done', label: 'Marquer effectué', onClick: () => actions.complete(a) },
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
        onSubmit={({ driverIds, send, ...values }) => actions.run(
          () => (appointment ? api.patch(`/appointments/${appointment.id}`, emptyToNull(values)) : api.post('/appointments', { ...emptyToNull(values), driverIds, send: !!send })),
          appointment ? 'Rendez-vous modifié' : send ? 'Rendez-vous créé et envoyé' : 'Rendez-vous créé',
        )}
      />
      {actions.cancelModal}
    </>
  );
}
