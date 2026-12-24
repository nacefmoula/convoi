// Contrôle du code : dans une transaction, rien ne doit demander une deuxième connexion à la base. Sinon, assez de demandes simultanées
// prennent toutes les connexions et s'attendent les unes les autres (l'API reste figée, puis tout échoue).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../src', import.meta.url));
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.ts'));

/** Vrai pour une fonction qui travaille dans une transaction : elle en reçoit le client, toujours nommé `tx`. */
const usesTransaction = (node) => ts.isFunctionLike(node) && node.parameters.some((p) => p.name.getText().replace('?', '') === 'tx' && !p.initializer && !p.questionToken);

test('aucune lecture hors de la transaction pendant une transaction', () => {
  const found = [];
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node, inside) => {
      const within = inside || usesTransaction(node);
      if (within && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const call = node.expression.getText();
        const separate = /^this\.prisma\./.test(call) || (/^this\.settings\./.test(call) && !/\.save$/.test(call));
        if (separate && !node.arguments.some((a) => /\btx\b/.test(a.getText()))) found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${call}`);
      }
      ts.forEachChild(node, (child) => visit(child, within));
    };
    visit(source, false);
  }
  assert.deepEqual(found, []);
});
