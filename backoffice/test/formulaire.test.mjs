// Formulaires de modification : seul ce qui a été changé part à l'API (un km relevé entre-temps par un conducteur n'est pas effacé).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changed } from '../src/fields.ts';

test('rien de touché, rien d’envoyé ; vide et absent se valent', () => {
  assert.deepEqual(changed({ code: 'T-1', mileageKm: 120000, vin: null, id: 'x' }, { code: 'T-1', mileageKm: 120000, vin: '', model: undefined }), {});
});
test('champ changé ou vidé : envoyé seul', () => {
  assert.deepEqual(changed({ code: 'T-1', mileageKm: 120000, vin: 'ABC' }, { code: 'T-2', mileageKm: 120000, vin: '' }), { code: 'T-2', vin: null });
});
test('liste vidée (valeur absente) : effacée, pas oubliée', () => {
  assert.deepEqual(changed({ contractId: 'c1', label: 'x' }, { contractId: undefined, label: 'x' }), { contractId: null });
});
