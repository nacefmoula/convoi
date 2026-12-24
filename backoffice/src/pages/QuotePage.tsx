import { Alert, Button, Col, Descriptions, Form, Input, Row, Select, type FormInstance } from 'antd';
import { Trash2, X } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, useAction, useApi } from '../api';
import { PdfButton } from '../components/files';
import { LinesEditor, LinesTable, NEW_LINE, toApiLines, toFormLines, TotalsBlock } from '../components/LinesEditor';
import { CostSummary, LineCost, QuoteProfitability } from '../cost/QuoteCost';
import { ClientSelect } from '../components/selects';
import SendButton from '../components/SendButton';
import { DayPicker, Loaded, PageHeader, required, Section, StatusTag, useConfirm, validated } from '../components/ui';
import { useDraft } from '../draft';
import { day, meters, toDay, todayIso } from '../format';
import { QUOTE_STATUS } from '../labels';
import { useOnce, useSendIds } from '../sending';
import type { Invoice, Line, Quote } from '../types';

export default function QuotePage() {
  const { id } = useParams();
  const isNew = id === 'nouveau';
  const query = useApi<Quote>(`/quotes/${id}`, { enabled: !isNew });
  if (isNew) return <Editor key="new" />;
  return (
    <Loaded query={query} page>
      {(quote) => (quote.status === 'DRAFT' ? <Editor key={quote.id} quote={quote} /> : <Sent key={quote.id} quote={quote} />)}
    </Loaded>
  );
}

interface Values {
  clientId: string;
  validUntil?: string | null;
  notes?: string | null;
  lines: Line[];
}

const toValues = (quote?: Quote) => (quote
  ? { clientId: quote.clientId, validUntil: toDay(quote.validUntil), notes: quote.notes, lines: toFormLines(quote.lines) }
  : { lines: [NEW_LINE] });
const toBody = (values: Values) => ({
  clientId: values.clientId, notes: values.notes || null,
  validUntil: values.validUntil ?? undefined, lines: toApiLines(values.lines, false),
});

function Editor({ quote }: { quote?: Quote }) {
  const navigate = useNavigate();
  const [form] = Form.useForm<Values>();
  const { run, pending } = useAction();
  const confirm = useConfirm();

  const ids = useSendIds();
  const draft = useDraft<Quote, Values>({ form, live: quote, toValues, toBody });

  /** Enregistre le formulaire ; `false` s'il est incomplet ou refusé. Rien de changé : rien n'est envoyé, sauf si la personne le demande (`success`). */
  const save = useOnce(async (success?: string): Promise<boolean> => {
    const values = await validated(form);
    if (!values || draft.leaving()) return false;
    const { shown } = draft;
    if (shown && !success && !draft.touched()) return true;
    const body = toBody(values);
    return run(async () => {
      if (shown) {
        draft.sending(body);
        return draft.saved(await api.patch<Quote>(`/quotes/${shown.id}`, { ...body, seenAt: shown.updatedAt }));
      }
      const created = await api.post<Quote>('/quotes', { ...body, requestId: ids.of(body) });
      draft.leave();
      void navigate(`/devis/${created.id}`, { replace: true });
    }, success);
  });

  return (
    <>
      <PageHeader title={quote ? `Devis ${quote.number}` : 'Nouveau devis'} tags={<StatusTag labels={QUOTE_STATUS} value="DRAFT" />}
        menu={quote && [{
          key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true,
          onClick: () => confirm(`Supprimer le devis ${quote.number} ?`, 'Seul un brouillon peut être supprimé.', async () => {
            if (!(await run(() => api.delete(`/quotes/${quote.id}`), 'Devis supprimé'))) return;
            draft.leave();
            void navigate('/devis');
          }, true),
        }]}>
        {quote && (
          <>
            <PdfButton path={`/quotes/${quote.id}/pdf`} before={async () => !!(await save())} />
            <SendButton path={`/quotes/${quote.id}/send`} email={quote.client.email} seenAt={draft.shown?.updatedAt} before={async () => !!(await save())} />
          </>
        )}
        <Button type="primary" loading={pending} onClick={() => void save('Devis enregistré')}>Enregistrer</Button>
      </PageHeader>
      {draft.notice}
      <Section>
        <Form
          form={form}
          layout="vertical"
          initialValues={toValues(quote)}
        >
          <Row gutter={16}>
            <Col xs={24} md={12}><Form.Item name="clientId" label="Client" rules={required}><ClientSelect /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="validUntil" label="Valable jusqu'au (30 jours par défaut)" rules={quote ? required : []}><DayPicker min={todayIso()} /></Form.Item></Col>
          </Row>
          <FromMission form={form} />
          <LinesEditor renderLine={(name) => <LineCost name={name} />} footer={<CostSummary />} />
          <Form.Item name="notes" label="Remarques imprimées sur le devis" style={{ marginTop: 16 }}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        </Form>
      </Section>
    </>
  );
}

type QuoteMission = { id: string; reference: string; pickupCity: string; deliveryCity: string; pickupAt: string; goods: string | null; loadingMeters: string | null };

/** Reprendre une mission du client : ajoute une ligne avec son trajet et ses mètres de plancher (le prix reste à saisir). */
function FromMission({ form }: { form: FormInstance<Values> }) {
  const clientId = Form.useWatch('clientId', form) as string | undefined;
  const { data, isFetching } = useApi<QuoteMission[]>('/quotes/missions', { params: { clientId }, enabled: !!clientId });
  if (!clientId || !data?.length) return null;
  const add = (id: string) => {
    const m = data.find((x) => x.id === id)!;
    const lines = ((form.getFieldValue('lines') ?? []) as Line[]).filter((l) => l?.designation || l?.unitPriceHt); // la ligne vide du départ laisse sa place
    form.setFieldValue('lines', [...lines, { ...NEW_LINE, designation: `Transport ${m.pickupCity} - ${m.deliveryCity}${m.goods ? `, ${m.goods}` : ''}`, loadingMeters: m.loadingMeters == null ? undefined : Number(m.loadingMeters) }]);
  };
  return (
    <Select value={null} loading={isFetching} aria-label="Ajouter une ligne depuis une mission" placeholder="Ajouter une ligne depuis une mission de ce client" style={{ width: 420, maxWidth: '100%', marginBottom: 16 }}
      showSearch={{ optionFilterProp: 'label' }} onChange={(id: string | null) => id && add(id)}
      options={data.map((m) => ({ value: m.id, label: `${m.reference} · ${m.pickupCity} → ${m.deliveryCity} · ${day(m.pickupAt)}${m.loadingMeters == null ? '' : ` · ${meters(m.loadingMeters)}`}` }))} />
  );
}

function Sent({ quote }: { quote: Quote }) {
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const setStatus = (status: string, success: string) => void run(() => api.post(`/quotes/${quote.id}/status`, { status }), success);
  const convert = () =>
    void run(async () => {
      const invoice = await api.post<Invoice>(`/quotes/${quote.id}/convert`);
      void navigate(`/factures/${invoice.id}`);
    }, 'Brouillon de facture créé');

  return (
    <>
      <PageHeader title={`Devis ${quote.number}`} tags={<StatusTag labels={QUOTE_STATUS} value={quote.status} />}
        menu={quote.status === 'SENT' || quote.status === 'ACCEPTED'
          ? [{ key: 'refuse', label: 'Refusé par le client', icon: <X />, disabled: pending, onClick: () => setStatus('REFUSED', 'Devis refusé') }]
          : undefined}>
        <PdfButton path={`/quotes/${quote.id}/pdf`} />
        <SendButton path={`/quotes/${quote.id}/send`} email={quote.client.email} />
        {(quote.status === 'SENT' || quote.status === 'REFUSED') && <Button type="primary" loading={pending} onClick={() => setStatus('ACCEPTED', 'Devis accepté')}>Accepté par le client</Button>}
        {quote.status === 'ACCEPTED' && <Button type="primary" loading={pending} onClick={convert}>Convertir en facture</Button>}
      </PageHeader>
      {quote.invoice && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }}
          title={<>Converti en <Link to={`/factures/${quote.invoice.id}`}>{quote.invoice.number ? `facture ${quote.invoice.number}` : 'brouillon de facture'}</Link></>} />
      )}
      <Section>
        <Descriptions size="small" column={{ xs: 1, md: 3 }} style={{ marginBottom: 16 }}
          items={[
            { label: 'Client', children: <Link to={`/clients/${quote.clientId}`}>{quote.client.name}</Link> },
            { label: 'Date', children: day(quote.issueDate) },
            { label: "Valable jusqu'au", children: day(quote.validUntil) },
            ...(quote.notes ? [{ label: 'Remarques', children: quote.notes }] : []),
          ]}
        />
        <LinesTable lines={quote.lines} />
        <TotalsBlock rows={[['Total HT', quote.totalHt], ['TVA', quote.totalVat], ['Total TTC', quote.totalTtc]]} />
      </Section>
      <QuoteProfitability quote={quote} />
    </>
  );
}
