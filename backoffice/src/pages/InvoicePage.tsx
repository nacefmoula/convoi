import { Alert, App, Button, Col, Descriptions, Form, Input, InputNumber, Radio, Row, Select } from 'antd';
import { Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorCode, useAction, useApi } from '../api';
import { PdfButton } from '../components/files';
import { LinesEditor, LinesTable, NEW_LINE, toApiLines, toFormLines, TotalsBlock } from '../components/LinesEditor';
import { ClientSelect, ContractSelect } from '../components/selects';
import InvoiceRemindersSection from '../components/InvoiceReminders';
import SendButton from '../components/SendButton';
import { DataTable, DayPicker, FormModal, Loaded, PageHeader, required, RowActions, Section, StatusTag, useConfirm, useNotice, validated } from '../components/ui';
import { useDraft } from '../draft';
import { day, euros, todayIso } from '../format';
import { INVOICE_STATUS, INVOICE_TYPE } from '../labels';
import { lateDays } from '../invoices';
import { useOnce, useSendIds } from '../sending';
import type { Invoice, Line } from '../types';
import { PaymentTag } from './InvoicesPage';

/** Facture ou avoir (W24) : modifiable en brouillon, figé après l'émission. */
export default function InvoicePage() {
  const { id } = useParams();
  const isNew = id === 'nouvelle';
  const query = useApi<Invoice>(`/invoices/${id}`, { enabled: !isNew });
  if (isNew) return <Editor key="new" />;
  return (
    <Loaded query={query} page>
      {(invoice) => (invoice.status === 'DRAFT' ? <Editor key={invoice.id} invoice={invoice} /> : <Issued key={invoice.id} invoice={invoice} />)}
    </Loaded>
  );
}

interface Values {
  clientId: string;
  contractId?: string | null;
  vatExemptionNote?: string | null;
  lines: Line[];
}

const toValues = (invoice?: Invoice) => (invoice
  ? { clientId: invoice.clientId, contractId: invoice.contractId ?? undefined, vatExemptionNote: invoice.vatExemptionNote, lines: toFormLines(invoice.lines) }
  : { lines: [NEW_LINE] });

function Editor({ invoice }: { invoice?: Invoice }) {
  const navigate = useNavigate();
  const [form] = Form.useForm<Values>();
  const clientId = Form.useWatch('clientId', form);
  const lines = Form.useWatch('lines', form);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const ids = useSendIds();
  const isCredit = invoice?.type === 'CREDIT_NOTE';
  const noun = isCredit ? "l'avoir" : 'la facture';
  const hasWaybills = !!invoice?.lines.some((l) => l.waybillId);
  const exempt = lines?.some((l) => Number(l?.vatRate) === 0);

  const toBody = (values: Values) => {
    const common = { vatExemptionNote: values.vatExemptionNote || null, lines: toApiLines(values.lines, !isCredit) };
    // Le client d'un avoir est celui de la facture d'origine
    return isCredit ? common : { ...common, clientId: values.clientId, contractId: values.contractId ?? null };
  };
  const draft = useDraft<Invoice, Values>({ form, live: invoice, toValues, toBody });

  /** Enregistre le formulaire ; `undefined` s'il est incomplet ou refusé. Rien de changé : rien n'est envoyé, sauf si la personne le demande (`success`). */
  const save = useOnce(async (success?: string): Promise<Invoice | undefined> => {
    const values = await validated(form);
    if (!values || draft.leaving()) return undefined;
    if (draft.shown && !success && !draft.touched()) return draft.shown;
    const body = toBody(values);
    let saved: Invoice | undefined;
    await run(async () => {
      if (draft.shown) {
        draft.sending(body);
        saved = await api.patch<Invoice>(`/invoices/${draft.shown.id}`, { ...body, seenAt: draft.shown.updatedAt });
        return draft.saved(saved);
      }
      saved = await api.post<Invoice>('/invoices', { ...body, requestId: ids.of(body) });
      draft.leave();
      void navigate(`/factures/${saved.id}`, { replace: true });
    }, success);
    return saved;
  });

  const issue = async () => {
    const saved = await save();
    if (!saved) return;
    confirm(
      `Émettre ${noun} de ${euros(saved.totalTtc)} TTC ?`,
      `Client : ${saved.client.name}. Le numéro et la date du jour sont attribués. Ensuite, plus aucune modification : une erreur se corrige par un avoir.`,
      () => run(() => api.post(`/invoices/${saved.id}/issue`, { seenAt: saved.updatedAt }), isCredit ? 'Avoir émis' : 'Facture émise'),
    );
  };

  return (
    <>
      <PageHeader
        title={invoice ? `${INVOICE_TYPE[invoice.type]} - ${invoice.client.name}` : 'Nouvelle facture'}
        tags={<StatusTag labels={INVOICE_STATUS} value="DRAFT" />}
        menu={invoice && [{
          key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true,
          onClick: () => confirm('Supprimer ce brouillon ?', 'Il n’a pas de numéro : sa suppression ne crée pas de trou.', async () => {
            if (!(await run(() => api.delete(`/invoices/${invoice.id}`), 'Brouillon supprimé'))) return;
            draft.leave();
            void navigate('/factures');
          }, true),
        }]}
      >
        {invoice && <PdfButton path={`/invoices/${invoice.id}/pdf`} before={async () => !!(await save())} />}
        <Button loading={pending} onClick={() => void save('Brouillon enregistré')} type={invoice ? 'default' : 'primary'}>Enregistrer</Button>
        {invoice && <Button type="primary" disabled={pending} onClick={() => void issue()}>Émettre</Button>}
      </PageHeader>
      {draft.notice}
      {isCredit && invoice.creditedInvoice && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }}
          title={<>Avoir sur la facture <Link to={`/factures/${invoice.creditedInvoice.id}`}>{invoice.creditedInvoice.number}</Link>. Motif : {invoice.creditReason}</>} />
      )}
      {invoice?.quote && <p>Créée depuis le devis <Link to={`/devis/${invoice.quote.id}`}>{invoice.quote.number}</Link>.</p>}
      <Section>
        <Form
          form={form}
          layout="vertical"
          initialValues={toValues(invoice)}
          onValuesChange={(changed) => 'clientId' in changed && form.setFieldValue('contractId', undefined)}
        >
          {!isCredit && (
            <Row gutter={16}>
              <Col xs={24} md={12}>
                <Form.Item name="clientId" label="Client" rules={required} extra={hasWaybills ? 'Client des lettres de voiture facturées' : undefined}>
                  <ClientSelect disabled={hasWaybills} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="contractId" label="Contrat" extra="L'échéance suit le contrat, sinon le client (30 jours maximum)."><ContractSelect clientId={clientId} /></Form.Item>
              </Col>
            </Row>
          )}
          {hasWaybills && <p>Les scans des lettres de voiture seront joints au PDF.</p>}
          <LinesEditor />
          <Form.Item name="vatExemptionNote" label="Mention d'exonération de TVA" hidden={!exempt} style={{ marginTop: 16 }} extra="Obligatoire pour émettre avec une ligne à 0 %.">
            <Input maxLength={300} />
          </Form.Item>
        </Form>
      </Section>
    </>
  );
}

interface PaymentValues {
  amount: number;
  paidOn: string;
  method?: string;
  reference?: string;
}

function Issued({ invoice }: { invoice: Invoice }) {
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const { message } = App.useApp();
  const notice = useNotice();
  const ids = useSendIds();
  const [paying, setPaying] = useState<'IN' | 'REFUND' | null>(null); // paiement reçu, ou remboursement d'un trop-perçu
  const [crediting, setCrediting] = useState(false);
  const isCredit = invoice.type === 'CREDIT_NOTE';
  const due = Number(invoice.balanceDue);
  const overpaid = due < 0;
  const creditable = Number(invoice.totalTtc) > Number(invoice.creditedTtc);

  /** Montant au-dessus du reste dû : soit une faute de frappe, soit le client a vraiment trop payé. On le demande, on ne corrige jamais tout seul. */
  const pay = async (values: PaymentValues) => {
    // Réponse perdue puis nouvel essai : l'API reconnaît l'envoi, le paiement n'est pas compté deux fois
    const requestId = ids.of({ ...values, paying });
    const send = (extra?: object) => api.post(`/invoices/${invoice.id}/payments`, { ...values, ...extra, requestId });
    if (paying === 'REFUND') return run(() => send({ refund: true }), 'Remboursement enregistré');
    let saved = false;
    const done = await run(async () => {
      try {
        await send();
      } catch (error) {
        if (!(error instanceof Error) || errorCode(error) !== 'PAYMENT_ABOVE_DUE') throw error;
        const more = euros(values.amount - Math.max(0, due));
        if (!(await notice('confirm', {
          title: 'Le montant dépasse le reste dû', okText: 'Oui, le client a trop payé', cancelText: 'Corriger le montant',
          content: `Reste dû : ${euros(Math.max(0, due))}. Montant tapé : ${euros(values.amount)}. Si c’est bien la somme reçue, ${more} seront à rembourser au client.`,
        }))) return;
        await send({ confirmOverpayment: true });
      }
      saved = true;
    });
    if (done && saved) void message.success('Paiement enregistré');
    return done && saved;
  };

  // Chaque ouverture de fenêtre est une nouvelle saisie : deux paiements identiques le même jour restent possibles
  const openPayment = (kind: 'IN' | 'REFUND') => {
    ids.reset();
    setPaying(kind);
  };

  const credit = ({ reason, scope, lines }: { reason: string; scope: 'ALL' | 'PART'; lines?: Line[] }) =>
    run(async () => {
      const body = { reason, lines: scope === 'PART' ? toApiLines(lines!, false) : undefined };
      const created = await api.post<Invoice>(`/invoices/${invoice.id}/credit-notes`, { ...body, requestId: ids.of(body) });
      void navigate(`/factures/${created.id}`);
    }, "Brouillon d'avoir créé : relisez-le, puis émettez-le");

  return (
    <>
      <PageHeader
        title={`${INVOICE_TYPE[invoice.type]} ${invoice.number} - ${invoice.client.name}`}
        tags={<><StatusTag labels={INVOICE_STATUS} value="ISSUED" />{!isCredit && <PaymentTag invoice={invoice} />}</>}
        menu={isCredit ? undefined : [{ key: 'credit', label: 'Faire un avoir', icon: <Undo2 />, disabled: !creditable, onClick: () => { ids.reset(); setCrediting(true); } }]}
      >
        <PdfButton path={`/invoices/${invoice.id}/pdf`} />
        <SendButton path={`/invoices/${invoice.id}/send`} email={invoice.client.email} />
        {!isCredit && (overpaid
          ? <Button type="primary" onClick={() => openPayment('REFUND')}>Enregistrer un remboursement</Button>
          : <Button type="primary" disabled={due === 0} onClick={() => openPayment('IN')}>Enregistrer un paiement</Button>)}
      </PageHeader>
      {lateDays(invoice) > 0 && <Alert type="error" showIcon title={`Échéance dépassée : ${day(invoice.dueDate)}`} style={{ marginBottom: 16 }} />}
      {overpaid && !isCredit && <Alert type="warning" showIcon title={`Trop-perçu à rembourser au client : ${euros(-due)}`} style={{ marginBottom: 16 }} />}
      <Section>
        <Descriptions size="small" column={{ xs: 1, md: 2, xl: 4 }} style={{ marginBottom: 16 }}
          items={[
            { label: 'Client', children: <Link to={`/clients/${invoice.clientId}`}>{invoice.client.name}</Link> },
            { label: 'Date', children: day(invoice.issueDate) },
            ...(isCredit
              ? [
                  { label: 'Facture', children: <Link to={`/factures/${invoice.creditedInvoice!.id}`}>{invoice.creditedInvoice!.number}</Link> },
                  { label: 'Motif', children: invoice.creditReason },
                ]
              : [
                  { label: 'Échéance', children: day(invoice.dueDate) },
                  { label: 'Contrat', children: invoice.contract?.number ?? '-' },
                ]),
            ...(invoice.quote ? [{ label: 'Devis', children: <Link to={`/devis/${invoice.quote.id}`}>{invoice.quote.number}</Link> }] : []),
          ]}
        />
        <LinesTable lines={invoice.lines} />
        <TotalsBlock rows={[
          ['Total HT', invoice.totalHt], ['TVA', invoice.totalVat], ['Total TTC', invoice.totalTtc],
          ...(isCredit ? [] : [
            ['Avoirs', 0 - Number(invoice.creditedTtc)], ['Déjà réglé', 0 - Number(invoice.paidAmount)], ['Reste dû', due],
          ] as [string, number][]),
        ]} />
      </Section>
      {!isCredit && (
        <Section title="Paiements">
          <DataTable<Invoice['payments'][number]>
            items={invoice.payments}
            empty="Aucun paiement."
            columns={[
              { title: 'Date', dataIndex: 'paidOn', render: day },
              { title: 'Opération', render: (_, p) => (Number(p.amount) < 0 ? 'Remboursement au client' : 'Paiement reçu') },
              { title: 'Montant', dataIndex: 'amount', align: 'right', render: euros },
              { title: 'Mode', dataIndex: 'method', render: (v: string | null) => v || '-' },
              { title: 'Référence', dataIndex: 'reference', render: (v: string | null) => v || '-' },
              {
                title: '', align: 'right',
                render: (_, p) => (
                  <RowActions menu={[{
                    key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true,
                    onClick: () => confirm(Number(p.amount) < 0 ? 'Supprimer ce remboursement ?' : 'Supprimer ce paiement ?', `${euros(p.amount)} du ${day(p.paidOn)}`,
                      () => run(() => api.delete(`/invoices/${invoice.id}/payments/${p.id}`), 'Ligne supprimée'), true),
                  }]} />
                ),
              },
            ]}
          />
        </Section>
      )}
      {!isCredit && <InvoiceRemindersSection invoiceId={invoice.id} />}
      {invoice.creditNotes.length > 0 && (
        <Section title="Avoirs">
          {invoice.creditNotes.map((c) => (
            <div key={c.id}><Link to={`/factures/${c.id}`}>{c.number ?? 'Brouillon'}</Link> : {euros(c.totalTtc)}</div>
          ))}
        </Section>
      )}
      <FormModal<PaymentValues>
        title={paying === 'REFUND' ? 'Enregistrer un remboursement' : 'Enregistrer un paiement'} open={paying !== null} onClose={() => setPaying(null)} pending={pending}
        initialValues={{ amount: Math.abs(due), paidOn: todayIso(), method: 'Virement' }}
        onSubmit={pay}>
        <Form.Item name="amount" label={paying === 'REFUND' ? 'Montant remboursé' : 'Montant reçu'} rules={[
          ...required,
          { validator: (_, v?: number) => (paying === 'REFUND' && v != null && v > -due ? Promise.reject(new Error(`Trop-perçu : ${euros(-due)} au plus`)) : Promise.resolve()) },
        ]}><InputNumber min={0.01} max={9_999_999} precision={2} decimalSeparator="," suffix="€" style={{ width: '100%' }} /></Form.Item>
        <Form.Item name="paidOn" label={paying === 'REFUND' ? 'Remboursé le' : 'Reçu le'} rules={required}><DayPicker max={todayIso()} /></Form.Item>
        <Form.Item name="method" label="Mode"><Select options={['Virement', 'Chèque', 'Prélèvement', 'Carte', 'Espèces'].map((value) => ({ value }))} /></Form.Item>
        <Form.Item name="reference" label="Référence"><Input maxLength={100} /></Form.Item>
      </FormModal>
      <FormModal<{ reason: string; scope: 'ALL' | 'PART'; lines?: Line[] }>
        title={`Avoir sur la facture ${invoice.number}`} open={crediting} onClose={() => setCrediting(false)} pending={pending} width={920} okText="Créer le brouillon"
        initialValues={{ scope: 'ALL', lines: toFormLines(invoice.lines) }}
        onSubmit={credit}>
        <Form.Item name="reason" label="Motif (imprimé sur l'avoir)" rules={[{ required: true, whitespace: true, message: 'Motif obligatoire' }]}><Input maxLength={300} /></Form.Item>
        <Form.Item name="scope">
          <Radio.Group options={[{ value: 'ALL', label: 'Avoir total' }, { value: 'PART', label: 'Avoir partiel : gardez seulement les lignes et montants à créditer' }]} />
        </Form.Item>
        <Form.Item noStyle dependencies={['scope']}>{({ getFieldValue }) => getFieldValue('scope') === 'PART' && <LinesEditor />}</Form.Item>
      </FormModal>
    </>
  );
}
