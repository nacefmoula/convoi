import { Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import { PageHeader } from '../components/ui';
import CostDashboard from '../cost/Dashboard';
import SheetsList from '../cost/SheetsList';
import TripCalculator from '../cost/TripCalculator';

/** Commerce › Prix de revient : calculateur de trajet, tableau de bord, fiches coûts. */
export default function CostPage() {
  const [search, setSearch] = useSearchParams(); // l'onglet ouvert est dans l'adresse
  return (
    <>
      <PageHeader title="Prix de revient" subtitle="Combien coûte un transport, et combien faut-il le vendre : formule CK + conducteur + véhicule du Comité National Routier." />
      <Tabs
        activeKey={search.get('onglet') ?? 'calculateur'}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        destroyOnHidden
        items={[
          { key: 'calculateur', label: 'Calculateur de trajet', children: <TripCalculator /> },
          { key: 'tableau', label: 'Tableau de bord', children: <CostDashboard /> },
          { key: 'fiches', label: 'Fiches coûts', children: <SheetsList /> },
        ]}
      />
    </>
  );
}
