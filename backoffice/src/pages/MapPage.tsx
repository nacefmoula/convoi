import { Card, Empty, Flex, Segmented, Typography } from 'antd';
import { useState } from 'react';
import { useApi } from '../api';
import LiveMap, { dutyState } from '../components/LiveMap';
import { Loaded, PageHeader, StatusTag } from '../components/ui';
import { dateTime, fullName } from '../format';
import { DUTY_STATUS } from '../labels';
import { BLUE } from '../tokens';
import type { Driver, LiveSession, Page } from '../types';

type Filter = 'ALL' | 'DUTY' | 'LOST';

/** Carte temps réel (W3), rafraîchie toutes les 10 secondes. */
export default function MapPage() {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [selected, setSelected] = useState<string>();
  const live = useApi<LiveSession[]>('/gps/live', { every: 10 });
  const drivers = useApi<Page<Driver>>('/drivers', { params: { status: 'ACTIVE', pageSize: 200 } });
  const track = useApi<{ positions: { latitude: number; longitude: number }[] }>(`/duty-sessions/${selected}/track`, {
    enabled: !!selected,
    every: 10,
  });

  const sessions = live.data ?? [];
  const lost = sessions.filter((s) => s.gpsLost);
  const shown = filter === 'LOST' ? lost : sessions;
  const onDuty = new Set(sessions.map((s) => s.driver.id));
  const off = (drivers.data?.items ?? []).filter((d) => !onDuty.has(d.id));
  const toggle = (id: string) => setSelected((current) => (current === id ? undefined : id));
  const selectedShown = shown.some((s) => s.sessionId === selected);

  return (
    <Flex vertical style={{ height: '100%' }}>
      <PageHeader title="Carte temps réel">
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'ALL', label: `Tous (${sessions.length + off.length})` },
            { value: 'DUTY', label: `En service (${sessions.length})` },
            { value: 'LOST', label: `Hors GPS (${lost.length})` },
          ]}
        />
      </PageHeader>
      <Loaded query={live}>
        {() => (
          <Flex gap="middle" style={{ flex: 1, minHeight: 420 }}>
            <Card size="small" title="Conducteurs" style={{ width: 280, flexShrink: 0, overflow: 'auto' }}>
              {shown.map((session) => (
                <button
                  key={session.sessionId}
                  type="button"
                  className="clickable"
                  onClick={() => toggle(session.sessionId)}
                  style={{
                    display: 'block', width: '100%', textAlign: 'left', font: 'inherit', padding: 10, marginBottom: 8, borderRadius: 6,
                    border: `1px solid ${selected === session.sessionId ? BLUE : '#ddd'}`,
                    background: selected === session.sessionId ? '#eef2fb' : '#fff',
                  }}
                >
                  <Flex justify="space-between"><strong>{fullName(session.driver)}</strong><StatusTag labels={DUTY_STATUS} value={dutyState(session)} /></Flex>
                  {session.truck.code}{session.trailer && ` + ${session.trailer.code}`} · {session.position?.speedKmh ?? 0} km/h
                  <br /><Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {session.position ? `Position du ${dateTime(session.position.recordedAt)}` : 'Aucune position reçue'}
                  </Typography.Text>
                </button>
              ))}
              {filter === 'ALL' && off.map((driver) => (
                <Flex key={driver.id} justify="space-between" style={{ padding: '6px 10px' }}>
                  <Typography.Text type="secondary">{fullName(driver)}</Typography.Text><StatusTag labels={DUTY_STATUS} value="OFF" />
                </Flex>
              ))}
              {!shown.length && filter !== 'ALL' && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Aucun conducteur" />}
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>Cliquez sur un conducteur pour voir le trajet de son service.</Typography.Text>
            </Card>
            <div style={{ flex: 1 }}>
              <LiveMap
                sessions={shown}
                height="100%"
                focus={selected}
                track={selectedShown ? track.data?.positions.map((p) => [p.latitude, p.longitude]) : undefined}
                onSelect={setSelected}
              />
            </div>
          </Flex>
        )}
      </Loaded>
    </Flex>
  );
}
