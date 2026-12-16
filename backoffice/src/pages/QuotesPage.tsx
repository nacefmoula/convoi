import { Button, Select } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ClientSelect } from '../components/selects';
import { PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import { day, euros } from '../format';
import { options, QUOTE_STATUS } from '../labels';
import type { Quote } from '../types';

export default function QuotesPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<string>();
  const [clientId, setClientId] = useState<string>();
  return (
    <>
      <PageHeader title="Devis">
        <ClientSelect value={clientId} onChange={setClientId} style={{ width: 220 }} />
        <Select allowClear placeholder="Statut" options={options(QUOTE_STATUS)} value={status} onChange={setStatus} style={{ width: 140 }} />
        <Button type="primary" onClick={() => void navigate('/devis/nouveau')}>Nouveau devis</Button>
      </PageHeader>
      <PagedTable<Quote>
        path="/quotes"
        params={{ status, clientId }}
        empty="Aucun devis"
        onRow={rowLink(({ id }) => void navigate(`/devis/${id}`))}
        columns={[
          { title: 'N°', dataIndex: 'number' },
          { title: 'Client', render: (_, q) => q.client.name },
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
