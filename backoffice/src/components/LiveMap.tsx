import L from 'leaflet';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import { driverName } from '../format';
import { DUTY_STATUS } from '../labels';
import { BLUE, CARD } from '../tokens';
import type { Alert, LiveSession } from '../types';

/** Clé de DUTY_STATUS. */
export const dutyState = ({ gpsLost, status }: LiveSession) => (gpsLost ? 'LOST' : status);

type Point = [number, number];
/** Au-delà de cette vitesse, le repère montre sa direction. */
const MOVING_KMH = 5;

/** Les textes viennent de la base : posés comme texte, jamais comme HTML. */
function badge(className: string, text: string, heading?: number) {
  const element = Object.assign(document.createElement('div'), { className });
  element.append(text);
  if (heading !== undefined) {
    const arrow = Object.assign(document.createElement('span'), { className: 'pin-arrow' });
    arrow.style.transform = `rotate(${heading}deg)`;
    element.append(arrow);
  }
  return element;
}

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

/**
 * Page quittée pendant un zoom : Leaflet termine l'animation 250 ms plus tard, sur une carte déjà retirée, et échoue (« _leaflet_pos »).
 * Il n'a pas de fonction pour l'annuler : on lui retire son repère d'animation en cours, avant que la carte ne parte.
 */
function StopZoom() {
  const map = useMap();
  useLayoutEffect(() => () => void Object.assign(map, { _animatingZoom: false }), [map]);
  return null;
}

/** Les repères glissent d'une position à l'autre, sauf pendant un zoom où ils suivent la carte. */
function Glide() {
  const map = useMap();
  useEffect(() => {
    const { classList } = map.getContainer();
    let timer = 0;
    const stop = () => {
      clearTimeout(timer);
      classList.remove('glide');
    };
    const start = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => classList.add('glide'), 300);
    };
    map.on('zoomstart', stop).on('zoomend', start);
    start();
    return () => {
      stop();
      map.off('zoomstart', stop).off('zoomend', start);
    };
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
    map.fitBounds(L.latLngBounds(points), { padding: [60, 60], maxZoom: 11 });
    // `points` change à chaque rafraîchissement : ne pas recadrer pendant que l'utilisateur regarde
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, ready, key]);
  return null;
}

/** Pastille du camion : code, couleur du statut, flèche de direction s'il roule. */
function TruckMarker({ session, highlighted, onSelect }: { session: LiveSession; highlighted: boolean; onSelect?: (id: string) => void }) {
  const state = dutyState(session);
  const { latitude, longitude, speedKmh, heading } = session.position!;
  const moving = state === 'ACTIVE' && (speedKmh ?? 0) > MOVING_KMH && heading != null;
  const angle = moving ? Math.round(heading / 10) * 10 : undefined;
  const { code } = session.truck;
  // Gardée d'un rafraîchissement à l'autre : une nouvelle icône ferait sauter le repère au lieu de glisser
  const icon = useMemo(
    () => L.divIcon({ className: '', iconSize: [78, 28], html: badge(`pin pin-${state.toLowerCase()}${highlighted ? ' pin-on' : ''}`, code, angle) }),
    [state, highlighted, code, angle],
  );
  return (
    <Marker
      position={[latitude, longitude]}
      icon={icon}
      zIndexOffset={highlighted ? 1000 : 0}
      title={`${session.driver.firstName} ${session.driver.lastName}, ${DUTY_STATUS[state].text}`}
      eventHandlers={{ click: () => onSelect?.(session.sessionId) }}
    />
  );
}

export default function LiveMap({ sessions, height, track, focus, highlighted, sos = [], center, onSelect, onSos }: {
  sessions: LiveSession[];
  height: number | string;
  /** Trajet à tracer, avec l'identifiant du service choisi. */
  track?: Point[];
  focus?: string;
  highlighted?: string;
  /** Alertes SOS ouvertes. */
  sos?: Alert[];
  /** Point à montrer en priorité, par exemple un SOS. */
  center?: Point;
  onSelect?: (sessionId: string) => void;
  onSos?: (alertId: string) => void;
}) {
  const located = sessions.filter((s) => s.position);
  const points = center ? [center] : track?.length ? track : located.map((s): Point => [s.position!.latitude, s.position!.longitude]);
  return (
    <MapContainer center={[45.99, 4.72]} zoom={7} className="live-map" style={{ height, width: '100%', zIndex: 0 }}>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' />
      <Resize />
      <StopZoom />
      <Glide />
      <Fit points={points} focus={center || track?.length ? focus : undefined} />
      {track && track.length > 0 && (
        <>
          <Polyline positions={track} pathOptions={{ color: BLUE, weight: 4, opacity: 0.7 }} />
          <CircleMarker center={track[0]} radius={6} pathOptions={{ color: BLUE, fillColor: CARD, fillOpacity: 1 }}>
            <Popup>Départ du service</Popup>
          </CircleMarker>
        </>
      )}
      {located.map((session) => (
        <TruckMarker key={session.sessionId} session={session} highlighted={highlighted === session.sessionId} onSelect={onSelect} />
      ))}
      {sos.filter((a) => a.latitude != null && a.longitude != null).map((a) => (
        <Marker key={a.id} position={[a.latitude!, a.longitude!]} icon={SOS_ICON} zIndexOffset={2000} title={`SOS ${driverName(a.driver)}`}
          eventHandlers={{ click: () => onSos?.(a.id) }} />
      ))}
    </MapContainer>
  );
}

const SOS_ICON = L.divIcon({ className: '', iconSize: [52, 28], html: badge('pin pin-sos', 'SOS') });
