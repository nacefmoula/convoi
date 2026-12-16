import dayjs from 'dayjs';
import { Navigation } from 'lucide-react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { driverName, time } from '../format';
import { MISSION_STATUS } from '../labels';
import { TONES } from '../tokens';
import type { Mission, Page } from '../types';
import { EmptyState, Loaded, Section, StatusTag } from './ui';

/** Missions dont le trajet passe par aujourd'hui, de la plus matinale à la plus tardive. */
export default function TodayMissions() {
  // L'API ne filtre pas par date : elle renvoie les 200 enlèvements les plus récents, le tri du jour se fait ici
  const query = useApi<Page<Mission>>('/missions', { params: { pageSize: 200 }, every: 30 });
  const today = ({ pickupAt, deliveryAt, status }: Mission) =>
    status !== 'CANCELLED' && !dayjs(pickupAt).isAfter(dayjs(), 'day') && !dayjs(deliveryAt).isBefore(dayjs(), 'day');
  return (
    <Section title="Missions du jour" extra={<Link to="/missions">Toutes les missions</Link>}>
      <Loaded query={query}>
        {({ items }) => {
          const missions = items.filter(today).sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
          if (!missions.length) return <EmptyState icon={Navigation} text="Aucune mission aujourd'hui." />;
          return missions.map((m) => (
            <div key={m.id} className="today-mission">
              <span className="today-dot" style={{ background: TONES[MISSION_STATUS[m.status].tone].color }} />
              <strong>{dayjs(m.pickupAt).isSame(dayjs(), 'day') ? time(m.pickupAt) : dayjs(m.pickupAt).format('DD/MM')}</strong>
              <span>
                <strong>{m.pickupCity} → {m.deliveryCity}</strong>
                <span className="muted">{m.client.name}</span>
              </span>
              <span>{m.driver ? driverName(m.driver) : <span className="muted">Sans conducteur</span>}</span>
              <StatusTag labels={MISSION_STATUS} value={m.status} />
            </div>
          ));
        }}
      </Loaded>
    </Section>
  );
}
