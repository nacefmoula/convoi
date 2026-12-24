import { Alert, Button, Descriptions, Flex, Form, Image, Input, InputNumber, Segmented } from 'antd';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { dateTime, driverName, meters } from '../format';
import type { Waybill } from '../types';
import { FileView } from './files';
import { ClientSelect, ContractSelect, MissionSelect } from './selects';
import { Loaded, required, SidePanel, StatusTag } from './ui';

/** Visionneuse des pages et rattachement au client, au contrat et à la mission. */
export default function WaybillDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <SidePanel title="Lettre de voiture" size="min(1150px, 95vw)" open={!!id} onClose={onClose} destroyOnHidden>
      {id && <Content key={id} id={id} onClose={onClose} />}
    </SidePanel>
  );
}

function Content({ id, onClose }: { id: string; onClose: () => void }) {
  const query = useApi<Waybill>(`/waybills/${id}`);
  return (
    <Loaded query={query}>
      {(waybill) => (
        <Flex gap="large" wrap align="start">
          <div style={{ flex: '1 1 480px' }}><Viewer waybill={waybill} /></div>
          <div style={{ flex: '1 1 340px' }}><Assign waybill={waybill} onClose={onClose} /></div>
        </Flex>
      )}
    </Loaded>
  );
}

const KINDS = { DOCUMENT: 'Pages', CARGO: 'Chargement', RESERVE: 'Réserve' };
type Kind = keyof typeof KINDS;

function Viewer({ waybill: { pages } }: { waybill: Waybill }) {
  const [kind, setKind] = useState<Kind>('DOCUMENT');
  const [index, setIndex] = useState(0);
  const of = (wanted: Kind) => pages.filter((p) => p.kind === wanted).sort((a, b) => a.position - b.position);
  const shown = of(kind);
  const page = shown[index];
  return (
    <Flex vertical gap="middle" align="center">
      <Segmented<Kind>
        value={kind}
        onChange={(value) => {
          setKind(value);
          setIndex(0);
        }}
        options={(Object.keys(KINDS) as Kind[]).filter((k) => of(k).length).map((k) => ({ value: k, label: `${KINDS[k]} (${of(k).length})` }))}
      />
      <Image.PreviewGroup>{page && <FileView key={page.id} id={page.fileId} width="100%" height={620} alt={`${KINDS[kind]} ${index + 1}`} />}</Image.PreviewGroup>
      {shown.length > 1 && (
        <Flex gap="small" align="center">
          <Button disabled={index === 0} onClick={() => setIndex(index - 1)}>Précédente</Button>
          {index + 1} / {shown.length}
          <Button disabled={index === shown.length - 1} onClick={() => setIndex(index + 1)}>Suivante</Button>
        </Flex>
      )}
    </Flex>
  );
}

interface AssignValues {
  number?: string | null;
  clientId: string;
  contractId?: string;
  missionId?: string;
  loadingMeters?: number | null;
}

function Assign({ waybill, onClose }: { waybill: Waybill; onClose: () => void }) {
  const canAssign = useCan('EXPLOITATION') && !waybill.invoiced;
  const [form] = Form.useForm<AssignValues>();
  const clientId = Form.useWatch('clientId', form);
  const { run, pending } = useAction();

  const save = async ({ clientId: client, contractId, missionId, number, loadingMeters }: AssignValues) => {
    const body = { clientId: client, contractId: contractId ?? null, missionId: missionId ?? null, number: number || null, loadingMeters: loadingMeters ?? null };
    if (await run(() => api.post(`/waybills/${waybill.id}/assign`, body), 'Lettre de voiture affectée')) onClose();
  };

  return (
    <>
      <Descriptions column={1} size="small" style={{ marginBottom: 16 }}
        items={[
          { label: 'Conducteur', children: driverName(waybill.driver) },
          { label: 'Reçue le', children: dateTime(waybill.scannedAt) },
          ...(waybill.clientHint ? [{ label: 'Client indiqué par le conducteur', children: waybill.clientHint }] : []),
          ...(canAssign ? [] : [
            { label: 'N° CMR', children: waybill.number || '-' },
            { label: 'Mètres de plancher', children: waybill.loadingMeters == null ? '-' : meters(waybill.loadingMeters) },
            { label: 'Client', children: waybill.client?.name ?? 'À choisir par l’exploitation' },
            { label: 'Contrat', children: waybill.contract?.number ?? '-' },
            { label: 'Mission', children: waybill.mission ? `${waybill.mission.reference} - ${waybill.mission.pickupCity} → ${waybill.mission.deliveryCity}` : '-' },
          ]),
        ]}
      />
      {waybill.hasReserve && <Alert type="warning" showIcon title="Réserve" description={waybill.reserveReason} style={{ marginBottom: 16 }} />}
      {waybill.twins.length > 0 && (
        <Alert type="warning" showIcon title="Doublon possible" style={{ marginBottom: 16 }}
          description={`Une autre lettre, du même numéro ou de la même mission, a aussi été reçue le ${waybill.twins.map((t) => dateTime(t.scannedAt)).join(', puis le ')}. Comparez les deux scans : si c'est la même, n'en facturez qu'une.`} />
      )}
      {waybill.status === 'ASSIGNED' && <StatusTag tone="green" style={{ marginBottom: 16 }}>Affectée</StatusTag>}
      {waybill.invoiced && <StatusTag style={{ marginBottom: 16 }}>Facturée : rattachement figé</StatusTag>}
      {canAssign && (
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            number: waybill.number,
            clientId: waybill.clientId ?? undefined,
            contractId: waybill.contractId ?? undefined,
            missionId: waybill.missionId ?? undefined,
            loadingMeters: waybill.loadingMeters == null ? undefined : Number(waybill.loadingMeters),
          }}
          // Contrat et mission dépendent du client
          onValuesChange={(changed) => 'clientId' in changed && form.setFieldsValue({ contractId: undefined, missionId: undefined })}
          onFinish={(values) => void save(values)}
        >
          <Form.Item name="number" label="N° CMR"><Input maxLength={60} /></Form.Item>
          <Form.Item name="clientId" label="Client" rules={required}><ClientSelect /></Form.Item>
          <Form.Item name="contractId" label="Contrat (s'il existe)"><ContractSelect clientId={clientId} /></Form.Item>
          <Form.Item name="missionId" label="Mission"><MissionSelect clientId={clientId} /></Form.Item>
          <Form.Item name="loadingMeters" label="Mètres de plancher" extra="Repris de la mission s'ils y sont renseignés ; ils figurent sur la facture."><InputNumber min={0.01} max={99.99} precision={2} decimalSeparator="," suffix="m" style={{ width: '100%' }} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={pending} block>
            {waybill.status === 'ASSIGNED' ? 'Enregistrer' : 'Affecter au client'}
          </Button>
        </Form>
      )}
    </>
  );
}
