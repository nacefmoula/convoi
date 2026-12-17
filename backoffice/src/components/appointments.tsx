import { Alert, Checkbox, Flex, Form, Input, Select } from 'antd';
import { Send } from 'lucide-react';
import { DriverSelect } from './selects';
import { dateTime } from '../format';
import { ACK, APPOINTMENT_KIND } from '../labels';
import type { Ack, Appointment } from '../types';
import { FormModal, InstantPicker, StatusTag, required } from './ui';

/**
 * Accusé de réception du conducteur : le rendez-vous ou l'avertissement lui est envoyé comme message, il l'acquitte par « Lu et compris »
 * dans l'application. `changed` : modifié depuis l'envoi, à renvoyer.
 */
export function AckCell({ ack, changed = false }: { ack: Ack; changed?: boolean }) {
  return (
    <Flex vertical gap={4} align="start">
      <StatusTag labels={ACK} value={ack.state} />
      {ack.readAt && <span className="muted">le {dateTime(ack.readAt)}</span>}
      {!ack.readAt && ack.deliveredAt && <span className="muted">reçu le {dateTime(ack.deliveredAt)}</span>}
      {changed && <StatusTag tone="gold">Modifié : à renvoyer</StatusTag>}
    </Flex>
  );
}

interface Values {
  driverIds?: string[];
  kind: Appointment['kind'];
  subject: string;
  scheduledAt: string;
  location?: string;
  notes?: string;
  send?: boolean;
}

/**
 * Créer ou modifier un rendez-vous. `driverIds` : conducteurs déjà choisis (fiche conducteur, planification FCO) ; `kind` : nature imposée.
 * À la création, une ligne par conducteur est créée ; avec « envoyer », chacun reçoit le message.
 */
export function AppointmentFormModal({ open, onClose, pending, appointment, driverIds, kind, onSubmit }: {
  open: boolean;
  onClose: () => void;
  pending: boolean;
  appointment?: Appointment | null;
  driverIds?: string[];
  kind?: Appointment['kind'];
  onSubmit: (values: Values) => Promise<boolean>;
}) {
  const editing = !!appointment;
  return (
    <FormModal<Values>
      title={editing ? 'Modifier le rendez-vous' : kind === 'FCO' ? 'Planifier une session FCO' : 'Nouveau rendez-vous'}
      open={open}
      onClose={onClose}
      pending={pending}
      width={600}
      initialValues={appointment
        ? { kind: appointment.kind, subject: appointment.subject, scheduledAt: appointment.scheduledAt, location: appointment.location ?? undefined, notes: appointment.notes ?? undefined }
        : { driverIds, kind: kind ?? 'EVALUATION', subject: kind === 'FCO' ? 'Formation continue FCO' : undefined, send: true }}
      okText={editing ? 'Enregistrer' : 'Planifier'}
      onSubmit={onSubmit}
    >
      {!editing && (
        <Form.Item name="driverIds" label={kind === 'FCO' ? 'Conducteurs de la session' : 'Conducteur'} rules={[{ required: true, message: 'Choisissez au moins un conducteur' }]}
          extra={kind === 'FCO' ? 'Un rendez-vous est créé pour chaque conducteur choisi.' : undefined}>
          <DriverSelect mode="multiple" placeholder="Un ou plusieurs conducteurs" />
        </Form.Item>
      )}
      <Flex gap="middle">
        <Form.Item name="kind" label="Nature" rules={required} style={{ width: 200 }}>
          <Select disabled={!!kind} options={Object.entries(APPOINTMENT_KIND).map(([value, label]) => ({ value, label }))} />
        </Form.Item>
        <Form.Item name="subject" label="Objet" rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]} style={{ flex: 1 }}>
          <Input maxLength={120} placeholder="Ex. : Entretien annuel" />
        </Form.Item>
      </Flex>
      <Flex gap="middle">
        <Form.Item name="scheduledAt" label="Date et heure" rules={required} style={{ flex: 1 }}><InstantPicker /></Form.Item>
        <Form.Item name="location" label="Lieu" style={{ flex: 1 }}><Input maxLength={160} placeholder="Bureau RH, centre de formation…" /></Form.Item>
      </Flex>
      <Form.Item name="notes" label="Précisions (facultatif)"><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
      {!editing
        ? (
          <Form.Item name="send" valuePropName="checked" extra="Le conducteur reçoit un message dans l'application ; son « Lu et compris » s'affiche ici.">
            <Checkbox><Send size={14} style={{ verticalAlign: -2 }} /> Envoyer au conducteur maintenant</Checkbox>
          </Form.Item>
        )
        : appointment?.sentAt && <Alert type="info" showIcon title="Déjà envoyé au conducteur : après modification, renvoyez-le pour qu'il ait la nouvelle version." />}
    </FormModal>
  );
}

