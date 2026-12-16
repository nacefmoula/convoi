import { Button, type TableProps } from 'antd';
import { ClockAlert, Euro } from 'lucide-react';
import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useFilters } from '../components/filters';
import { ClientSelect } from '../components/selects';
import { Chips, DataTable, ObjectCell, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import { useUnpaid } from '../components/useUnpaid';
import { count, day, euros } from '../format';
import { lateDays } from '../invoices';
import { INVOICE_STATUS, PAYMENT_STATUS } from '../labels';
import type { Invoice } from '../types';

type View = 'ALL' | 'UNPAID' | 'LATE' | 'DRAFT' | 'PAID' | 'CREDIT';
/** Vues lues par pages ; « à encaisser » et « en retard » se calculent sur le reste dû. */
const VIEWS: Record<View, object | null> = {
  ALL: {},
  UNPAID: null,
  LATE: null,
  DRAFT: { status: 'DRAFT' },
  PAID: { type: 'INVOICE', paymentStatus: 'PAID' },
  CREDIT: { type: 'CREDIT_NOTE' },
};

export default function InvoicesPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const filters = useFilters<{ view: View; clientId?: string }>('factures', { view: 'ALL' });
  const { view, clientId } = filters.values;
  const unpaid = useUnpaid(true);
  const late = unpaid?.filter((i) => lateDays(i) > 0);

  // Lien du tableau de bord
  const fromDashboard = search.has('impayees');
  useEffect(() => {
    if (!fromDashboard) return;
    filters.set({ view: 'UNPAID' });
    setSearch({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDashboard]);

  const create = () => void navigate('/factures/nouvelle');
  const list = {
    columns: COLUMNS,
    onRow: rowLink<Invoice>(({ id }) => void navigate(`/factures/${id}`)),
    filters,
    emptyIcon: Euro,
    toolbar: (
      <>
        <Chips<View>
          value={view}
          onChange={(next) => filters.set({ view: next })}
          options={[
            { value: 'ALL', label: 'Toutes' },
            { value: 'UNPAID', label: `À encaisser ${unpaid?.length ?? ''}` },
            { value: 'LATE', label: `En retard ${late?.length ?? ''}` },
            { value: 'DRAFT', label: 'Brouillons' },
            { value: 'PAID', label: 'Payées' },
            { value: 'CREDIT', label: 'Avoirs' },
          ]}
        />
        <ClientSelect value={clientId} onChange={(value) => filters.set({ clientId: value })} style={{ width: 220 }} />
      </>
    ),
  };
  const params = VIEWS[view];
  const due = unpaid?.reduce((sum, i) => sum + Number(i.balanceDue), 0) ?? 0;
  return (
    <>
      <PageHeader title="Factures et avoirs" subtitle={unpaid && (unpaid.length ? `${count(unpaid.length, 'facture')} à encaisser, ${euros(due)}.` : 'Toutes les factures sont payées.')}>
        <Button type="primary" onClick={create}>Nouvelle facture</Button>
      </PageHeader>
      {params
        ? <PagedTable<Invoice> {...list} path="/invoices" params={{ ...params, clientId }} empty="Aucune facture. Créez-la directement, ou à partir d'un devis accepté." emptyAction={<Button onClick={create}>Nouvelle facture</Button>} />
        : <DataTable<Invoice> {...list} loading={!unpaid} items={(view === 'LATE' ? late : unpaid)?.filter((i) => !clientId || i.clientId === clientId)} pagination={{ pageSize: 20, hideOnSinglePage: true }} />}
    </>
  );
}

const COLUMNS: TableProps<Invoice>['columns'] = [
  { title: 'Facture', render: (_, i) => <ObjectCell icon={Euro} title={`${i.type === 'CREDIT_NOTE' ? 'Avoir ' : ''}${i.number ?? 'Sans numéro'}`} detail={i.client.name} /> },
  { title: 'Émise le', dataIndex: 'issueDate', render: day },
  { title: 'Échéance', dataIndex: 'dueDate', render: day },
  { title: 'Total TTC', dataIndex: 'totalTtc', align: 'right', render: euros },
  { title: 'Reste dû', align: 'right', render: (_, i) => (i.type === 'INVOICE' && i.status === 'ISSUED' ? euros(i.balanceDue) : '-') },
  { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={INVOICE_STATUS} value={v} /> },
  {
    title: 'Paiement',
    render: (_, i) => (lateDays(i) > 0 ? <StatusTag tone="red" icon={ClockAlert}>En retard (J+{lateDays(i)})</StatusTag> : <PaymentTag invoice={i} />),
  },
];

/** Une facture entièrement annulée par un avoir n'a plus rien à payer. */
export function PaymentTag({ invoice }: { invoice: Invoice }) {
  if (invoice.type !== 'INVOICE' || invoice.status !== 'ISSUED') return <>-</>;
  if (Number(invoice.creditedTtc) >= Number(invoice.totalTtc)) return <StatusTag>Annulée par avoir</StatusTag>;
  return <StatusTag labels={PAYMENT_STATUS} value={invoice.paymentStatus} />;
}
