import { Bell, Euro, IdCard, Inbox, Truck, Wrench } from 'lucide-react';
import { Col, Row } from 'antd';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../api';
import { useCan, useUser } from '../auth';
import FirstSteps from '../components/FirstSteps';
import LiveMap from '../components/LiveMap';
import Todo from '../components/Todo';
import TodayMissions from '../components/TodayMissions';
import { IconBadge, PageHeader, Section } from '../components/ui';
import { useUnpaid } from '../components/useUnpaid';
import { euros } from '../format';
import type { Tone } from '../tokens';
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

  return (
    <>
      <PageHeader title="Ma journée" subtitle={`Bonjour ${user.firstName}, nous sommes le ${dayjs().format('dddd D MMMM')}.`} />
      <FirstSteps />
      <div className="figures">
        {exploitation && <Figure icon={<Truck />} title="Conducteurs en service" value={live.data?.length} to="/carte" tone="blue" note={lost ? `${lost} hors GPS` : 'GPS actif pour tous'} />}
        {canAlerts && <Figure icon={<Bell />} title="Alertes ouvertes" value={alerts.data?.total} to="/#alertes" tone="red" note="Ouvrir la liste" />}
        {parc && <Figure icon={<Wrench />} title="Camions à l'arrêt" value={stopped} to="/camions" tone="gold" note={`sur ${trucks.data?.total ?? '-'} camions`} />}
        {canDocuments && <Figure icon={<IdCard />} title="Documents à échéance" value={documents.data?.length} to="/alertes-documents" tone="gold" note={`dont ${expired ?? 0} expiré${(expired ?? 0) > 1 ? 's' : ''}`} />}
        {canInvoices && <Figure icon={<Euro />} title="Factures impayées" value={unpaid?.length} to="/factures?impayees=1" tone="red" note={unpaid && `${euros(unpaid.reduce((sum, i) => sum + Number(i.balanceDue), 0))} à encaisser`} />}
        {canWaybills && <Figure icon={<Inbox />} title={`Lettres de voiture à ${exploitation ? 'affecter' : 'facturer'}`} value={waybills.data?.total} to="/lettres-de-voiture" tone="gold" note={exploitation ? 'Reçues des conducteurs' : 'Déjà rattachées à un client'} />}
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

function Figure({ icon, title, value, tone, note, to }: { icon: ReactNode; title: string; value?: number; tone: Tone; note?: ReactNode; to: string }) {
  return (
    <Link to={to} className="figure">
      <IconBadge tone={tone}>{icon}</IconBadge>
      <span>
        <span className="figure-title">{title}</span>
        <span className="figure-value">{value ?? '-'}</span>
        <span className="muted">{note}</span>
      </span>
    </Link>
  );
}
