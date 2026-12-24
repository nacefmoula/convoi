import { Avatar, Button, Descriptions, Input, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { MapPinOff, MessageSquare, Phone, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '../api';
import { GuideButton } from '../components/PageGuide';
import SosDetail from '../components/SosDetail';
import LiveMap, { dutyState } from '../components/LiveMap';
import { Chips, EmptyState, Loaded, ScrollBox, StatusTag, usePageTitle } from '../components/ui';
import { dateTime, fromNow, fullName, period } from '../format';
import { DUTY_STATUS } from '../labels';
import { TONES } from '../tokens';
import type { Alert, Driver, LiveSession, Mission, Page } from '../types';

type View = 'ALL' | 'ACTIVE' | 'PAUSED' | 'LOST' | 'ALERTS';
interface Row {
  driver: { id: string; firstName: string; lastName: string };
  session?: LiveSession;
}

/** Carte live (W3) : la liste des conducteurs à côté de la carte. Vue, service et SOS choisis sont dans l'adresse. */
export default function MapPage() {
  usePageTitle('Carte live');
  const [search, setSearch] = useSearchParams();
  const view = (search.get('vue') ?? 'ALL') as View;
  const selected = search.get('service') ?? undefined;
  const sosId = search.get('sos');
  const [q, setQ] = useState('');
  const [hovered, setHovered] = useState<string>();

  const live = useApi<LiveSession[]>('/gps/live', { every: 10 });
  const drivers = useApi<Page<Driver>>('/drivers', { params: { status: 'ACTIVE', pageSize: 200 } });
  const missions = useApi<Page<Mission>>('/missions', { params: { status: 'IN_PROGRESS', pageSize: 200 }, every: 30 });
  const planned = useApi<Page<Mission>>('/missions', { params: { status: 'PLANNED', from: dayjs().startOf('day').toISOString(), order: 'asc', pageSize: 200 }, every: 30 });
  const alerts = useApi<Page<Alert>>('/alerts', { params: { pageSize: 200 }, every: 10 });
  const track = useApi<{ positions: { latitude: number; longitude: number }[] }>(`/duty-sessions/${selected}/track`, { enabled: !!selected, every: 10 });

  const sessions = live.data ?? [];
  const onDuty = new Set(sessions.map((s) => s.driver.id));
  const rows: Row[] = [
    ...sessions.map((session) => ({ driver: session.driver, session })).sort((a, b) => fullName(a.driver).localeCompare(fullName(b.driver))),
    ...(drivers.data?.items ?? []).filter((d) => !onDuty.has(d.id)).map((driver) => ({ driver })),
  ];
  const alerted = new Set(alerts.data?.items.map((a) => a.driverId));
  const inView = (row: Row, wanted: View) =>
    wanted === 'ALL' || (wanted === 'ALERTS' ? alerted.has(row.driver.id) : !!row.session && dutyState(row.session) === wanted);
  const count = (wanted: View) => rows.filter((row) => inView(row, wanted)).length;
  const shown = rows.filter((row) => inView(row, view)
    && [fullName(row.driver), row.session?.truck.code, row.session?.truck.plate].join(' ').toLowerCase().includes(q.trim().toLowerCase()));

  const missionOf = (driverId: string) => missions.data?.items.find((m) => m.driverId === driverId);
  /** Sa prochaine mission prévue : la plus proche dans le temps. */
  const nextOf = (driverId: string) => planned.data?.items.find((m) => m.driverId === driverId);
  const current = sessions.find((s) => s.sessionId === selected);
  const sos = alerts.data?.items.filter((a) => a.type === 'SOS') ?? [];
  const openedSos = sos.find((a) => a.id === sosId);
  const wantedSos = openedSos?.latitude != null ? openedSos : undefined;
  const phoneOf = (driverId?: string | null) => drivers.data?.items.find((d) => d.id === driverId)?.phone;
  const select = (service?: string) => setSearch({ ...(view === 'ALL' ? {} : { vue: view }), ...(service ? { service } : {}) }, { replace: true });

  return (
    <div className="map-page">
      <aside className="map-list">
        <div className="map-tools">
          <h1>Carte live <GuideButton popover /></h1>
          <Updated at={live.dataUpdatedAt} />
          <Input prefix={<Search />} placeholder="Conducteur, camion, plaque" aria-label="Filtrer la liste" allowClear value={q} onChange={(e) => setQ(e.target.value)} />
          <Chips<View>
            value={view}
            onChange={(vue) => setSearch(vue === 'ALL' ? {} : { vue }, { replace: true })}
            options={[
              { value: 'ALL', label: `Tous ${rows.length}` },
              { value: 'ACTIVE', label: `En service ${count('ACTIVE')}` },
              { value: 'PAUSED', label: `Pause ${count('PAUSED')}` },
              { value: 'LOST', label: `Hors GPS ${count('LOST')}` },
              { value: 'ALERTS', label: `Alertes ${count('ALERTS')}` },
            ]}
          />
        </div>
        <ScrollBox className="map-rows" label="Conducteurs, à faire défiler avec les flèches">
          <div>
            {live.isPending && <Skeleton active avatar style={{ padding: 16 }} />}
            {live.isError && <Loaded query={live}>{() => null}</Loaded>}
            {live.data && !shown.length && <EmptyState icon={MapPinOff} text="Aucun conducteur dans cette vue." />}
            {live.data && shown.map(({ driver, session }) => {
              const mission = session && missionOf(driver.id);
              return (
                <button
                  key={driver.id}
                  type="button"
                  className={session && session.sessionId === selected ? 'map-row map-row-on' : 'map-row'}
                  disabled={!session}
                  aria-pressed={!!session && session.sessionId === selected}
                  onMouseEnter={() => setHovered(session?.sessionId)}
                  onMouseLeave={() => setHovered(undefined)}
                  onClick={() => select(session!.sessionId === selected ? undefined : session!.sessionId)}
                >
                  <Avatar style={{ flex: 'none', fontWeight: 600, ...TONES[session ? 'blue' : 'neutral'] }}>{driver.firstName[0]}{driver.lastName[0]}</Avatar>
                  <span className="map-row-text">
                    <strong>{fullName(driver)}</strong>
                    {session && <span>{session.truck.code}{session.trailer && ` + ${session.trailer.code}`}{mission && `, ${mission.pickupCity} → ${mission.deliveryCity}`}</span>}
                  </span>
                  <span className="map-row-state">
                    <StatusTag labels={DUTY_STATUS} value={session ? dutyState(session) : 'OFF'} />
                    {session && <span className="muted">{session.position ? fromNow(session.position.recordedAt) : 'Aucune position'}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </ScrollBox>
      </aside>
      <div className="map-area">
        <LiveMap
          sessions={view === 'ALL' ? sessions : shown.flatMap(({ session }) => session ?? [])}
          height="100%"
          focus={wantedSos?.id ?? selected}
          center={wantedSos && [wantedSos.latitude!, wantedSos.longitude!]}
          highlighted={hovered ?? selected}
          sos={sos}
          track={current && track.data?.positions.map((p) => [p.latitude, p.longitude])}
          onSelect={select}
          onSos={(id) => setSearch({ sos: id }, { replace: true })}
        />
        {openedSos && <SosDetail sos={openedSos} phone={phoneOf(openedSos.driverId)} onClose={() => select()} />}
        {current && (
          <Detail session={current} mission={missionOf(current.driver.id)} next={nextOf(current.driver.id)} phone={phoneOf(current.driver.id)} onClose={() => select()} />
        )}
      </div>
    </div>
  );
}

/** Service choisi : mission, vitesse, début du service et appel du conducteur. */
function Detail({ session, mission, next, phone, onClose }: { session: LiveSession; mission?: Mission; next?: Mission; phone?: string | null; onClose: () => void }) {
  const { driver, truck, trailer, position, startedAt } = session;
  return (
    <section className="map-detail" aria-label={`Service de ${fullName(driver)}`}>
      <Button type="text" size="small" icon={<X />} aria-label="Fermer" onClick={onClose} style={{ position: 'absolute', top: 12, right: 12 }} />
      <h2><Link to={`/conducteurs/${driver.id}`}>{fullName(driver)}</Link></h2>
      <StatusTag labels={DUTY_STATUS} value={dutyState(session)} />
      <Descriptions size="small" column={1} style={{ margin: '12px 0' }}
        items={[
          { label: 'Camion', children: `${truck.code} (${truck.plate})` },
          { label: 'Remorque', children: trailer ? `${trailer.code} (${trailer.plate})` : '-' },
          { label: 'Mission', children: mission ? <>{mission.pickupCity} → {mission.deliveryCity}<br />{mission.client.name}<br />{period(mission.pickupAt, mission.deliveryAt)}</> : next ? `Prochaine : ${next.reference}` : 'Aucune en cours' },
          { label: 'Vitesse', children: position ? `${Math.round(position.speedKmh ?? 0)} km/h` : '-' },
          { label: 'Service', children: `Démarré le ${dateTime(startedAt)}` },
        ]}
      />
      {phone
        ? <Button type="primary" block icon={<Phone />} href={`tel:${phone.replace(/\s/g, '')}`}>Appeler le {phone}</Button>
        : <span className="muted">Aucun numéro de téléphone sur sa fiche.</span>}
      <Link to={`/messagerie?conducteur=${driver.id}`}><Button block icon={<MessageSquare />} style={{ marginTop: 8 }}>Envoyer un message</Button></Link>
    </section>
  );
}

/** « Mis à jour il y a 4 s », recalculé chaque seconde. */
function Updated({ at }: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="muted">{at ? `Mis à jour ${fromNow(new Date(at).toISOString())}` : 'Chargement…'}</span>;
}
