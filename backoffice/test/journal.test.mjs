// Journal d'audit : des mots, des dates et des montants, pas les noms de l'API.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditField, auditValue } from '../src/audit.ts';

test('nom des champs : celui du formulaire, sans article ; inconnu, il reste visible', () => {
  assert.equal(auditField('firstName'), 'Prénom');
  assert.equal(auditField('dueDate'), 'Échéance');
  assert.equal(auditField('truckId'), 'Camion');
  assert.equal(auditField('isActive'), 'Actif');
  assert.equal(auditField('champInconnu'), 'champInconnu');
});
test('valeurs : oui / non, dates, montants, vide', () => {
  assert.equal(auditValue('isActive', false), 'Non');
  assert.equal(auditValue('expiresAt', '2027-09-14'), '14/09/2027');
  assert.equal(auditValue('paidOn', '2026-12-17T00:00:00.000Z'), '17/12/2026');
  assert.match(auditValue('closedAt', '2026-12-17T10:30:00.000Z'), /^17\/12\/2026 \d\d:30$/);
  assert.equal(auditValue('monthlyRentCents', 189000).replace(/\s/g, ' '), '1 890 €');
  assert.equal(auditValue('dueDate', null), '');
});
test('statuts traduits, listes et objets sans accolades', () => {
  const words = (key, code) => ({ status: { DRAFT: 'Brouillon' } })[key]?.[code];
  assert.equal(auditValue('status', 'DRAFT', words), 'Brouillon');
  assert.equal(auditValue('status', 'AUTRE', words), 'AUTRE');
  assert.equal(auditValue('lines', [{ designation: 'Lyon - Dijon', quantity: '1', unit: null }], words), 'Désignation : Lyon - Dijon ; Quantité : 1');
});
