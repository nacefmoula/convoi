import { Bell, Euro, IdCard, Inbox, Truck, Wrench } from 'lucide-react';
import { Col, Row } from 'antd';
import dayjs from 'dayjs';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../api';
import { useCan, useUser } from '../auth';
import FigureTile from '../components/FigureTile';
import FirstSteps from '../components/FirstSteps';
import LiveMap from '../components/LiveMap';
import Todo from '../components/Todo';
import TodayMissions from '../components/TodayMissions';
import { PageHeader, Section } from '../components/ui';
import { useUnpaid } from '../components/useUnpaid';
import { euros } from '../format';
import type { Alert, ExpiringDocument, LiveSession, Page, Vehicle, Waybill } from '../types';

export default function DashboardPage() {
  const user = useUser();
  const navigate = useNavigate();
  const exploitation = useCan('EXPLOITATION');
  const canAlerts = useCan('EXPLOITATION', 'RH', 'PARC', 'COMPTA');
  const canDocuments = useCan('EXPLOITATION', 'RH');
  const canInvoices = useCan('COMPTA');
  const canWaybills = useCan('EXPLOITATION', 'COMPTA');

  const live = useApi<LiveSession[]>('/gps/live', { enabled: exploitation, every: 10 });
  const alerts = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, enabled: canAlerts, every: 20 });
  const documents = useApi<ExpiringDocument[]>('/driver-documents/expiring', { enabled: canDocuments, every: 60 });
  const unpaid = useUnpaid(canInvoices);
  const parc = useCan('PARC') && !exploitation;
  const trucks = useApi<Page<Vehicle>>('/trucks', { params: { pageSize: 200 }, enabled: parc });
  const stopped = trucks.data?.items.filter((t) => t.status === 'IN_MAINTENANCE' || t.status === 'IMMOBILIZED').length;
  const waybills = useApi<Page<Waybill>>('/waybills', { params: exploitation ? { status: 'TO_ASSIGN', pageSize: 1 } : { status: 'ASSIGNED', invoiced: false, pageSize: 1 }, enabled: canWaybills, every: 30 });

  const expired = documents.data?.filter((d) => d.status === 'EXPIRED').length;
  const lost = live.data?.filter((s) => s.gpsLost).length;
  /** Précision d'une tuile : jamais une affirmation tant que la donnée n'est pas arrivée. */
  const known = (query: { data?: unknown; isError: boolean }, note: string) => (query.data !== undefined ? note : query.isError ? 'Donnée indisponible' : undefined);

  return (
    <>
      <PageHeader title="Ma journée" subtitle={`Bonjour ${user.firstName}, nous sommes le ${dayjs().format('dddd D MMMM')}.`} />
      <FirstSteps />
      <div className="figures">
        {exploitation && <FigureTile icon={<Truck />} title="Conducteurs en service" value={live.data?.length} to="/carte" tone="blue" note={known(live, lost ? `${lost} hors GPS` : 'GPS actif pour tous')} />}
        {canAlerts && <FigureTile icon={<Bell />} title="Points d'attention" value={alerts.data?.total} to="/#alertes" tone="neutral" note="Ouvrir la liste" />}
        {parc && <FigureTile icon={<Wrench />} title="Camions à l'arrêt" value={stopped} to="/camions" tone="gold" note={known(trucks, `sur ${trucks.data?.total} camions`)} />}
        {canDocuments && <FigureTile icon={<IdCard />} title="Documents à échéance" value={documents.data?.length} to="/alertes-documents" tone="gold" note={known(documents, `dont ${expired} expiré${expired! > 1 ? 's' : ''}`)} />}
        {canInvoices && <FigureTile icon={<Euro />} title="Factures impayées" value={unpaid?.length} to="/factures?impayees=1" tone="gold" note={unpaid && `${euros(unpaid.reduce((sum, i) => sum + Number(i.balanceDue), 0))} à encaisser`} />}
        {canWaybills && <FigureTile icon={<Inbox />} title={`Lettres de voiture à ${exploitation ? 'affecter' : 'facturer'}`} value={waybills.data?.total} to="/lettres-de-voiture" tone="gold" note={exploitation ? 'Reçues des conducteurs' : 'Déjà rattachées à un client'} />}
      </div>
      <Row gutter={16}>
        <Col xs={24} xl={exploitation ? 15 : 24}>
          <Todo />
          {exploitation && <TodayMissions />}
        </Col>
        {exploitation && (
          <Col xs={24} xl={9}>
            <Section title="Carte live" extra={<Link to="/carte">Ouvrir la carte</Link>}>
              <LiveMap sessions={live.data ?? []} height={360} onSelect={(id) => void navigate(`/carte?service=${id}`)} />
            </Section>
          </Col>
        )}
      </Row>
    </>
  );
}
