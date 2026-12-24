import { Button } from 'antd';
import { Component, type ReactNode } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router';
import { AuthProvider, allowed, useUser } from './auth';
import Shell from './components/Shell';
import { PageMessage } from './components/ui';
import { MENU } from './menu';
import AssignmentsPage from './pages/AssignmentsPage';
import AccountingPage from './pages/AccountingPage';
import AlertsPage from './pages/AlertsPage';
import ChargesPage from './pages/ChargesPage';
import ClientPage from './pages/ClientPage';
import CostPage from './pages/CostPage';
import ClientsPage from './pages/ClientsPage';
import DashboardPage from './pages/DashboardPage';
import DocumentAlertsPage from './pages/DocumentAlertsPage';
import DriverPage from './pages/DriverPage';
import DriversPage from './pages/DriversPage';
import ExpensesPage from './pages/ExpensesPage';
import InspectionsPage from './pages/InspectionsPage';
import InvoicePage from './pages/InvoicePage';
import InvoicesPage from './pages/InvoicesPage';
import AuditPage from './pages/AuditPage';
import FcoPlanningPage from './pages/FcoPlanningPage';
import HrPage from './pages/HrPage';
import RatingPage from './pages/RatingPage';
import EquipmentPage from './pages/EquipmentPage';
import LeasesPage from './pages/LeasesPage';
import ProfitabilityPage from './pages/ProfitabilityPage';
import LeavesPage from './pages/LeavesPage';
import LoginPage from './pages/LoginPage';
import MaintenancePage from './pages/MaintenancePage';
import MapPage from './pages/MapPage';
import MessagesPage from './pages/MessagesPage';
import MissionsPage from './pages/MissionsPage';
import QuotePage from './pages/QuotePage';
import QuotesPage from './pages/QuotesPage';
import RemindersPage from './pages/RemindersPage';
import SettingsPage from './pages/SettingsPage';
import VehiclePage from './pages/VehiclePage';
import VehiclesPage from './pages/VehiclesPage';
import WaybillsPage from './pages/WaybillsPage';

const PAGES: Record<string, ReactNode> = {
  '/': <DashboardPage />,
  '/carte': <MapPage />,
  '/affectations': <AssignmentsPage />,
  '/alertes-urgentes': <AlertsPage />,
  '/messagerie': <MessagesPage />,
  '/missions': <MissionsPage />,
  '/etats-des-lieux': <InspectionsPage />,
  '/conducteurs': <DriversPage />,
  '/conducteurs/:id': <DriverPage />,
  '/alertes-documents': <DocumentAlertsPage />,
  '/conges': <LeavesPage />,
  '/camions': <VehiclesPage key="trucks" kind="trucks" />,
  '/camions/:id': <VehiclePage key="trucks" kind="trucks" />,
  '/remorques': <VehiclesPage key="trailers" kind="trailers" />,
  '/remorques/:id': <VehiclePage key="trailers" kind="trailers" />,
  '/maintenance': <MaintenancePage />,
  '/lettres-de-voiture': <WaybillsPage />,
  '/clients': <ClientsPage />,
  '/clients/:id': <ClientPage />,
  '/devis': <QuotesPage />,
  '/devis/:id': <QuotePage />,
  '/factures': <InvoicesPage />,
  '/factures/:id': <InvoicePage />,
  '/relances': <RemindersPage />,
  '/notes-de-frais': <ExpensesPage />,
  '/charges': <ChargesPage />,
  '/comptabilite': <AccountingPage />,
  '/prix-de-revient': <CostPage />,
  '/resultat-de-gestion': <ProfitabilityPage />,
  '/parametres': <SettingsPage />,
  '/journal-audit': <AuditPage />,
  '/lld-loa': <LeasesPage />,
  '/planification-fco': <FcoPlanningPage />,
  '/rdv-avertissements': <HrPage />,
  '/notation': <RatingPage />,
  '/materiels': <EquipmentPage />,
};

/** Les droits d'une page sont ceux de sa rubrique dans le menu. */
function Guard({ path, children }: { path: string; children: ReactNode }) {
  const user = useUser();
  const { pathname } = useLocation();
  const root = `/${path.split('/')[1]}`;
  const entry = MENU.flatMap((group) => group.entries).find((item) => item.path === root);
  return entry && allowed(user, entry.roles) ? <PageBoundary at={pathname}>{children}</PageBoundary> : <Message title="Cette page n'est pas accessible avec votre rôle." />;
}

const Message = ({ title }: { title: string }) => (
  <PageMessage title={title}><Link to="/"><Button type="primary">Tableau de bord</Button></Link></PageMessage>
);

/** Page qui n'a pas pu s'afficher (défaut du logiciel) : un message en clair à la place d'un écran blanc. */
export const Broken = () => (
  <PageMessage status="warning" title="Cette page n’a pas pu s’afficher."><Button type="primary" onClick={() => location.assign('/')}>Revenir au tableau de bord</Button></PageMessage>
);

/** Une page en défaut n'emporte pas le reste : le menu, le bandeau et le son des SOS restent en service. Changer de page repart de zéro. */
class PageBoundary extends Component<{ at: string; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidUpdate(before: { at: string }) {
    if (before.at !== this.props.at && this.state.broken) this.setState({ broken: false });
  }

  render() {
    return this.state.broken ? <Broken /> : this.props.children;
  }
}

export default function App() {
  return (
    <AuthProvider>
      {(user) =>
        user ? (
          <Routes>
            <Route element={<Shell />}>
              {Object.entries(PAGES).map(([path, page]) => (
                <Route key={path} path={path} element={<Guard path={path}>{page}</Guard>} />
              ))}
              <Route path="*" element={<Message title="Page introuvable" />} />
            </Route>
          </Routes>
        ) : (
          <LoginPage />
        )
      }
    </AuthProvider>
  );
}
