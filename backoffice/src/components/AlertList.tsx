import { Button, Empty, Flex, Form, Input, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, useAction, useApi } from '../api';
import { useUser } from '../auth';
import { dateTime } from '../format';
import { ALERT_TYPE, BLUE, RED } from '../labels';
import type { Alert, Page, Role } from '../types';
import { FormModal, Loaded } from './ui';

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

/** Alertes non closes, SOS en tête et en rouge. */
export default function AlertList({ max, onNavigate }: { max?: number; onNavigate?: () => void }) {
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
              return (
                <div key={alert.id} style={{ padding: '8px 12px', borderLeft: `4px solid ${isSos ? RED : BLUE}`, background: isSos ? '#fdecec' : '#fafafa' }}>
                  <Flex justify="space-between" gap="small" wrap>
                    <span>
                      <Tag color={isSos ? RED : undefined}>{ALERT_TYPE[alert.type] ?? alert.type}</Tag>
                      {alert.status === 'IN_PROGRESS' && <Tag color={BLUE}>Prise en charge</Tag>}
                    </span>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>{dateTime(alert.createdAt)}</Typography.Text>
                  </Flex>
                  <div style={{ margin: '4px 0' }}>
                    {path ? <Link to={path} onClick={onNavigate}>{alert.title}</Link> : alert.title}
                  </div>
                  {alert.description && <Typography.Text type="secondary">{alert.description}</Typography.Text>}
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
              );
            })}
            {max && items.length > max ? <Typography.Text type="secondary">{items.length - max} autres dans la cloche</Typography.Text> : null}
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
