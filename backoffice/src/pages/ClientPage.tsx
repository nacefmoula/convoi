import { Button, Col, Descriptions, Form, Input, Row } from 'antd';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, changed, toForm, useAction, useApi } from '../api';
import { useCan } from '../auth';
import ClientFields, { clientBody, PaymentTerms } from '../components/ClientFields';
import { CopyLink } from '../components/files';
import { DataTable, DayPicker, FileInput, FormModal, Loaded, PageHeader, required, RowActions, Section, useConfirm, StatusTag } from '../components/ui';
import { day, toDay } from '../format';
import type { Client, Contract } from '../types';

export default function ClientPage() {
  const { id } = useParams();
  const query = useApi<Client>(`/clients/${id}`);
  return <Loaded query={query} page>{(client) => <Detail key={client.id} client={client} />}</Loaded>;
}

function Detail({ client }: { client: Client }) {
  const navigate = useNavigate();
  const canEdit = useCan('COMPTA');
  const [editing, setEditing] = useState(false);
  const [contract, setContract] = useState<Contract | 'new' | null>(null);
  const contracts = useApi<Contract[]>('/contracts', { params: { clientId: client.id } });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const current = contract && contract !== 'new' ? contract : undefined;

  return (
    <>
      <PageHeader title={client.name} tags={!client.isActive && <StatusTag>Inactif</StatusTag>}
        menu={canEdit ? [{
          key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true,
          onClick: () => confirm(`Supprimer ${client.name} ?`, 'Un client qui a un historique ne se supprime pas : rendez-le inactif.', async () => {
            if (await run(() => api.delete(`/clients/${client.id}`), 'Client supprimé')) void navigate('/clients');
          }, true),
        }] : undefined}>
        {canEdit && <Button type="primary" onClick={() => setEditing(true)}>Modifier</Button>}
      </PageHeader>
      <div style={{ marginBottom: 16 }}>
        <Descriptions bordered size="small" column={1}
          items={[
            { label: 'Adresse', children: `${client.address}, ${client.postalCode} ${client.city} (${client.country})` },
            { label: 'Contact', children: client.contactName || '-' },
            { label: 'E-mail', children: client.email || '-' },
            { label: 'Téléphone', children: client.phone || '-' },
            { label: 'SIRET', children: client.siret || '-' },
            { label: 'N° TVA', children: client.vatNumber || '-' },
            { label: 'Délai de paiement', children: `${client.paymentTermsDays} jours après l'émission` },
          ]}
        />
      </div>
      <Section title="Contrats" extra={canEdit && <Button type="primary" onClick={() => setContract('new')}>Nouveau contrat</Button>}>
        <DataTable<Contract>
          query={contracts}
          items={contracts.data}
          empty="Aucun contrat."
          columns={[
            { title: 'N°', dataIndex: 'number' },
            { title: 'Objet', dataIndex: 'label', render: (v: string | null) => v || '-' },
            { title: 'Début', dataIndex: 'startDate', render: day },
            { title: 'Fin', dataIndex: 'endDate', render: day },
            { title: 'Paiement', dataIndex: 'paymentTermsDays', render: (v: number | null) => (v === null ? 'Comme le client' : `${v} jours`) },
            // L'API réserve la copie du contrat à la comptabilité
            ...(canEdit
              ? [
                  { title: 'Copie', render: (_: unknown, c: Contract) => <CopyLink fileId={c.fileId} /> },
                  {
                    title: '', align: 'right' as const,
                    render: (_: unknown, c: Contract) => (
                      <RowActions menu={[{
                        key: 'delete', label: 'Supprimer', icon: <Trash2 />, danger: true,
                        onClick: () => confirm(`Supprimer le contrat ${c.number} ?`, 'Un contrat déjà utilisé ne se supprime pas.', () => run(() => api.delete(`/contracts/${c.id}`), 'Contrat supprimé'), true),
                      }]}>
                        <Button size="small" onClick={() => setContract(c)}>Modifier</Button>
                      </RowActions>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Section>
      <FormModal<Partial<Client>> title="Modifier le client" open={editing} onClose={() => setEditing(false)} pending={pending} width={640} initialValues={client}
        onSubmit={(values, opened) => run(() => api.patch(`/clients/${client.id}`, changed(opened, clientBody(values))), 'Client modifié')}>
        <ClientFields withActive />
      </FormModal>
      <FormModal title={current ? `Modifier ${current.number}` : 'Nouveau contrat'} open={!!contract} onClose={() => setContract(null)} pending={pending}
        initialValues={current ? { ...current, startDate: toDay(current.startDate), endDate: toDay(current.endDate) } : undefined}
        onSubmit={(values, opened) => run(
          () => (current ? api.patch(`/contracts/${current.id}`, toForm({ ...changed(opened, values) })) : api.post('/contracts', toForm({ ...values, clientId: client.id }))),
          'Contrat enregistré',
        )}>
        <Row gutter={16}>
          <Col span={12}><Form.Item name="number" label="Numéro" rules={required}><Input maxLength={40} placeholder="CT-2026-05" /></Form.Item></Col>
          <Col span={12}><Form.Item name="paymentTermsDays" label="Délai (vide : celui du client)"><PaymentTerms /></Form.Item></Col>
          <Col span={24}><Form.Item name="label" label="Objet"><Input maxLength={200} /></Form.Item></Col>
          <Col span={12}><Form.Item name="startDate" label="Début" rules={required}><DayPicker /></Form.Item></Col>
          <Col span={12}><Form.Item name="endDate" label="Fin"><DayPicker /></Form.Item></Col>
          <Col span={24}><Form.Item name="file" label={current?.fileId ? 'Remplacer la copie' : 'Copie (facultatif)'}><FileInput /></Form.Item></Col>
        </Row>
      </FormModal>
    </>
  );
}
