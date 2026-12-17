import { Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import AppointmentsPanel from '../components/AppointmentsPanel';
import WarningsPanel from '../components/WarningsPanel';
import { PageHeader } from '../components/ui';

/** RDV et avertissements (W20) : tous les conducteurs. RH et administrateur. Chaque envoi passe par la messagerie du conducteur. */
export default function HrPage() {
  const [search, setSearch] = useSearchParams(); // l'onglet ouvert est dans l'adresse
  return (
    <>
      <PageHeader title="RDV et avertissements" subtitle="Envoyés au conducteur comme message : son « Lu et compris » s'affiche ici. Réservé à la RH et à l'administrateur." />
      <Tabs
        activeKey={search.get('onglet') ?? 'rdv'}
        onChange={(onglet) => setSearch({ onglet }, { replace: true })}
        items={[
          { key: 'rdv', label: 'Rendez-vous', children: <AppointmentsPanel /> },
          { key: 'avertissements', label: 'Avertissements', children: <WarningsPanel /> },
        ]}
      />
    </>
  );
}
