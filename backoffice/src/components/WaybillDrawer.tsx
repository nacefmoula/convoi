import { Alert, Button, Descriptions, Flex, Form, Image, Input, InputNumber, Segmented } from 'antd';
import { CopyX } from 'lucide-react';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { useCan } from '../auth';
import { dateTime, driverName, meters } from '../format';
import type { Waybill } from '../types';
import { FileView } from './files';
import { ClientSelect, ContractSelect, MissionSelect } from './selects';
import { FormModal, Loaded, required, SidePanel, StatusTag } from './ui';

/** Visionneuse des pages et rattachement au client, au contrat et à la mission. */
export default function WaybillDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  // « Comparer » ouvre l'autre lettre à la place de celle-ci, avec un retour
  const [other, setOther] = useState<{ from: string; id: string } | null>(null);
  const shown = other && other.from === id ? other.id : id;
  return (
    <SidePanel title="Lettre de voiture" size="min(1150px, 95vw)" open={!!id} onClose={onClose} destroyOnHidden>
      {shown && id && (
        <>
          {shown !== id && <Button style={{ marginBottom: 16 }} onClick={() => setOther(null)}>Revenir à la première lettre</Button>}
          <Content key={shown} id={shown} onClose={onClose} onCompare={(twin) => setOther(twin === id ? null : { from: id, id: twin })} />
        </>
      )}
    </SidePanel>
  );
}

function Content({ id, onClose, onCompare }: { id: string; onClose: () => void; onCompare: (id: string) => void }) {
  const query = useApi<Waybill>(`/waybills/${id}`);
  return (
    <Loaded query={query}>
      {(waybill) => (
        <Flex gap="large" wrap align="start">
          <div style={{ flex: '1 1 480px' }}><Viewer waybill={waybill} /></div>
          <div style={{ flex: '1 1 340px' }}><Assign waybill={waybill} onClose={onClose} onCompare={onCompare} /></div>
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

function Assign({ waybill, onClose, onCompare }: { waybill: Waybill; onClose: () => void; onCompare: (id: string) => void }) {
  const exploitation = useCan('EXPLOITATION') && !waybill.invoiced;
  const discarded = waybill.status === 'DISCARDED';
  const canAssign = exploitation && !discarded;
  const [discarding, setDiscarding] = useState(false);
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
      {discarded && (
        <Alert type="info" showIcon title={`Écartée le ${dateTime(waybill.discardedAt)}`} style={{ marginBottom: 16 }}
          description={`Motif : ${waybill.discardReason}. Elle ne sera pas facturée.`}
          action={exploitation && <Button size="small" loading={pending} onClick={() => void run(() => api.post(`/waybills/${waybill.id}/restore`), 'Lettre remise dans la liste')}>Remettre</Button>} />
      )}
      {waybill.twins.length > 0 && (
        <Alert type="warning" showIcon title="Doublon possible" style={{ marginBottom: 16 }}
          description={(
            <Flex vertical gap="small" align="start">
              <span>Cette lettre a peut-être été scannée deux fois. Comparez les scans : si c’est la même, écartez celle en trop, sinon le client serait facturé deux fois.</span>
              {waybill.twins.map((t) => (
                <Button key={t.id} size="small" onClick={() => onCompare(t.id)}>Voir celle du {dateTime(t.scannedAt)}{t.number ? ` (n° ${t.number})` : ''}</Button>
              ))}
              {exploitation && (
                <Button size="small" loading={pending} onClick={() => void run(() => api.post(`/waybills/${waybill.id}/distinct`), 'Bien noté : ce sont des lettres différentes')}>Ce sont des lettres différentes</Button>
              )}
            </Flex>
          )} />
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
      {canAssign && <Button type="text" block style={{ marginTop: 8 }} icon={<CopyX />} onClick={() => setDiscarding(true)}>Écarter cette lettre</Button>}
      <FormModal<{ reason: string }> title="Écarter cette lettre de voiture" open={discarding} onClose={() => setDiscarding(false)} pending={pending} okText="Écarter"
        initialValues={{ reason: waybill.twins.length ? 'Doublon : scannée deux fois' : undefined }}
        onSubmit={async ({ reason }) => {
          const done = await run(() => api.post(`/waybills/${waybill.id}/discard`, { reason }), 'Lettre écartée');
          if (done) onClose();
          return done;
        }}>
        <p>Elle quitte les listes « à affecter » et « à facturer ». Rien n’est effacé : elle reste dans « Écartées » et peut être remise.</p>
        <Form.Item name="reason" label="Motif" rules={[{ required: true, whitespace: true, message: 'Motif obligatoire' }]}><Input maxLength={300} /></Form.Item>
      </FormModal>
    </>
  );
}
