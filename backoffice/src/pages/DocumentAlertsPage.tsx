import { Select } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useApi } from '../api';
import { CopyLink } from '../components/files';
import { DataTable, DocumentTag, PageHeader, rowLink } from '../components/ui';
import { day, driverName } from '../format';
import { DRIVER_DOCUMENTS, options } from '../labels';
import type { ExpiringDocument } from '../types';

/** Alertes documents (W7) : expirés d'abord, puis par échéance. */
export default function DocumentAlertsPage() {
  const navigate = useNavigate();
  const [days, setDays] = useState(90);
  const [type, setType] = useState<string>();
  const query = useApi<ExpiringDocument[]>('/driver-documents/expiring', { params: { days } });
  return (
    <>
      <PageHeader title="Alertes documents">
        <Select allowClear placeholder="Document" options={options(DRIVER_DOCUMENTS)} value={type} onChange={setType} style={{ width: 180 }} />
        <Select value={days} onChange={setDays} style={{ width: 200 }}
          options={[0, 7, 30, 60, 90, 180, 365].map((value) => ({ value, label: value ? `Échéance sous ${value} jours` : "Expirés et aujourd'hui" }))} />
      </PageHeader>
      <DataTable<ExpiringDocument>
        query={query}
        items={query.data?.filter((d) => !type || d.type === type)}
        empty="Aucune échéance sur cette période"
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        onRow={rowLink(({ driver }) => void navigate(`/conducteurs/${driver.id}`))}
        columns={[
          { title: 'Conducteur', render: (_, d) => driverName(d.driver) },
          { title: 'Document', dataIndex: 'type', render: (v: string) => DRIVER_DOCUMENTS[v] },
          { title: 'Échéance', dataIndex: 'expiresAt', render: day },
          { title: 'Alerte', render: (_, d) => <DocumentTag status={d.status} daysLeft={d.daysLeft} /> },
          { title: 'Copie', render: (_, d) => <CopyLink fileId={d.fileId} /> },
        ]}
      />
    </>
  );
}
