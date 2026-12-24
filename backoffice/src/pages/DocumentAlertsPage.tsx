import { Button, Select } from 'antd';
import { useNavigate } from 'react-router';
import { useApi } from '../api';
import { useCan } from '../auth';
import { PersonCell } from '../components/DriverCells';
import { CopyLink } from '../components/files';
import { useFilters } from '../components/filters';
import { Chips, DataTable, DocumentTag, PageHeader, RowActions, rowLink } from '../components/ui';
import { count, day } from '../format';
import { DRIVER_DOCUMENTS, options } from '../labels';
import type { ExpiringDocument } from '../types';

/** Alertes documents (W7) : expirés d'abord, puis par échéance. */
export default function DocumentAlertsPage() {
  const navigate = useNavigate();
  const rh = useCan('RH');
  const filters = useFilters<{ days: number; type?: string }>('alertes-documents', { days: 90 });
  const { days, type } = filters.values;
  const query = useApi<ExpiringDocument[]>('/driver-documents/expiring', { params: { days } });
  const expired = query.data?.filter((d) => d.status === 'EXPIRED').length ?? 0;
  return (
    <>
      <PageHeader title="Alertes documents" subtitle={query.data && `${count(query.data.length, 'document')} à renouveler, dont ${expired} expiré${expired > 1 ? 's' : ''}.`} />
      <DataTable<ExpiringDocument>
        query={query}
        items={query.data?.filter((d) => !type || d.type === type)}
        filters={filters}
        toolbar={(
          <>
            <Chips value={String(days)} onChange={(value) => filters.set({ days: Number(value) })}
              options={[{ value: '0', label: 'Expirés' }, ...[7, 30, 60, 90, 180, 365].map((value) => ({ value: String(value), label: `${value} jours` }))]} />
            <Select allowClear aria-label="Type de document" placeholder="Document" options={options(DRIVER_DOCUMENTS)} value={type} onChange={(value) => filters.set({ type: value })} style={{ width: 180 }} />
          </>
        )}
        empty="Aucune échéance sur cette période. Tout est à jour."
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        onRow={rowLink(({ driver }) => void navigate(`/conducteurs/${driver.id}?onglet=documents`))}
        columns={[
          { title: 'Conducteur', render: (_, d) => <PersonCell person={d.driver.user} detail={DRIVER_DOCUMENTS[d.type]} /> },
          { title: 'Échéance', dataIndex: 'expiresAt', render: day },
          { title: 'Statut', render: (_, d) => <DocumentTag status={d.status} daysLeft={d.daysLeft} /> },
          { title: 'Copie', render: (_, d) => <CopyLink fileId={d.fileId} /> },
          ...(rh ? [{
            title: '',
            align: 'right' as const,
            render: (_: unknown, d: ExpiringDocument) => <RowActions><Button size="small" onClick={() => void navigate(`/conducteurs/${d.driver.id}?onglet=documents`)}>Renouveler</Button></RowActions>,
          }] : []),
        ]}
      />
    </>
  );
}
