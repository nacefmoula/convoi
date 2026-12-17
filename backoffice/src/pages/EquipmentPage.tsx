import { Button, Drawer, Select } from 'antd';
import { AlarmClock, CircleOff, Package, Plus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '../api';
import { useCan } from '../auth';
import EquipmentFormModal from '../components/EquipmentForm';
import EquipmentPanel, { vehicleLink } from '../components/EquipmentPanel';
import { ControlTag } from '../components/equipmentTags';
import FigureTile from '../components/FigureTile';
import { ClearFilters, SearchField, useFilters } from '../components/filters';
import { Chips, ObjectCell, PageHeader, PagedTable, rowLink, StatusTag } from '../components/ui';
import { day } from '../format';
import { EQUIPMENT_CATEGORY, EQUIPMENT_CONDITION, options } from '../labels';
import type { Equipment, EquipmentPage } from '../types';

type View = '' | 'control' | 'overdue' | 'unassigned';
const VIEWS: { value: View; label: string }[] = [
  { value: '', label: 'Tous' },
  { value: 'control', label: 'Contrôle à faire' },
  { value: 'overdue', label: 'Contrôle échu' },
  { value: 'unassigned', label: 'Non affectés' },
];
const EMPTY: Record<View, string> = {
  '': 'Aucun matériel. Ajoutez les sangles, chaînes, extincteurs... pour suivre leurs contrôles et leur affectation.',
  control: 'Aucun contrôle à faire dans les 30 jours.',
  overdue: 'Aucun contrôle échu.',
  unassigned: 'Tous les matériels sont affectés à un véhicule.',
};

/**
 * Matériels (W18) : sangles, chaînes, extincteurs, transpalettes, gilets. Où ils sont, dans quel état, et quand les contrôler.
 * Le parc et l'administrateur modifient, l'exploitation consulte. La fiche s'ouvre dans un volet (`?materiel=`).
 */
export default function EquipmentPage() {
  const filters = useFilters<{ view: View; category: string; q: string }>('materiels', { view: '', category: '', q: '' });
  const { view, category, q } = filters.values;
  const canEdit = useCan('PARC');
  const [search, setSearch] = useSearchParams();
  const shown = search.get('materiel');
  const [creating, setCreating] = useState(false);
  const params = { view: view || undefined, category: category || undefined, q: q || undefined };
  const summary = useApi<EquipmentPage>('/equipment', { params: { pageSize: 1 }, every: 60 }).data?.summary;
  const open = (id: string | null) => setSearch(id ? { materiel: id } : {}, { replace: true });

  return (
    <>
      <PageHeader title="Matériels" subtitle="Sangles, chaînes, extincteurs, transpalettes, gilets : leur état, le véhicule qui les porte et leurs contrôles périodiques.">
        {canEdit && <Button type="primary" icon={<Plus />} onClick={() => setCreating(true)}>Nouveau matériel</Button>}
      </PageHeader>
      <div className="figures">
        <FigureTile icon={<Package />} tone="blue" title="Matériels suivis" value={summary?.total} note="Hors service compris" />
        <FigureTile icon={<TriangleAlert />} tone={summary?.overdue ? 'red' : 'blue'} title="Contrôles échus" value={summary?.overdue} note={summary?.overdue ? 'À faire passer sans attendre' : 'Rien d\'en retard'} />
        <FigureTile icon={<AlarmClock />} tone={summary?.dueSoon ? 'gold' : 'blue'} title="Contrôles sous 30 jours" value={summary?.dueSoon} note="Une alerte est ouverte dans « À traiter »" />
        <FigureTile icon={<CircleOff />} tone="blue" title="Non affectés" value={summary?.unassigned} note="À l'atelier ou en réserve" />
      </div>
      <PagedTable<Equipment>
        path="/equipment"
        params={params}
        every={60}
        filters={filters}
        emptyIcon={Package}
        empty={EMPTY[view]}
        onRow={rowLink((m) => open(m.id))}
        toolbar={(
          <>
            <Chips<View> value={view} onChange={(value) => filters.set({ view: value })} options={VIEWS} />
            <Select allowClear placeholder="Catégorie" style={{ width: 170 }} value={category || undefined} options={options(EQUIPMENT_CATEGORY)} onChange={(value) => filters.set({ category: value ?? '' })} aria-label="Catégorie" />
            <SearchField value={q} onChange={(value) => filters.set({ q: value })} placeholder="Désignation ou n° de série" />
            <ClearFilters filters={filters} />
          </>
        )}
        columns={[
          { title: 'Matériel', render: (_, m) => <ObjectCell icon={Package} title={m.name} detail={[EQUIPMENT_CATEGORY[m.category], m.serialNumber && `n° ${m.serialNumber}`].filter(Boolean).join(', ')} /> },
          { title: 'État', width: 130, render: (_, m) => <StatusTag labels={EQUIPMENT_CONDITION} value={m.condition} /> },
          {
            title: 'Affecté à',
            render: (_, m) => (m.current?.vehicle
              ? <Link to={vehicleLink(m.current.vehicle)} onClick={(event) => event.stopPropagation()}>{m.current.vehicle.kind === 'truck' ? 'Camion' : 'Remorque'} {m.current.vehicle.code}</Link>
              : <span className="muted">Non affecté</span>),
          },
          { title: 'Prochain contrôle', render: (_, m) => (m.control.status === 'NONE' ? <span className="muted">-</span> : <span className="tabular">{day(m.nextControlAt)}</span>) },
          { title: 'Contrôle', width: 190, render: (_, m) => (m.control.status === 'NONE' ? <span className="muted">-</span> : <ControlTag control={m.control} />) },
        ]}
      />
      <Drawer title="Matériel" size={820} open={!!shown} onClose={() => open(null)}>
        {shown && <EquipmentPanel id={shown} canEdit={canEdit} onDeleted={() => open(null)} />}
      </Drawer>
      <EquipmentFormModal open={creating} onClose={() => setCreating(false)} onSaved={(id) => open(id)} />
    </>
  );
}
