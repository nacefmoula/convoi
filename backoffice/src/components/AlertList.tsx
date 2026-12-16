import { Button, Flex } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { alertLook, alertTarget, canManage, isRepair, splitAlert } from '../alerts';
import { api, useAction, useApi } from '../api';
import { useUser } from '../auth';
import { dateTime } from '../format';
import { ALERT_TYPE } from '../labels';
import type { Alert, Page } from '../types';
import CloseAlertModal from './CloseAlertModal';
import { dueText, EmptyState, IconBadge, Loaded, StatusTag } from './ui';

/** Alertes non closes, SOS en tête et en rouge. */
export default function AlertList() {
  const { role } = useUser();
  const query = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, every: 20 });
  const { run, pending } = useAction();
  const [closing, setClosing] = useState<Alert | null>(null);

  return (
    <Loaded query={query}>
      {({ items }) => {
        if (!items.length) return <EmptyState text="Aucune alerte ouverte. Tout est à jour." />;
        const sorted = [...items].sort((a, b) => Number(b.type === 'SOS') - Number(a.type === 'SOS') || b.createdAt.localeCompare(a.createdAt));
        return (
          <Flex vertical gap="small">
            {sorted.map((alert) => {
              const isSos = alert.type === 'SOS';
              const path = alertTarget(alert, role);
              const manageable = canManage(alert, role);
              const { subject, detail } = splitAlert(alert);
              const { icon, tone } = alertLook(alert);
              return (
                <div key={alert.id} className={isSos ? 'alert-row alert-sos' : 'alert-row'}>
                  <IconBadge tone={tone} label={ALERT_TYPE[alert.type] ?? alert.type} small>{icon}</IconBadge>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Flex justify="space-between" gap="small">
                      {path ? <Link to={path} className="alert-title">{subject}</Link> : <span className="alert-title">{subject}</span>}
                      <span>
                        {alert.status === 'IN_PROGRESS' && <StatusTag tone="blue">Prise en charge</StatusTag>}
                        {alert.daysLeft != null && <StatusTag tone={alert.daysLeft < 0 ? 'red' : 'gold'}>{dueText(alert.daysLeft)}</StatusTag>}
                      </span>
                    </Flex>
                    <div className="muted">{detail}</div>
                    {alert.daysLeft == null && <div className="muted">{dateTime(alert.createdAt)}</div>}
                    {isRepair(alert) && path && <Link to={path}><Button size="small" style={{ marginTop: 4 }}>{role === 'EXPLOITATION' ? 'Voir la panne' : 'Traiter'}</Button></Link>}
                    {manageable && (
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
            <CloseAlertModal alert={closing} onClose={() => setClosing(null)} />
          </Flex>
        );
      }}
    </Loaded>
  );
}
