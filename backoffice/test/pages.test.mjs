// Liste paginée : la dernière page peut se vider pendant qu'on la lit (élément supprimé ou traité).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageWithin } from '../src/paging.ts';

test('la page demandée existe : on y reste', () => {
  assert.equal(pageWithin(2, 20, 40), 2);
  assert.equal(pageWithin(3, 20, 41), 3);
});
test('la dernière page s’est vidée : la dernière qui existe', () => {
  assert.equal(pageWithin(3, 20, 40), 2);
  assert.equal(pageWithin(9, 10, 1), 1);
});
test('liste vide ou total pas encore connu : jamais de page 0', () => {
  assert.equal(pageWithin(2, 20, 0), 1);
  assert.equal(pageWithin(4, 20, undefined), 4);
});
