import { Button, Segmented, Tooltip } from 'antd';
import { OctagonAlert } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, useAction } from '../api';
import { useCan } from '../auth';
import { PagedTable, PageHeader, rowLink, StatusTag } from '../components/ui';
import WaybillDrawer from '../components/WaybillDrawer';
import { dateTime, driverName } from '../format';
import { WAYBILL_STATUS } from '../labels';
import type { Invoice, Waybill } from '../types';

type Box = 'TO_ASSIGN' | 'TO_INVOICE' | 'ALL';
const FILTERS = { TO_ASSIGN: { status: 'TO_ASSIGN' }, TO_INVOICE: { status: 'ASSIGNED', invoiced: false }, ALL: {} };

/** Lettres de voiture à affecter (W21), puis à facturer. */
export default function WaybillsPage() {
  const navigate = useNavigate();
  const exploitation = useCan('EXPLOITATION');
  const compta = useCan('COMPTA');
  const [box, setBox] = useState<Box>(exploitation ? 'TO_ASSIGN' : 'TO_INVOICE');
  const [search, setSearch] = useSearchParams(); // lettre ouverte : ?lettre=...
  const setOpened = (lettre: string | null) => setSearch(lettre ? { lettre } : {}, { replace: true });
  const [selected, setSelected] = useState<Waybill[]>([]);
  const { run, pending } = useAction();
  const oneClient = new Set(selected.map((w) => w.clientId)).size <= 1;

  const invoice = () =>
    run(async () => {
      const { id } = await api.post<Invoice>('/invoices/from-waybills', { waybillIds: selected.map((w) => w.id) });
      void navigate(`/factures/${id}`);
    }, 'Brouillon de facture créé : complétez les prix');

  return (
    <>
      <PageHeader title="Lettres de voiture">
        <Segmented<Box>
          value={box}
          onChange={(value) => {
            setBox(value);
            setSelected([]);
          }}
          options={[{ value: 'TO_ASSIGN', label: 'À affecter' }, { value: 'TO_INVOICE', label: 'À facturer' }, { value: 'ALL', label: 'Toutes' }]}
        />
        {compta && box === 'TO_INVOICE' && (
          <Tooltip title={oneClient ? '' : 'Choisissez des lettres du même client'}>
            <Button type="primary" disabled={!selected.length || !oneClient} loading={pending} onClick={() => void invoice()}>
              Générer une facture{selected.length ? ` (${selected.length})` : ''}
            </Button>
          </Tooltip>
        )}
      </PageHeader>
      <PagedTable<Waybill>
        path="/waybills"
        params={FILTERS[box]}
        every={20}
        empty={box === 'TO_ASSIGN' ? 'Aucune lettre de voiture à affecter' : 'Aucune lettre de voiture'}
        onRow={rowLink(({ id }) => setOpened(id))}
        rowSelection={compta && box === 'TO_INVOICE' ? {
          selectedRowKeys: selected.map((w) => w.id),
          preserveSelectedRowKeys: true,
          onChange: (_, rows) => setSelected(rows),
        } : undefined}
        columns={[
          { title: 'Reçue le', dataIndex: 'scannedAt', render: dateTime },
          { title: 'N° CMR', dataIndex: 'number', render: (v: string | null) => v || '-' },
          { title: 'Conducteur', render: (_, w) => driverName(w.driver) },
          { title: 'Réserve', render: (_, w) => (w.hasReserve ? <StatusTag tone="red" icon={OctagonAlert}>Réserve</StatusTag> : 'Non') },
          { title: 'Client', render: (_, w) => w.client?.name ?? (w.clientHint ? `« ${w.clientHint} »` : 'À choisir') },
          { title: 'Contrat', render: (_, w) => w.contract?.number ?? '-' },
          { title: 'Mission', render: (_, w) => w.mission?.reference ?? '-' },
          { title: 'Statut', render: (_, w) => <><StatusTag labels={WAYBILL_STATUS} value={w.status} />{w.invoiced && <StatusTag>Facturée</StatusTag>}</> },
        ]}
      />
      <WaybillDrawer id={search.get('lettre')} onClose={() => setOpened(null)} />
    </>
  );
}
