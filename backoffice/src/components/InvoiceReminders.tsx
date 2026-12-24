import { Alert, Button, Checkbox, Flex, Form, Input, Segmented, Skeleton } from 'antd';
import { Ban, FileText, Mail } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { humanMessage } from '../errors';
import { count, dateTime, day, euros, fullName, todayIso } from '../format';
import { REMINDER_STATUS } from '../labels';
import type { InvoiceReminders } from '../types';
import { CopyLink } from './files';
import { DataTable, DayPicker, Dialog, FormModal, Loaded, required, RowActions, Section, StatusTag, useConfirm } from './ui';

const cents = (value: number) => euros(value / 100);
const FORMAL_NOTICE = 4;

interface Values {
  level: number;
  to: string;
  subject: string;
  body: string;
  withPenalties: boolean;
  withFee: boolean;
}

/**
 * Relance d'une facture : le bureau choisit le niveau, relit le texte, puis envoie. Le reste dû affiché est renvoyé à l'API,
 * qui le relit juste avant l'envoi. Dernier niveau : un projet de mise en demeure en PDF, jamais envoyé par le logiciel.
 */
export function ReminderModal({ invoiceId, onClose }: { invoiceId: string | null; onClose: () => void }) {
  const query = useApi<InvoiceReminders>(`/reminders/invoices/${invoiceId}`, { enabled: !!invoiceId });
  if (!invoiceId) return null;
  if (!query.data) return <Dialog title="Relancer" open onCancel={onClose} footer={null} width={720}>{query.isError ? <Loaded query={query}>{() => null}</Loaded> : <Skeleton active />}</Dialog>;
  // Le reste dû fait partie de la clé : s'il change, le texte est refait avec le bon montant
  return <ReminderForm key={`${invoiceId}-${query.data.balanceDueCents}`} data={query.data} onClose={onClose} />;
}

function ReminderForm({ data, onClose }: { data: InvoiceReminders; onClose: () => void }) {
  const [form] = Form.useForm<Values>();
  const { run, pending } = useAction();
  const open = data.levels.filter((l) => !l.refusal);
  const first = open.find((l) => l.level === data.next?.level) ?? open[0];
  const level = Form.useWatch('level', form) ?? first?.level;
  const withPenalties = Form.useWatch('withPenalties', form);
  const withFee = Form.useWatch('withFee', form);
  const notice = level === FORMAL_NOTICE;
  const total = data.balanceDueCents + (withPenalties ? data.penaltyCents : 0) + (withFee ? data.feeCents : 0);
  if (!first) {
    return (
      <Dialog title={`Relancer la facture ${data.number}`} open onCancel={onClose} footer={<Button onClick={onClose}>Fermer</Button>}>
        <p>Aucune relance possible aujourd’hui.</p>
        <ul>{data.levels.map((l) => <li key={l.level}><strong>{l.name}</strong> : {l.refusal}</li>)}</ul>
      </Dialog>
    );
  }
  const textOf = (n: number) => {
    const found = data.levels.find((l) => l.level === n)!;
    return { subject: found.subject, body: found.body };
  };
  const submit = async ({ to, level: chosen, ...values }: Values) => {
    const body = { ...values, balanceDueCents: data.balanceDueCents };
    const done = chosen === FORMAL_NOTICE
      ? await run(() => api.post(`/reminders/invoices/${data.id}/formal-notice`, body), 'Projet de mise en demeure prêt : relisez-le dans l’historique de la facture')
      : await run(() => api.post(`/reminders/invoices/${data.id}/send`, { ...body, to, level: chosen }), `${data.levels[chosen - 1].name} envoyé${chosen === 1 ? '' : 'e'} à ${to}`);
    if (done) onClose();
  };
  return (
    <Dialog title={`Relancer la facture ${data.number}`} open onCancel={onClose} onOk={() => form.submit()} okText={notice ? 'Préparer le PDF' : 'Envoyer'} okButtonProps={{ icon: notice ? <FileText /> : <Mail /> }}
      confirmLoading={pending} width={720} mask={{ closable: false }}>
      <Flex justify="space-between" wrap gap="small" style={{ margin: '8px 0 16px' }}>
        <span>{data.client.name}<span className="muted"> · échue le {day(data.dueDate)}, {count(data.daysLate, 'jour')} de retard</span></span>
        <strong className="tabular">Reste dû : {cents(data.balanceDueCents)}</strong>
      </Flex>
      {data.draftCreditNotes > 0 && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Un avoir est en brouillon sur cette facture : émettez-le ou supprimez-le avant de relancer." />}
      <Form form={form} layout="vertical" validateTrigger="onBlur" onFinish={(values: Values) => void submit(values)}
        initialValues={{ level: first.level, to: data.email ?? undefined, withPenalties: false, withFee: false, ...textOf(first.level) }}
        onValuesChange={(changed: Partial<Values>) => changed.level && form.setFieldsValue(textOf(changed.level))}>
        <Form.Item name="level" label="Niveau" extra={open.length < data.levels.length ? data.levels.filter((l) => l.refusal).map((l) => `${l.name} : ${l.refusal!.charAt(0).toLowerCase()}${l.refusal!.slice(1)}`).join('. ') : undefined}>
          <Segmented options={data.levels.map((l) => ({ value: l.level, label: l.name, disabled: !!l.refusal }))} />
        </Form.Item>
        {notice
          ? <Alert type="info" showIcon style={{ marginBottom: 16 }} title="Un courrier en PDF, avec la copie de la facture. Le logiciel ne l’envoie jamais : relisez-le, signez-le, puis postez-le en recommandé." />
          : <Form.Item name="to" label="Destinataire" rules={[{ required: true, type: 'email', message: 'Adresse e-mail obligatoire' }]}><Input /></Form.Item>}
        <Form.Item name="subject" label="Objet" rules={[{ required: true, whitespace: true, message: 'Champ obligatoire' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="body" label="Message" extra={notice ? undefined : 'La facture en PDF est jointe.'} rules={[{ required: true, whitespace: true, message: 'Champ obligatoire' }]}><Input.TextArea autoSize={{ minRows: 7, maxRows: 14 }} maxLength={4000} /></Form.Item>
        <div className="muted" style={{ marginBottom: 8 }}>À ajouter à la demande, si vous le décidez (montants indicatifs, taux de {String(data.penaltyRate).replace('.', ',')} % à valider avec l’expert-comptable) :</div>
        <Flex vertical gap={4}>
          <Form.Item name="withPenalties" valuePropName="checked" noStyle><Checkbox disabled={!data.penaltyCents}>Pénalités de retard : {cents(data.penaltyCents)}</Checkbox></Form.Item>
          <Form.Item name="withFee" valuePropName="checked" noStyle><Checkbox>Indemnité forfaitaire de recouvrement : {cents(data.feeCents)}</Checkbox></Form.Item>
        </Flex>
        {(withPenalties || withFee) && <p style={{ marginBottom: 0 }}>Le détail est ajouté à la fin du texte. <strong>Total réclamé : {cents(total)}</strong></p>}
      </Form>
    </Dialog>
  );
}

/** Historique et litige, sur la fiche de la facture. */
export default function InvoiceRemindersSection({ invoiceId }: { invoiceId: string }) {
  const query = useApi<InvoiceReminders>(`/reminders/invoices/${invoiceId}`);
  const [sending, setSending] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [posting, setPosting] = useState<string | null>(null);
  const [reading, setReading] = useState<InvoiceReminders['history'][number] | null>(null);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const { data } = query;
  if (!data) return <Section title="Relances"><Loaded query={query}>{() => null}</Loaded></Section>;
  const settled = data.balanceDueCents <= 0;
  if (settled && !data.history.length && !data.disputedAt) return null;
  const resolve = (id: string, sent: boolean) => run(() => api.post(`/reminders/${id}/resolve`, { sent }), sent ? 'Relance marquée comme envoyée' : 'Relance à refaire');
  return (
    <Section
      title="Relances"
      extra={!settled && (
        <Flex gap="small">
          {data.disputedAt
            ? <Button size="small" onClick={() => confirm('Clore le litige ?', 'Les relances redeviennent possibles.', () => run(() => api.delete(`/reminders/invoices/${data.id}/dispute`), 'Litige clos'))}>Clore le litige</Button>
            : <Button size="small" icon={<Ban />} onClick={() => setDisputing(true)}>Signaler un litige</Button>}
          <Button size="small" type={data.next?.ready ? 'primary' : 'default'} disabled={!!data.disputedAt || !data.daysLate} onClick={() => setSending(true)}>Relancer</Button>
        </Flex>
      )}
    >
      {data.disputedAt && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={`Litige depuis le ${day(data.disputedAt)} : relances suspendues`} description={data.disputeReason} />}
      {!settled && data.limitation?.step && (
        <Alert type={data.limitation.step === 12 ? 'error' : 'warning'} showIcon style={{ marginBottom: 16 }}
          title={`Prescription d’un an en transport : ${data.limitation.step === 12 ? 'délai dépassé depuis' : 'à réclamer avant'} le ${day(data.limitation.on)}`}
          description={data.limitation.delivered ? `Livraison du ${day(data.limitation.from)}.` : 'Date de livraison inconnue : délai compté depuis la date de la facture, à vérifier.'} />
      )}
      {!settled && !data.disputedAt && data.next && <p style={{ marginTop: 0 }}>Prochaine étape : <strong>{data.next.name}</strong>, {data.next.ready ? 'possible dès maintenant' : `à partir du ${day(data.next.on)}`}.</p>}
      <DataTable<InvoiceReminders['history'][number]>
        items={data.history}
        empty="Aucune relance envoyée."
        columns={[
          { title: 'Niveau', render: (_, r) => <><strong>{r.name}</strong><div className="muted">{r.automatic ? 'Envoi automatique' : r.createdBy ? fullName(r.createdBy) : '-'}</div></> },
          { title: 'Date', render: (_, r) => (r.level === FORMAL_NOTICE && r.sentAt ? day(r.sentAt) : dateTime(r.sentAt ?? r.createdAt)) },
          { title: 'Montant réclamé', align: 'right', render: (_, r) => cents(r.amountDueCents + (r.penaltyCents ?? 0) + (r.feeCents ?? 0)) },
          { title: 'Destinataire', render: (_, r) => r.toEmail ?? (r.letterId ? <CopyLink fileId={r.letterId}>Projet en PDF</CopyLink> : '-') },
          { title: 'Statut', render: (_, r) => <><StatusTag labels={REMINDER_STATUS} value={r.status} />{r.error && (r.status === 'FAILED' || r.status === 'SENDING') && <div className="muted" style={{ maxWidth: 260, whiteSpace: 'normal' }}>{r.status === 'FAILED' && /[Mm]ailpit|e-mail/.test(r.error) ? 'Le service d’envoi n’a pas répondu.' : humanMessage(500, r.error)}</div>}</> },
          {
            title: '', align: 'right',
            render: (_, r) => (
              <RowActions menu={[
                { key: 'read', label: 'Voir le message', onClick: () => setReading(r) },
                ...(r.status === 'SENDING' ? [
                  { key: 'yes', label: 'Elle est bien partie', onClick: () => void resolve(r.id, true) },
                  { key: 'no', label: 'Elle n’est pas partie', onClick: () => void resolve(r.id, false) },
                ] : []),
              ]}>
                {r.status === 'PREPARED' && <Button size="small" onClick={() => setPosting(r.id)}>Marquer comme postée</Button>}
              </RowActions>
            ),
          },
        ]}
      />
      <ReminderModal invoiceId={sending ? data.id : null} onClose={() => setSending(false)} />
      <FormModal<{ reason: string }> title={`Litige sur la facture ${data.number}`} open={disputing} onClose={() => setDisputing(false)} pending={pending} okText="Suspendre les relances"
        onSubmit={(values) => run(() => api.post(`/reminders/invoices/${data.id}/dispute`, values), 'Litige signalé : relances suspendues')}>
        <Form.Item name="reason" label="Motif" extra="Exemple : palettes abîmées, prix contesté." rules={[{ required: true, whitespace: true, message: 'Champ obligatoire' }]}><Input.TextArea rows={3} maxLength={300} /></Form.Item>
      </FormModal>
      <FormModal<{ sentOn: string }> title="Mise en demeure postée" open={!!posting} onClose={() => setPosting(null)} pending={pending} initialValues={{ sentOn: todayIso() }}
        onSubmit={(values) => run(() => api.post(`/reminders/${posting}/posted`, values), 'Mise en demeure marquée comme postée')}>
        <Form.Item name="sentOn" label="Postée le" extra="Ensuite, le courrier ne peut plus être refait." rules={required}><DayPicker max={todayIso()} /></Form.Item>
      </FormModal>
      <Dialog title={reading?.subject} open={!!reading} onCancel={() => setReading(null)} footer={<Button onClick={() => setReading(null)}>Fermer</Button>}>
        <p style={{ whiteSpace: 'pre-wrap' }}>{reading?.body}</p>
      </Dialog>
    </Section>
  );
}
