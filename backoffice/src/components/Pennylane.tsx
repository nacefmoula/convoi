import { Alert, App, Button, Flex, Form, Switch } from 'antd';
import dayjs from 'dayjs';
import { BookUp, RefreshCw, Send } from 'lucide-react';
import { useState, type Key } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, errorText, useAction, useApi } from '../api';
import { humanMessage } from '../errors';
import { useCan } from '../auth';
import { eur } from '../cost/format';
import { count, dateTime, day } from '../format';
import { PAYMENT_STATUS, PENNYLANE_KIND, PENNYLANE_PAYMENT, PENNYLANE_STATUS } from '../labels';
import type { PennylaneDocument, PennylaneState, PennylaneView } from '../types';
import { useFilters } from './filters';
import { Chips, DayPicker, ObjectCell, PagedTable, required, RowActions, rowLink, Section, StatusTag, useConfirm } from './ui';

type Ready = Extract<PennylaneState, { available: true }>;

const EMPTY: Record<PennylaneView, string> = {
  TODO: 'Rien à envoyer. Tout est à jour.',
  QUEUE: 'Aucun envoi en attente.',
  ERROR: 'Aucune erreur.',
  SENT: 'Rien n’a encore été envoyé.',
};

/** Suivi des envois vers Pennylane, en sens unique. Affiché seulement si le serveur a un jeton. */
export default function Pennylane({ state }: { state: Ready }) {
  const admin = useCan(); // administrateur seulement
  const [editing, setEditing] = useState(!state.enabled);
  return (
    <>
      {state.problem && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={state.problem.message} description={`Constaté le ${dateTime(state.problem.at)}. Rien n’est perdu : les documents attendent et repartiront seuls.`} />}
      {!state.enabled && !admin && <Alert type="info" showIcon style={{ marginBottom: 16 }} title="La liaison Pennylane est désactivée" description="Un administrateur peut l’activer ici. En attendant, l’export du mois contient tout ce qu’il faut pour l’expert-comptable." />}
      {(state.enabled || state.counts.SENT > 0) && <Documents state={state} />}
      {admin && (editing ? <Settings state={state} onDone={() => setEditing(false)} /> : <Button style={{ marginTop: 16 }} onClick={() => setEditing(true)}>Réglages de la liaison</Button>)}
    </>
  );
}

function Documents({ state }: { state: Ready }) {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const view = (search.get('vue') ?? 'TODO') as PennylaneView;
  const setView = (vue: PennylaneView) => { setSelected([]); setSearch({ onglet: 'pennylane', vue }, { replace: true }); };
  const [selected, setSelected] = useState<Key[]>([]);
  const filters = useFilters<Record<string, never>>('pennylane', {});
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const working = state.busy || state.counts.QUEUE > 0 || state.reading > 0;
  // Pendant un envoi, l'état est relu souvent ; ces requêtes partagent le même cache que l'en-tête de la page
  useApi<PennylaneState>('/pennylane/status', { every: working ? 3 : 60 });

  const send = async (body: object, total: number) => {
    if (await run(() => api.post('/pennylane/send', body), `${count(total, 'document')} dans la file d’envoi`)) setSelected([]);
  };
  const sendSelected = () => void send({ invoiceIds: selected, chargeIds: selected }, selected.length);
  const sendAll = () => confirm(`Envoyer ${count(state.counts.TODO, 'document')} dans Pennylane ?`, `Tous les documents « À envoyer » partent dans le dossier « ${state.companyName} ». Un document envoyé ne peut pas être repris depuis ce logiciel.`, () => send({ all: true }, state.counts.TODO));
  const counter = (key: PennylaneView) => state.counts[key] || '';
  const enabled = state.enabled;

  return (
    <PagedTable<PennylaneDocument>
      path="/pennylane/documents"
      params={{ view }}
      every={working ? 3 : 60}
      filters={filters}
      emptyIcon={BookUp}
      empty={EMPTY[view]}
      onRow={rowLink((d) => void navigate(d.kind === 'CHARGE' ? `/charges?charge=${d.id}` : `/factures/${d.id}`))}
      rowSelection={view === 'TODO' && enabled ? { selectedRowKeys: selected, onChange: setSelected } : undefined}
      toolbar={(
        <>
          <Chips<PennylaneView> value={view} onChange={setView} options={[
            { value: 'TODO', label: `À envoyer ${counter('TODO')}` },
            { value: 'QUEUE', label: `En attente ${counter('QUEUE')}` },
            { value: 'ERROR', label: `Erreurs ${counter('ERROR')}` },
            { value: 'SENT', label: `Envoyés ${counter('SENT')}` },
          ]} />
          {enabled && view === 'TODO' && (selected.length
            ? <Button type="primary" icon={<Send />} loading={pending} onClick={sendSelected}>Envoyer la sélection ({selected.length})</Button>
            : <Button type="primary" icon={<Send />} loading={pending} disabled={!state.counts.TODO} onClick={sendAll}>Tout envoyer</Button>)}
          {enabled && view === 'QUEUE' && <Button icon={<RefreshCw />} loading={pending} disabled={!state.counts.QUEUE} onClick={() => void run(() => api.post('/pennylane/run'), 'Nouvel essai en cours')}>Réessayer maintenant</Button>}
          {enabled && view === 'SENT' && <Button icon={<RefreshCw />} loading={pending || state.reading > 0} onClick={() => void run(() => api.post('/pennylane/payments/refresh'), 'Lecture des paiements en cours')}>Relire les paiements</Button>}
          {view === 'TODO' && state.chargesWithoutReceipt > 0 && <span className="muted">{count(state.chargesWithoutReceipt, 'charge')} sans justificatif : pas d’envoi possible</span>}
        </>
      )}
      columns={[
        { title: 'Document', render: (_, d) => <ObjectCell icon={BookUp} title={d.kind === 'CHARGE' ? d.party : d.label} detail={d.kind === 'CHARGE' ? `Charge, ${d.label.toLowerCase()}` : `${PENNYLANE_KIND[d.kind]}, ${d.party}`} /> },
        { title: 'Date', render: (_, d) => day(d.date) },
        { title: 'Montant TTC', align: 'right', render: (_, d) => <strong>{eur(d.amountTtcCents)}</strong> },
        ...(view === 'TODO' ? [] : [{
          title: 'Envoi',
          render: (_: unknown, d: PennylaneDocument) => (
            <div style={{ maxWidth: 380, whiteSpace: 'normal' }}>
              <StatusTag labels={PENNYLANE_STATUS} value={d.status} />
              {d.status === 'SENT' && <div className="muted">{dateTime(d.sentAt)}{d.automatic ? ', automatique' : ''}</div>}
              {d.error && <div className={d.status === 'ERROR' ? undefined : 'muted'}>{humanMessage(500, d.error)}</div>}
              {d.status === 'PENDING' && !!d.attempts && <div className="muted">Prochain essai le {dateTime(d.nextAttemptAt)}</div>}
              {d.changed && <div>{d.changed === 'CANCELLED' ? 'Annulée ici depuis l’envoi : demandez à votre comptable de la retirer de Pennylane.' : 'Modifiée ici depuis l’envoi : prévenez votre comptable, Pennylane garde l’ancienne version.'}</div>}
            </div>
          ),
        }]),
        ...(view === 'SENT' ? [{ title: 'Paiement', render: (_: unknown, d: PennylaneDocument) => <Payment document={d} /> }] : []),
        ...(view === 'ERROR' && enabled ? [{
          title: '', align: 'right' as const,
          render: (_: unknown, d: PennylaneDocument) => <RowActions><Button size="small" type="primary" loading={pending} onClick={() => void run(() => api.post(`/pennylane/items/${d.itemId}/retry`), 'Renvoi en cours')}>Renvoyer</Button></RowActions>,
        }] : []),
      ]}
    />
  );
}

/** Paiement lu dans Pennylane, à côté du nôtre. Affichage seul : aucun règlement n'est créé ici. */
function Payment({ document: { remote, localPaymentStatus } }: { document: PennylaneDocument }) {
  if (!remote) return <>-</>;
  if (!remote.readAt) return <span className="muted">Pas encore lu</span>;
  const known = remote.status && remote.status in PENNYLANE_PAYMENT;
  const paidThere = !!remote.paid;
  return (
    <>
      {known ? <StatusTag labels={PENNYLANE_PAYMENT} value={remote.status!} /> : <StatusTag tone={paidThere ? 'green' : 'neutral'}>{paidThere ? 'Payée' : 'Lu dans Pennylane'}</StatusTag>}
      {remote.dueCents !== null && remote.dueCents > 0 && <div className="muted">reste {eur(remote.dueCents)}</div>}
      {paidThere !== ['PAID', 'CREDITED'].includes(localPaymentStatus ?? '') && <div className="muted">Ici : {PAYMENT_STATUS[localPaymentStatus!]?.text.toLowerCase()}</div>}
    </>
  );
}

interface Values { enabled: boolean; automatic: boolean; charges: boolean; startOn: string }

function Settings({ state, onDone }: { state: Ready; onDone: () => void }) {
  const { message } = App.useApp();
  const { run, pending } = useAction();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ company: { name: string; registration: string | null }; warning: string | null } | null>(null);
  const [form] = Form.useForm<Values>();
  const automatic = Form.useWatch('automatic', form);
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.post('/pennylane/test'));
    } catch (error) {
      void message.error(errorText(error), 8);
    } finally {
      setTesting(false);
    }
  };
  const save = async (values: Values) => {
    if ((await run(() => api.put('/pennylane/settings', values), values.enabled ? 'Liaison Pennylane activée' : 'Réglages enregistrés')) && values.enabled) onDone();
  };
  return (
    <div style={{ marginTop: state.enabled ? 16 : 0 }}><Section title="Réglages de la liaison Pennylane">
      <Flex vertical gap={12} style={{ marginBottom: 20 }}>
        <Flex gap={8} align="center" wrap>
          <Button loading={testing} onClick={() => void test()}>Tester la connexion</Button>
          <span className="muted">Lecture seule : rien n’est envoyé.</span>
        </Flex>
        {result && (result.warning
          ? <Alert type="warning" showIcon title="Ce n’est pas le bon dossier" description={`${result.warning}. Créez le jeton dans le dossier de votre société.`} />
          : <Alert type="success" showIcon title={`Connexion réussie : dossier « ${result.company.name} »`} description={result.company.registration ? `SIREN ${result.company.registration}` : 'Pennylane n’indique pas de SIREN : vérifiez que ce nom est bien celui de votre société.'} />)}
      </Flex>
      <Form<Values> form={form} layout="vertical" onFinish={(values) => void save(values)}
        initialValues={{ enabled: state.enabled, automatic: state.automatic, charges: state.charges, startOn: state.startOn ?? dayjs().format('YYYY-MM-DD') }}>
        <Form.Item name="enabled" label="Liaison active" valuePropName="checked" extra="Désactivée : plus rien ne part. Ce qui est déjà dans Pennylane y reste."><Switch /></Form.Item>
        <Form.Item name="startOn" label="Envoyer les documents à partir du" rules={required} extra="Choisissez avec votre expert-comptable. Les documents plus anciens ne sont jamais proposés : ils sont peut-être déjà saisis."><DayPicker /></Form.Item>
        <Form.Item name="charges" label="Envoyer aussi les charges" valuePropName="checked" extra="Seulement celles qui ont un justificatif. Les photos partent en PDF."><Switch /></Form.Item>
        <Form.Item name="automatic" label="Envoi automatique" valuePropName="checked" extra="Désactivé : vous choisissez ce qui part. Activé : chaque facture émise et chaque charge avec justificatif part seule."><Switch /></Form.Item>
        {automatic && !state.automatic && state.counts.TODO > 0 && <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={`${count(state.counts.TODO, 'document')} partiront dès l’enregistrement.`} />}
        <Flex gap="small">
          <Button type="primary" htmlType="submit" loading={pending}>Enregistrer</Button>
          {state.enabled && <Button onClick={onDone}>Fermer</Button>}
        </Flex>
      </Form>
    </Section></div>
  );
}
