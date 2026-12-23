// Bandeau « Connexion perdue » : le bureau ne doit jamais croire que tout va bien quand plus rien n'arrive.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beat } from '../src/connection.ts';

/** Fait battre la surveillance ; `reads` donne l'heure de la dernière lecture réussie à chaque battement. */
function run(reads, exploitation) {
  let watch = { at: 0, beats: 0 };
  return reads.map((at) => {
    const step = beat(watch, at, exploitation);
    watch = step.watch;
    return step;
  });
}
const same = (n, at) => Array(n).fill(at);

test('une lecture par battement : jamais de bandeau ni de son', () => {
  for (const step of run([1, 2, 3, 4, 5, 6, 7, 8], true)) assert.deepEqual([step.lost, step.sound, step.retry], [false, false, false]);
});

test('exploitation : prévenue au bout de 15 s, son à la coupure puis chaque minute', () => {
  const steps = run([1, ...same(28, 1)], true).slice(1);
  assert.deepEqual(steps.map((s) => s.lost).indexOf(true), 2, 'troisième battement');
  assert.ok(steps.slice(2).every((s) => s.lost), 'le bandeau reste');
  assert.deepEqual(steps.flatMap((s, i) => (s.sound ? [i + 1] : [])), [3, 15, 27]);
  assert.deepEqual(steps.flatMap((s, i) => (s.retry ? [i + 1] : [])).slice(0, 3), [3, 6, 9], 'nouvel essai toutes les 15 s');
});

test('autres rôles : une lecture toutes les 20 s ne déclenche rien, une minute de silence si', () => {
  assert.ok(run([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4], false).every((s) => !s.lost));
  const steps = run([1, ...same(40, 1)], false).slice(1);
  assert.equal(steps.findIndex((s) => s.lost), 11);
  assert.equal(steps.filter((s) => s.sound).length, 1, 'un seul son');
});

test('page ouverte pendant la coupure (aucune lecture réussie) : prévenue aussi', () => {
  assert.equal(run(same(5, 0), true).findIndex((s) => s.lost), 2);
});

test('retour de la liaison : le bandeau part au premier battement, et une nouvelle coupure se revoit', () => {
  const steps = run([1, 1, 1, 1, 1, 2, 3, 3, 3, 3], true);
  assert.deepEqual(steps.map((s) => s.lost), [false, false, false, true, true, false, false, false, false, true]);
});
