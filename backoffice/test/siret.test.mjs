import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validSiret } from '../src/siret.ts';

test('SIRET : un chiffre mal recopié est repéré', () => {
  assert.equal(validSiret('732 829 320 00074'), true); // exemple de l'article « Système d'identification du répertoire des établissements »
  assert.equal(validSiret('73282932000074'), true);
  assert.equal(validSiret('73282932000084'), false);
  assert.equal(validSiret('37282932000074'), false, 'deux chiffres inversés');
  assert.equal(validSiret('7328293200007'), false);
  assert.equal(validSiret('7328293200007A'), false);
  assert.equal(validSiret('35600000000048'), true, 'La Poste, siège');
  assert.equal(validSiret('35600000009110'), true, 'La Poste, autre établissement : règle à part');
});
