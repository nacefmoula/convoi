import { Button, Form, Input, Select } from 'antd';
import { Package, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useState } from 'react';
import { api, useAction, useApi } from '../api';
import { day } from '../format';
import { EQUIPMENT_CATEGORY, EQUIPMENT_CONDITION } from '../labels';
import type { Equipment, EquipmentPage } from '../types';
import { ControlTag } from './equipmentTags';
import { DataTable, FormModal, ObjectCell, RowActions, required, Section, StatusTag, useConfirm } from './ui';

/** Onglet « Matériels » d'un camion ou d'une remorque : ce qu'il porte, avec l'état des contrôles. Le parc affecte et retire. */
export default function EquipmentOnVehicle({ kind, id, canEdit }: { kind: 'trucks' | 'trailers'; id: string; canEdit: boolean }) {
  const own = kind === 'trucks' ? { truckId: id } : { trailerId: id };
  const query = useApi<EquipmentPage>('/equipment', { params: { ...own, pageSize: 200 }, every: 60 });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  // Les matériels qu'on peut lui affecter : ceux qui ne sont pas déjà sur ce véhicule et pas hors service
  const all = useApi<EquipmentPage>('/equipment', { params: { pageSize: 200 }, enabled: adding });
  const here = new Set(query.data?.items.map((m) => m.id));
  const choices = (all.data?.items ?? []).filter((m) => m.condition !== 'OUT_OF_SERVICE' && !here.has(m.id));

  return (
    <Section
      title="Matériels à bord"
      extra={canEdit && <Button type="primary" icon={<Plus />} onClick={() => setAdding(true)}>Affecter un matériel</Button>}
    >
      <DataTable<Equipment>
        query={query}
        items={query.data?.items}
        emptyIcon={Package}
        empty={`Aucun matériel sur ${kind === 'trucks' ? 'ce camion' : 'cette remorque'}.`}
        columns={[
          { title: 'Matériel', render: (_, m) => <Link to={`/materiels?materiel=${m.id}`}><ObjectCell icon={Package} title={m.name} detail={[EQUIPMENT_CATEGORY[m.category], m.serialNumber && `n° ${m.serialNumber}`].filter(Boolean).join(', ')} /></Link> },
          { title: 'État', render: (_, m) => <StatusTag labels={EQUIPMENT_CONDITION} value={m.condition} /> },
          { title: 'Prochain contrôle', render: (_, m) => (m.control.status === 'NONE' ? <span className="muted">-</span> : <span className="tabular">{day(m.nextControlAt)}</span>) },
          { title: 'Contrôle', render: (_, m) => (m.control.status === 'NONE' ? <span className="muted">-</span> : <ControlTag control={m.control} />) },
          ...(canEdit ? [{
            title: '',
            align: 'right' as const,
            render: (_: unknown, m: Equipment) => (
              <RowActions>
                <Button size="small" onClick={() => confirm(`Retirer « ${m.name} » de ce véhicule ?`, 'Il reste dans le parc, non affecté.', () => run(() => api.post(`/equipment/${m.id}/unassign`, {}), 'Matériel retiré du véhicule'))}>Retirer</Button>
              </RowActions>
            ),
          }] : []),
        ]}
      />
      <FormModal<{ equipmentId: string; note?: string }>
        title="Affecter un matériel"
        okText="Affecter"
        open={adding}
        onClose={() => setAdding(false)}
        pending={pending}
        onSubmit={({ equipmentId, note }) => run(() => api.post(`/equipment/${equipmentId}/assign`, { ...own, note: note?.trim() || null }), 'Matériel affecté')}
      >
        <Form.Item name="equipmentId" label="Matériel" rules={required} extra="Un matériel déjà sur un autre véhicule le quitte pour celui-ci.">
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            loading={all.isFetching}
            placeholder="Choisir un matériel"
            options={choices.map((m) => ({
              value: m.id,
              label: `${m.name}${m.serialNumber ? ` (n° ${m.serialNumber})` : ''}${m.current?.vehicle ? `, sur ${m.current.vehicle.code}` : ', non affecté'}`,
            }))}
          />
        </Form.Item>
        <Form.Item name="note" label="Remarque"><Input maxLength={300} /></Form.Item>
      </FormModal>
    </Section>
  );
}
