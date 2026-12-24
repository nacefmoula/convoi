// Dates affichées : une date seule ne bouge pas, un instant est ramené au jour de Paris (audit : relances affichées à la veille entre minuit et 1 h).
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.TZ = 'Europe/Paris';
const { day, toDay } = await import('../src/format.ts');

test('date seule : le jour enregistré, été comme hiver', () => {
  assert.equal(day('2026-12-24T00:00:00.000Z'), '24/12/2026');
  assert.equal(day('2026-07-01T00:00:00.000Z'), '01/07/2026');
  assert.equal(day('2026-07-01'), '01/07/2026');
  assert.equal(day(null), '-');
});

test('instant juste après minuit : le jour de Paris, pas la veille', () => {
  assert.equal(day('2026-12-23T23:30:00.000Z'), '24/12/2026');
  assert.equal(day('2026-07-01T22:10:00.000Z'), '02/07/2026');
  assert.equal(toDay('2026-12-23T23:30:00.000Z'), '2026-12-24');
});
