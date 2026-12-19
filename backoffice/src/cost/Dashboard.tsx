import { Flex } from 'antd';
import { Fuel as FuelIcon, Gauge, Truck, UserRound } from 'lucide-react';
import { useApi } from '../api';
import { DataTable, IconBadge, Loaded, ObjectCell, Section, StatusTag } from '../components/ui';
import ClientMargins from './ClientMargins';
import { BreakdownSection, FuelCurveSection } from './DashboardCharts';
import { Disclaimer, NoSettings } from './Disclaimer';
import { TERMS } from './terms';
import Simulator from './Simulator';
import { dayFr, eur, km, perKm, perLitre } from './format';
import type { DashboardTruck, Overview } from './types';

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const monthName = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(2, 4)}`;

/** Tableau de bord : prix de revient au km et par jour, par camion et pour l'ensemble. */
export default function CostDashboard() {
  const query = useApi<Overview>('/cost/overview');
  return (
    <>
      <Disclaimer />
      <Loaded query={query}>{(data) => (data.configured ? <Content data={data} /> : <NoSettings />)}</Loaded>
    </>
  );
}

function Content({ data }: { data: Overview }) {
  const dashboard = data.dashboard!;
  const { global, months } = dashboard;
  const planned = months.flatMap((m) => m.plannedPerKmMc ?? []);
  const max = Math.max(1, ...planned);
  const fuel = data.fuel;
  return (
    <>
      <div className="figures">
        <Figure icon={<Gauge />} title={TERMS.full} value={perKm(global.fullPerKmMc)} note={`moyenne de ${global.trucks} camion${global.trucks > 1 ? 's' : ''}, hors péages`} />
        <Figure icon={<Truck />} title="Prix de revient par jour" value={eur(global.fullPerDayCents)} note="tracteur + remorque + conducteur + km" />
        <Figure icon={<UserRound />} title="Conducteur moyen par jour" value={eur(global.ccCentsPerDay)} note="coût employeur / jours travaillés" />
        <Figure icon={<FuelIcon />} title={`Gazole, ${TERMS.litre.toLowerCase()}`} value={fuel ? perLitre(fuel.net.netMc) : '-'} note={fuel ? `${perLitre(fuel.ttcMc).replace('/L', ' TTC/L')}${fuel.day ? ` · prix du ${dayFr(fuel.day)}` : ' · prix de la carte'}` : 'aucun prix saisi'} />
      </div>

      <BreakdownSection dashboard={dashboard} workedDays={data.settings!.workedDays} />
      <FuelCurveSection series={dashboard.fuelSeries} zone={data.settings!.fuelZone} />
      <ClientMargins />
      <Simulator start={dashboard.simulator} trucks={global.trucks} />

      <Section title="Par camion">
        <DataTable<DashboardTruck>
          items={[...dashboard.trucks].sort((a, b) => Number(b.hasSheet) - Number(a.hasSheet))} empty="Aucun camion."
          columns={[
            { title: 'Camion', render: (_, t) => <ObjectCell icon={Truck} title={t.code} detail={`${t.plate} · ${t.label}`} /> },
            { title: TERMS.ck, align: 'right', render: (_, t) => (t.hasSheet ? perKm(t.ckMc) : '-') },
            { title: 'CJ par jour', align: 'right', render: (_, t) => (t.hasSheet ? eur(t.cjCentsPerDay) : '-') },
            { title: 'Km annuels', align: 'right', render: (_, t) => (t.annualKm ? km(t.annualKm) : '-') },
            { title: 'Prix de revient / jour', align: 'right', render: (_, t) => (t.fullPerDayCents === null ? '-' : <strong>{eur(t.fullPerDayCents)}</strong>) },
            { title: TERMS.full, align: 'right', render: (_, t) => (t.fullPerKmMc === null ? '-' : <strong>{perKm(t.fullPerKmMc)}</strong>) },
            // Colonne d'alerte : seulement s'il y a un camion à compléter (sinon elle ne ferait que rogner le tableau)
            ...(dashboard.trucks.some((t) => !t.hasSheet || !t.annualKm)
              ? [{ title: '', render: (_: unknown, t: DashboardTruck) => (!t.hasSheet ? <StatusTag tone="gold">Fiche coûts à compléter</StatusTag> : !t.annualKm ? <StatusTag tone="gold">Km annuels à renseigner</StatusTag> : null) }]
              : []),
          ]}
        />
        <p className="muted" style={{ marginTop: 8 }}>
          Coût kilométrique = {TERMS.ckContent}. Coût complet au km = {TERMS.fullContent} (péages non compris). Ensemble comparable : tracteur du camion, remorque moyenne ({eur(global.trailerCjCentsPerDay)} par jour) et conducteur moyen, sur les km annuels prévus de la fiche.
        </p>
      </Section>

      <Section title="Évolution sur 12 mois">
        <DataTable<(typeof months)[number] & { id: string }>
          items={months.map((m) => ({ ...m, id: m.month }))}
          columns={[
            { title: 'Mois', render: (_, m) => monthName(m.month) },
            { title: 'Calculs enregistrés', align: 'right', render: (_, m) => m.calculations || '-' },
            {
              title: 'Prévu (calculs enregistrés)', width: 280,
              render: (_, m) => m.plannedPerKmMc === null ? '-' : (
                <Flex align="center" gap={8}>
                  <span className="cost-bar" style={{ width: `${Math.max(4, (m.plannedPerKmMc / max) * 140)}px` }} aria-hidden />
                  <span>{perKm(m.plannedPerKmMc)}</span>
                </Flex>
              ),
            },
            { title: 'Réel', align: 'right', render: (_, m) => (m.realPerKmMc === null ? <span className="muted">à venir</span> : perKm(m.realPerKmMc)) },
            { title: 'Gazole TTC (prix saisis)', align: 'right', render: (_, m) => (m.fuelTtcMc === null ? '-' : perLitre(m.fuelTtcMc).replace('/L', ' /L')) },
          ]}
        />
        <p className="muted" style={{ marginTop: 8 }}>
          « Prévu » = coût complet au km moyen (péages et frais compris) des trajets calculés et enregistrés ce mois-là. « Réel » apparaîtra quand les coûts réels (carburant, entretien) seront saisis.
        </p>
      </Section>
    </>
  );
}

function Figure({ icon, title, value, note }: { icon: React.ReactNode; title: string; value: string; note: string }) {
  return (
    <div className="figure">
      <IconBadge tone="blue">{icon}</IconBadge>
      <span>
        <span className="figure-title">{title}</span>
        <span className="figure-value" style={{ fontSize: 24 }}>{value}</span>
        <span className="muted">{note}</span>
      </span>
    </div>
  );
}
