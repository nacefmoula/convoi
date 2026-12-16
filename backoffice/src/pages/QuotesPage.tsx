import { Button } from 'antd';
import { FileText } from 'lucide-react';
import { useNavigate } from 'react-router';
import { statusChips, useFilters } from '../components/filters';
import { ClientSelect } from '../components/selects';
import { Chips, ObjectCell, PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import { day, euros } from '../format';
import { QUOTE_STATUS } from '../labels';
import type { Quote } from '../types';

export default function QuotesPage() {
  const navigate = useNavigate();
  const filters = useFilters<{ status: string; clientId?: string }>('devis', { status: '' });
  const { values, set } = filters;
  return (
    <>
      <PageHeader title="Devis" subtitle="Un devis accepté se transforme en brouillon de facture.">
        <Button type="primary" onClick={() => void navigate('/devis/nouveau')}>Nouveau devis</Button>
      </PageHeader>
      <PagedTable<Quote>
        path="/quotes"
        params={values}
        filters={filters}
        toolbar={(
          <>
            <Chips value={values.status} options={statusChips(QUOTE_STATUS)} onChange={(status) => set({ status })} />
            <ClientSelect value={values.clientId} onChange={(clientId) => set({ clientId })} style={{ width: 220 }} />
          </>
        )}
        empty="Aucun devis. Le premier se fait en deux minutes."
        emptyIcon={FileText}
        emptyAction={<Button onClick={() => void navigate('/devis/nouveau')}>Nouveau devis</Button>}
        onRow={rowLink(({ id }) => void navigate(`/devis/${id}`))}
        columns={[
          { title: 'Devis', render: (_, q) => <ObjectCell icon={FileText} title={q.number} detail={q.client.name} /> },
          { title: 'Date', dataIndex: 'issueDate', render: day },
          { title: "Valable jusqu'au", dataIndex: 'validUntil', render: day },
          { title: 'Total HT', dataIndex: 'totalHt', align: 'right', render: euros },
          { title: 'Total TTC', dataIndex: 'totalTtc', align: 'right', render: euros },
          { title: 'Statut', dataIndex: 'status', render: (v: string) => <StatusTag labels={QUOTE_STATUS} value={v} /> },
        ]}
      />
    </>
  );
}
