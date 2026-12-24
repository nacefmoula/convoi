import { Button, Tooltip } from 'antd';
import { Copy, Euro, Inbox, OctagonAlert } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, useAction } from '../api';
import { useCan } from '../auth';
import { useFilters } from '../components/filters';
import { Chips, ObjectCell, PagedTable, PageHeader, RowActions, rowLink, StatusTag } from '../components/ui';
import { useCounts } from '../components/useCounts';
import WaybillDrawer from '../components/WaybillDrawer';
import { count, dateTime, driverName } from '../format';
import { WAYBILL_STATUS } from '../labels';
import type { Invoice, Waybill } from '../types';

type Box = 'TO_ASSIGN' | 'TO_INVOICE' | 'ALL' | 'DISCARDED';
const FILTERS = { TO_ASSIGN: { status: 'TO_ASSIGN' }, TO_INVOICE: { status: 'ASSIGNED', invoiced: false }, ALL: {}, DISCARDED: { status: 'DISCARDED' } };

const EMPTY: Record<Box, string> = {
  TO_ASSIGN: 'Aucune lettre à affecter. Tout est à jour.',
  TO_INVOICE: 'Aucune lettre à facturer. Tout est à jour.',
  ALL: "Aucune lettre de voiture. Elles arrivent de l'application des conducteurs.",
  DISCARDED: 'Aucune lettre écartée (doublon ou envoi par erreur).',
};

/** Lettres de voiture à affecter (W21), puis à facturer. */
export default function WaybillsPage() {
  const navigate = useNavigate();
  const exploitation = useCan('EXPLOITATION');
  const compta = useCan('COMPTA');
  const filters = useFilters<{ box: Box }>('lettres-de-voiture', { box: exploitation ? 'TO_ASSIGN' : 'TO_INVOICE' });
  const { box } = filters.values;
  const { waybills: waiting } = useCounts();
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
      <PageHeader title="Lettres de voiture" subtitle={waiting === undefined ? undefined
        : waiting ? `${count(waiting, 'lettre')} à ${exploitation ? 'affecter' : 'facturer'}.` : `Aucune lettre à ${exploitation ? 'affecter' : 'facturer'}. Tout est à jour.`} />
      <PagedTable<Waybill>
        path="/waybills"
        params={FILTERS[box]}
        every={20}
        filters={filters}
        toolbar={(
          <Chips<Box>
            value={box}
            onChange={(value) => {
              filters.set({ box: value });
              setSelected([]);
            }}
            options={[{ value: 'TO_ASSIGN', label: 'À affecter' }, { value: 'TO_INVOICE', label: 'À facturer' }, { value: 'ALL', label: 'Toutes' }, { value: 'DISCARDED', label: 'Écartées' }]}
          />
        )}
        emptyIcon={Inbox}
        empty={EMPTY[box]}
        onRow={rowLink(({ id }) => setOpened(id))}
        rowSelection={compta && box === 'TO_INVOICE' ? {
          selectedRowKeys: selected.map((w) => w.id),
          preserveSelectedRowKeys: true,
          onChange: (_, rows) => setSelected(rows),
        } : undefined}
        columns={[
          { title: 'Lettre de voiture', render: (_, w) => <ObjectCell icon={Inbox} title={w.number ? `N° ${w.number}` : 'Sans numéro'} detail={`Reçue le ${dateTime(w.scannedAt)}`} /> },
          { title: 'Client', render: (_, w) => <>{w.client ? <strong>{w.client.name}</strong> : w.clientHint ? `« ${w.clientHint} »` : 'À choisir'}<div className="muted">{w.contract && `Contrat ${w.contract.number}`}</div></> },
          { title: 'Conducteur', render: (_, w) => driverName(w.driver) },
          { title: 'Mission', render: (_, w) => (w.mission ? <>{w.mission.pickupCity} → {w.mission.deliveryCity}<div className="muted">{w.mission.reference}</div></> : '-') },
          {
            title: 'Statut',
            render: (_, w) => (
              <>
                <StatusTag labels={WAYBILL_STATUS} value={w.status} />
                {w.hasReserve && <StatusTag tone="gold" icon={OctagonAlert}>Réserve</StatusTag>}
                {w.twins.length > 0 && <StatusTag tone="gold" icon={Copy}>Doublon possible</StatusTag>}
                {w.invoiced && <StatusTag icon={Euro}>Facturée</StatusTag>}
              </>
            ),
          },
          ...(exploitation ? [{
            title: '',
            align: 'right' as const,
            render: (_: unknown, w: Waybill) => w.status === 'TO_ASSIGN' && <RowActions><Button size="small" onClick={() => setOpened(w.id)}>Rattacher</Button></RowActions>,
          }] : []),
        ]}
      />
      {selected.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="Sélection">
          <strong>{count(selected.length, 'lettre sélectionnée')}</strong>
          <Button type="text" onClick={() => setSelected([])}>Tout désélectionner</Button>
          <Tooltip title={oneClient ? '' : 'Choisissez des lettres du même client'}>
            <Button type="primary" disabled={!oneClient} loading={pending} onClick={() => void invoice()}>Générer une facture</Button>
          </Tooltip>
        </div>
      )}
      <WaybillDrawer id={search.get('lettre')} onClose={() => setOpened(null)} />
    </>
  );
}
