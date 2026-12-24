// Mission et transport modifiés au bureau : ce que quelqu'un d'autre (collègue, conducteur qui livre) a changé entre-temps n'est jamais remis à l'ancienne valeur.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missionChanges, transportBody, transportChanges, transportForm } from '../src/transport.ts';

const mission = { plannedKm: 200, plannedKmSource: 'ROUTE', plannedDays: 1, plannedTollsCents: 4800, actualKm: null, actualDays: 1, returnMode: 'VIDE', loadingMeters: '6.80' };
const opened = transportForm(mission);

test('péages seuls : ni les km ni les jours réels ne partent', () => {
  assert.deepEqual(transportChanges(opened, { ...opened, plannedTolls: 50.1 }), { plannedTollsCents: 5010 });
  assert.deepEqual(transportChanges(opened, { ...opened }), {});
});
test('champ vidé : effacé ; km modifiés : « saisis »', () => {
  assert.deepEqual(transportChanges(opened, { ...opened, actualDays: null }), { actualDays: null });
  assert.deepEqual(transportChanges(opened, { ...opened, plannedKm: 210 }), { plannedKm: 210, plannedKmSource: 'MANUAL' });
  assert.deepEqual(transportChanges(opened, { ...opened, plannedKm: null }), { plannedKm: null, plannedKmSource: null });
});
test('le retour n’est plus chargé : les km de l’autre chargement sont effacés', () => {
  const loaded = transportForm({ ...mission, returnMode: 'CHARGE', returnLoadedKm: 120 });
  assert.deepEqual(transportChanges(loaded, { ...loaded, returnMode: 'VIDE' }), { returnMode: 'VIDE', returnLoadedKm: null });
});
test('mission : seule la consigne changée part', () => {
  const form = { ...opened, pickupAt: '2026-12-28T05:00:00.000Z', instructions: 'Quai 3' };
  assert.deepEqual(missionChanges(form, { ...form, instructions: 'Quai 12' }), { instructions: 'Quai 12' });
});
test('mission : les km voyagent avec leur origine', () => {
  assert.deepEqual(missionChanges(opened, { ...opened, plannedKm: 230 }), { plannedKm: 230, plannedKmSource: 'ROUTE' });
  assert.deepEqual(missionChanges(opened, { ...opened, plannedKmSource: 'MANUAL' }), { plannedKm: 200, plannedKmSource: 'MANUAL' });
});
test('calcul de trajet choisi : ce qui est déjà saisi est redonné, sinon l’API le remplacerait par le calcul', () => {
  assert.deepEqual(missionChanges(opened, { ...opened, costCalculationId: 'c1', plannedDays: null }), {
    costCalculationId: 'c1', plannedKm: 200, plannedKmSource: 'ROUTE', plannedDays: null, plannedTollsCents: 4800, returnMode: 'VIDE',
  });
});
test('nouvelle mission : péages en centimes, vides à null', () => {
  assert.deepEqual(transportBody({ goods: 'Bois', plannedTolls: 12.35 }), { goods: 'Bois', plannedTollsCents: 1235 });
  assert.deepEqual(transportBody({ plannedTolls: undefined }), { plannedTollsCents: null });
});
