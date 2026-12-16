import { Button, Select, type TableProps } from 'antd';
import dayjs from 'dayjs';
import { ClockAlert } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ClientSelect } from '../components/selects';
import { DataTable, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import { useUnpaid } from '../components/useUnpaid';
import { day, euros, todayIso } from '../format';
import { INVOICE_STATUS, INVOICE_TYPE, options, PAYMENT_STATUS } from '../labels';
import type { Invoice } from '../types';

export default function InvoicesPage() {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const [onlyUnpaid, setOnlyUnpaid] = useState(search.has('impayees')); // lien du tableau de bord
  const unpaid = useUnpaid(onlyUnpaid);
  const [type, setType] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [paymentStatus, setPaymentStatus] = useState<string>();
  const [clientId, setClientId] = useState<string>();
  const open = rowLink<Invoice>(({ id }) => void navigate(`/factures/${id}`));
  return (
    <>
      <PageHeader title="Factures et avoirs">
        <ClientSelect value={clientId} onChange={setClientId} style={{ width: 200 }} />
        {!onlyUnpaid && (
          <>
            <Select allowClear placeholder="Type" options={options(INVOICE_TYPE)} value={type} onChange={setType} style={{ width: 110 }} />
            <Select allowClear placeholder="Statut" options={options(INVOICE_STATUS)} value={status} onChange={setStatus} style={{ width: 120 }} />
            <Select allowClear placeholder="Paiement" options={options(PAYMENT_STATUS)} value={paymentStatus} onChange={setPaymentStatus} style={{ width: 120 }} />
          </>
        )}
        <Button type={onlyUnpaid ? 'default' : 'text'} onClick={() => setOnlyUnpaid(!onlyUnpaid)}>{onlyUnpaid ? 'Voir toutes les factures' : 'Impayées'}</Button>
        <Button type="primary" onClick={() => void navigate('/factures/nouvelle')}>Nouvelle facture</Button>
      </PageHeader>
      {onlyUnpaid
        ? <DataTable<Invoice> loading={!unpaid} items={unpaid?.filter((i) => !clientId || i.clientId === clientId)} empty="Aucune facture impayée" columns={COLUMNS} onRow={open} pagination={{ pageSize: 20, hideOnSinglePage: true }} />
        : <PagedTable<Invoice> path="/invoices" params={{ type, status, paymentStatus, clientId }} empty="Aucune facture" columns={COLUMNS} onRow={open} />}
    </>
  );
}

const COLUMNS: TableProps<Invoice>['columns'] = [
  { title: 'N°', dataIndex: 'number', render: (v: string | null) => v ?? 'Sans numéro' },
  { title: 'Type', dataIndex: 'type', render: (v: string) => INVOICE_TYPE[v] },
  { title: 'Client', render: (_, i) => i.client.name },
  { title: 'Émise le', dataIndex: 'issueDate', render: day },
  { title: 'Échéance', dataIndex: 'dueDate', render: (v: string | null, i) => <>{day(v)} {late(i) && <StatusTag tone="red" icon={ClockAlert}>En retard (J+{dayjs().diff(dayjs(v!.slice(0, 10)), 'day')})</StatusTag>}</> },
  { title: 'Total TTC', dataIndex: 'totalTtc', align: 'right', render: euros },
  { title: 'Reste dû', align: 'right', render: (_, i) => (i.type === 'INVOICE' && i.status === 'ISSUED' ? euros(i.balanceDue) : '-') },
  { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={INVOICE_STATUS} value={v} /> },
  { title: 'Paiement', render: (_, i) => <PaymentTag invoice={i} /> },
];

export const late = (i: Invoice) => i.status === 'ISSUED' && !!i.dueDate && Number(i.balanceDue) > 0 && i.dueDate.slice(0, 10) < todayIso();

/** Une facture entièrement annulée par un avoir n'a plus rien à payer. */
export function PaymentTag({ invoice }: { invoice: Invoice }) {
  if (invoice.type !== 'INVOICE' || invoice.status !== 'ISSUED') return <>-</>;
  if (Number(invoice.creditedTtc) >= Number(invoice.totalTtc)) return <StatusTag>Annulée par avoir</StatusTag>;
  return <StatusTag labels={PAYMENT_STATUS} value={invoice.paymentStatus} />;
}
