import { Alert, Button, DatePicker, Descriptions, Flex, Form, Image, Input, InputNumber, Select, Switch, Table } from 'antd';
import dayjs from 'dayjs';
import { Download, HandCoins, Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi, withParams } from '../api';
import ChargeForm from '../components/ChargeForm';
import FigureTile from '../components/FigureTile';
import { FileView, useDownload } from '../components/files';
import { SearchField, useFilters } from '../components/filters';
import { Chips, DataTable, EmptyState, FormModal, Loaded, ObjectCell, PagedTable, PageHeader, PageTabs, required, RowActions, rowLink, ScrollTable, Section, SidePanel, StatusTag, useConfirm } from '../components/ui';
import { eur } from '../cost/format';
import { count, dateTime, day, fullName } from '../format';
import { CHARGE_PAYMENT } from '../labels';
import type { Charge, ChargeChecks, ChargeNature, ChargeTotals } from '../types';

type View = '' | 'ANY' | 'NO_RECEIPT' | 'DUPLICATE' | 'CANCELLED';
const EMPTY: Record<View, string> = {
  '': 'Aucune charge enregistrée.',
  ANY: 'Rien à vérifier. Tout est à jour.',
  NO_RECEIPT: 'Toutes les charges ont leur justificatif.',
  DUPLICATE: 'Aucun doublon probable.',
  CANCELLED: 'Aucune charge annulée.',
};
const DAY = 'YYYY-MM-DD';
const MONTHS = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];

/** Charges de la société (COMPTA) : dépenses payées par l'entreprise, séparées des notes de frais des conducteurs. */
export default function ChargesPage() {
  const [search, setSearch] = useSearchParams(); // ?onglet=..., ?vue=... et charge ouverte : ?charge=...
  const [adding, setAdding] = useState(false);
  const checks = useApi<ChargeChecks>('/charges/checks', { every: 60 });
  const go = (change: Record<string, string | null>) => setSearch((current) => {
    for (const [key, value] of Object.entries(change)) if (value) current.set(key, value); else current.delete(key);
    return current;
  }, { replace: true });
  return (
    <>
      <PageHeader title="Charges" subtitle={checks.data && (checks.data.total ? `${count(checks.data.total, 'charge')} à vérifier : justificatif manquant ou doublon probable.` : 'Dépenses payées par la société. Rien à vérifier.')}>
        <Button type="primary" icon={<Plus />} onClick={() => setAdding(true)}>Ajouter une charge</Button>
      </PageHeader>
      <PageTabs
        activeKey={search.get('onglet') ?? 'liste'}
        onChange={(key) => go({ onglet: key === 'liste' ? null : key })}
        destroyOnHidden
        items={[
          { key: 'liste', label: 'Charges', children: <List view={(search.get('vue') ?? '') as View} setView={(vue) => go({ vue })} open={(charge) => go({ charge })} checks={checks.data} /> },
          { key: 'totaux', label: 'Totaux', children: <Totals /> },
          { key: 'natures', label: 'Natures', children: <Natures /> },
        ]}
      />
      {adding && <ChargeForm onClose={() => setAdding(false)} />}
      <SidePanel title="Charge" size={560} open={!!search.get('charge')} onClose={() => go({ charge: null })} destroyOnHidden>
        {search.get('charge') && <Detail id={search.get('charge')!} open={(charge) => go({ charge })} />}
      </SidePanel>
    </>
  );
}

const Flags = ({ charge }: { charge: Charge }) => (
  <Flex gap={4} wrap>
    {charge.cancelledAt && <StatusTag tone="neutral">Annulée</StatusTag>}
    {charge.missingReceipt && <StatusTag tone="gold">Justificatif manquant</StatusTag>}
    {charge.duplicate && <StatusTag tone="gold">Doublon probable</StatusTag>}
  </Flex>
);

// ---------- liste ----------
interface Values { from?: string; to?: string; natureId?: string; q?: string }

function List({ view, setView, open, checks }: { view: View; setView: (view: View) => void; open: (id: string) => void; checks?: ChargeChecks }) {
  const filters = useFilters<Values>('charges', {});
  const { from, to, natureId, q } = filters.values;
  const natures = useApi<ChargeNature[]>('/charge-natures');
  const { download, pending } = useDownload();
  const params = { from, to, natureId, q, ...(view === 'CANCELLED' ? { status: view } : view && { check: view }) };
  return (
    <PagedTable<Charge>
      path="/charges"
      params={params}
      every={60}
      filters={filters}
      emptyIcon={HandCoins}
      empty={EMPTY[view]}
      onRow={rowLink(({ id }) => open(id))}
      toolbar={(
        <>
          <Chips<View> value={view} onChange={setView} options={[
            { value: '', label: 'Toutes' },
            { value: 'ANY', label: `À vérifier ${checks?.total ?? ''}` },
            { value: 'NO_RECEIPT', label: `Sans justificatif ${checks?.noReceipt ?? ''}` },
            { value: 'DUPLICATE', label: `Doublons ${checks?.duplicates ?? ''}` },
            { value: 'CANCELLED', label: 'Annulées' },
          ]} />
          <DatePicker.RangePicker
            aria-label="Période" format="DD/MM/YYYY" allowEmpty={[true, true]} placeholder={['Du', 'Au']}
            value={[from ? dayjs(from) : null, to ? dayjs(to) : null]}
            presets={[
              { label: 'Ce mois', value: [dayjs().startOf('month'), dayjs().endOf('month')] },
              { label: 'Le mois dernier', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] },
              { label: 'Cette année', value: [dayjs().startOf('year'), dayjs().endOf('year')] },
            ]}
            onChange={(range) => filters.set({ from: range?.[0]?.format(DAY), to: range?.[1]?.format(DAY) })}
          />
          <Select<string> allowClear placeholder="Nature" aria-label="Nature" style={{ width: 170 }} value={natureId} onChange={(value) => filters.set({ natureId: value })} loading={natures.isPending} options={natures.data?.map((n) => ({ value: n.id, label: n.label }))} />
          <SearchField value={q} onChange={(value) => filters.set({ q: value || undefined })} placeholder="Fournisseur, commentaire" />
          <Button icon={<Download />} loading={pending} onClick={() => void download(withParams('/charges/export', params), `charges-${dayjs().format(DAY)}.csv`)}>Exporter en CSV</Button>
        </>
      )}
      columns={[
        { title: 'Fournisseur', render: (_, c) => <ObjectCell icon={HandCoins} title={c.supplier} detail={c.nature.label} /> },
        { title: 'Date', render: (_, c) => day(c.spentOn) },
        { title: 'Montant TTC', align: 'right', render: (_, c) => <><strong>{eur(c.amountTtcCents)}</strong>{c.vatCents !== null && <div className="muted">dont TVA {eur(c.vatCents)}</div>}</> },
        { title: 'Paiement', render: (_, c) => <>{CHARGE_PAYMENT[c.payment]}<div className="muted">{c.paidBy}</div></> },
        { title: 'Commentaire', render: (_, c) => <span style={{ display: 'inline-block', maxWidth: 260, whiteSpace: 'normal' }}>{c.comment || '-'}</span> },
        { title: 'À vérifier', render: (_, c) => <Flags charge={c} /> },
      ]}
    />
  );
}

// ---------- fiche ----------
function Detail({ id, open }: { id: string; open: (id: string) => void }) {
  const query = useApi<Charge>(`/charges/${id}`);
  const { run, pending } = useAction();
  const [form, setForm] = useState<'edit' | 'cancel' | null>(null);
  return (
    <Loaded query={query}>
      {(charge) => (
        <Flex vertical gap="middle">
          <Flex justify="space-between" align="center" gap={8} wrap>
            <span className="figure-value">{eur(charge.amountTtcCents)}</span>
            <Flags charge={charge} />
          </Flex>
          {charge.duplicate && (
            <Alert type="warning" showIcon title="Doublon probable" description={(
              <>
                Une autre charge a la même date, le même montant et le même fournisseur. Annulez celle qui est en trop, ou confirmez qu’il s’agit bien de deux dépenses.
                <Flex gap={8} wrap style={{ marginTop: 8 }}>
                  {charge.twins?.map((t) => <Button key={t.id} size="small" onClick={() => open(t.id)}>Voir l’autre charge</Button>)}
                  <Button size="small" loading={pending} onClick={() => void run(() => api.patch(`/charges/${id}`, { confirmDuplicate: true }), 'Charges vérifiées')}>Ce sont deux dépenses</Button>
                </Flex>
              </>
            )} />
          )}
          {charge.cancelledAt && <Alert type="info" showIcon title={`Annulée le ${dateTime(charge.cancelledAt)}${charge.cancelledBy ? ` par ${fullName(charge.cancelledBy)}` : ''}`} description={charge.cancelReason} />}
          <Descriptions column={1} size="small" items={[
            { label: 'Fournisseur', children: charge.supplier },
            { label: 'Date', children: day(charge.spentOn) },
            { label: 'Nature', children: charge.nature.label },
            { label: 'TVA', children: charge.vatCents === null ? 'Non saisie' : eur(charge.vatCents) },
            { label: 'Moyen de paiement', children: CHARGE_PAYMENT[charge.payment] },
            { label: 'Payé par', children: charge.paidBy },
            { label: 'Commentaire', children: charge.comment || '-' },
            { label: 'Résultat de gestion', children: charge.nature.inStructure ? 'Déjà comprise dans les frais de structure : pas recomptée' : 'Ajoutée aux coûts de la période' },
            { label: 'Saisie par', children: `${charge.createdBy ? fullName(charge.createdBy) : '-'}, le ${dateTime(charge.createdAt)}` },
          ]} />
          {!charge.cancelledAt && (
            <Flex gap="small" justify="end">
              <Button onClick={() => setForm('cancel')}>Annuler la charge</Button>
              <Button type="primary" onClick={() => setForm('edit')}>{charge.receipt ? 'Modifier' : 'Modifier ou ajouter le justificatif'}</Button>
            </Flex>
          )}
          {charge.receipt ? <Image.PreviewGroup><FileView id={charge.receipt.id} width="100%" height={480} alt="Justificatif" /></Image.PreviewGroup> : <EmptyState icon={HandCoins} text="Aucun justificatif joint." />}
          {form === 'edit' && <ChargeForm charge={charge} onClose={() => setForm(null)} />}
          <FormModal<{ reason: string }>
            title="Annuler la charge" open={form === 'cancel'} onClose={() => setForm(null)} pending={pending} okText="Annuler la charge"
            onSubmit={(values) => run(() => api.post(`/charges/${id}/cancel`, values), 'Charge annulée')}
          >
            <Form.Item name="reason" label="Motif" extra="La charge sort des totaux mais reste visible dans « Annulées », avec ce motif." rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><Input.TextArea rows={3} maxLength={300} /></Form.Item>
          </FormModal>
        </Flex>
      )}
    </Loaded>
  );
}

// ---------- totaux ----------
function Totals() {
  const [year, setYear] = useState(dayjs().year());
  const query = useApi<ChargeTotals>('/charges/totals', { params: { year } });
  const cents = (value: number) => (value ? eur(value) : <span className="muted">-</span>);
  return (
    <>
      <Flex gap={8} align="center" style={{ marginBottom: 16 }}>
        <label htmlFor="charges-annee">Année</label>
        <InputNumber id="charges-annee" min={2000} max={2100} precision={0} value={year} onChange={(value) => value && value >= 2000 && setYear(value)} style={{ width: 96 }} />
      </Flex>
      <Loaded query={query}>
        {(totals) => (
          <>
            <div className="figures">
              <FigureTile icon={<HandCoins />} tone="blue" title="Total TTC" value={eur(totals.totalCents)} note={`${count(totals.count, 'charge')} en ${totals.year}, hors charges annulées`} />
              <FigureTile icon={<HandCoins />} tone="neutral" title="Dont TVA saisie" value={eur(totals.vatCents)} note="Seulement sur les charges où elle est renseignée" />
            </div>
            <Section title="Par nature et par mois (TTC)">
              <ScrollTable size="small" rowKey="id" pagination={false} scroll={{ x: 'max-content' }} dataSource={totals.natures}
                locale={{ emptyText: <EmptyState icon={HandCoins} text={`Aucune charge en ${totals.year}.`} /> }}
                columns={[
                  { title: 'Nature', fixed: 'left', render: (_, n) => <strong>{n.label}</strong> },
                  ...MONTHS.map((title, i) => ({ title, align: 'right' as const, render: (_: unknown, n: ChargeTotals['natures'][number]) => cents(n.months[i]) })),
                  { title: 'Total', align: 'right', render: (_, n) => <strong>{eur(n.totalCents)}</strong> },
                ]}
                summary={() => totals.count > 0 && (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0}><strong>Total</strong></Table.Summary.Cell>
                    {totals.months.map((value, i) => <Table.Summary.Cell key={i} index={i + 1} align="right"><strong>{cents(value)}</strong></Table.Summary.Cell>)}
                    <Table.Summary.Cell index={13} align="right"><strong>{eur(totals.totalCents)}</strong></Table.Summary.Cell>
                  </Table.Summary.Row>
                )}
              />
            </Section>
          </>
        )}
      </Loaded>
    </>
  );
}

// ---------- natures ----------
function Natures() {
  const query = useApi<ChargeNature[]>('/charge-natures');
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [form, setForm] = useState<ChargeNature | 'new' | null>(null);
  const editing = form && form !== 'new' ? form : null;
  const toggle = (n: ChargeNature) => confirm(
    n.inStructure ? `Compter « ${n.label} » dans le résultat de gestion ?` : `Ne plus compter « ${n.label} » dans le résultat de gestion ?`,
    n.inStructure
      ? 'À choisir seulement si ces dépenses ne sont PAS dans les frais de structure des Paramètres : sinon elles seraient comptées deux fois. Les périodes passées sont recalculées.'
      : 'Ces dépenses sont déjà dans les frais de structure des Paramètres : elles restent suivies ici, sans être ajoutées. Les périodes passées sont recalculées.',
    () => run(() => api.patch(`/charge-natures/${n.id}`, { inStructure: !n.inStructure }), 'Nature modifiée'),
  );
  return (
    <>
      <Alert type="info" showIcon style={{ marginBottom: 16 }} title="Pourquoi « comprise dans les frais de structure » ?" description="Le résultat de gestion compte déjà les frais de structure (téléphone, abonnements, bureau...) dans le coût de chaque jour de camion. Une nature « comprise » est suivie ici sans être ajoutée une deuxième fois." />
      <DataTable<ChargeNature>
        query={query}
        items={query.data}
        columns={[
          { title: 'Nature', render: (_, n) => <ObjectCell icon={HandCoins} title={n.label} detail={[count(n.used, 'charge'), n.requiresComment && 'commentaire obligatoire'].filter(Boolean).join(', ')} /> },
          { title: 'Comprise dans les frais de structure', render: (_, n) => <Flex gap={8} align="center"><Switch checked={n.inStructure} onChange={() => toggle(n)} aria-label={`${n.label} : comprise dans les frais de structure`} /><span className="muted">{n.inStructure ? 'Oui, pas recomptée' : 'Non, ajoutée au résultat'}</span></Flex> },
          { title: 'Proposée à la saisie', render: (_, n) => <StatusTag tone={n.active ? 'green' : 'neutral'}>{n.active ? 'Oui' : 'Non'}</StatusTag> },
          {
            title: '', align: 'right',
            render: (_, n) => (
              <RowActions menu={[{ key: 'active', label: n.active ? 'Ne plus proposer' : 'Proposer de nouveau', onClick: () => void run(() => api.patch(`/charge-natures/${n.id}`, { active: !n.active }), 'Nature modifiée') }]}>
                <Button size="small" onClick={() => setForm(n)}>Renommer</Button>
              </RowActions>
            ),
          },
        ]}
      />
      <Button icon={<Plus />} style={{ marginTop: 16 }} onClick={() => setForm('new')}>Ajouter une nature</Button>
      <FormModal<{ label: string }>
        title={editing ? 'Renommer la nature' : 'Ajouter une nature'} open={!!form} onClose={() => setForm(null)} pending={pending} initialValues={{ label: editing?.label }}
        onSubmit={(values) => run(() => (editing ? api.patch(`/charge-natures/${editing.id}`, values) : api.post('/charge-natures', values)), editing ? 'Nature renommée' : 'Nature ajoutée')}
      >
        <Form.Item name="label" label="Nom" rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]} extra={editing ? 'Les charges déjà saisies prennent le nouveau nom.' : 'Comprise dans les frais de structure au départ : à changer dans la liste si besoin.'}><Input maxLength={40} /></Form.Item>
      </FormModal>
    </>
  );
}
