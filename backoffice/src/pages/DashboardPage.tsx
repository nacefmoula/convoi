import { Bell, Euro, IdCard, Inbox, Truck } from 'lucide-react';
import { Col, Row } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { useCan, useUser } from '../auth';
import AlertList from '../components/AlertList';
import LiveMap from '../components/LiveMap';
import TodayMissions from '../components/TodayMissions';
import { IconBadge, PageHeader, Section } from '../components/ui';
import { useUnpaid } from '../components/useUnpaid';
import { euros } from '../format';
import type { Tone } from '../tokens';
import type { Alert, ExpiringDocument, LiveSession, Page, Waybill } from '../types';

export default function DashboardPage() {
  const user = useUser();
  const exploitation = useCan('EXPLOITATION');
  const canAlerts = useCan('EXPLOITATION', 'RH', 'PARC');
  const canDocuments = useCan('EXPLOITATION', 'RH');
  const canInvoices = useCan('COMPTA');
  const canWaybills = useCan('EXPLOITATION', 'COMPTA');

  const live = useApi<LiveSession[]>('/gps/live', { enabled: exploitation, every: 10 });
  const alerts = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, enabled: canAlerts, every: 20 });
  const documents = useApi<ExpiringDocument[]>('/driver-documents/expiring', { enabled: canDocuments, every: 60 });
  const unpaid = useUnpaid(canInvoices);
  const waybills = useApi<Page<Waybill>>('/waybills', { params: { status: 'TO_ASSIGN', pageSize: 1 }, enabled: canWaybills, every: 30 });

  const expired = documents.data?.filter((d) => d.status === 'EXPIRED').length;
  const lost = live.data?.filter((s) => s.gpsLost).length;

  return (
    <>
      <PageHeader title={`Bonjour ${user.firstName}`} />
      <div className="figures">
        {exploitation && <Figure icon={<Truck />} title="Conducteurs en service" value={live.data?.length} to="/carte" tone="blue" note={lost ? `${lost} hors GPS` : 'GPS actif pour tous'} />}
        {canAlerts && <Figure icon={<Bell />} title="Alertes ouvertes" value={alerts.data?.total} to="/#alertes" tone="red" note="À traiter" />}
        {canDocuments && <Figure icon={<IdCard />} title="Documents à échéance" value={documents.data?.length} to="/alertes-documents" tone="gold" note={`dont ${expired ?? 0} expiré(s)`} />}
        {canInvoices && <Figure icon={<Euro />} title="Factures impayées" value={unpaid?.length} to="/factures?impayees=1" tone="red" note={unpaid && `${euros(unpaid.reduce((sum, i) => sum + Number(i.balanceDue), 0))} à encaisser`} />}
        {canWaybills && <Figure icon={<Inbox />} title="Lettres de voiture à affecter" value={waybills.data?.total} to="/lettres-de-voiture" tone="gold" note="Boîte « à affecter »" />}
      </div>
      <Row gutter={16}>
        {exploitation && (
          <Col xs={24} xl={14}>
            <Section title="Carte live" extra={<Link to="/carte">Ouvrir</Link>}>
              <LiveMap sessions={live.data ?? []} height={320} />
            </Section>
            <TodayMissions />
          </Col>
        )}
        {canAlerts && (
          <Col xs={24} xl={exploitation ? 10 : 24}>
            <Section title="Dernières alertes"><AlertList max={8} /></Section>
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
