// Graphiques du tableau de bord « Prix de revient » : dessinés à la main en SVG (aucune bibliothèque de plus).
// Règles : traits fins, 2 px d'espace entre deux blocs, valeurs écrites à côté (jamais la couleur seule),
// textes de 13 px au moins pour rester lisibles en partage d'écran, infobulle au survol ET au clavier.
import { Tooltip } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { INK, INK_2, LINE } from '../tokens';

/** Largeur d'un élément, suivie quand la fenêtre change (les graphiques se redessinent à la bonne taille). */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Blanc ou presque noir, selon le fond : le texte écrit dans un bloc de couleur reste lisible (>= 4,5:1). */
export const inkOn = (background: string) => {
  const l = luminance(background);
  return (1.05) / (l + 0.05) >= (l + 0.05) / (luminance('#111111') + 0.05) ? '#FFFFFF' : '#111111';
};

// ---------- Barre segmentée : un tout découpé en parts ----------
export interface BarPart {
  key: string;
  label: string;
  color: string;
  value: number;
  /** Valeur écrite (« 150,00 € »), pour l'infobulle et le nom accessible. */
  display: string;
}

/**
 * Parts proportionnelles aux valeurs, séparées de 2 px. Une part nulle ne se dessine pas.
 * `labels` : écrit la part en % dans le bloc, seulement si elle y tient (jamais de texte coupé).
 */
export function SegmentedBar({ parts, height = 28, labels = false, name }: { parts: BarPart[]; height?: number; labels?: boolean; name: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  const shown = parts.filter((p) => p.value > 0);
  const usable = Math.max(0, width - (shown.length - 1) * 2);
  return (
    <div ref={ref} className="seg-bar" style={{ height }} role="img" aria-label={`${name} : ${shown.map((p) => `${p.label} ${p.display}`).join(', ')}`}>
      {total > 0 && shown.map((p) => {
        const share = (p.value / total) * 100;
        const px = (usable * p.value) / total;
        return (
          <Tooltip key={p.key} title={<><strong>{p.display}</strong> · {p.label} · {Math.round(share)} %</>}>
            <div className="seg-part" tabIndex={0} aria-label={`${p.label} : ${p.display}, ${Math.round(share)} %`} style={{ flexGrow: p.value, background: p.color, color: inkOn(p.color) }}>
              {labels && px >= 56 && `${Math.round(share)} %`}
            </div>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Pastille de couleur + nom : sert de légende. */
export const Swatch = ({ color, dashed }: { color: string; dashed?: boolean }) => (
  <span aria-hidden className="swatch" style={{ background: dashed ? undefined : color, borderTop: dashed ? `2px dashed ${color}` : undefined }} />
);

export const Legend = ({ items }: { items: { color: string; label: ReactNode; dashed?: boolean }[] }) => (
  <div className="chart-legend">
    {items.map((item, i) => <span key={i}><Swatch color={item.color} dashed={item.dashed} />{item.label}</span>)}
  </div>
);

// ---------- Courbe ----------
export interface LineSeries {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
  /** Valeur écrite (axe, infobulle, étiquette de fin). */
  format: (value: number) => string;
}

/** Graduations « rondes » : 4 intervalles environ, sur 1, 2 ou 5 x une puissance de dix. */
function niceTicks(min: number, max: number, count = 4) {
  const span = max - min || Math.abs(max) * 0.02 || 1;
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
  const first = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let value = first; value < max + step; value += step) ticks.push(Number(value.toFixed(10)));
  return ticks;
}

const M = { top: 12, right: 64, bottom: 28, left: 56 };

/** Date « 17/12 » ou « 17/12/26 » quand la courbe dépasse l'année. */
const shortDay = (iso: string, withYear: boolean) => dayjs(iso).format(withYear ? 'DD/MM/YY' : 'DD/MM');

/**
 * Courbe dans le temps (axe des jours à l'échelle réelle : des relevés espacés ne sont pas collés).
 * `active` / `onActive` : jour survolé, partagé entre plusieurs courbes pour que le trait vertical suive sur toutes.
 */
export function LineChart({ days, series, height = 220, yFormat, active, onActive, name, extra, yDomain, xLabel, tipTitle, dots = false }: {
  days: string[];
  series: LineSeries[];
  height?: number;
  yFormat: (value: number) => string;
  active: number | null;
  onActive: (index: number | null) => void;
  name: string;
  /** Ligne ajoutée à l'infobulle (par exemple le nombre de stations). */
  extra?: (index: number) => ReactNode;
  /** Axe vertical imposé (par exemple 0 à 10 pour une note), au lieu de celui des valeurs. */
  yDomain?: [number, number];
  /** Texte sous l'axe et titre de l'infobulle, pour des points qui ne sont pas des jours (des mois). */
  xLabel?: (iso: string, withYear: boolean) => string;
  tipTitle?: (iso: string) => string;
  /** Un point sur chaque valeur (utile quand des valeurs isolées ne sont reliées à aucune autre). */
  dots?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const all = series.flatMap((s) => s.values.flatMap((v) => v ?? []));
  const plotW = Math.max(40, width - M.left - M.right);
  const plotH = height - M.top - M.bottom;

  const stamps = days.map((d) => dayjs(d).valueOf());
  const t0 = stamps[0] ?? 0;
  const t1 = stamps[stamps.length - 1] ?? 0;
  const x = (i: number) => M.left + (t1 === t0 ? plotW / 2 : ((stamps[i] - t0) / (t1 - t0)) * plotW);

  const lo = yDomain ? yDomain[0] : Math.min(...all);
  const hi = yDomain ? yDomain[1] : Math.max(...all);
  const ticks = all.length ? niceTicks(lo, hi) : [];
  const yMin = ticks[0] ?? 0;
  const yMax = ticks[ticks.length - 1] ?? 1;
  const y = (value: number) => M.top + plotH - ((value - yMin) / (yMax - yMin || 1)) * plotH;

  // Un trait par suite de jours consécutifs avec valeur : un jour sans relevé coupe la ligne au lieu de l'inventer
  const paths = series.map((s) => {
    const runs: string[] = [];
    let current = '';
    s.values.forEach((v, i) => {
      if (v === null) {
        if (current) runs.push(current);
        current = '';
      } else current += `${current ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    });
    if (current) runs.push(current);
    return runs;
  });

  const withYear = days.length > 1 && days[0].slice(0, 4) !== days[days.length - 1].slice(0, 4);
  const xTicks = (() => {
    if (!days.length) return [];
    const wanted = Math.max(2, Math.min(6, Math.floor(plotW / 110)));
    if (days.length === 1) return [0];
    const picked = new Set<number>();
    for (let k = 0; k < wanted; k++) {
      const target = t0 + ((t1 - t0) * k) / (wanted - 1);
      picked.add(stamps.reduce((best, s, i) => (Math.abs(s - target) < Math.abs(stamps[best] - target) ? i : best), 0));
    }
    return [...picked];
  })();

  /** Jour le plus proche du pointeur (parmi ceux qui ont au moins une valeur). */
  const nearest = (clientX: number, box: DOMRect) => {
    const px = clientX - box.left;
    let best: number | null = null;
    days.forEach((_, i) => {
      if (series.every((s) => s.values[i] === null)) return;
      if (best === null || Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    });
    return best;
  };
  const move = (event: PointerEvent<HTMLDivElement>) => onActive(nearest(event.clientX, event.currentTarget.getBoundingClientRect()));
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      if (event.key === 'Escape') onActive(null);
      return;
    }
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const from = active ?? (step === 1 ? -1 : days.length);
    for (let i = from + step; i >= 0 && i < days.length; i += step) {
      if (series.some((s) => s.values[i] !== null)) return onActive(i);
    }
  };

  const hasData = days.length > 0 && all.length > 0;
  // Étiquettes de dernière valeur : si deux courbes finissent presque au même niveau, on écarte les textes (16 px au moins),
  // dans l'ordre des courbes, pour qu'elles restent lisibles ; les points, eux, restent à leur place exacte.
  const endLabelY = new Map<string, number>();
  if (hasData) {
    const ends = series
      .map((s) => {
        const last = s.values.reduce<number | null>((found, v, i) => (v === null ? found : i), null);
        return last === null ? null : { key: s.key, y: y(s.values[last] as number) };
      })
      .flatMap((e) => e ?? [])
      .sort((a, b) => a.y - b.y);
    for (let i = 0; i < ends.length; i++) {
      if (i > 0 && ends[i].y - ends[i - 1].y < 16) ends[i].y = ends[i - 1].y + 16;
      endLabelY.set(ends[i].key, ends[i].y);
    }
  }
  const tipLeft = active === null ? 0 : x(active);
  const flip = tipLeft > width * 0.6;
  return (
    <div ref={ref} className="line-chart" style={{ height }} tabIndex={0} role="group" aria-label={`${name}. Flèches gauche et droite : parcourir les jours.`}
      onPointerMove={move} onPointerLeave={() => onActive(null)} onKeyDown={key} onBlur={() => onActive(null)}>
      {width > 0 && hasData && (
        <svg width={width} height={height} aria-hidden>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={M.left + plotW} y1={y(t)} y2={y(t)} stroke={LINE} strokeWidth={1} />
              <text x={M.left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize={13} fill={INK_2}>{yFormat(t)}</text>
            </g>
          ))}
          {xTicks.map((i) => (
            <text key={i} x={x(i)} y={height - 8} textAnchor={xTicks.length > 1 && i === xTicks[0] ? 'start' : xTicks.length > 1 && i === xTicks[xTicks.length - 1] ? 'end' : 'middle'} fontSize={13} fill={INK_2}>
              {(xLabel ?? shortDay)(days[i], withYear)}
            </text>
          ))}
          {active !== null && <line x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + plotH} stroke={INK_2} strokeWidth={1} />}
          {dots && series.map((s) => s.values.map((v, i) => v !== null && <circle key={`${s.key}-dot-${i}`} cx={x(i)} cy={y(v)} r={3} fill={s.color} />))}
          {series.map((s, k) => paths[k].map((d, n) => <path key={`${s.key}${n}`} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />))}
          {series.map((s) => {
            // Point d'arrivée : la dernière valeur connue, écrite à droite ; au survol, le point du jour
            const last = s.values.reduce<number | null>((found, v, i) => (v === null ? found : i), null);
            const shown = active !== null && s.values[active] !== null ? active : last;
            if (shown === null) return null;
            const value = s.values[shown] as number;
            return (
              <g key={s.key}>
                <circle cx={x(shown)} cy={y(value)} r={6} fill="#fff" />
                <circle cx={x(shown)} cy={y(value)} r={4} fill={s.color} />
                {active === null && <text x={x(shown) + 10} y={endLabelY.get(s.key) ?? y(value)} dominantBaseline="middle" fontSize={13} fontWeight={600} fill={INK}>{s.format(value)}</text>}
              </g>
            );
          })}
        </svg>
      )}
      {active !== null && hasData && (
        <div className="chart-tip" style={{ left: flip ? undefined : tipLeft + 14, right: flip ? width - tipLeft + 14 : undefined, top: M.top }} role="status">
          <div className="chart-tip-day">{tipTitle ? tipTitle(days[active]) : dayjs(days[active]).format('dddd D MMMM YYYY')}</div>
          {series.map((s) => s.values[active] !== null && (
            <div key={s.key} className="chart-tip-row">
              <span aria-hidden className="chart-tip-key" style={{ background: s.color }} />
              <strong>{s.format(s.values[active] as number)}</strong>
              <span>{s.label}</span>
            </div>
          ))}
          {extra?.(active)}
        </div>
      )}
    </div>
  );
}
