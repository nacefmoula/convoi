import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import { dateTime } from '../format';
import { DUTY_STATUS } from '../labels';
import { BLUE, RED, GOLD } from '../tokens';
import type { LiveSession } from '../types';

/** Clé de DUTY_STATUS. */
export const dutyState = ({ gpsLost, status }: LiveSession) => (gpsLost ? 'LOST' : status);
const PIN_COLOR: Record<string, string> = { ACTIVE: BLUE, PAUSED: GOLD, LOST: RED };

const pin = (session: LiveSession) =>
  L.divIcon({
    className: '',
    iconSize: [70, 26],
    // Le code vient de la base : posé comme texte, jamais comme HTML
    html: Object.assign(document.createElement('div'), {
      className: 'truck-pin',
      textContent: session.truck.code,
      style: `background:${PIN_COLOR[dutyState(session)]}`,
    }),
  });

type Point = [number, number];

/** Leaflet ne voit pas seul que son cadre change de taille : sans cela, une partie de la carte reste grise. */
function Resize() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

/** Cadre la carte à l'arrivée des premières positions, puis quand un autre trajet est choisi. */
function Fit({ points, focus }: { points: Point[]; focus?: string }) {
  const map = useMap();
  const done = useRef<string | null>(null);
  const key = focus ?? 'all';
  const ready = points.length > 0;
  useEffect(() => {
    if (!ready || done.current === key) return;
    done.current = key;
    map.fitBounds(L.latLngBounds(points), { padding: [50, 50], maxZoom: 11 });
    // `points` change à chaque rafraîchissement : ne pas recadrer pendant que l'utilisateur regarde
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, ready, key]);
  return null;
}

export default function LiveMap({ sessions, height, track, focus, onSelect }: {
  sessions: LiveSession[];
  height: number | string;
  /** Trajet à tracer, avec l'identifiant du service choisi. */
  track?: Point[];
  focus?: string;
  onSelect?: (sessionId: string) => void;
}) {
  const located = sessions.filter((s) => s.position);
  const points = track?.length ? track : located.map((s): Point => [s.position!.latitude, s.position!.longitude]);
  return (
    <MapContainer center={[45.99, 4.72]} zoom={7} style={{ height, width: '100%', zIndex: 0 }}>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' />
      <Resize />
      <Fit points={points} focus={track?.length ? focus : undefined} />
      {track && track.length > 0 && (
        <>
          <Polyline positions={track} pathOptions={{ color: BLUE, weight: 4, opacity: 0.7 }} />
          <CircleMarker center={track[0]} radius={6} pathOptions={{ color: BLUE, fillColor: '#fff', fillOpacity: 1 }}>
            <Popup>Départ du service</Popup>
          </CircleMarker>
        </>
      )}
      {located.map((session) => (
        <Marker
          key={session.sessionId}
          position={[session.position!.latitude, session.position!.longitude]}
          icon={pin(session)}
          title={`${session.driver.firstName} ${session.driver.lastName}`}
          eventHandlers={{ click: () => onSelect?.(session.sessionId) }}
        >
          <Popup>
            <strong>{session.driver.firstName} {session.driver.lastName}</strong> - {DUTY_STATUS[dutyState(session)].text}
            <br />{session.truck.code} ({session.truck.plate}){session.trailer && ` + ${session.trailer.code}`}
            <br />{session.position!.speedKmh ?? 0} km/h
            <br />Position du {dateTime(session.position!.recordedAt)}
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
