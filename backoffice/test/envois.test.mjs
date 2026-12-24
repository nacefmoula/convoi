// Envoi refait après une réponse perdue : le même identifiant tant que le contenu est le même, pour que l'API n'enregistre pas deux fois.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, lostWrite } from '../src/answer.ts';
import { sendIds } from '../src/sending.ts';

const ids = () => {
  let n = 0;
  return sendIds(() => `id-${++n}`);
};

test('même contenu : même identifiant ; contenu changé : un autre', () => {
  const send = ids();
  assert.equal(send.of({ amount: 400 }), 'id-1');
  assert.equal(send.of({ amount: 400 }), 'id-1');
  assert.equal(send.of({ amount: 450 }), 'id-2');
});
test('nouvelle saisie : le même contenu est un autre enregistrement', () => {
  const send = ids();
  send.of({ amount: 400 });
  send.reset();
  assert.equal(send.of({ amount: 400 }), 'id-2');
});
test('un autre fichier est un autre contenu', () => {
  const send = ids();
  const file = (text) => new File([text], 'ticket.jpg', { lastModified: 1 });
  assert.equal(send.of({ file: file('a') }), 'id-1');
  assert.equal(send.of({ file: file('a') }), 'id-1');
  assert.equal(send.of({ file: file('ab') }), 'id-2');
});
test('réponse perdue : « peut-être fait », jamais « réessayez » ; un refus de l’API garde son texte', () => {
  assert.match(lostWrite(new ApiError(0, 'Connexion impossible')), /peut-être fait/);
  assert.equal(lostWrite(new ApiError(409, 'Déjà payé')), undefined);
  assert.equal(lostWrite(new ApiError(0, 'Pas de connexion', { code: 'NOT_SENT' })), undefined);
  assert.equal(lostWrite(new Error('x')), undefined);
});
