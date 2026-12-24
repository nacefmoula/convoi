import { Alert, Button, Checkbox, Flex, Form, Input } from 'antd';
import dayjs from 'dayjs';
import { Archive, Pencil, Send, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { api, changed, emptyToNull, useAction } from '../api';
import { day, toDay, todayIso } from '../format';
import { WARNING_STATE } from '../labels';
import type { Warning } from '../types';
import { AckCell } from './appointments';
import { PersonCell } from './DriverCells';
import { useFilters } from './filters';
import { DriverSelect } from './selects';
import { Chips, DayPicker, FormModal, ObjectCell, PagedTable, StatusTag, required, useConfirm } from './ui';

type View = 'active' | 'archived' | 'all';
const VIEWS: { value: View; label: string }[] = [
  { value: 'active', label: 'En cours' },
  { value: 'archived', label: 'Archivés' },
  { value: 'all', label: 'Tous' },
];

interface Values {
  driverId?: string;
  reason: string;
  description?: string;
  occurredAt: string;
  documentHandedOn?: string | null;
  send?: boolean;
}

/**
 * Avertissements (RH et administrateur). Un simple enregistrement : date des faits, motif, document remis.
 * Modifiable tant qu'il n'est pas envoyé au conducteur ; ensuite seulement archivable. Jamais supprimé.
 */
export default function WarningsPanel({ driverId }: { driverId?: string }) {
  const filters = useFilters<{ view: View }>(`avertissements-${driverId ?? 'tous'}`, { view: 'active' });
  const { view } = filters.values;
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<Warning | 'new' | null>(null);
  const warning = editing && editing !== 'new' ? editing : null;

  const state = (w: Warning) => (w.archivedAt ? 'ARCHIVED' : w.locked ? 'SENT' : 'DRAFT');
  const add = <Button type="primary" icon={<ShieldAlert />} onClick={() => setEditing('new')}>Nouvel avertissement</Button>;

  return (
    <>
      <PagedTable<Warning>
        path="/warnings"
        params={{ driverId, view }}
        every={30}
        filters={filters}
        emptyIcon={ShieldAlert}
        empty={view === 'archived' ? 'Aucun avertissement archivé.' : 'Aucun avertissement.'}
        emptyAction={add}
        toolbar={<><Chips<View> value={view} onChange={(value) => filters.set({ view: value })} options={VIEWS} />{add}</>}
        columns={[
          { title: 'Motif', render: (_, w) => <ObjectCell icon={ShieldAlert} title={w.reason} detail={w.description && <span title={w.description} style={{ display: 'block', maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.description}</span>} /> },
          ...(driverId ? [] : [{ title: 'Conducteur', render: (_: unknown, w: Warning) => <PersonCell person={w.driver.user} /> }]),
          { title: 'Faits du', render: (_, w) => <span className="tabular">{day(w.occurredAt)}</span> },
          { title: 'Document remis', render: (_, w) => (w.documentHandedOn ? <span className="tabular">le {day(w.documentHandedOn)}</span> : <span className="muted">Non</span>) },
          {
            title: 'Statut',
            render: (_, w) => (
              <Flex vertical gap={4} align="start">
                <StatusTag labels={WARNING_STATE} value={state(w)} />
                {w.archivedAt && <span className="muted">le {day(w.archivedAt)}</span>}
              </Flex>
            ),
          },
          { title: 'Accusé du conducteur', render: (_, w) => (w.sentAt ? <AckCell ack={w.ack} /> : <span className="muted">-</span>) },
          {
            title: '',
            align: 'right',
            render: (_, w) => (
              <Flex gap={4} justify="end" onClick={(event) => event.stopPropagation()}>
                {!w.locked && !w.archivedAt && (
                  <>
                    <Button size="small" icon={<Pencil />} onClick={() => setEditing(w)}>Modifier</Button>
                    <Button size="small" type="primary" icon={<Send />} loading={pending} onClick={() => confirm(
                      'Envoyer cet avertissement au conducteur ?',
                      "Il reçoit un message à lire et à acquitter. Il ne sera plus modifiable : seulement archivable.",
                      () => run(() => api.post(`/warnings/${w.id}/send`), 'Avertissement envoyé'),
                    )}>Envoyer</Button>
                  </>
                )}
                {!w.archivedAt && (
                  <Button size="small" icon={<Archive />} onClick={() => confirm(
                    'Archiver cet avertissement ?',
                    "Il sort de la liste en cours mais reste consultable dans « Archivés ». L'archivage est écrit dans le journal d'audit et ne se défait pas.",
                    () => run(() => api.post(`/warnings/${w.id}/archive`), 'Avertissement archivé'),
                  )}>Archiver</Button>
                )}
              </Flex>
            ),
          },
        ]}
      />
      <FormModal<Values>
        title={warning ? "Modifier l'avertissement" : 'Nouvel avertissement'}
        open={!!editing}
        onClose={() => setEditing(null)}
        pending={pending}
        width={600}
        initialValues={warning
          ? { reason: warning.reason, description: warning.description ?? undefined, occurredAt: toDay(warning.occurredAt), documentHandedOn: toDay(warning.documentHandedOn) }
          : { driverId, occurredAt: todayIso(), send: false }}
        onSubmit={({ send, driverId: chosen, ...values }, opened) => run(
          () => (warning
            ? api.patch(`/warnings/${warning.id}`, changed(opened, values))
            : api.post('/warnings', { ...emptyToNull(values), driverId: chosen ?? driverId, send: !!send })),
          warning ? 'Avertissement modifié' : send ? 'Avertissement enregistré et envoyé' : 'Avertissement enregistré',
        )}
      >
        {!warning && !driverId && <Form.Item name="driverId" label="Conducteur" rules={required}><DriverSelect /></Form.Item>}
        <Form.Item name="reason" label="Motif" rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><Input maxLength={200} placeholder="Ex. : retards répétés au chargement" /></Form.Item>
        <Form.Item name="description" label="Détail (facultatif)"><Input.TextArea rows={4} maxLength={2000} showCount /></Form.Item>
        <Flex gap="middle">
          <Form.Item name="occurredAt" label="Date des faits" rules={required} style={{ flex: 1 }}><DayPicker max={dayjs().format('YYYY-MM-DD')} /></Form.Item>
          <Form.Item name="documentHandedOn" label="Document remis le" style={{ flex: 1 }} extra="Laissez vide si aucun document n'a été remis."><DayPicker /></Form.Item>
        </Flex>
        {!warning
          ? (
            <Form.Item name="send" valuePropName="checked">
              <Checkbox><Send size={14} style={{ verticalAlign: -2 }} /> Envoyer au conducteur maintenant</Checkbox>
            </Form.Item>
          )
          : null}
        <Alert type="warning" showIcon title="Un avertissement envoyé au conducteur n'est plus modifiable : il ne peut qu'être archivé. Il n'est jamais supprimé." />
      </FormModal>
    </>
  );
}
