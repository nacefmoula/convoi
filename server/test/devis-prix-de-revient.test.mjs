// Devis reliés à un calcul de trajet : prix de revient, marge, niveaux d'alerte, et PDF client sans aucun prix de revient.
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { after, before, describe, test } from 'node:test';
import { lineProfit, profitOf } from '../dist/modules/quotes/quote-profit.js';
import { api, login, prisma, run, startApi, stopApi } from './helpers.mjs';

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

/** Texte lisible d'un PDF : on décompresse les flux et on relit les chaînes affichées (en clair ou en hexadécimal). */
async function pdfText(response) {
  const bytes = Buffer.from(response);
  let all = bytes.toString('latin1');
  for (const match of bytes.toString('latin1').matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = bytes.indexOf('endstream', start);
    try {
      all += '\n' + inflateSync(bytes.subarray(start, end)).toString('latin1');
    } catch {
      // flux qui n'est pas compressé (police, image) : sans intérêt ici
    }
  }
  const pieces = [...all.matchAll(/<([0-9a-fA-F\s]+)>|\(((?:\\.|[^\\)])*)\)/g)].map((m) =>
    m[1] ? Buffer.from(m[1].replace(/\s/g, ''), 'hex').toString('latin1') : m[2],
  );
  return `${all}\n${pieces.join('')}`;
}

describe('marge d’une ligne de devis (calcul pur)', () => {
  test('rouge si négative, orange sous le seuil, sinon normale', () => {
    const alert = 100_000; // 10 %
    assert.deepEqual(profitOf(80_000, 100_000, alert), { costCents: 80_000, priceCents: 100_000, marginCents: 20_000, marginPercent: 20, level: 'OK' });
    assert.equal(profitOf(95_000, 100_000, alert).level, 'LOW'); // 5 % < 10 %
    assert.equal(profitOf(90_000, 100_000, alert).level, 'OK'); // pile au seuil : pas d'alerte
    assert.equal(profitOf(100_000, 100_000, alert).level, 'LOW'); // marge nulle : sous le seuil, pas négative
    const loss = profitOf(120_000, 100_000, alert);
    assert.deepEqual([loss.marginCents, loss.marginPercent, loss.level], [-20_000, -20, 'NEGATIVE']);
    assert.equal(profitOf(0, 0, alert).level, 'LOW'); // prix nul : pas de division par zéro
    assert.equal(profitOf(0, 0, alert).marginPercent, null);
    assert.equal(profitOf(50_000, 100_000, 0).level, 'OK'); // seuil à 0 : seule la perte alerte
  });

  test('le coût d’un trajet est multiplié par la quantité, le prix aussi', () => {
    const profit = lineProfit({ quantity: 2.5, unitPriceHt: '400.10' }, 50_000, 100_000);
    assert.deepEqual([profit.priceCents, profit.costCents, profit.marginCents], [100_025, 125_000, -24_975]);
    assert.equal(profit.level, 'NEGATIVE');
  });
});

describe('devis : prix de revient et marge', () => {
  let compta, exploitation, client, calcA, calcB, quote;
  const TAG = `ZZ${run}`; // repérable dans un PDF s'il y fuyait

  const line = (extra = {}) => ({ designation: 'Transport de test', quantity: 1, unitPriceHt: 100, vatRate: 20, ...extra });
  const calculation = (label, totalCostCents) =>
    prisma.costCalculation.create({
      data: {
        label,
        origin: `${TAG}-DEPART`,
        destination: `${TAG}-ARRIVEE`,
        returnMode: 'VIDE',
        settingsYear: 2026,
        fuelPriceTtcMc: 174_500,
        fuelPriceNetMc: 130_170,
        totalCostCents,
        input: {},
        result: {},
      },
    });

  before(async () => {
    await startApi();
    compta = (await login('compta@convoi.example')).accessToken;
    exploitation = (await login('exploitation@convoi.example')).accessToken;
    client = ok(
      await api('POST', '/clients', { token: compta, body: { name: `Client devis ${run}`, address: '1 rue du Test', postalCode: '69400', city: 'Villefranche-sur-Saône' } }),
      201,
    );
    calcA = await calculation(`${TAG}-A`, 149_151); // 1 491,51 €
    calcB = await calculation(`${TAG}-B`, 50_000); // 500 €
  });

  after(async () => {
    await prisma?.quote.deleteMany({ where: { clientId: client?.id } });
    await prisma?.costCalculation.deleteMany({ where: { origin: `${TAG}-DEPART` } });
    await stopApi();
  });

  test('un devis relie ses lignes à des calculs et affiche prix de revient, prix et marge', async () => {
    quote = ok(
      await api('POST', '/quotes', {
        token: compta,
        body: {
          clientId: client.id,
          lines: [
            line({ designation: 'Villefranche-sur-Saône - Paris', unitPriceHt: 1800, costCalculationId: calcA.id }),
            line({ designation: 'Navette Lyon', quantity: 2, unitPriceHt: 400, costCalculationId: calcB.id }),
            line({ designation: 'Attente chargement', unitPriceHt: 60 }),
          ],
        },
      }),
      201,
    );
    const [paris, navette, attente] = quote.lines;
    assert.equal(paris.costCalculation.id, calcA.id);
    assert.deepEqual(
      [paris.profit.costCents, paris.profit.priceCents, paris.profit.marginCents, paris.profit.marginPercent, paris.profit.level],
      [149_151, 180_000, 30_849, 17.1, 'OK'],
    );
    // 2 trajets à 500 € de revient = 1 000 € ; vendus 2 × 400 € = 800 € : à perte
    assert.deepEqual([navette.profit.costCents, navette.profit.priceCents, navette.profit.marginCents, navette.profit.level], [100_000, 80_000, -20_000, 'NEGATIVE']);
    assert.equal(attente.profit, null);
    assert.equal(attente.costCalculation, null);

    // Total : seulement les lignes reliées (la 3e n'a pas de prix de revient)
    const p = quote.profitability;
    assert.deepEqual([p.costCents, p.priceCents, p.marginCents, p.linkedLines, p.totalLines], [249_151, 260_000, 10_849, 2, 3]);
    assert.equal(p.marginPercent, 4.2);
    assert.ok(Number.isInteger(p.alertPpm));
    assert.equal(p.level, p.alertPpm > 41_730 ? 'LOW' : 'OK'); // 4,17 % de marge
    assert.equal(Number(quote.totalHt), 1800 + 800 + 60, 'les totaux du devis ne dépendent pas du lien');

    const again = ok(await api('GET', `/quotes/${quote.id}`, { token: compta }));
    assert.deepEqual(again.profitability, p);
  });

  test('devis sans calcul relié : pas de marge affichée', async () => {
    const plain = ok(await api('POST', '/quotes', { token: compta, body: { clientId: client.id, lines: [line()] } }), 201);
    assert.equal(plain.profitability, null);
    assert.equal(plain.lines[0].profit, null);
  });

  test('un calcul inconnu ou mal écrit est refusé', async () => {
    const body = (id) => ({ clientId: client.id, lines: [line({ costCalculationId: id })] });
    assert.equal((await api('POST', '/quotes', { token: compta, body: body('7c1f3f0e-1111-4111-8111-111111111111') })).status, 400);
    assert.equal((await api('POST', '/quotes', { token: compta, body: body('pas-un-uuid') })).status, 400);
    assert.equal((await api('PATCH', `/quotes/${quote.id}`, { token: compta, body: { lines: body('7c1f3f0e-1111-4111-8111-111111111111').lines } })).status, 400);
  });

  test('le prix de revient n’est visible que de SUPER_ADMIN et COMPTA', async () => {
    assert.equal((await api('GET', `/quotes/${quote.id}`, { token: exploitation })).status, 403);
    assert.equal((await api('GET', `/quotes/${quote.id}/pdf`, { token: exploitation })).status, 403);
    assert.equal((await api('GET', `/quotes/${quote.id}`)).status, 401);
  });

  test('le PDF envoyé au client ne contient JAMAIS le prix de revient', async () => {
    const response = await fetch(`http://127.0.0.1:${process.env.TEST_PORT ?? 3999}/api/quotes/${quote.id}/pdf`, { headers: { Authorization: `Bearer ${compta}` } });
    assert.equal(response.status, 200);
    const text = await pdfText(await response.arrayBuffer());
    // Contrôle : le PDF est bien lisible (sinon l'absence ci-dessous ne prouverait rien)
    for (const wanted of ['Navette Lyon', 'Attente chargement', 'DEVIS']) assert.ok(text.includes(wanted), `« ${wanted} » devrait figurer dans le PDF`);
    // Rien du calcul : coût, marge, libellé, trajet du calcul, vocabulaire interne
    const forbidden = ['491,51', '1491.51', '149151', '108,49', '308,49', TAG, 'DEPART', 'ARRIVEE', 'revient', 'Revient', 'marge', 'Marge', 'costCalculation'];
    for (const word of forbidden) assert.ok(!text.includes(word), `« ${word} » ne doit pas figurer dans le PDF du client : …${text.slice(Math.max(0, text.indexOf(word) - 60), text.indexOf(word) + 60)}…`);
  });

  test('l’envoi par e-mail joint le même PDF : la réponse ne montre aucun coût', async () => {
    // Autre devis : l'envoi le fait passer à « envoyé », donc non modifiable
    const other = ok(await api('POST', '/quotes', { token: compta, body: { clientId: client.id, lines: [line({ costCalculationId: calcB.id })] } }), 201);
    const sent = await api('POST', `/quotes/${other.id}/send`, { token: compta, body: { to: `client-${run}@example.com` } });
    if (sent.status === 200) assert.ok(!JSON.stringify(sent.body).includes('costCents'));
    else assert.ok(sent.status >= 400, 'Mailpit absent : l’envoi échoue sans effet sur le reste');
  });

  test('un calcul relié à un devis ne se supprime pas ; libéré, il se supprime', async () => {
    const refused = await api('DELETE', `/cost/calculations/${calcA.id}`, { token: compta });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.message, /relié à un devis/);

    // On retire le lien (les lignes remplacent les précédentes) : le devis n'a plus de marge sur cette ligne
    const unlinked = ok(
      await api('PATCH', `/quotes/${quote.id}`, {
        token: compta,
        body: { lines: [line({ designation: 'Villefranche-sur-Saône - Paris', unitPriceHt: 1800 }), line({ designation: 'Navette Lyon', quantity: 2, unitPriceHt: 400, costCalculationId: calcB.id })] },
      }),
    );
    assert.equal(unlinked.profitability.linkedLines, 1);
    assert.equal(unlinked.profitability.level, 'NEGATIVE');
    ok(await api('DELETE', `/cost/calculations/${calcA.id}`, { token: compta }), 204);
  });

  test('conversion en facture : le lien et le prix de revient ne suivent pas', async () => {
    ok(await api('POST', `/quotes/${quote.id}/status`, { token: compta, body: { status: 'SENT' } }));
    ok(await api('POST', `/quotes/${quote.id}/status`, { token: compta, body: { status: 'ACCEPTED' } }));
    const invoice = ok(await api('POST', `/quotes/${quote.id}/convert`, { token: compta }), 201);
    assert.equal(invoice.lines.length, 2);
    const json = JSON.stringify(invoice);
    assert.ok(!json.includes('costCalculation') && !json.includes('profit') && !json.includes(TAG), 'la facture ne porte aucun prix de revient');
    // Le devis converti garde son lien (historique interne)
    assert.equal(ok(await api('GET', `/quotes/${quote.id}`, { token: compta })).profitability.linkedLines, 1);
    // Et le calcul reste protégé tant que ce devis existe
    assert.equal((await api('DELETE', `/cost/calculations/${calcB.id}`, { token: compta })).status, 409);
    await prisma.invoice.deleteMany({ where: { quoteId: quote.id } });
  });
});
