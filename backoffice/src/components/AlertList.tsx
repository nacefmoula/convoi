import { AlertFilled, DisconnectOutlined, IdcardOutlined, ToolOutlined, TruckOutlined } from '@ant-design/icons';
import { Button, Empty, Flex, Form, Input, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useUser } from '../auth';
import { dateTime } from '../format';
import { ALERT_TYPE, BLACK, BLUE, GOLD, RED } from '../labels';
import type { Alert, Page, Role } from '../types';
import { dueText, FormModal, IconBadge, Loaded, StatusTag } from './ui';

/** Mêmes règles que l'API : l'exploitation voit les alertes de documents, mais ne les clôture pas. */
const MANAGEABLE: Partial<Record<Role, string[]>> = {
  EXPLOITATION: ['SOS', 'GPS_LOST'],
  RH: ['DRIVER_DOCUMENT'],
  PARC: ['VEHICLE_DOCUMENT', 'BREAKDOWN', 'MAINTENANCE_REQUEST'],
};

/** Page à ouvrir pour traiter l'alerte. */
function target({ type, driverId, vehicleDocument }: Alert, role: Role): string | null {
  if (type === 'GPS_LOST') return '/carte';
  if (vehicleDocument?.truck) return `/camions/${vehicleDocument.truck.id}`;
  if (vehicleDocument?.trailer) return `/remorques/${vehicleDocument.trailer.id}`;
  return driverId && role !== 'PARC' ? `/conducteurs/${driverId}` : null;
}

/** Icône et couleur de chaque type d'alerte : elles remplacent l'étiquette de type. */
const LOOK: Record<string, { icon: ReactNode; color: string }> = {
  SOS: { icon: <AlertFilled />, color: RED },
  DRIVER_DOCUMENT: { icon: <IdcardOutlined />, color: GOLD },
  VEHICLE_DOCUMENT: { icon: <TruckOutlined />, color: BLUE },
  GPS_LOST: { icon: <DisconnectOutlined />, color: BLACK },
  BREAKDOWN: { icon: <ToolOutlined />, color: BLUE },
  MAINTENANCE_REQUEST: { icon: <ToolOutlined />, color: BLUE },
};

/** L'API écrit « Permis C+E — Marc Martin : échéance le … » : l'objet en titre, le reste en détail. */
function split({ title, description }: Alert) {
  const [subject, ...rest] = title.split(' — ');
  return { subject, detail: [rest.join(' — ').replace(' : ', ', '), description].filter(Boolean).join('. ') };
}

/** Alertes non closes, SOS en tête et en rouge. */
export default function AlertList({ max }: { max?: number }) {
  const { role } = useUser();
  const query = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, every: 20 });
  const { run, pending } = useAction();
  const [closing, setClosing] = useState<Alert | null>(null);

  return (
    <Loaded query={query}>
      {({ items }) => {
        if (!items.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Aucune alerte ouverte" />;
        const sorted = [...items].sort((a, b) => Number(b.type === 'SOS') - Number(a.type === 'SOS'));
        return (
          <Flex vertical gap="small">
            {sorted.slice(0, max).map((alert) => {
              const isSos = alert.type === 'SOS';
              const path = target(alert, role);
              const manageable = role === 'SUPER_ADMIN' || MANAGEABLE[role]?.includes(alert.type);
              const { subject, detail } = split(alert);
              const { icon, color } = LOOK[alert.type] ?? LOOK.SOS;
              return (
                <div key={alert.id} className={isSos ? 'alert-row alert-sos' : 'alert-row'}>
                  <IconBadge color={color} label={ALERT_TYPE[alert.type] ?? alert.type} small>{icon}</IconBadge>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Flex justify="space-between" gap="small">
                      {path ? <Link to={path} className="alert-title">{subject}</Link> : <span className="alert-title">{subject}</span>}
                      <span>
                        {alert.status === 'IN_PROGRESS' && <StatusTag color={BLUE}>Prise en charge</StatusTag>}
                        {alert.daysLeft != null && <StatusTag color={alert.daysLeft < 0 ? RED : GOLD}>{dueText(alert.daysLeft)}</StatusTag>}
                      </span>
                    </Flex>
                    <div className="muted">{detail}</div>
                    {alert.daysLeft == null && <div className="muted">{dateTime(alert.createdAt)}</div>}
                    {manageable && !max && (
                      <Flex gap="small" style={{ marginTop: 4 }}>
                        {alert.status === 'OPEN' && (
                          <Button size="small" disabled={pending} onClick={() => void run(() => api.post(`/alerts/${alert.id}/take`), 'Alerte prise en charge')}>
                            Prendre en charge
                          </Button>
                        )}
                        <Button size="small" disabled={pending} onClick={() => setClosing(alert)}>Clôturer</Button>
                      </Flex>
                    )}
                  </div>
                </div>
              );
            })}
            {max && items.length > max ? <Typography.Text type="secondary"><Link to="#alertes">Voir les {items.length} alertes</Link></Typography.Text> : null}
            <FormModal<{ note?: string }>
              title="Clôturer l'alerte"
              open={!!closing}
              onClose={() => setClosing(null)}
              pending={pending}
              okText="Clôturer"
              onSubmit={({ note }) => run(() => api.post(`/alerts/${closing!.id}/close`, { note: note || undefined }), 'Alerte clôturée')}
            >
              <p>{closing?.title}</p>
              <Form.Item name="note" label="Note (facultatif)"><Input.TextArea rows={3} maxLength={500} /></Form.Item>
            </FormModal>
          </Flex>
        );
      }}
    </Loaded>
  );
}
