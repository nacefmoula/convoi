// Aperçu des montants d'un devis ou d'une facture : au centime près ce que l'API enregistre.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentTotals, lineTotal } from '../src/amounts.ts';

test('la moitié de centime monte, comme dans l’API', () => {
  assert.equal(lineTotal({ quantity: 1.05, unitPriceHt: 17.9 }), 18.8); // 18,795 : en nombres à virgule, 18,79
  assert.equal(lineTotal({ quantity: '1.05', unitPriceHt: '17.90' }), 18.8);
  assert.equal(lineTotal({ quantity: 3, unitPriceHt: 0.1 }), 0.3);
  assert.equal(lineTotal({ quantity: 999_999, unitPriceHt: 9_999_999 }), 9_999_989_000_001);
});
test('ligne vide ou en cours de saisie : zéro', () => {
  for (const line of [undefined, {}, { quantity: 1, unitPriceHt: undefined }, { quantity: null, unitPriceHt: 5 }]) assert.equal(lineTotal(line), 0);
});
test('la TVA se calcule sur la somme des lignes de chaque taux', () => {
  const lines = [{ quantity: 1, unitPriceHt: 0.03, vatRate: 20 }, { quantity: 1, unitPriceHt: 0.03, vatRate: 20 }, { quantity: 1, unitPriceHt: 100, vatRate: 5.5 }, undefined];
  assert.deepEqual(documentTotals(lines), { ht: 100.06, vat: 5.51, ttc: 105.57 });
  assert.deepEqual(documentTotals([]), { ht: 0, vat: 0, ttc: 0 });
});
