import { Card, Col, Row, Statistic } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { useCan, useUser } from '../auth';
import AlertList from '../components/AlertList';
import LiveMap from '../components/LiveMap';
import { PageHeader, Section } from '../components/ui';
import { useUnpaid } from '../components/useUnpaid';
import { euros } from '../format';
import { BLUE, GOLD, RED } from '../labels';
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
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        {exploitation && <Figure title="Conducteurs en service" value={live.data?.length} to="/carte" color={BLUE} note={lost ? `${lost} hors GPS` : 'GPS actif pour tous'} />}
        {canAlerts && <Figure title="Alertes ouvertes" value={alerts.data?.total} color={RED} note="Détail dans la cloche" />}
        {canDocuments && <Figure title="Documents à échéance" value={documents.data?.length} to="/alertes-documents" color={GOLD} note={`dont ${expired ?? 0} expiré(s)`} />}
        {canInvoices && <Figure title="Factures impayées" value={unpaid?.length} to="/factures?impayees=1" color={RED} note={unpaid && `${euros(unpaid.reduce((sum, i) => sum + Number(i.balanceDue), 0))} à encaisser`} />}
        {canWaybills && <Figure title="Lettres de voiture à affecter" value={waybills.data?.total} to="/lettres-de-voiture" color={GOLD} note="Boîte « à affecter »" />}
      </Row>
      <Row gutter={16}>
        {exploitation && (
          <Col xs={24} xl={14}>
            <Section title="Carte live" extra={<Link to="/carte">Ouvrir</Link>}>
              <LiveMap sessions={live.data ?? []} height={380} />
            </Section>
          </Col>
        )}
        {canAlerts && (
          <Col xs={24} xl={10}>
            <Section title="Dernières alertes"><AlertList max={6} /></Section>
          </Col>
        )}
      </Row>
    </>
  );
}

function Figure({ title, value, color, note, to }: { title: string; value?: number; color: string; note?: ReactNode; to?: string }) {
  const card = (
    <Card hoverable={!!to} size="small" style={{ borderTop: `3px solid ${color}`, height: '100%' }}>
      <Statistic title={title} value={value ?? '-'} />
      <span style={{ color: '#666' }}>{note}</span>
    </Card>
  );
  return <Col xs={24} sm={12} lg={8} xxl={4} style={{ minWidth: 220 }}>{to ? <Link to={to}>{card}</Link> : card}</Col>;
}
