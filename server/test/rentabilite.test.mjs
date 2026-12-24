// Résultat de gestion : droits, cohérence des totaux, rattachement facture ↔ mission, réel prioritaire sur le prévu,
// interventions chiffrées (remplacent l'entretien estimé), camions à l'arrêt, figement à la livraison.
// Chaque test fabrique ses propres données ; les montants attendus viennent du calcul de trajet existant (/cost/trip/compute).
import assert from 'node:assert/strict';
import { describe, test, before, after } from 'node:test';
import { api, device, login, pdf, pdfText, prisma, run, runScript, startApi, stopApi } from './helpers.mjs';
import { parisDay } from '../dist/common/dates.js';
import { missionPath, pathKm } from '../dist/common/gps-distance.js';
import { excessDays, freeDays, groupDays, shiftsBetween } from '../dist/common/truck-calendar.js';
import { trucksSharingStructure } from '../dist/modules/profitability/fleet-days.js';
import { MissionsService } from '../dist/modules/missions/missions.service.js';
import { missionTrip } from '../dist/modules/profitability/mission-costing.js';
import { periodOf } from '../dist/modules/profitability/period.js';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};
const day = (iso) => new Date(`${iso}T00:00:00Z`);
let tokens;

before(async () => {
  await startApi();
  // Fiches coûts, paramètres 2026 et prix du gazole, puis les données de démonstration du résultat de gestion
  for (const script of ['seed:cost', 'seed:rentabilite']) runScript(script);
  tokens = {};
  for (const [name, email] of Object.entries({
    compta: 'compta@convoi.example', admin: 'admin@convoi.example', exploitation: 'exploitation@convoi.example',
    rh: 'rh@convoi.example', parc: 'parc@convoi.example',
  })) tokens[name] = (await login(email)).accessToken;
});
after(async () => {
  await prisma.mission.deleteMany({ where: { reference: `T-${run}-TOT` } }); // la mission ancienne posée pour borner les camions à l'arrêt
  await stopApi();
});

const get = (query, token = tokens.compta) => api('GET', `/profitability?${query}`, { token }).then((r) => ok(r));

describe('fonctions pures', () => {
  test('la période : semaine du lundi au dimanche, mois et année complets', () => {
    const week = periodOf('week', day('2026-12-19')); // un samedi
    assert.equal(week.from.toISOString().slice(0, 10), '2026-12-14');
    assert.equal(week.to.toISOString().slice(0, 10), '2026-12-20');
    const month = periodOf('month', day('2026-02-11'));
    assert.deepEqual([month.from, month.to].map((d) => d.toISOString().slice(0, 10)), ['2026-02-01', '2026-02-28']);
    assert.equal(periodOf('year', day('2026-06-01')).to.toISOString().slice(0, 10), '2026-12-31');
  });

  test('distance GPS : trous, sauts et bruit à l’arrêt ne comptent pas', () => {
    const t = (s) => new Date(Date.UTC(2026, 11, 1, 8, 0, s));
    // 10 pas de ~278 m, toutes les 10 s : ~2,8 km
    const road = Array.from({ length: 11 }, (_, i) => ({ latitude: 45 + i * 0.0025, longitude: 4, recordedAt: t(i * 10) }));
    assert.equal(pathKm(road), 3);
    // même trajet, avec une position à l'arrêt qui bouge de quelques mètres
    const still = [{ latitude: 45, longitude: 4, recordedAt: t(0) }, { latitude: 45.00003, longitude: 4, recordedAt: t(10) }];
    assert.equal(pathKm(still), 0);
    // un saut de 100 km en 10 s est une erreur du GPS ; un trou d'une heure n'est pas comblé
    assert.equal(pathKm([{ latitude: 45, longitude: 4, recordedAt: t(0) }, { latitude: 46, longitude: 4, recordedAt: t(10) }]), 0);
    assert.equal(pathKm([{ latitude: 45, longitude: 4, recordedAt: t(0) }, { latitude: 45.5, longitude: 4, recordedAt: t(3600) }]), 0);
    assert.equal(pathKm([]), 0);
  });

  test('GPS coupé en roulant : relevé incomplet ; téléphone éteint à l’arrêt : rien ne manque', () => {
    const at = (minutes) => new Date(Date.UTC(2026, 11, 1, 8, minutes));
    // 5 h à 80 km/h, une position par minute : 399 km
    const road = Array.from({ length: 300 }, (_, i) => ({ latitude: 45 + i * 0.012, longitude: 5, recordedAt: at(i) }));
    const read = (points, planned = 400) => missionPath(points, at(0), at(300), planned);
    assert.deepEqual(read(road), { km: 399, partial: false });
    const cut = read(road.filter((_, i) => i < 90 || i > 210));
    assert.deepEqual([cut.km < 250, cut.partial], [true, true], 'deux heures sans GPS');
    // Un tunnel de 12 minutes sur 5 heures (16 km, 4 %) reste dans la marge
    assert.equal(read(road.filter((_, i) => i < 90 || i > 101)).partial, false);
    // Deux heures d'arrêt sans position : le camion repart d'où il était
    const stop = [...road.slice(0, 90), ...road.slice(90).map((p) => ({ ...p, latitude: p.latitude - 0.012, recordedAt: new Date(p.recordedAt.getTime() + 120 * 60_000) }))];
    assert.equal(missionPath(stop, at(0), at(420), 400).partial, false);
    // Coupé 2 h pendant que le camion part et revient au même endroit : rien ne se voit sur la carte, mais le prévu est loin d'être atteint
    const loop = read([...road.slice(0, 90), ...road.slice(210).map((p) => ({ ...p, latitude: p.latitude - 121 * 0.012 }))]);
    assert.deepEqual([loop.km > 200 && loop.km < 250, loop.partial], [true, true]);
    // Éteint à l'arrivée ou allumé en retard : la distance perdue est inconnue, seul le prévu permet de juger
    assert.equal(read(road.slice(0, 150)).partial, true);
    assert.equal(read(road.slice(150)).partial, true);
    assert.equal(read(road.slice(0, 285)).partial, false, '95 % du prévu');
    assert.equal(read(road.slice(0, 285), null).partial, true);
    assert.deepEqual(read([]), { km: 0, partial: false }, 'aucune position : on garde simplement le prévu');
  });

  test('touche « Pause » : le trou s’explique, même quand les km prévus étaient trop larges', () => {
    const at = (minutes) => new Date(Date.UTC(2026, 11, 1, 8, minutes));
    const drive = (first, count, from = 0) => Array.from({ length: count }, (_, i) => ({ latitude: 45 + (from + i) * 0.012, longitude: 5, recordedAt: at(first + i) }));
    // 319 km, 45 minutes de pause au milieu, 400 km prévus
    const points = [...drive(0, 120), ...drive(165, 121, 119)];
    const read = (pauses, sorted = points, to = 285) => missionPath(sorted, at(0), at(to), 400, pauses);
    assert.deepEqual([read([]).km, read([]).partial], [319, true], 'sans la pause, on ne peut pas savoir');
    assert.deepEqual(read([{ startedAt: at(120), endedAt: at(164) }]), { km: 319, partial: false });
    // Pause encore ouverte à la livraison, ou commencée avant la mission
    assert.equal(read([{ startedAt: at(120), endedAt: at(164) }, { startedAt: at(286), endedAt: null }], points, 330).partial, false);
    // La pause n'explique qu'une partie du trou : téléphone éteint une demi-heure de plus
    assert.equal(read([{ startedAt: at(120), endedAt: at(134) }]).partial, true);
    // Le camion a roulé pendant la « pause » : les km manquent vraiment
    assert.equal(read([{ startedAt: at(120), endedAt: at(164) }], [...drive(0, 120), ...drive(165, 121, 160)]).partial, true);
  });
});

describe('journées d’un camion', () => {
  const trip = (reference, from, to, days) => ({ reference, from: day(`2026-03-${from}`), to: day(`2026-03-${to}`), days });
  const found = (...trips) => excessDays(trips).map((e) => [e.days, e.from.getUTCDate(), e.to.getUTCDate(), e.trips.map((t) => t.reference).join('')]);

  test('des missions qui s’enchaînent ne comptent pas plus de jours que le calendrier', () => {
    // Lundi-mardi puis mardi-mercredi, deux jours chacune : quatre jours comptés pour trois
    assert.deepEqual(found(trip('A', '02', '03', 2), trip('B', '03', '04', 2)), [[1, 2, 4, 'AB']]);
    assert.deepEqual(found(trip('A', '02', '03', 2), trip('B', '03', '04', 2), trip('C', '04', '05', 2), trip('D', '05', '06', 2)), [[3, 2, 6, 'ABCD']], 'huit pour cinq');
    assert.deepEqual(found(trip('A', '02', '03', 2), trip('B', '03', '04', 1)), [], 'corrigé : plus rien à dire');
    assert.deepEqual(found(trip('A', '02', '02', 1), trip('B', '02', '02', 1), trip('C', '02', '02', 0)), [[1, 2, 2, 'AB']], 'même journée');
    // Le retour prévu le lendemain, alors que le camion est déjà sur une autre mission
    assert.deepEqual(found(trip('A', '02', '02', 2), trip('B', '03', '03', 1)), [[1, 2, 3, 'AB']]);
    assert.deepEqual(found(trip('A', '02', '02', 2), trip('B', '04', '04', 1)), []);
    // Deux enchaînements séparés : deux signalements, sans mêler les missions qui n'y sont pour rien
    assert.deepEqual(found(trip('A', '02', '02', 1), trip('B', '02', '02', 1), trip('C', '05', '06', 2), trip('D', '10', '11', 2), trip('E', '11', '11', 1)), [[1, 2, 2, 'AB'], [1, 10, 11, 'DE']]);
    assert.deepEqual(found(), []);
  });

  test('nuit de travail : une journée ; journées libres pour une nouvelle mission', () => {
    const hours = (n) => shiftsBetween(new Date(0), new Date(n * 3_600_000));
    assert.deepEqual([0, 8, 15, 16, 39, 40, 72].map(hours), [1, 1, 1, 2, 2, 3, 4]);
    const night = trip('N', '02', '03', 1); // 20 h -> 4 h : une journée comptée sur deux dates
    assert.equal(freeDays([night], day('2026-03-03'), day('2026-03-03')), 1, 'l’autre date reste libre');
    assert.equal(freeDays([night, trip('A', '03', '03', 1)], day('2026-03-03'), day('2026-03-03')), 0);
    assert.equal(freeDays([], day('2026-03-02'), day('2026-03-05')), 4);
  });

  test('à la livraison : une mission de nuit prévue un jour reste à un jour, une mission en retard compte ses jours', async () => {
    const others = [];
    const service = Object.assign(Object.create(MissionsService.prototype), { prisma: { mission: { findMany: async () => others } } });
    const both = (plannedDays, from, to) => service.daysAtDelivery({ id: 'x', loadGroupId: null, plannedDays }, 'marc', 'camion', new Date(`2026-03-${from}:00Z`), new Date(`2026-03-${to}:00Z`));
    const days = async (...args) => (await both(...args)).actualDays;
    const done = (id, from, to, data) => ({ id, driverId: 'marc', truckId: 'camion', loadGroupId: null, startedAt: new Date(`2026-03-${from}:00Z`), deliveredAt: new Date(`2026-03-${to}:00Z`), actualDays: null, actualDriverDays: null, plannedDays: 1, ...data });
    assert.equal(await days(1, '02T19:00', '03T03:30'), 1, 'partie le soir, livrée dans la nuit');
    assert.equal(await days(null, '02T19:00', '03T03:30'), 1);
    assert.equal(await days(2, '02T19:00', '03T03:30'), null, 'deux jours prévus, retour compris : le prévu reste');
    assert.deepEqual(await both(1, '02T07:00', '03T16:00'), { actualDays: 2, actualDriverDays: null }, 'livrée le lendemain après-midi : deux jours, pour le camion et pour le conducteur');
    assert.equal(await days(0, '02T07:00', '04T16:00'), null);
    others.push(done('y', '02T19:00', '03T03:30'));
    assert.equal(await days(null, '03T08:00', '03T16:00'), 1, 'la nuit d’avant ne prend pas la journée d’après');
    // Chargement groupé de deux missions : un seul trajet, donc une seule journée prise
    others.splice(0, 1, ...['a', 'b'].map((id) => done(id, '02T19:00', '03T03:30', { loadGroupId: 'g', actualDays: 1 })));
    assert.equal(await days(null, '03T08:00', '03T16:00'), 1);
    // Même jour, même camion et même conducteur : la journée est déjà comptée, pour les deux
    others.splice(0, 2, done('z', '03T06:00', '03T11:00'));
    assert.deepEqual(await both(null, '03T13:00', '03T17:00'), { actualDays: 0, actualDriverDays: null });
    // Un autre conducteur a pris le relais : la journée du camion est comptée, pas la sienne
    others[0].driverId = 'karim';
    assert.deepEqual(await both(null, '03T13:00', '03T17:00'), { actualDays: 0, actualDriverDays: 1 });
    // Il a changé de camion : sa journée est comptée, pas celle du second camion
    Object.assign(others[0], { driverId: 'marc', truckId: 'autre' });
    assert.deepEqual(await both(null, '03T13:00', '03T17:00'), { actualDays: 1, actualDriverDays: 0 });
    assert.deepEqual(await both(1, '03T13:00', '03T17:00'), { actualDays: 1, actualDriverDays: null }, 'un jour prévu par le bureau reste ; l’écran signalera le jour en trop');
  });

  test('chargement groupé : missions ensemble, décalées, de nuit, ou corrigées par le bureau', () => {
    const part = (from, to, days) => ({ start: new Date(`2026-03-${from}:00Z`), end: new Date(`2026-03-${to}:00Z`), days });
    assert.equal(groupDays([part('02T07:00', '04T16:00', 3), part('02T09:00', '04T15:00', 3)]), 3, 'ensemble');
    assert.equal(groupDays([part('02T07:00', '04T16:00', 3), part('03T07:00', '05T16:00', 3)]), 4, 'lundi-mercredi et mardi-jeudi');
    assert.equal(groupDays([part('02T07:00', '05T16:00', 4), part('03T07:00', '04T16:00', 2)]), 4, 'l’une contient l’autre');
    assert.equal(groupDays([part('02T07:00', '04T16:00', 4), part('03T07:00', '05T16:00', 4)]), 4, 'la durée totale saisie sur chacune n’est pas ajoutée au décalage');
    assert.equal(groupDays([part('02T20:00', '03T05:00', 1), part('03T00:30', '03T08:00', 1)]), 1, 'une nuit de travail');
    assert.equal(groupDays([part('02T07:00', '04T16:00', 3), part('03T07:00', '05T16:00', 0)]), 3, '« 0 jour » : déjà comptée, elle n’allonge rien');
    assert.equal(groupDays([part('02T07:00', '04T16:00', 0), part('03T07:00', '05T16:00', 0)]), 0);
    assert.equal(groupDays([part('02T07:00', '04T16:00', null), part('03T07:00', '05T16:00', 2)]), 2);
    assert.equal(groupDays([part('02T07:00', '04T16:00', null)]), null);
  });

  test('frais de structure : partagés entre les camions du parc ce jour-là', () => {
    const truck = (id, createdOn, from = createdOn, retiredOn = null) => ({ id, createdOn, from, to: null, retiredOn });
    const fleet = [truck('a', '2026-01-10'), truck('b', '2026-01-10', '2026-01-02'), truck('c', '2026-01-10', '2026-01-10', '2026-03-15'), truck('d', '2026-06-01')];
    const count = (on) => trucksSharingStructure(fleet, on);
    assert.deepEqual(['2026-01-03', '2026-01-10', '2026-03-14', '2026-03-15', '2026-05-31', '2026-06-01'].map(count), [3, 3, 3, 2, 2, 3]);
    assert.equal(trucksSharingStructure([], '2026-01-03'), 0);
  });
});

describe('droits', () => {
  test('COMPTA et SUPER_ADMIN lisent ; les autres rôles et le conducteur non', async () => {
    assert.equal((await api('GET', '/profitability', { token: tokens.compta })).status, 200);
    assert.equal((await api('GET', '/profitability', { token: tokens.admin })).status, 200);
    for (const name of ['exploitation', 'rh', 'parc']) assert.equal((await api('GET', '/profitability', { token: tokens[name] })).status, 403, name);
    const driver = (await login('m.martin@convoi.example', { device: device() })).accessToken;
    assert.equal((await api('GET', '/profitability', { token: driver })).status, 403);
    assert.equal((await api('GET', '/profitability')).status, 401);
    assert.equal((await api('GET', '/profitability?period=decade', { token: tokens.compta })).status, 400);
    assert.equal((await api('GET', '/profitability?date=hier', { token: tokens.compta })).status, 400);
  });

  test('corriger le transport d’une mission : exploitation et compta, pas la RH', async () => {
    const mission = await prisma.mission.findFirstOrThrow({ where: { status: 'DELIVERED' } });
    const path = `/missions/${mission.id}/transport`;
    assert.equal((await api('PATCH', path, { token: tokens.rh, body: { actualKm: 10 } })).status, 403);
    assert.equal((await api('PATCH', path, { token: tokens.compta, body: { actualKm: -5 } })).status, 400);
    assert.equal((await api('PATCH', path, { token: tokens.compta, body: { actualKm: 'beaucoup' } })).status, 400);
    assert.equal((await api('PATCH', path, { token: tokens.compta, body: { truckId: '00000000-0000-4000-8000-0000000000ff' } })).status, 404);
  });
});

describe('cohérence sur les données de démonstration', () => {
  for (const period of ['month', 'year']) {
    test(`les tableaux retombent sur les totaux (${period})`, async () => {
      const r = await get(`period=${period}`);
      assert.equal(r.title, 'Résultat de gestion (estimé)');
      assert.match(r.disclaimer, /ne remplace pas la comptabilité officielle/);
      assert.equal(r.revenueCents, r.invoicedCents - r.creditedCents);
      const sum = (rows, key) => rows.reduce((s, row) => s + row[key], 0);
      assert.equal(sum(r.byTruck, 'revenueCents'), r.revenueCents, 'chiffre d’affaires par camion');
      assert.equal(sum(r.byClient, 'revenueCents'), r.revenueCents, 'chiffre d’affaires par client');
      assert.equal(sum(r.byMission, 'revenueCents') + r.unlinkedCents, r.revenueCents, 'par mission + non rattaché');
      assert.equal(sum(r.byTruck, 'costCents'), r.costs.totalCents, 'coûts par camion');
      assert.equal(r.costs.totalCents, r.costs.missionsCents + r.costs.maintenanceCents + r.costs.expensesCents + r.costs.chargesCents + r.costs.idleCents);
      assert.equal(sum(r.byMission, 'costCents'), r.costs.missionsCents);
      assert.equal(r.resultCents, r.revenueCents - r.costs.totalCents);
      assert.ok(r.revenueCents > 0 && r.costs.missionsCents > 0, 'la démonstration donne un écran parlant');
    });
  }

  test('la démonstration contient de quoi illustrer chaque ligne', async () => {
    const r = await get('period=year');
    assert.ok(r.unlinkedCents > 0, 'une facture directe, sans mission');
    assert.ok(r.creditedCents > 0, 'un avoir');
    assert.ok(r.costs.maintenanceCents !== 0, 'des interventions chiffrées');
    assert.ok(r.byMission.some((m) => m.basis === 'REEL') && r.byMission.some((m) => m.basis === 'PREVU'), 'km réels et km prévus');
    assert.ok(r.byMission.some((m) => m.level === 'NEGATIVE'), 'une mission déficitaire');
    assert.ok(r.notInvoiced.count > 0 && r.notInvoiced.costCents > 0, 'livré mais pas encore facturé');
    assert.ok(r.cash.collectedCents > 0 && r.cash.outstandingCents > 0);
    const intervention = await prisma.maintenanceRequest.count({ where: { costHtCents: { gt: 0 }, status: 'CLOSED' } });
    assert.ok(intervention >= 1);
  });
});

describe('factures de démonstration', () => {
  const demo = Array.from({ length: 4 }, (_, i) => `00000000-0000-4000-8000-${String(101 + i).padStart(12, '0')}`);

  test('les numéros se suivent comme les dates, sans trou, et le PDF porte la bonne date', async () => {
    const invoices = await prisma.invoice.findMany({ where: { type: 'INVOICE', status: 'ISSUED', clientId: { in: demo } }, orderBy: [{ issueDate: 'asc' }, { number: 'asc' }] });
    assert.ok(invoices.length > 8);
    const years = Map.groupBy(invoices, (i) => i.number.slice(2, 6));
    for (const [year, list] of years) {
      assert.deepEqual(list.map((i) => i.number), list.map((_, k) => `F-${year}-${String(k + 1).padStart(4, '0')}`));
      for (const i of list) assert.equal(i.issueDate.getUTCFullYear(), Number(year));
    }
    // Base réutilisée d'un essai à l'autre : les PDF des essais précédents ont été effacés avec leur dossier
    for (const invoice of [invoices[0], invoices.at(-1)].filter((i) => i.createdAt.getTime() > run)) {
      const text = pdfText(await pdf(`/invoices/${invoice.id}/pdf`, tokens.compta));
      assert.ok(text.includes(invoice.number) && text.includes(invoice.issueDate.toLocaleDateString('fr-FR', { timeZone: 'UTC' })), invoice.number);
    }
    const credit = await prisma.invoice.findFirst({ where: { type: 'CREDIT_NOTE', clientId: { in: demo } }, include: { creditedInvoice: true } });
    assert.ok(credit.issueDate >= credit.creditedInvoice.issueDate);
  });

  test('la page « Relances » a de quoi montrer : une facture échue impayée et une réglée à moitié', async () => {
    const { items } = ok(await api('GET', '/reminders', { token: tokens.compta }));
    const late = items.filter((i) => i.client.name === 'Brasserie Nord');
    assert.ok(late.length >= 1 && late.every((i) => i.daysLate > 0));
    assert.ok(late.some((i) => i.next.ready), 'une relance peut partir aujourd’hui');
  });
});

describe('rattachement et réel prioritaire', () => {
  const state = {};
  const trip = async (km, days, tolls, when) => {
    // Même calcul que le calcul de trajet : retour à vide (autant de km au retour qu'à l'aller)
    const settings = await prisma.costYearSettings.findFirstOrThrow({ orderBy: { year: 'desc' } });
    const near = (await prisma.fuelPrice.findFirst({ where: { zone: settings.fuelZone, day: { lte: day(when) } }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }] }))
      ?? (await prisma.fuelPrice.findFirstOrThrow({ where: { zone: settings.fuelZone, day: { gt: day(when) } }, orderBy: { day: 'asc' } }));
    const result = ok(await api('POST', '/cost/trip/compute', {
      token: tokens.compta,
      body: {
        year: 2026, origin: 'A', destination: 'B', truckId: state.truck.id, trailerId: state.trailer.id, driverId: state.driver.id,
        returnMode: 'VIDE', outKm: km, returnKm: km, outDays: days, returnDays: 0, tollsCents: tolls, returnTollsCents: 0, fuelPriceTtcMc: near.priceTtcMc,
      },
    }));
    return result.trip.total.totalCents;
  };
  const rowOf = (r, id) => r.byMission.find((m) => m.id === id);

  before(async () => {
    state.truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
    state.trailer = await prisma.trailer.findUniqueOrThrow({ where: { code: 'R-1180' } });
    state.driver = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    state.client = await prisma.client.create({ data: { name: `Client rentabilité ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' } });
    const make = async (suffix, plannedKm, plannedTollsCents, deliveredAt) =>
      prisma.mission.create({
        data: {
          reference: `T-${run}-${suffix}`, clientId: state.client.id, driverId: state.driver.id, status: 'DELIVERED',
          pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: new Date(deliveredAt.getTime() - 6 * 3_600_000),
          deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: deliveredAt, deliveredAt, startedAt: new Date(deliveredAt.getTime() - 6 * 3_600_000),
          plannedKm, plannedDays: 1, plannedTollsCents, truckId: state.truck.id, trailerId: state.trailer.id,
        },
      });
    state.a = await make('A', 300, 2000, new Date('2026-03-10T14:00:00Z'));
    state.b = await make('B', 100, 0, new Date('2026-03-11T14:00:00Z'));
    state.c = await make('C', 200, 500, new Date('2026-03-09T14:00:00Z')); // livrée, jamais facturée
    const waybill = (mission, number) =>
      prisma.waybill.create({ data: { number, driverId: state.driver.id, missionId: mission.id, clientId: state.client.id, status: 'ASSIGNED' } });
    state.wa = await waybill(state.a, `RA${run}`);
    state.wb = await waybill(state.b, `RB${run}`);

    // Une facture : deux missions + une ligne sans lettre de voiture (500 + 200 + 100 HT)
    const line = (designation, unitPriceHt, waybillId) => ({ designation, quantity: 1, unitPriceHt, vatRate: 20, ...(waybillId ? { waybillId } : {}) });
    const invoice = ok(await api('POST', '/invoices', {
      token: tokens.compta,
      body: { clientId: state.client.id, lines: [line('Transport A', 500, state.wa.id), line('Transport B', 200, state.wb.id), line('Stockage', 100)] },
    }), 201);
    ok(await api('POST', `/invoices/${invoice.id}/issue`, { token: tokens.compta }));
    state.invoice = await prisma.invoice.update({ where: { id: invoice.id }, data: { issueDate: day('2026-03-12') } });
  });

  test('une facture couvre plusieurs missions : chaque ligne va à sa mission, le reste est « non rattaché »', async () => {
    const r = await get('period=day&date=2026-03-12');
    const client = r.byClient.find((c) => c.clientId === state.client.id);
    assert.equal(client.revenueCents, 80_000);
    assert.equal(client.unlinkedCents, 10_000);
    assert.equal(rowOf(r, state.a.id).revenueCents, 50_000);
    assert.equal(rowOf(r, state.b.id).revenueCents, 20_000);
    assert.equal(rowOf(r, state.c.id), undefined, 'une mission non facturée n’a pas de ligne de chiffre d’affaires');
    assert.ok(r.byTruck.find((t) => t.truckId === null).revenueCents >= 10_000, 'ligne « Non rattaché »');
  });

  test('le coût d’une mission est celui du moteur, avec le gazole de son jour', async () => {
    const r = await get('period=day&date=2026-03-12');
    const a = rowOf(r, state.a.id);
    assert.equal(a.costStatus, 'OK');
    assert.equal(a.basis, 'PREVU');
    assert.equal(a.costCents, await trip(300, 1, 2000, '2026-03-10'));
    assert.equal(rowOf(r, state.b.id).costCents, await trip(100, 1, 0, '2026-03-11'));
    assert.equal(a.truck, 'T-4521');
  });

  test('le réel remplace le prévu, et effacer le réel revient au prévu', async () => {
    const path = `/missions/${state.a.id}/transport`;
    ok(await api('PATCH', path, { token: tokens.compta, body: { actualKm: 340 } }));
    let a = rowOf(await get('period=day&date=2026-03-12'), state.a.id);
    assert.equal(a.basis, 'REEL');
    assert.equal(a.km, 340);
    assert.equal(a.costCents, await trip(340, 1, 2000, '2026-03-10'), 'jours et péages restent ceux du prévu');
    ok(await api('PATCH', path, { token: tokens.exploitation, body: { actualKm: null } }));
    a = rowOf(await get('period=day&date=2026-03-12'), state.a.id);
    assert.equal(a.basis, 'PREVU');
    assert.equal(a.costCents, await trip(300, 1, 2000, '2026-03-10'));
    const audit = await prisma.auditLog.count({ where: { entity: 'Mission', entityId: state.a.id, action: 'UPDATE' } });
    assert.ok(audit >= 2, 'chaque correction est écrite dans le journal');
  });

  test('un mission sans km n’est pas chiffrée, et l’écran le dit', async () => {
    await prisma.mission.update({ where: { id: state.b.id }, data: { plannedKm: null } });
    const r = await get('period=day&date=2026-03-12');
    const b = rowOf(r, state.b.id);
    assert.equal(b.costStatus, 'MISSING');
    assert.equal(b.costCents, 0);
    assert.ok(r.warnings.some((w) => w.includes(b.reference) && /km non renseignés/.test(w)));
    assert.equal(r.unpricedMissions >= 1, true);
    await prisma.mission.update({ where: { id: state.b.id }, data: { plannedKm: 100 } });
  });

  test('livré mais pas encore facturé : à part, avec son coût, hors résultat', async () => {
    const r = await get('period=day&date=2026-03-12');
    const c = r.notInvoiced.missions.find((m) => m.id === state.c.id);
    assert.ok(c, 'la mission livrée le 9 apparaît');
    assert.equal(c.costCents, await trip(200, 1, 500, '2026-03-09'));
    assert.equal(r.costs.missionsCents, r.byMission.reduce((s, m) => s + m.costCents, 0), 'hors résultat');
    // Pas de mission livrée après la fin de la période
    const before = await get('period=day&date=2026-03-08');
    assert.ok(!before.notInvoiced.missions.some((m) => m.id === state.c.id));
  });

  test('un avoir est réparti comme la facture, et le coût n’est pas recompté', async () => {
    // Avant / après : d'autres factures ou avoirs peuvent exister ce jour-là (essai relancé sur la même base)
    const already = await get('period=day&date=2026-03-13');
    const credit = ok(await api('POST', `/invoices/${state.invoice.id}/credit-notes`, {
      token: tokens.compta,
      body: { reason: 'Remise', lines: [{ designation: 'Remise', quantity: 1, unitPriceHt: 100, vatRate: 20 }] },
    }), 201);
    ok(await api('POST', `/invoices/${credit.id}/issue`, { token: tokens.compta }));
    await prisma.invoice.update({ where: { id: credit.id }, data: { issueDate: day('2026-03-13') } });
    const r = await get('period=day&date=2026-03-13');
    assert.equal(r.creditedCents - already.creditedCents, 10_000);
    assert.equal(rowOf(r, state.a.id).revenueCents, -6250);
    assert.equal(rowOf(r, state.b.id).revenueCents, -2500);
    assert.equal(r.unlinkedCents - already.unlinkedCents, -1250);
    assert.equal(r.revenueCents - already.revenueCents, -10_000);
    assert.equal(rowOf(r, state.a.id).costCents, 0, 'son coût a déjà été compté le jour de la facture');
    assert.equal(rowOf(r, state.a.id).costStatus, 'EARLIER');
    // Et sur la période qui contient les deux jours, le coût de la mission n'est compté qu'une fois
    const week = await get('period=week&date=2026-03-12');
    assert.equal(rowOf(week, state.a.id).costCents, await trip(300, 1, 2000, '2026-03-10'));
    assert.equal(rowOf(week, state.a.id).revenueCents, 50_000 - 6250);
  });
});

describe('missions qui s’enchaînent avec le même camion', () => {
  test('les jours en trop sont signalés, même facturés un autre jour ou groupés ; corrigés, l’avertissement disparaît', async () => {
    const { costSheet: { id: _sheet, truckId: _truck, ...costSheet }, id: _id, ...model } = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-5102' }, include: { costSheet: true } });
    const truck = await prisma.truck.create({ data: { ...model, code: `TE-${run}`, plate: `E-${run}`, vin: null, costSheet: { create: costSheet } } });
    const marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const client = await prisma.client.create({ data: { name: `Client enchaîné ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' } });
    const group = await prisma.loadGroup.create({ data: { reference: `CHE-${run}` } });
    /** Mission de deux jours prévus, du jour `from` au jour `to` de février, facturée le `on`. */
    const make = async (name, from, to, on, data = {}) => {
      const [startedAt, deliveredAt] = [new Date(`2026-02-${from}T07:00:00Z`), new Date(`2026-02-${to}T15:00:00Z`)];
      const mission = await prisma.mission.create({ data: {
        reference: `E${name}-${run}`, clientId: client.id, driverId: marc.id, truckId: truck.id, status: 'DELIVERED', startedAt, deliveredAt, pickupAt: startedAt, deliveryAt: deliveredAt,
        pickupAddress: 'a', pickupCity: 'Lyon', deliveryAddress: 'b', deliveryCity: 'Dijon', plannedKm: 300, plannedDays: 2, ...data,
      } });
      const waybill = await prisma.waybill.create({ data: { number: `E${name}${run}`, driverId: marc.id, missionId: mission.id, clientId: client.id, status: 'ASSIGNED' } });
      const invoice = ok(await api('POST', '/invoices', { token: tokens.compta, body: { clientId: client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: 900, vatRate: 20, waybillId: waybill.id }] } }), 201);
      ok(await api('POST', `/invoices/${invoice.id}/issue`, { token: tokens.compta }));
      await prisma.invoice.update({ where: { id: invoice.id }, data: { issueDate: day(`2026-02-${on}`) } });
      return mission;
    };
    const said = async (query) => (await get(query)).warnings.filter((w) => w.startsWith(`TE-${run}`));
    const days = async (mission, actualDays) => ok(await api('PATCH', `/missions/${mission.id}/transport`, { token: tokens.compta, body: { actualDays } }));

    const a = await make('A', '02', '03', '04');
    assert.deepEqual(await said('period=day&date=2026-02-04'), []);
    const b = await make('B', '03', '04', '10');
    const text = `TE-${run}, du 02/02/2026 au 04/02/2026 : 1 jour compté en trop (EA-${run}, EB-${run})`;
    assert.deepEqual(await said('period=day&date=2026-02-04'), [], 'la deuxième n’est pas encore comptée à cette date');
    for (const query of ['period=day&date=2026-02-10', 'period=month&date=2026-02-10', 'period=year&date=2026-02-10']) {
      const [one, ...more] = await said(query);
      assert.ok(one?.startsWith(text) && !more.length, `${query} : ${one}`);
    }
    await days(b, 1);
    assert.deepEqual(await said('period=year&date=2026-02-10'), [], 'trois jours comptés pour trois');

    // Un chargement groupé (deux missions, un trajet de deux jours) repart le jour où B arrive
    const load = { loadGroupId: group.id, loadingMeters: 6 };
    await make('C', '04', '05', '11', load);
    await make('D', '04', '05', '11', load);
    const [grouped, ...rest] = await said('period=day&date=2026-02-11');
    assert.ok(grouped.startsWith(`TE-${run}, du 02/02/2026 au 05/02/2026 : 1 jour compté en trop (EA-${run}, EB-${run}, CHE-${run})`) && !rest.length, grouped);
    await days(a, 1);
    assert.deepEqual(await said('period=year&date=2026-02-11'), []);
  });
});

describe('interventions chiffrées', () => {
  test('le coût de clôture remplace l’entretien estimé, n’est vu ni de l’exploitation ni du conducteur, et ne se compte pas deux fois', async () => {
    const truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
    const marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const today = parisDay(new Date());
    const adjustment = async () => (await get(`period=day&date=${today}`)).byTruck.find((t) => t.truckId === truck.id)?.maintenanceCents ?? 0;
    const before = await adjustment();

    const breakdown = await prisma.breakdown.create({ data: { driverId: marc.id, truckId: truck.id, category: 'PNEU', description: `Crevaison ${run}` } });
    const request = ok(await api('POST', '/maintenance-requests', {
      token: tokens.parc, body: { truckId: truck.id, breakdownId: breakdown.id, description: `Remplacement du pneu ${run}` },
    }), 201);
    assert.equal((await api('POST', `/maintenance-requests/${request.id}/close`, { token: tokens.parc, body: { resolution: 'Fait', costHtCents: -1 } })).status, 400);
    const closed = ok(await api('POST', `/maintenance-requests/${request.id}/close`, { token: tokens.parc, body: { resolution: 'Pneu remplacé', costHtCents: 54_000 } }));
    assert.equal(closed.costHtCents, 54_000);
    // La panne liée ne porte pas le même coût une seconde fois
    assert.equal((await api('POST', `/breakdowns/${breakdown.id}/close`, { token: tokens.parc, body: { resolution: 'Fait', costHtCents: 54_000 } })).status, 409);
    ok(await api('POST', `/breakdowns/${breakdown.id}/close`, { token: tokens.parc, body: { resolution: 'Réparée' } }));

    assert.equal(await adjustment() - before, 54_000, 'écart = coût réel, sans entretien estimé ce jour-là');

    // Visibilité
    const seen = (token) => api('GET', `/maintenance-requests/${request.id}`, { token }).then((r) => r.body);
    assert.equal((await seen(tokens.parc)).costHtCents, 54_000);
    assert.ok(!('costHtCents' in (await seen(tokens.exploitation))), 'caché à l’exploitation');
    const list = await api('GET', '/breakdowns', { token: tokens.exploitation });
    assert.ok(list.body.items.every((b) => !('costHtCents' in b)));
    const marcToken = (await login('m.martin@convoi.example', { device: device() })).accessToken;
    assert.doesNotMatch(JSON.stringify((await api('GET', '/me/repairs', { token: marcToken })).body), /costHtCents/);
  });
});

describe('camions à l’arrêt', () => {
  before(async () => {
    // Avant la toute première activité enregistrée, rien ne coûte : on en pose une, ancienne, pour que février compte
    const marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const client = await prisma.client.findFirstOrThrow({ where: { isActive: true } });
    const early = new Date('2026-01-05T08:00:00Z');
    await prisma.truck.updateMany({ data: { createdAt: early } }); // un camion ne coûte qu'à partir de son arrivée : le parc est là depuis janvier
    await prisma.mission.create({
      data: {
        reference: `T-${run}-TOT`, clientId: client.id, driverId: marc.id, status: 'DELIVERED', pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: early,
        deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: early, deliveredAt: early, startedAt: early,
      },
    });
  });

  test('avant la première activité enregistrée, les camions ne coûtent rien', async () => {
    const r = await get('period=day&date=2025-11-12');
    assert.equal(r.idle.workingDays, 0);
    assert.equal(r.idle.cents, 0);
  });

  test('un jour ouvré sans activité coûte aux camions ; un week-end ou un férié, non', async () => {
    const weekday = await get('period=day&date=2026-02-11');
    assert.equal(weekday.idle.workingDays, 1);
    assert.ok(weekday.idle.days >= 5, 'chaque camion a l’arrêt ce jour-là');
    assert.ok(weekday.idle.cents > 0);
    assert.equal(weekday.costs.idleCents, weekday.idle.cents);
    assert.equal(weekday.byTruck.reduce((s, t) => s + t.idleCents, 0), weekday.idle.cents);
    assert.equal(weekday.resultCents, weekday.revenueCents - weekday.costs.totalCents);
    for (const date of ['2026-02-14', '2026-05-01']) {
      const off = await get(`period=day&date=${date}`);
      assert.equal(off.idle.workingDays, 0, date);
      assert.equal(off.idle.cents, 0, date);
    }
    const future = await get('period=day&date=2031-03-03');
    assert.equal(future.idle.workingDays, 0, 'les jours à venir ne coûtent rien');
  });

  test('un camion qui a une mission ce jour-là ne compte pas comme à l’arrêt', async () => {
    const tuesday = await get('period=day&date=2026-03-10'); // la mission A du test précédent roule le 10 mars
    const t4521 = tuesday.byTruck.find((t) => t.code === 'T-4521');
    assert.equal(t4521.idleDays, 0);
    assert.ok(tuesday.byTruck.some((t) => t.idleDays === 1));
  });
});

describe('figement à la livraison', () => {
  test('km d’après le GPS, jours, camion et remorque figés ; invisibles pour le conducteur', async () => {
    const louis = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'l.petit@convoi.example' } } });
    // Un camion à part (copie du T-5102 et de sa fiche coûts) : aucune mission de démonstration n'occupe ses journées
    const { costSheet: { id: _sheet, truckId: _truck, ...costSheet }, id: _id, ...model } = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-5102' }, include: { costSheet: true } });
    const truck = await prisma.truck.create({ data: { ...model, code: `T-${run}`, plate: `X-${run}`, vin: null, costSheet: { create: costSheet } } });
    const client = await prisma.client.findFirstOrThrow({ where: { isActive: true } });
    const token = (await login('l.petit@convoi.example', { device: device(`renta-${run}`) })).accessToken;
    const phone = await prisma.device.findFirstOrThrow({ where: { driverId: louis.id, installationId: `renta-${run}` } });
    const midnight = day(parisDay(new Date()));
    const assignment = await prisma.assignment.create({
      data: { driverId: louis.id, truckId: truck.id, startAt: new Date(midnight.getTime() - 86_400_000), endAt: new Date(midnight.getTime() + 2 * 86_400_000), status: 'ACTIVE' },
    });
    const session = await prisma.dutySession.create({ data: { driverId: louis.id, assignmentId: assignment.id, deviceId: phone.id } });
    const now = Date.now();
    const mission = await prisma.mission.create({
      data: {
        reference: `T-${run}-GPS`, clientId: client.id, driverId: louis.id, status: 'IN_PROGRESS', startedAt: new Date(now - 3_600_000),
        pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: new Date(now - 3_600_000), deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: new Date(now + 3_600_000),
        plannedKm: 300, plannedDays: 1, plannedTollsCents: 1500,
      },
    });
    // 100 positions sur toute l'heure de la mission, de ~278 m : ~27,8 km
    await prisma.gpsPosition.createMany({
      data: Array.from({ length: 100 }, (_, i) => ({
        dutySessionId: session.id, driverId: louis.id, latitude: 45 + i * 0.0025, longitude: 4.8, recordedAt: new Date(now - 3_600_000 + i * 36_000),
      })),
    });
    const started = [];
    /** Mission du même conducteur, commencée `hours` heures plus tôt puis livrée maintenant. */
    const deliver = async (data, hours = 0) => {
      const startedAt = new Date(now - hours * 3_600_000);
      const { id } = await prisma.mission.create({ data: {
        reference: `T-${run}-J${started.length}`, clientId: client.id, driverId: louis.id, status: 'IN_PROGRESS', startedAt,
        pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: startedAt, deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: new Date(now), plannedKm: 100, ...data,
      } });
      started.push(id);
      ok(await api('POST', `/me/missions/${id}/deliver`, { token }));
      return prisma.mission.findUniqueOrThrow({ where: { id } });
    };
    try {
      const delivered = ok(await api('POST', `/me/missions/${mission.id}/deliver`, { token }));
      assert.doesNotMatch(JSON.stringify(delivered), /plannedKm|actualKm|truckId|actualsFrozenAt|returnMode|returnLoadedKm/, 'rien de cela pour le conducteur');
      const row = await prisma.mission.findUniqueOrThrow({ where: { id: mission.id } });
      assert.ok(row.actualKm >= 26 && row.actualKm <= 29, `km GPS ${row.actualKm}`);
      assert.equal(row.actualDays, 1);
      assert.equal(row.truckId, truck.id);
      assert.equal(row.trailerId, null);
      assert.ok(row.actualsFrozenAt);
      assert.equal(row.plannedKm, 300, 'le prévu reste intact');
      assert.equal(row.actualTollsCents, null, 'le GPS ne connaît pas les péages : on garde le prévu');
      const list = await api('GET', '/me/missions', { token });
      assert.doesNotMatch(JSON.stringify(list.body), /plannedKm|actualKm|plannedDays|costCalculationId|returnMode|returnLoadedKm/);
      // Le bureau le voit, et peut le corriger
      const office = ok(await api('GET', `/missions/${mission.id}`, { token: tokens.exploitation }));
      assert.equal(office.actualKm, row.actualKm);

      // Jours : le prévu couvre aussi le retour, il ne cède que devant une mission plus longue ; « 0 jour » reste 0
      const pending = async (id) => (await get('period=month')).notInvoiced.missions.find((m) => m.id === id);
      const [none, late, two] = [await deliver({ plannedDays: 0 }), await deliver({ plannedDays: 1 }, 72), await deliver({ plannedDays: 2 })];
      assert.deepEqual([none.actualDays, two.actualDays], [null, null], 'les jours prévus ne sont plus écrasés');
      assert.equal(late.actualDays, 3, 'quatre jours de calendrier, dont aujourd’hui déjà compté par la mission précédente');
      const priced = async (m, actualDays) => {
        ok(await api('PATCH', `/missions/${m.id}/transport`, { token: tokens.compta, body: { actualDays } }));
        return (await pending(m.id)).costCents;
      };
      const kept = (await pending(two.id)).costCents;
      const oneDay = await priced(two, 1);
      assert.ok(kept > oneDay, 'deux jours coûtent plus qu’un');
      assert.equal(await priced(two, 2), kept, 'le coût retient les deux jours prévus');
      // Sans jours prévus : la journée n'est pas comptée une seconde fois pour le même camion
      assert.equal((await deliver({ plannedDays: null })).actualDays, 0);

      // GPS coupé en route : les km relevés ne passent plus pour le réel, et l'écran le dit
      await prisma.gpsPosition.deleteMany({ where: { dutySessionId: session.id } });
      await prisma.gpsPosition.createMany({
        data: Array.from({ length: 300 }, (_, i) => i).filter((i) => i < 90 || i > 210).map((i) => ({
          dutySessionId: session.id, driverId: louis.id, latitude: 45 + i * 0.012, longitude: 5, recordedAt: new Date(now - 18_000_000 + i * 60_000),
        })),
      });
      const cut = await deliver({ plannedKm: 400, plannedDays: 1 }, 5);
      assert.deepEqual([cut.actualKm, cut.gpsPartialKm > 200 && cut.gpsPartialKm < 250], [null, true]);
      const doubt = await pending(cut.id);
      assert.match(doubt.costNote, /km à vérifier : GPS coupé en route, 2\d\d km relevés, les 400 km prévus sont comptés/);
      assert.equal(doubt.transport.gpsPartialKm, cut.gpsPartialKm);
      assert.doesNotMatch(JSON.stringify((await api('GET', '/me/missions', { token })).body), /gpsPartialKm/);
      const blank = await deliver({ plannedKm: null, plannedDays: 1 }, 5);
      assert.deepEqual([(await pending(blank.id)).costStatus, /km à saisir/.test((await pending(blank.id)).costNote)], ['MISSING', true], 'sans km prévus, rien n’est inventé');
      // Corrigé au bureau : il n'y a plus rien à vérifier
      ok(await api('PATCH', `/missions/${cut.id}/transport`, { token: tokens.exploitation, body: { actualKm: 399 } }));
      const fixed = await pending(cut.id);
      assert.deepEqual([fixed.costNote, fixed.transport.actualKm, fixed.transport.gpsPartialKm], [null, 399, null]);

      // Une heure de « Pause », camion immobile, et des km prévus trop larges : les km du GPS sont les bons
      const minutes = (i) => new Date(now - 18_000_000 + i * 60_000);
      await prisma.gpsPosition.deleteMany({ where: { dutySessionId: session.id } });
      await prisma.gpsPosition.createMany({
        data: Array.from({ length: 300 }, (_, i) => i).filter((i) => i < 120 || i > 180).map((i) => ({
          dutySessionId: session.id, driverId: louis.id, latitude: 45 + (i < 120 ? i : i - 62) * 0.012, longitude: 5, recordedAt: minutes(i),
        })),
      });
      assert.equal((await deliver({ plannedKm: 400, plannedDays: 1 }, 5)).actualKm, null, 'une heure sans GPS, sans explication');
      await prisma.dutyPause.create({ data: { dutySessionId: session.id, startedAt: minutes(120), endedAt: minutes(180) } });
      const rested = await deliver({ plannedKm: 400, plannedDays: 1 }, 5);
      assert.deepEqual([rested.actualKm > 300 && rested.actualKm < 330, rested.gpsPartialKm], [true, null]);
    } finally {
      await prisma.mission.deleteMany({ where: { id: { in: [...started, mission.id] } } });
      await prisma.gpsPosition.deleteMany({ where: { dutySessionId: session.id } });
      await prisma.dutySession.update({ where: { id: session.id }, data: { status: 'ENDED', endedAt: new Date() } });
      await prisma.dutySession.delete({ where: { id: session.id } });
      await prisma.assignment.delete({ where: { id: assignment.id } });
      await prisma.vehicleCostSheet.deleteMany({ where: { truckId: truck.id } });
      await prisma.truck.delete({ where: { id: truck.id } });
    }
  });

  test('un calcul de trajet choisi pour la mission reprend ses km, jours et péages', async () => {
    const client = await prisma.client.findFirstOrThrow({ where: { isActive: true } });
    const truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
    const driver = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const saved = ok(await api('POST', '/cost/calculations', {
      token: tokens.compta,
      body: { origin: 'Lyon', destination: 'Dijon', truckId: truck.id, driverId: driver.id, returnMode: 'VIDE', outKm: 190, returnKm: 190, outDays: 1, returnDays: 0, tollsCents: 1800, returnTollsCents: 1800, extraFeesCents: 500, year: 2026 },
    }), 201);
    const at = '2026-12-30T08:00:00+01:00';
    const created = ok(await api('POST', '/missions', {
      token: tokens.exploitation,
      body: { clientId: client.id, pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: at, deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: '2026-12-30T17:00:00+01:00', costCalculationId: saved.id },
    }), 201);
    assert.equal(created.plannedKm, 190, 'les km de l’aller : le retour est ajouté par le mode, pas compté deux fois');
    assert.equal(created.returnMode, 'VIDE');
    assert.equal(created.plannedDays, 1);
    assert.equal(created.plannedTollsCents, 1800 + 1800 + 500, 'péages aller-retour et frais spécifiques');
    // Une valeur saisie l'emporte sur celle du calcul
    const other = ok(await api('POST', '/missions', {
      token: tokens.exploitation,
      body: { clientId: client.id, pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: at, deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: '2026-12-30T17:00:00+01:00', costCalculationId: saved.id, plannedKm: 400 },
    }), 201);
    assert.equal(other.plannedKm, 400);
    // Le mode de retour du calcul est repris ; retour chargé : les km de l'autre chargement aussi
    const charged = ok(await api('POST', '/cost/calculations', {
      token: tokens.compta,
      body: { origin: 'Lyon', destination: 'Dijon', truckId: truck.id, driverId: driver.id, returnMode: 'CHARGE', outKm: 190, returnKm: 190, outDays: 1, returnDays: 0, otherKm: 120, year: 2026 },
    }), 201);
    const chargedMission = ok(await api('POST', '/missions', {
      token: tokens.exploitation,
      body: { clientId: client.id, pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: at, deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: '2026-12-30T17:00:00+01:00', costCalculationId: charged.id },
    }), 201);
    assert.deepEqual([chargedMission.plannedKm, chargedMission.returnMode, chargedMission.returnLoadedKm], [190, 'CHARGE', 120]);
    assert.equal(other.plannedDays, 1);
    assert.equal((await api('POST', '/missions', { token: tokens.exploitation, body: { clientId: client.id, pickupAddress: 'a', pickupCity: 'L', pickupAt: at, deliveryAddress: 'b', deliveryCity: 'D', deliveryAt: at, costCalculationId: '00000000-0000-4000-8000-0000000000ee' } })).status, 404);
  });
});

describe('retour dans le coût réel', () => {
  // CK 0,55 €/km (55 000 millièmes de centime), CC 190 €/j, CJ 140 €/j, péages 45 €, 1 jour : le cas de contrôle du client
  const rates = { days: 1, tollsCents: 4500, returnLoadedKm: null, ckMc: 55_000, ccCentsPerDay: 19_000, cjCentsPerDay: 14_000, emptyKmRatePpm: 150_000 };

  test('cas de contrôle : 68 km d’aller et retour à vide (136 km) = 449,80 €', () => {
    const trip = missionTrip({ ...rates, km: 68, returnMode: 'VIDE' });
    assert.equal(trip.total.totalCents, 44_980); // 136 x 0,55 = 74,80 + 190 + 140 + 45
    assert.deepEqual([trip.total.km, trip.emptyKm, trip.total.ckCents], [136, 68, 7480]);
  });

  test('taux moyen : km totaux = km en charge / (1 - taux) ; retour chargé : coût réparti au prorata des km', () => {
    const rate = missionTrip({ ...rates, km: 68, returnMode: 'TAUX_MOYEN' });
    assert.deepEqual([rate.total.km, rate.emptyKm], [80, 12]); // 68 / 0,85 = 80
    assert.equal(rate.total.totalCents, 41_900); // 80 x 0,55 = 44 + 190 + 140 + 45
    const half = missionTrip({ ...rates, km: 68, returnMode: 'CHARGE' }); // autre chargement de même longueur : moitié-moitié
    assert.equal(half.total.totalCents, 22_490);
    assert.equal(half.emptyKm, 0, 'aucun km à vide en retour chargé');
    const third = missionTrip({ ...rates, km: 68, returnMode: 'CHARGE', returnLoadedKm: 136 }); // 68 / (68 + 136) du coût de l'aller-retour
    assert.equal(third.total.totalCents, 14_993);
  });

  test('cohérence avec le prix de revient : une mission créée depuis un calcul de trajet coûte le total du calcul, dans les trois modes', async () => {
    const client = await prisma.client.findFirstOrThrow({ where: { isActive: true } });
    const truck = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
    const driver = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const settings = await prisma.costYearSettings.findUniqueOrThrow({ where: { year: 2026 } });
    const at = '2026-12-30T08:00:00+01:00';
    for (const returnMode of ['VIDE', 'TAUX_MOYEN', 'CHARGE']) {
      const calc = ok(await api('POST', '/cost/calculations', {
        token: tokens.compta,
        body: { origin: 'Lyon', destination: 'Dijon', truckId: truck.id, driverId: driver.id, returnMode, outKm: 190, returnKm: 190, outDays: 1, returnDays: 1, tollsCents: 1800, returnTollsCents: 1800, extraFeesCents: 500, otherKm: 120, year: 2026 },
      }), 201);
      const mission = ok(await api('POST', '/missions', {
        token: tokens.exploitation,
        body: { clientId: client.id, pickupAddress: 'a', pickupCity: 'Lyon', pickupAt: at, deliveryAddress: 'b', deliveryCity: 'Dijon', deliveryAt: '2026-12-30T17:00:00+01:00', costCalculationId: calc.id },
      }), 201);
      assert.equal(mission.returnMode, returnMode);
      const { rates } = calc.result ?? calc;
      const again = missionTrip({
        km: mission.plannedKm, days: mission.plannedDays, tollsCents: mission.plannedTollsCents, returnMode, returnLoadedKm: mission.returnLoadedKm,
        ckMc: rates.ckMc, ccCentsPerDay: rates.ccCentsPerDay, cjCentsPerDay: rates.cjCentsPerDay, emptyKmRatePpm: settings.emptyKmRatePpm,
      });
      // Exact à vide et au taux moyen ; en retour chargé, la mission répartit péages et frais ensemble : un centime d'arrondi au plus
      const gap = Math.abs(again.total.totalCents - (calc.result ?? calc).trip.total.totalCents);
      assert.ok(gap <= (returnMode === 'CHARGE' ? 1 : 0), `${returnMode} : le résultat de gestion refait le total du prix de revient (écart ${gap} c)`);
      await prisma.mission.delete({ where: { id: mission.id } });
    }
  });

  test('sur une mission, le mode de retour change le coût et la ligne « retour » de l’écran ; le retour repose sur les km d’aller', async () => {
    const month = await get('period=month');
    const base = month.byMission.find((m) => m.costStatus === 'OK' && m.basis === 'REEL' && m.transport.returnMode === 'VIDE');
    assert.ok(base, 'une mission chiffrée au réel');
    // Les km GPS s'arrêtent à la livraison : le retour est ajouté par le mode, sans toucher aux km réels
    assert.equal(base.km, base.transport.actualKm);
    assert.deepEqual([base.returnMode, base.returnKm, base.totalKm], ['VIDE', base.km, 2 * base.km]);
    const mode = async (body) => {
      ok(await api('PATCH', `/missions/${base.id}/transport`, { token: tokens.compta, body }));
      return (await get('period=month')).byMission.find((m) => m.id === base.id);
    };
    try {
      const taux = await mode({ returnMode: 'TAUX_MOYEN' });
      assert.equal(taux.returnRatePpm, 150_000);
      assert.equal(taux.totalKm, taux.km + taux.returnKm);
      assert.equal(taux.returnKm, Math.round((taux.km * 150_000) / 850_000));
      const half = await mode({ returnMode: 'CHARGE', returnLoadedKm: null });
      assert.equal(half.returnKm, 0);
      assert.ok(Math.abs(half.costCents * 2 - base.costCents) <= 4, `moitié du coût à vide : ${half.costCents} x 2 ~ ${base.costCents}`);
      const third = await mode({ returnMode: 'CHARGE', returnLoadedKm: 2 * base.km }); // km / (km + 2 km) = un tiers
      assert.ok(Math.abs(third.costCents * 3 - base.costCents) <= 6, `tiers du coût à vide : ${third.costCents} x 3 ~ ${base.costCents}`);
      assert.ok(base.costCents > taux.costCents && taux.costCents > half.costCents && half.costCents > third.costCents, 'à vide > taux moyen > chargé');
      assert.equal(taux.transport.returnMode, 'TAUX_MOYEN', 'la compta voit le mode pour le corriger');
      // Un mode inconnu est refusé ; un `null` n'efface pas le mode (toujours renseigné)
      assert.equal((await api('PATCH', `/missions/${base.id}/transport`, { token: tokens.compta, body: { returnMode: 'AUTRE' } })).status, 400);
      assert.equal((await mode({ returnMode: null })).transport.returnMode, 'CHARGE');
    } finally {
      await prisma.mission.update({ where: { id: base.id }, data: { returnMode: 'VIDE', returnLoadedKm: null } });
    }
    const back = (await get('period=month')).byMission.find((m) => m.id === base.id);
    assert.equal(back.costCents, base.costCents, 'retour à vide rétabli : même coût');
  });
});

describe('montants en HT, mention et tendance', () => {
  test('la mention sur le carburant et les péages accompagne chaque réponse', async () => {
    const data = await get('period=month');
    assert.equal(data.estimateNote, 'Carburant et péages : estimés ; le relevé de carte carburant les remplacera.');
    assert.match(data.disclaimer, /ne remplace pas la comptabilité officielle/);
  });

  test('notes de frais parking et autre : HT = TTC - TVA de la note, sinon TTC / 1,2 signalé « estimé »', async () => {
    const marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    // Un jour ancien, sans aucune autre activité : seules ces notes comptent
    const spentAt = new Date('2020-03-10T00:00:00Z');
    const base = { driverId: marc.id, spentAt, status: 'APPROVED' };
    const withVat = await prisma.expense.create({ data: { ...base, category: 'PARKING', amountTtc: 120, vatAmount: 20 } });
    const without = await prisma.expense.create({ data: { ...base, category: 'AUTRE', amountTtc: 36 } });
    const fuel = await prisma.expense.create({ data: { ...base, category: 'CARBURANT', amountTtc: 240, vatAmount: 40 } });
    try {
      const data = await get('period=day&date=2020-03-10');
      assert.equal(data.costs.expensesCents, 10_000 + 3_000, '100 € (120 - 20 de TVA) + 36 / 1,2 = 30 €');
      assert.equal(data.estimatedHtExpenses, 1);
      assert.ok(data.warnings.some((w) => /sans TVA saisie/.test(w)));
      assert.equal(data.includedExpensesCents, 20_000, 'le carburant, déjà estimé, est lui aussi en HT et n’est pas ajouté');
    } finally {
      await prisma.expense.deleteMany({ where: { id: { in: [withVat.id, without.id, fuel.id] } } });
    }
  });

  test('la compta complète la TVA en validant une note ; elle ne dépasse pas le TTC', async () => {
    const marc = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'm.martin@convoi.example' } } });
    const note = await prisma.expense.create({ data: { driverId: marc.id, spentAt: new Date('2020-03-11T00:00:00Z'), category: 'PARKING', amountTtc: 60 } });
    try {
      assert.equal((await api('POST', `/expenses/${note.id}/approve`, { token: tokens.compta, body: { vatAmount: 61 } })).status, 400);
      const approved = ok(await api('POST', `/expenses/${note.id}/approve`, { token: tokens.compta, body: { vatAmount: 10 } }));
      assert.equal(approved.status, 'APPROVED');
      assert.equal(Number(approved.vatAmount), 10);
      const data = await get('period=day&date=2020-03-11');
      assert.equal(data.costs.expensesCents, 5_000);
      assert.equal(data.estimatedHtExpenses, 0);
    } finally {
      await prisma.expense.delete({ where: { id: note.id } });
    }
    // Sans corps, la validation reste possible (l'application et l'écran actuels n'envoient rien)
    const plain = await prisma.expense.create({ data: { driverId: marc.id, spentAt: new Date('2020-03-12T00:00:00Z'), category: 'PARKING', amountTtc: 12 } });
    try {
      assert.equal((await api('POST', `/expenses/${plain.id}/approve`, { token: tokens.compta })).status, 200);
    } finally {
      await prisma.expense.delete({ where: { id: plain.id } });
    }
  });

  test('encaissé et reste à encaisser en HT : le règlement TTC est ramené au taux de sa facture', async () => {
    const period = periodOf('month', new Date());
    const payments = await prisma.payment.findMany({ where: { paidOn: { gte: period.from, lte: period.to } }, include: { invoice: { select: { totalHt: true, totalTtc: true } } } });
    assert.ok(payments.length > 0, 'la démonstration contient des règlements');
    const expected = payments.reduce((sum, p) => sum + Math.round(Number(p.amount) * 100 * (Number(p.invoice.totalHt) / Number(p.invoice.totalTtc))), 0);
    const data = await get('period=month');
    assert.ok(Math.abs(data.cash.collectedCents - expected) <= payments.length, `${data.cash.collectedCents} ≈ ${expected}`);
    const ttc = payments.reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0);
    assert.ok(data.cash.collectedCents < ttc, 'le HT est inférieur au TTC versé');
  });

  test('tendance : six semaines par défaut, jamais avant la première activité ; réservée à la compta et à l’administration', async () => {
    const trend = ok(await api('GET', '/profitability/trend', { token: tokens.compta }));
    assert.equal(trend.kind, 'week');
    assert.ok(trend.points.length >= 1 && trend.points.length <= 6);
    const week = await get('period=week');
    const last = trend.points.at(-1);
    assert.equal(last.from, week.period.from);
    assert.equal(last.resultCents, week.resultCents);
    assert.equal(last.costCents, week.costs.totalCents);
    assert.deepEqual(trend.points.map((p) => p.from), [...trend.points.map((p) => p.from)].sort(), 'dans l’ordre du temps');
    // La démonstration commence il y a trois semaines : pas de semaine de zéros avant
    const first = await prisma.mission.aggregate({ where: { status: { in: ['IN_PROGRESS', 'DELIVERED'] } }, _min: { pickupAt: true } });
    const firstWeek = periodOf('week', new Date(`${first._min.pickupAt.toISOString().slice(0, 10)}T00:00:00Z`)).from.toISOString().slice(0, 10);
    assert.ok(trend.points[0].from >= firstWeek, `${trend.points[0].from} >= ${firstWeek}`);
    // Une date future est ramenée à aujourd'hui ; un autre pas est possible
    assert.equal(ok(await api('GET', '/profitability/trend?date=2030-01-01', { token: tokens.compta })).points.at(-1).from, last.from);
    const months = ok(await api('GET', '/profitability/trend?period=month', { token: tokens.compta }));
    assert.equal(months.points.at(-1).resultCents, (await get('period=month')).resultCents);
    assert.equal((await api('GET', '/profitability/trend', { token: tokens.admin })).status, 200);
    for (const name of ['exploitation', 'rh', 'parc']) assert.equal((await api('GET', '/profitability/trend', { token: tokens[name] })).status, 403, name);
    assert.equal((await api('GET', '/profitability/trend?period=trimestre', { token: tokens.compta })).status, 400);
  });

  test('chaque mission de l’écran porte son transport prévu et réel, pour la corriger', async () => {
    const data = await get('period=month');
    const row = data.byMission[0];
    assert.ok(row.transport && 'plannedKm' in row.transport && 'actualKm' in row.transport && 'costCalculationId' in row.transport);
    for (const m of data.notInvoiced.missions) assert.ok(m.transport);
  });
});
