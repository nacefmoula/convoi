import { Button, Descriptions, Flex, Form, Image, Input, InputNumber } from 'antd';
import { ReceiptEuro } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, useAction, useApi } from '../api';
import { FileView } from '../components/files';
import { SearchField, useFilters } from '../components/filters';
import { PersonCell } from '../components/DriverCells';
import { Chips, FormModal, Loaded, PagedTable, PageHeader, required, RowActions, rowLink, SidePanel, StatusTag, useConfirm } from '../components/ui';
import { count, dateTime, day, driverName, euros, fullName } from '../format';
import { EXPENSE_CATEGORY, EXPENSE_STATUS } from '../labels';
import type { Expense, ExpensePage } from '../types';

type View = Expense['status'];
const VIEWS: { value: View; label: string }[] = [
  { value: 'PENDING', label: 'À valider' },
  { value: 'APPROVED', label: 'À rembourser' },
  { value: 'REIMBURSED', label: 'Remboursées' },
  { value: 'REJECTED', label: 'Refusées' },
];
const EMPTY: Record<View, string> = {
  PENDING: 'Aucune note à valider. Tout est à jour.',
  APPROVED: 'Aucune note à rembourser. Tout est à jour.',
  REIMBURSED: 'Aucune note remboursée.',
  REJECTED: 'Aucune note refusée.',
};

/** Notes de frais (W25) : vérifier le justificatif, valider ou refuser, puis rembourser en une fois. */
export default function ExpensesPage() {
  const [search, setSearch] = useSearchParams(); // ?vue=... et note ouverte : ?note=...
  const view = (search.get('vue') ?? 'PENDING') as View;
  const opened = search.get('note');
  const show = (note: string | null) => setSearch((previous) => {
    if (note) previous.set('note', note);
    else previous.delete('note');
    return previous;
  }, { replace: true });
  const filters = useFilters<{ q?: string }>('notes-de-frais', {});
  const { q } = filters.values;
  const [selected, setSelected] = useState<Expense[]>([]);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const waiting = useApi<ExpensePage>('/expenses', { params: { status: 'PENDING', pageSize: 1 }, every: 30 });
  const approved = useApi<ExpensePage>('/expenses', { params: { status: 'APPROVED', pageSize: 1 }, every: 30 });
  const total = selected.reduce((sum, e) => sum + Number(e.amountTtc), 0);

  const reimburse = () => confirm(
    `Marquer ${count(selected.length, 'note')} comme remboursée${selected.length > 1 ? 's' : ''} ?`,
    `${euros(total)} à verser. Le conducteur verra « Remboursée » dans l'application. Cette action ne s'annule pas.`,
    async () => {
      if (await run(() => api.post('/expenses/reimburse', { ids: selected.map((e) => e.id) }), 'Remboursement enregistré')) setSelected([]);
    },
  );

  return (
    <>
      <PageHeader title="Notes de frais" subtitle={waiting.data && approved.data && `${count(waiting.data.total, 'note')} à valider (${euros(waiting.data.totalTtc)}), ${approved.data.total} à rembourser (${euros(approved.data.totalTtc)}).`} />
      <PagedTable<Expense>
        path="/expenses"
        params={{ status: view, q }}
        every={20}
        filters={filters}
        toolbar={(
          <>
            <Chips<View>
              value={view}
              onChange={(vue) => {
                setSearch(vue === 'PENDING' ? {} : { vue }, { replace: true });
                setSelected([]);
              }}
              options={VIEWS}
            />
            <SearchField value={q} onChange={(value) => filters.set({ q: value || undefined })} placeholder="Nom du conducteur" />
          </>
        )}
        emptyIcon={ReceiptEuro}
        empty={EMPTY[view]}
        onRow={rowLink(({ id }) => show(id))}
        rowSelection={view === 'APPROVED' ? { selectedRowKeys: selected.map((e) => e.id), preserveSelectedRowKeys: true, onChange: (_, rows) => setSelected(rows) } : undefined}
        columns={[
          { title: 'Conducteur', render: (_, e) => <PersonCell person={e.driver.user} detail={`Envoyée le ${dateTime(e.createdAt)}`} /> },
          { title: 'Dépense', render: (_, e) => <>{e.categoryLabel ?? EXPENSE_CATEGORY[e.category]}<div className="muted">{day(e.spentAt)}</div></> },
          { title: 'Commentaire', render: (_, e) => e.comment || '-' },
          { title: 'Montant TTC', align: 'right', render: (_, e) => <strong>{euros(e.amountTtc)}</strong> },
          { title: 'Statut', render: (_, e) => <><StatusTag labels={EXPENSE_STATUS} value={e.status} />{e.reimbursedAt && <span className="muted">le {day(e.reimbursedAt)}</span>}</> },
          { title: '', align: 'right', render: (_, e) => e.status === 'PENDING' && <RowActions><Button size="small" onClick={() => show(e.id)}>Vérifier</Button></RowActions> },
        ]}
      />
      {selected.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="Sélection">
          <strong>{count(selected.length, 'note sélectionnée')}, {euros(total)}</strong>
          <Button type="text" onClick={() => setSelected([])}>Tout désélectionner</Button>
          <Button type="primary" loading={pending} onClick={reimburse}>Marquer comme remboursées</Button>
        </div>
      )}
      <SidePanel title="Note de frais" size={560} open={!!opened} onClose={() => show(null)} destroyOnHidden>
        {opened && <Detail id={opened} onReject={setRejecting} />}
      </SidePanel>
      <FormModal<{ reason: string }>
        title="Refuser la note de frais" open={!!rejecting} onClose={() => setRejecting(null)} pending={pending} okText="Refuser"
        onSubmit={({ reason }) => run(() => api.post(`/expenses/${rejecting}/reject`, { reason }), 'Note refusée')}
      >
        <Form.Item name="reason" label="Motif" extra="Le conducteur le verra dans l'application." rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item>
      </FormModal>
    </>
  );
}

function Detail({ id, onReject }: { id: string; onReject: (id: string) => void }) {
  const query = useApi<Expense>(`/expenses/${id}`);
  const { run, pending } = useAction();
  return (
    <Loaded query={query}>
      {(expense) => (
        <Flex vertical gap="middle">
          <Flex justify="space-between" align="center">
            <span className="figure-value">{euros(expense.amountTtc)}</span>
            <StatusTag labels={EXPENSE_STATUS} value={expense.status} />
          </Flex>
          <Descriptions column={1} size="small" items={[
            { label: 'Conducteur', children: driverName(expense.driver) },
            { label: 'Catégorie', children: expense.categoryLabel ?? EXPENSE_CATEGORY[expense.category] },
            { label: 'Date de la dépense', children: day(expense.spentAt) },
            ...(expense.status === 'PENDING' ? [] : [{ label: 'Dont TVA', children: expense.vatAmount === null ? 'Non renseignée' : euros(expense.vatAmount) }]),
            { label: 'Commentaire', children: expense.comment || '-' },
            ...(expense.decidedBy ? [{ label: 'Traitée par', children: `${fullName(expense.decidedBy)}, le ${dateTime(expense.decidedAt)}` }] : []),
            ...(expense.rejectionReason ? [{ label: 'Motif du refus', children: expense.rejectionReason }] : []),
            ...(expense.reimbursedAt ? [{ label: 'Remboursée le', children: dateTime(expense.reimbursedAt) }] : []),
          ]} />
          {expense.status === 'PENDING' && (
            <Form layout="vertical" validateTrigger="onBlur" initialValues={{ vatAmount: expense.vatAmount === null ? undefined : Number(expense.vatAmount) }}
              onFinish={({ vatAmount }: { vatAmount?: number | null }) => void run(() => api.post(`/expenses/${id}/approve`, { vatAmount: vatAmount ?? undefined }), 'Note validée')}>
              <Form.Item name="vatAmount" label="Dont TVA (facultatif)" extra="Celle du justificatif. Vide : le montant hors taxes est estimé dans le résultat de gestion."
                rules={[{ validator: (_, vat?: number | null) => (vat == null || vat < Number(expense.amountTtc) ? Promise.resolve() : Promise.reject(new Error('Inférieure au montant TTC'))) }]}>
                <InputNumber min={0} max={5000} precision={2} decimalSeparator="," suffix="€" style={{ width: 200 }} />
              </Form.Item>
              <Flex gap="small" justify="end">
                <Button onClick={() => onReject(id)}>Refuser</Button>
                <Button type="primary" htmlType="submit" loading={pending}>Valider la note</Button>
              </Flex>
            </Form>
          )}
          {expense.receiptId && <Image.PreviewGroup><FileView id={expense.receiptId} width="100%" height={480} alt="Justificatif" /></Image.PreviewGroup>}
        </Flex>
      )}
    </Loaded>
  );
}
