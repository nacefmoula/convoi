import { Button, Flex, Popconfirm, Segmented, Tooltip } from 'antd';
import { Check, CheckCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { alertLook, alertTarget, canManage, isRepair, splitAlert } from '../alerts';
import { api, useAction } from '../api';
import { useUser } from '../auth';
import { dateTime } from '../format';
import { ALERT_TYPE } from '../labels';
import type { Alert } from '../types';
import CloseAlertModal from './CloseAlertModal';
import { canDelete, useAlertCenter } from './useAlertCenter';
import { dueText, EmptyState, IconBadge, Loaded, StatusTag } from './ui';

/**
 * Centre de notifications : alertes non closes, SOS en tête et en rouge.
 * Lue = titre normal ; non lue = point + titre en gras. « Supprimer » ne retire l'alerte que de MA liste.
 * Un clic sur la ligne ouvre l'élément ; les actions apparaissent au survol, ou au clavier.
 */
export default function AlertList() {
  const { role } = useUser();
  const center = useAlertCenter();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const [closing, setClosing] = useState<Alert | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  return (
    <Loaded query={center.list}>
      {({ items: all }) => {
        const readCount = all.filter((a) => a.readAt).length;
        const items = filter === 'unread' ? all.filter((a) => !a.readAt) : all;
        const sorted = [...items].sort((a, b) => Number(b.type === 'SOS') - Number(a.type === 'SOS') || b.createdAt.localeCompare(a.createdAt));
        return (
          <Flex vertical gap="small">
            <Flex justify="space-between" align="center" gap="small" wrap>
              <Segmented
                value={filter}
                onChange={setFilter}
                options={[{ value: 'all', label: 'Toutes' }, { value: 'unread', label: `Non lues${center.unreadCount ? ` (${center.unreadCount})` : ''}` }]}
              />
              <Flex gap="small">
                <Button size="small" icon={<CheckCheck size={16} />} disabled={!center.unreadCount} onClick={center.markAllRead}>Tout marquer comme lu</Button>
                <Popconfirm
                  title="Supprimer les alertes lues ?"
                  description="Elles disparaissent de votre liste seulement. Un SOS non traité reste."
                  okText="Supprimer"
                  cancelText="Annuler"
                  disabled={!readCount}
                  onConfirm={center.removeRead}
                >
                  <Button size="small" icon={<Trash2 size={16} />} disabled={!readCount}>Supprimer les lues</Button>
                </Popconfirm>
              </Flex>
            </Flex>
            {!sorted.length && <EmptyState text={filter === 'unread' ? 'Aucune alerte non lue.' : 'Aucune alerte ouverte. Tout est à jour.'} />}
            {sorted.map((alert) => {
              const isSos = alert.type === 'SOS';
              const path = alertTarget(alert, role);
              const manageable = canManage(alert, role);
              const { subject, detail } = splitAlert(alert);
              const { icon, tone } = alertLook(alert);
              const unread = !alert.readAt;
              const title = unread ? 'alert-title' : 'alert-title is-read';
              const open = () => {
                if (!path) return;
                if (unread) center.markRead(alert.id); // ouvrir l'alerte la marque lue
                void navigate(path);
              };
              return (
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- voir onClick
                <div
                  key={alert.id}
                  className={['alert-row', isSos && 'alert-sos', path && 'clickable'].filter(Boolean).join(' ')}
                  // Au clavier, c'est le lien du titre qui ouvre : la ligne n'ajoute pas d'arrêt de tabulation
                  onClick={(event) => !(event.target as HTMLElement).closest('a, button') && open()}
                >
                  <IconBadge tone={tone} label={ALERT_TYPE[alert.type] ?? alert.type} small>{icon}</IconBadge>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Flex justify="space-between" gap="small">
                      <Flex gap={6} align="baseline" style={{ minWidth: 0 }}>
                        {unread && <><span className="alert-dot" aria-hidden /><span className="sr-only">Non lue : </span></>}
                        {path ? <Link to={path} className={title} onClick={() => unread && center.markRead(alert.id)}>{subject}</Link> : <span className={title}>{subject}</span>}
                      </Flex>
                      <span>
                        {alert.status === 'IN_PROGRESS' && <StatusTag tone="blue">Prise en charge</StatusTag>}
                        {alert.daysLeft != null && <StatusTag tone={alert.daysLeft < 0 ? 'red' : 'gold'}>{dueText(alert.daysLeft)}</StatusTag>}
                      </span>
                    </Flex>
                    <div className="muted">{detail}</div>
                    {alert.daysLeft == null && <div className="muted">{dateTime(alert.createdAt)}</div>}
                  </div>
                  <div className="alert-actions">
                    {isRepair(alert) && path && <Button size="small" onClick={open}>{role === 'EXPLOITATION' ? 'Voir la panne' : 'Traiter'}</Button>}
                    {manageable && alert.status === 'OPEN' && (
                      <Button size="small" disabled={pending} onClick={() => void run(() => api.post(`/alerts/${alert.id}/take`), 'Alerte prise en charge')}>
                        Prendre en charge
                      </Button>
                    )}
                    {manageable && <Button size="small" disabled={pending} onClick={() => setClosing(alert)}>Clôturer</Button>}
                    {unread && (
                      <Tooltip title="Marquer comme lue">
                        <Button type="text" size="small" aria-label="Marquer comme lue" icon={<Check size={16} />} onClick={() => center.markRead(alert.id)} />
                      </Tooltip>
                    )}
                    <Tooltip title={canDelete(alert) ? 'Supprimer de ma liste' : 'Un SOS non traité ne peut pas être supprimé'}>
                      <span>
                        <Button type="text" size="small" aria-label="Supprimer de ma liste" disabled={!canDelete(alert)} icon={<Trash2 size={16} />} onClick={() => center.remove(alert.id)} />
                      </span>
                    </Tooltip>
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
