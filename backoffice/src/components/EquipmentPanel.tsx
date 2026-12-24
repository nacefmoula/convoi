import { Alert, Button, Descriptions, Flex, Form, Input, Radio, Space } from 'antd';
import { Package, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, toForm, useAction, useApi } from '../api';
import { day, euros, fullName, todayIso } from '../format';
import { EQUIPMENT_CATEGORY, EQUIPMENT_CONDITION } from '../labels';
import type { EquipmentDetail, EquipmentVehicle } from '../types';
import { CopyLink } from './files';
import EquipmentFormModal from './EquipmentForm';
import { VehicleSelect } from './selects';
import { ControlTag } from './equipmentTags';
import { DataTable, DayPicker, FileInput, FormModal, Loaded, required, Section, StatusTag, useConfirm, twoColumns } from './ui';

/** Lien vers la fiche du camion ou de la remorque. */
export const vehicleLink = (v: Pick<EquipmentVehicle, 'kind' | 'id'>) => `/${v.kind === 'truck' ? 'camions' : 'remorques'}/${v.id}`;

/**
 * Fiche d'un matériel : caractéristiques, véhicule actuel, contrôles périodiques (avec document) et historique des affectations.
 * Le parc et l'administrateur modifient ; l'exploitation consulte.
 */
export default function EquipmentPanel({ id, canEdit, onDeleted }: { id: string; canEdit: boolean; onDeleted?: () => void }) {
  const query = useApi<EquipmentDetail>(`/equipment/${id}`);
  return <Loaded query={query}>{(equipment) => <Detail equipment={equipment} canEdit={canEdit} onDeleted={onDeleted} />}</Loaded>;
}

function Detail({ equipment, canEdit, onDeleted }: { equipment: EquipmentDetail; canEdit: boolean; onDeleted?: () => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [controlling, setControlling] = useState(false);
  const path = `/equipment/${equipment.id}`;
  const out = equipment.condition === 'OUT_OF_SERVICE';
  const spotless = equipment.history.length === 0 && equipment.controls.length === 0;
  const vehicle = equipment.current?.vehicle;

  return (
    <>
      <Flex gap={8} wrap align="center" style={{ marginBottom: 16 }}>
        <StatusTag>{EQUIPMENT_CATEGORY[equipment.category]}</StatusTag>
        <StatusTag labels={EQUIPMENT_CONDITION} value={equipment.condition} />
        <ControlTag control={equipment.control} />
        {canEdit && (
          <Space style={{ marginLeft: 'auto' }}>
            <Button icon={<Pencil />} onClick={() => setEditing(true)}>Modifier</Button>
            {spotless && (
              <Button danger icon={<Trash2 />} onClick={() => confirm(
                'Supprimer ce matériel ?', 'À utiliser pour une erreur de saisie : un matériel affecté ou contrôlé se garde (« Hors service »).',
                async () => { if (await run(() => api.delete(path), 'Matériel supprimé')) onDeleted?.(); }, true,
              )}>Supprimer</Button>
            )}
          </Space>
        )}
      </Flex>
      <Descriptions column={twoColumns('sm')} size="small" style={{ marginBottom: 16 }} items={[
        { key: 'serial', label: 'N° de série', children: equipment.serialNumber ?? '-' },
        { key: 'bought', label: "Date d'achat", children: day(equipment.purchasedAt) },
        { key: 'value', label: 'Valeur', children: equipment.valueCents === null ? '-' : euros(equipment.valueCents / 100) },
        { key: 'every', label: 'Contrôle périodique', children: equipment.controlEveryMonths ? `tous les ${equipment.controlEveryMonths} mois` : 'Aucun' },
        { key: 'next', label: 'Prochain contrôle', children: out ? '-' : day(equipment.nextControlAt) },
        { key: 'notes', label: 'Remarques', children: equipment.notes ?? '-' },
      ]} />

      <Section
        title="Affectation"
        extra={canEdit && !out && (
          <Space>
            <Button size="small" onClick={() => setAssigning(true)}>{vehicle ? 'Changer de véhicule' : 'Affecter à un véhicule'}</Button>
            {vehicle && <Button size="small" onClick={() => confirm('Retirer ce matériel de son véhicule ?', 'Il reste dans le parc, non affecté.', () => run(() => api.post(`${path}/unassign`, {}), 'Matériel retiré du véhicule'))}>Retirer</Button>}
          </Space>
        )}
      >
        {vehicle
          ? <span>Sur <Link to={vehicleLink(vehicle)}><strong>{vehicle.kind === 'truck' ? 'le camion' : 'la remorque'} {vehicle.code}</strong></Link> ({vehicle.plate}) depuis le {day(equipment.current!.since)}.</span>
          : <span className="muted">{out ? 'Hors service : non affecté.' : 'Non affecté : il est à l\'atelier ou en réserve.'}</span>}
      </Section>

      <Section
        title="Contrôles périodiques"
        extra={canEdit && !out && <Button size="small" type="primary" icon={<Plus />} onClick={() => setControlling(true)}>Enregistrer un contrôle</Button>}
      >
        <DataTable<EquipmentDetail['controls'][number]>
          items={equipment.controls}
          emptyIcon={Package}
          empty={equipment.nextControlAt ? 'Aucun contrôle enregistré pour l\'instant.' : 'Aucun contrôle. Indiquez une périodicité ou un prochain contrôle pour être alerté.'}
          columns={[
            { title: 'Réalisé le', render: (_, c) => <strong>{day(c.performedAt)}</strong> },
            { title: 'Prochain contrôle', render: (_, c) => day(c.nextControlAt) },
            { title: 'Remarque', render: (_, c) => c.note ?? '-' },
            { title: 'Document', render: (_, c) => (c.file ? <CopyLink fileId={c.file.id}>{c.file.originalName}</CopyLink> : <span className="muted">Aucun</span>) },
            // Seul le dernier contrôle (le plus récent, en tête de liste) se supprime
            ...(canEdit ? [{
              title: '',
              align: 'right' as const,
              render: (_: unknown, c: EquipmentDetail['controls'][number]) => (c.id === equipment.controls[0]?.id ? (
                <Button size="small" danger icon={<Trash2 />} aria-label="Supprimer le dernier contrôle" title="Supprimer le dernier contrôle" onClick={() => confirm(
                  'Supprimer le dernier contrôle ?',
                  `Le contrôle du ${day(c.performedAt)}${c.file ? ' et son document' : ''} sont effacés (erreur de saisie). Le prochain contrôle revient à ${equipment.controls[1] ? `celui du contrôle précédent (${day(equipment.controls[1].nextControlAt)})` : 'sa date d\'avant ce contrôle'}. L'opération reste dans le journal d'audit.`,
                  () => run(() => api.delete(`${path}/controls/${c.id}`), 'Contrôle supprimé : prochain contrôle recalculé'), true,
                )} />
              ) : null),
            }] : []),
          ]}
        />
      </Section>

      <Section title="Historique des affectations">
        <DataTable<EquipmentDetail['history'][number]>
          items={equipment.history}
          empty="Jamais affecté à un véhicule."
          columns={[
            { title: 'Véhicule', render: (_, h) => (h.vehicle ? <Link to={vehicleLink(h.vehicle)}>{h.vehicle.code}</Link> : '-') },
            { title: 'Du', render: (_, h) => day(h.startedAt) },
            { title: 'Au', render: (_, h) => (h.endedAt ? day(h.endedAt) : <StatusTag tone="green">En cours</StatusTag>) },
            { title: 'Remarque', render: (_, h) => h.note ?? '-' },
            { title: 'Par', render: (_, h) => (h.assignedBy ? <span className="muted">{fullName(h.assignedBy)}</span> : '-') },
          ]}
        />
      </Section>

      <EquipmentFormModal open={editing} equipment={equipment} onClose={() => setEditing(false)} />

      <FormModal<{ kind: 'truck' | 'trailer'; truckId?: string; trailerId?: string; note?: string }>
        title={`Affecter ${equipment.name}`}
        okText="Affecter"
        open={assigning}
        onClose={() => setAssigning(false)}
        pending={pending}
        initialValues={{ kind: vehicle?.kind === 'trailer' ? 'trailer' : 'truck' }}
        onSubmit={({ kind, truckId, trailerId, note }) => run(
          () => api.post(`${path}/assign`, { ...(kind === 'truck' ? { truckId } : { trailerId }), note: note?.trim() || null }),
          'Matériel affecté',
        )}
      >
        {vehicle && <Alert type="info" showIcon style={{ marginBottom: 16 }} title={`Il quitte ${vehicle.kind === 'truck' ? 'le camion' : 'la remorque'} ${vehicle.code} : l'affectation en cours est close.`} />}
        <Form.Item name="kind" label="Sur"><Radio.Group optionType="button" options={[{ value: 'truck', label: 'Un camion' }, { value: 'trailer', label: 'Une remorque' }]} /></Form.Item>
        <Form.Item noStyle shouldUpdate={(a: { kind?: string }, b: { kind?: string }) => a.kind !== b.kind}>
          {({ getFieldValue }) => getFieldValue('kind') === 'trailer'
            ? <Form.Item name="trailerId" label="Remorque" rules={required}><VehicleSelect kind="trailers" allowClear={false} /></Form.Item>
            : <Form.Item name="truckId" label="Camion" rules={required}><VehicleSelect kind="trucks" allowClear={false} /></Form.Item>}
        </Form.Item>
        <Form.Item name="note" label="Remarque"><Input maxLength={300} /></Form.Item>
      </FormModal>

      <FormModal<{ performedAt: string; nextControlAt?: string | null; note?: string; file?: File }>
        title={`Contrôle de ${equipment.name}`}
        okText="Enregistrer le contrôle"
        open={controlling}
        onClose={() => setControlling(false)}
        pending={pending}
        initialValues={{ performedAt: todayIso() }}
        onSubmit={({ performedAt, nextControlAt, note, file }) => run(
          () => api.post(`${path}/controls`, toForm({ performedAt, nextControlAt: nextControlAt ?? '', note: note?.trim() ?? '', file })),
          'Contrôle enregistré',
        )}
      >
        <Form.Item name="performedAt" label="Contrôle réalisé le" rules={required}><DayPicker max={todayIso()} /></Form.Item>
        <Form.Item name="nextControlAt" label="Prochain contrôle"
          extra={equipment.controlEveryMonths ? `Vide : ${equipment.controlEveryMonths} mois après le contrôle.` : 'Vide : plus de contrôle prévu.'}><DayPicker /></Form.Item>
        <Form.Item name="note" label="Remarque"><Input maxLength={300} /></Form.Item>
        <Form.Item name="file" label="Document de contrôle (certificat, rapport : photo ou PDF)"><FileInput /></Form.Item>
      </FormModal>
    </>
  );
}
