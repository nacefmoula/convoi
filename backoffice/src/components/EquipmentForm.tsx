import { Flex, Form, Input, Select } from 'antd';
import { api, changed, emptyToNull, useAction } from '../api';
import { EuroInput, IntInput } from '../cost/fields';
import { toDay, todayIso } from '../format';
import { EQUIPMENT_CATEGORY, EQUIPMENT_CONDITION, options } from '../labels';
import type { Equipment } from '../types';
import { DayPicker, FormModal, required } from './ui';

type Values = Partial<Pick<Equipment, 'category' | 'name' | 'serialNumber' | 'purchasedAt' | 'valueCents' | 'condition' | 'notes' | 'controlEveryMonths' | 'nextControlAt'>>;

/** Création ou modification d'un matériel. `open` : fenêtre ouverte (matériel à modifier, ou `true` pour en créer un). */
export default function EquipmentFormModal({ open, equipment, onClose, onSaved }: {
  open: boolean;
  equipment?: Equipment | null;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const { run, pending } = useAction();
  return (
    <FormModal<Values>
      title={equipment ? `Modifier ${equipment.name}` : 'Nouveau matériel'}
      open={open}
      onClose={onClose}
      pending={pending}
      width={640}
      initialValues={equipment
        ? { ...equipment, purchasedAt: toDay(equipment.purchasedAt), nextControlAt: toDay(equipment.nextControlAt) }
        : { category: 'EXTINGUISHER', condition: 'GOOD' }}
      onSubmit={async (values, opened) => {
        let saved: { id: string } | undefined;
        const done = await run(async () => {
          saved = equipment ? await api.patch<{ id: string }>(`/equipment/${equipment.id}`, changed(opened, values)) : await api.post<{ id: string }>('/equipment', emptyToNull(values));
        }, equipment ? 'Modifications enregistrées' : 'Matériel ajouté');
        if (done && saved) onSaved?.(saved.id);
        return done;
      }}
    >
      <Flex gap="middle">
        <Form.Item name="category" label="Catégorie" rules={required} style={{ flex: 1 }}><Select options={options(EQUIPMENT_CATEGORY)} /></Form.Item>
        <Form.Item name="condition" label="État" rules={required} style={{ flex: 1 }}
          extra={equipment ? '« Hors service » le retire de son véhicule et arrête les alertes.' : undefined}><Select options={options(EQUIPMENT_CONDITION)} /></Form.Item>
      </Flex>
      <Form.Item name="name" label="Désignation" rules={required} extra="Par exemple : Extincteur à poudre ABC 6 kg"><Input maxLength={120} /></Form.Item>
      <Flex gap="middle">
        <Form.Item name="serialNumber" label="N° de série" style={{ flex: 1 }}><Input maxLength={60} /></Form.Item>
        <Form.Item name="purchasedAt" label="Date d'achat" style={{ flex: 1 }}><DayPicker max={todayIso()} /></Form.Item>
        <Form.Item name="valueCents" label="Valeur" style={{ flex: 1 }}><EuroInput max={1_000_000_00} /></Form.Item>
      </Flex>
      <Flex gap="middle">
        <Form.Item name="controlEveryMonths" label="Contrôle tous les" style={{ flex: 1 }} extra="Vide : pas de contrôle périodique."><IntInput suffix="mois" min={1} max={120} /></Form.Item>
        <Form.Item name="nextControlAt" label="Prochain contrôle" style={{ flex: 1 }} extra="Alerte 30 jours avant, puis une fois échu."><DayPicker /></Form.Item>
      </Flex>
      <Form.Item name="notes" label="Remarques"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
    </FormModal>
  );
}
