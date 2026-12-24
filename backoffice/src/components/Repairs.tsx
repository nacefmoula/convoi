import { Alert, Button, Descriptions, Flex, Form, Image, Input, InputNumber, Radio } from 'antd';
import { Container, Phone, TriangleAlert, Truck, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, useAction, useApi, type Params } from '../api';
import { useCan } from '../auth';
import { dateTime, driverName, euros, fullName } from '../format';
import { BREAKDOWN_CATEGORY, REPAIR_STATUS, VEHICLE_STATUS } from '../labels';
import type { Breakdown, MaintenanceRequest } from '../types';
import { FileView } from './files';
import type { Filters } from './filters';
import { FormModal, Loaded, ObjectCell, PagedTable, required, RowActions, rowLink, SidePanel, StatusTag } from './ui';

interface TableProps {
  params?: Params;
  filters?: Filters<object>;
  toolbar?: ReactNode;
  empty?: string;
}

/** Élément ouvert, gardé dans l'adresse : ?panne=... ou ?demande=... */
function useOpened() {
  const [search, setSearch] = useSearchParams();
  const open = (key: 'panne' | 'demande', id: string | null) => setSearch((previous) => {
    previous.delete('panne');
    previous.delete('demande');
    if (id) previous.set(key, id);
    return previous;
  }, { replace: true });
  return { breakdown: search.get('panne'), request: search.get('demande'), open };
}

const vehicleOf = ({ truck, trailer }: Breakdown | MaintenanceRequest) => (truck ?? trailer)!;
const VehicleCell = ({ item, detail }: { item: Breakdown | MaintenanceRequest; detail: ReactNode }) => (
  <ObjectCell icon={item.truck ? Truck : Container} title={vehicleOf(item).code} detail={detail} />
);
const Immobilized = () => <StatusTag tone="red" icon={TriangleAlert}>Véhicule immobilisé</StatusTag>;

export function BreakdownTable({ empty = 'Aucune panne déclarée.', ...table }: TableProps) {
  const parc = useCan('PARC');
  const { open } = useOpened();
  return (
    <PagedTable<Breakdown>
      path="/breakdowns"
      every={20}
      emptyIcon={Wrench}
      empty={empty}
      {...table}
      onRow={rowLink(({ id }) => open('panne', id))}
      columns={[
        { title: 'Véhicule', render: (_, b) => <VehicleCell item={b} detail={BREAKDOWN_CATEGORY[b.category]} /> },
        { title: 'Description', render: (_, b) => <div className="clamp">{b.description}</div> },
        { title: 'Conducteur', render: (_, b) => <>{driverName(b.driver)}<div className="muted">{dateTime(b.createdAt)}</div></> },
        { title: 'Photos', align: 'right', render: (_, b) => b.photos.length },
        { title: 'Statut', render: (_, b) => <><StatusTag labels={REPAIR_STATUS} value={b.status} />{b.immobilized && b.status !== 'CLOSED' && <Immobilized />}</> },
        { title: '', align: 'right', render: (_, b) => parc && b.status === 'OPEN' && <RowActions><Button size="small" onClick={() => open('panne', b.id)}>Traiter</Button></RowActions> },
      ]}
    />
  );
}

export function RequestTable({ empty = 'Aucune demande de maintenance.', ...table }: TableProps) {
  const parc = useCan('PARC');
  const { open } = useOpened();
  return (
    <PagedTable<MaintenanceRequest>
      path="/maintenance-requests"
      every={20}
      emptyIcon={Wrench}
      empty={empty}
      {...table}
      onRow={rowLink(({ id }) => open('demande', id))}
      columns={[
        { title: 'Véhicule', render: (_, r) => <VehicleCell item={r} detail={r.breakdown ? `Suite à une panne : ${BREAKDOWN_CATEGORY[r.breakdown.category].toLowerCase()}` : 'Entretien'} /> },
        { title: 'Description', render: (_, r) => <div className="clamp">{r.description}</div> },
        { title: 'Demandée par', render: (_, r) => <>{r.driver ? driverName(r.driver) : 'Parc'}<div className="muted">{dateTime(r.createdAt)}</div></> },
        { title: 'Statut', render: (_, r) => <StatusTag labels={REPAIR_STATUS} value={r.status} /> },
        { title: '', align: 'right', render: (_, r) => parc && r.status === 'OPEN' && <RowActions><Button size="small" onClick={() => open('demande', r.id)}>Traiter</Button></RowActions> },
      ]}
    />
  );
}

/** Détail de la panne ou de la demande ouverte, à placer une fois dans la page. */
export function RepairDrawers() {
  const { breakdown, request, open } = useOpened();
  return (
    <>
      <SidePanel title="Panne" size={520} open={!!breakdown} onClose={() => open('panne', null)} destroyOnHidden>
        {breakdown && <BreakdownDetail id={breakdown} onRequest={(id) => open('demande', id)} />}
      </SidePanel>
      <SidePanel title="Demande de maintenance" size={480} open={!!request} onClose={() => open('demande', null)} destroyOnHidden>
        {request && <RequestDetail id={request} onBreakdown={(id) => open('panne', id)} />}
      </SidePanel>
    </>
  );
}

function Summary({ item, children }: { item: Breakdown | MaintenanceRequest; children?: { label: string; children: ReactNode }[] }) {
  const vehicle = vehicleOf(item);
  const phone = item.driver?.user.phone;
  return (
    <Descriptions column={1} size="small" items={[
      { label: item.truck ? 'Camion' : 'Remorque', children: <Flex gap="small" wrap><Link to={`${item.truck ? '/camions' : '/remorques'}/${vehicle.id}`}>{vehicle.code} ({vehicle.plate})</Link><StatusTag labels={VEHICLE_STATUS} value={vehicle.status} /></Flex> },
      ...(children ?? []),
      { label: 'Conducteur', children: item.driver ? <Flex gap="small" wrap>{driverName(item.driver)}{phone && <a href={`tel:${phone.replace(/\s/g, '')}`}><Phone aria-hidden /> {phone}</a>}</Flex> : 'Demande ouverte par le parc' },
      { label: 'Reçue le', children: dateTime(item.createdAt) },
      ...(item.handledBy ? [{ label: 'Suivie par', children: fullName(item.handledBy) }] : []),
      ...(item.closedAt ? [{ label: 'Clôturée le', children: dateTime(item.closedAt) }, { label: 'Ce qui a été fait', children: item.resolution ?? '-' }] : []),
      ...(item.costHtCents != null ? [{ label: 'Coût de l’intervention', children: `${euros(item.costHtCents / 100)} HT` }] : []),
    ]} />
  );
}

/** Coût de l'intervention HT, saisi à la clôture (parc seulement) : il remplace l'entretien estimé du résultat de gestion. */
const InterventionCost = () => (
  <Form.Item name="costHt" label="Coût de l’intervention HT (facultatif)"
    extra="Il remplace l’entretien estimé du véhicule dans le résultat de gestion, jamais en plus. Visible du parc, de la comptabilité et de l’administration seulement.">
    <InputNumber min={0} max={1_000_000} precision={2} decimalSeparator="," suffix="€ HT" style={{ width: 200 }} />
  </Form.Item>
);

/** Formulaire → API : euros saisis, centimes envoyés ; rien de saisi = rien d'envoyé. */
const withCost = <T extends { costHt?: number | null }>({ costHt, ...values }: T) => ({ ...values, ...(costHt != null && { costHtCents: Math.round(costHt * 100) }) });

const Resolution = () => (
  <Form.Item name="resolution" label="Ce qui a été fait" extra="Le conducteur le verra dans l'application." rules={[...required, { whitespace: true, message: 'Champ obligatoire' }]}>
    <Input.TextArea rows={3} maxLength={1000} />
  </Form.Item>
);

function BreakdownDetail({ id, onRequest }: { id: string; onRequest: (id: string) => void }) {
  const parc = useCan('PARC');
  const query = useApi<Breakdown>(`/breakdowns/${id}`);
  const { run, pending } = useAction();
  const [form, setForm] = useState<'close' | 'request' | null>(null);
  return (
    <Loaded query={query}>
      {(breakdown) => {
        const { truck, trailer } = breakdown;
        // Le parc doit dire si un véhicule arrêté peut repartir
        const stopped = breakdown.immobilized && ['IMMOBILIZED', 'IN_MAINTENANCE'].includes(vehicleOf(breakdown).status);
        return (
          <Flex vertical gap="middle">
            <Flex justify="space-between" align="center">
              <strong style={{ fontSize: 16 }}>{BREAKDOWN_CATEGORY[breakdown.category]}</strong>
              <StatusTag labels={REPAIR_STATUS} value={breakdown.status} />
            </Flex>
            {breakdown.immobilized && breakdown.status !== 'CLOSED' && <Alert type="error" showIcon title="Véhicule immobilisé" description="Il ne peut ni démarrer un service, ni être affecté par un conducteur." />}
            <div style={{ whiteSpace: 'pre-wrap' }}>{breakdown.description}</div>
            <Summary item={breakdown} />
            {breakdown.photos.length
              ? <Image.PreviewGroup><Flex gap="small" wrap>{breakdown.photos.map((photo, i) => <FileView key={photo.id} id={photo.id} width={220} height={165} alt={`Photo ${i + 1} de la panne`} />)}</Flex></Image.PreviewGroup>
              : <span className="muted">Aucune photo envoyée.</span>}
            {breakdown.maintenanceRequests.map((request) => (
              <Flex key={request.id} gap="small" align="center" wrap>
                <Wrench aria-hidden /><Button type="link" className="link-text" onClick={() => onRequest(request.id)}>{request.description}</Button><StatusTag labels={REPAIR_STATUS} value={request.status} />
              </Flex>
            ))}
            {parc && breakdown.status !== 'CLOSED' && (
              <Flex gap="small" justify="end" wrap>
                <Button onClick={() => setForm('request')}>Demander une réparation</Button>
                <Button type={breakdown.status === 'OPEN' ? 'default' : 'primary'} onClick={() => setForm('close')}>Clôturer</Button>
                {breakdown.status === 'OPEN' && <Button type="primary" loading={pending} onClick={() => void run(() => api.post(`/breakdowns/${id}/take`), 'Panne prise en charge')}>Prendre en charge</Button>}
              </Flex>
            )}
            <FormModal<{ resolution: string; vehicleStatus?: string; costHt?: number | null }>
              title="Clôturer la panne" open={form === 'close'} onClose={() => setForm(null)} pending={pending} okText="Clôturer"
              onSubmit={(values) => run(() => api.post(`/breakdowns/${id}/close`, withCost(values)), 'Panne clôturée')}
            >
              <Resolution />
              <InterventionCost />
              {stopped && (
                <Form.Item name="vehicleStatus" label={`${vehicleOf(breakdown).code} peut-il repartir ?`} rules={required}>
                  <Radio.Group style={{ display: 'grid', gap: 8 }} options={[
                    { value: 'AVAILABLE', label: 'Oui, il redevient disponible' },
                    { value: 'IN_MAINTENANCE', label: 'Non, il reste en maintenance' },
                    { value: 'IMMOBILIZED', label: 'Non, il reste immobilisé' },
                  ]} />
                </Form.Item>
              )}
            </FormModal>
            <FormModal<{ description: string }>
              title="Demander une réparation" open={form === 'request'} onClose={() => setForm(null)} pending={pending} okText="Créer la demande"
              initialValues={{ description: `${BREAKDOWN_CATEGORY[breakdown.category]} : ${breakdown.description}` }}
              onSubmit={({ description }) => run(() => api.post('/maintenance-requests', { truckId: truck?.id, trailerId: trailer?.id, breakdownId: id, description }), 'Demande de maintenance créée')}
            >
              <Form.Item name="description" label="Travaux à faire" rules={required}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
            </FormModal>
          </Flex>
        );
      }}
    </Loaded>
  );
}

function RequestDetail({ id, onBreakdown }: { id: string; onBreakdown: (id: string) => void }) {
  const parc = useCan('PARC');
  const query = useApi<MaintenanceRequest>(`/maintenance-requests/${id}`);
  const { run, pending } = useAction();
  const [closing, setClosing] = useState(false);
  return (
    <Loaded query={query}>
      {(request) => (
        <Flex vertical gap="middle">
          <Flex justify="space-between" align="start" gap="small"><div style={{ whiteSpace: 'pre-wrap' }}>{request.description}</div><StatusTag labels={REPAIR_STATUS} value={request.status} /></Flex>
          <Summary item={request}>
            {request.breakdown ? [{ label: 'Panne', children: <Button type="link" className="link-text" onClick={() => onBreakdown(request.breakdown!.id)}>{BREAKDOWN_CATEGORY[request.breakdown.category]}</Button> }] : []}
          </Summary>
          {parc && request.status !== 'CLOSED' && (
            <Flex gap="small" justify="end">
              <Button type={request.status === 'OPEN' ? 'default' : 'primary'} onClick={() => setClosing(true)}>Clôturer</Button>
              {request.status === 'OPEN' && <Button type="primary" loading={pending} onClick={() => void run(() => api.post(`/maintenance-requests/${id}/take`), 'Demande prise en charge')}>Prendre en charge</Button>}
            </Flex>
          )}
          <FormModal<{ resolution: string; costHt?: number | null }>
            title="Clôturer la demande" open={closing} onClose={() => setClosing(false)} pending={pending} okText="Clôturer"
            onSubmit={(values) => run(() => api.post(`/maintenance-requests/${id}/close`, withCost(values)), 'Demande clôturée')}
          >
            <Resolution />
            <InterventionCost />
          </FormModal>
        </Flex>
      )}
    </Loaded>
  );
}
