// Relances des factures : niveaux, reste dû relu avant l'envoi, jamais deux fois le même niveau, litige, mise en demeure, prescription.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createServer } from 'node:net';
import { MAILPIT, api, device, login, pdf, pdfText, prisma, run, startApi, stopApi } from './helpers.mjs';

const DAY = 86_400_000;
const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });
const dayAt = (offset) => PARIS.format(new Date(Date.now() + offset * DAY));
const dateAt = (offset) => new Date(`${dayAt(offset)}T00:00:00Z`);

describe('relances des factures', () => {
  let admin, compta, exploitation, rh, parc, driver, contract;
  let n = 0;

  const ok = (response, status = 200) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body;
  };
  const refused = (response, status, pattern) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    if (pattern) assert.match(response.body.message, pattern);
    return response.body;
  };

  /** Facture émise de `ttc` €, échue depuis `late` jours, chez un client neuf. */
  async function invoice(late, { ttc = 1200, email = true } = {}) {
    const key = `${run}.${++n}`;
    const client = ok(await api('POST', '/clients', { token: compta, body: { name: `Client relance ${key}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon', ...(email ? { email: `client.${key}@exemple.test` } : {}) } }), 201);
    const draft = ok(await api('POST', '/invoices', { token: compta, body: { clientId: client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: ttc / 1.2, vatRate: 20 }] } }), 201);
    ok(await api('POST', `/invoices/${draft.id}/issue`, { token: compta }));
    await prisma.invoice.update({ where: { id: draft.id }, data: { dueDate: dateAt(-late), issueDate: dateAt(-late - 30) } });
    return { id: draft.id, clientId: client.id, email: client.email };
  }
  const view = async (id) => ok(await api('GET', `/reminders/invoices/${id}`, { token: compta }));
  /** Relance telle que l'écran la propose. */
  async function send(id, level, extra = {}) {
    const state = await view(id);
    const { subject, body } = state.levels[level - 1];
    return api('POST', `/reminders/invoices/${id}/send`, { token: compta, body: { level, subject, body, balanceDueCents: state.balanceDueCents, ...extra } });
  }
  const mails = async (to) => {
    const { messages } = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
    return Promise.all(messages.map(async (m) => (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()));
  };
  const settings = async (changes) => {
    const { defaults } = ok(await api('GET', '/settings/reminders', { token: admin }));
    return api('PUT', '/settings/reminders', { token: admin, body: { ...defaults, levels: defaults.levels.map(({ name: _, ...l }) => l), ...changes } });
  };

  before(async () => {
    await startApi();
    const names = ['admin', 'compta', 'exploitation', 'rh', 'parc'];
    [admin, compta, exploitation, rh, parc] = (await Promise.all(names.map((name) => login(`${name}@convoi.example`)))).map((s) => s.accessToken);
    driver = (await login('l.petit@convoi.example', { device: device(`relance-${run}`) })).accessToken;
  });
  after(stopApi);

  test('réservé à la compta et à l’administrateur ; les réglages à l’administrateur seul', async () => {
    const { id } = await invoice(5);
    for (const token of [exploitation, rh, parc, driver]) {
      for (const [method, path, body] of [
        ['GET', '/reminders'], ['GET', `/reminders/invoices/${id}`], ['POST', '/reminders/run'],
        ['POST', `/reminders/invoices/${id}/dispute`, { reason: 'x' }], ['GET', '/settings/reminders'],
      ]) refused(await api(method, path, { token, body }), 403);
    }
    ok(await api('GET', '/reminders', { token: admin }));
    refused(await api('GET', '/settings/reminders', { token: compta }), 403);
    refused(await api('GET', '/reminders'), 401);
  });

  test('par défaut : J+3, J+10, J+20, J+30, et aucun envoi automatique', async () => {
    const { values } = ok(await api('GET', '/settings/reminders', { token: admin }));
    assert.deepEqual(values.levels.map((l) => l.days), [3, 10, 20, 30]);
    assert.equal(values.automatic, false);
    refused(await api('POST', '/reminders/run', { token: compta }), 409, /désactivé/);
  });

  test('un niveau ne s’ouvre qu’à sa date, et la facture non échue n’apparaît pas', async () => {
    const early = await invoice(2);
    const state = await view(early.id);
    assert.equal(state.next.level, 1);
    assert.equal(state.next.ready, false);
    refused(await send(early.id, 1), 409, /3 jours de retard/);
    const future = await invoice(-5);
    const list = ok(await api('GET', '/reminders', { token: compta }));
    assert.ok(list.items.some((i) => i.id === early.id));
    assert.ok(!list.items.some((i) => i.id === future.id));
    refused(await send(future.id, 1), 409);
    assert.equal((await mails(early.email)).length, 0);
  });

  test('envoi validé : message relu, facture jointe, historique, jamais deux fois le même niveau', async () => {
    const { id, email } = await invoice(4);
    const ready = ok(await api('GET', '/reminders?view=READY', { token: compta }));
    assert.ok(ready.items.some((i) => i.id === id), 'la relance est proposée au bureau');
    const { number } = await view(id);
    const sent = ok(await send(id, 1, { body: 'Bonjour, message relu par le bureau.' }));
    assert.equal(sent.history.length, 1);
    assert.equal(sent.history[0].status, 'SENT');
    assert.equal(sent.history[0].automatic, false);
    assert.ok(sent.history[0].createdBy, 'on sait qui l’a envoyée');
    const [mail, ...others] = await mails(email);
    assert.equal(others.length, 0);
    assert.match(mail.Text, /message relu par le bureau/);
    assert.match(mail.Subject, new RegExp(number));
    assert.deepEqual(mail.Attachments.map((a) => a.FileName), [`${number}.pdf`]);
    refused(await send(id, 1), 409, /Déjà envoyée/);
    assert.equal((await mails(email)).length, 1);
    assert.ok(await prisma.auditLog.count({ where: { entity: 'InvoiceReminder', action: 'SEND', entityId: sent.history[0].id } }));
  });

  test('deux clics simultanés : un seul message part', async () => {
    const { id, email } = await invoice(5);
    const { levels, balanceDueCents } = await view(id);
    const body = { level: 1, subject: levels[0].subject, body: levels[0].body, balanceDueCents };
    const results = await Promise.all(Array.from({ length: 5 }, () => api('POST', `/reminders/invoices/${id}/send`, { token: compta, body })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409, 409]);
    assert.equal((await mails(email)).length, 1);
  });

  test('facture payée, annulée par avoir ou en litige : aucune relance', async () => {
    const paid = await invoice(12);
    ok(await api('POST', `/invoices/${paid.id}/payments`, { token: compta, body: { amount: 1200, paidOn: dayAt(0) } }), 201);
    refused(await send(paid.id, 1, { balanceDueCents: 120000 }), 409, /réglée/);

    const cancelled = await invoice(12);
    const credit = ok(await api('POST', `/invoices/${cancelled.id}/credit-notes`, { token: compta, body: { reason: 'Erreur' } }), 201);
    ok(await api('POST', `/invoices/${credit.id}/issue`, { token: compta }));
    refused(await send(cancelled.id, 1, { balanceDueCents: 120000 }), 409, /avoir/);

    const disputed = await invoice(12);
    ok(await api('POST', `/reminders/invoices/${disputed.id}/dispute`, { token: compta, body: { reason: 'Palettes abîmées' } }));
    refused(await send(disputed.id, 1), 409, /Litige/);
    const list = ok(await api('GET', '/reminders?view=DISPUTE', { token: compta }));
    assert.equal(list.items.find((i) => i.id === disputed.id).disputeReason, 'Palettes abîmées');
    // Litige refermé : la relance redevient possible
    ok(await api('DELETE', `/reminders/invoices/${disputed.id}/dispute`, { token: compta }));
    ok(await send(disputed.id, 1));

    for (const { email } of [paid, cancelled]) assert.equal((await mails(email)).length, 0);
  });

  test('paiement partiel : seul le reste dû est réclamé, même si l’écran était ancien', async () => {
    const { id, email } = await invoice(12);
    const old = await view(id);
    assert.match(old.levels[0].body, /1 200,00 €/);
    ok(await api('POST', `/invoices/${id}/payments`, { token: compta, body: { amount: 500.55, paidOn: dayAt(0) } }), 201);
    const stale = refused(await api('POST', `/reminders/invoices/${id}/send`, { token: compta, body: { level: 1, subject: 'Rappel', body: old.levels[0].body, balanceDueCents: old.balanceDueCents } }), 409);
    assert.equal(stale.code, 'BALANCE_CHANGED');
    assert.equal((await mails(email)).length, 0);
    ok(await send(id, 1));
    const [mail] = await mails(email);
    assert.match(mail.Text, /699,45 €/);
    assert.doesNotMatch(mail.Text, /1 200,00 €/);
    assert.equal((await view(id)).history[0].amountDueCents, 69945);
  });

  test('pénalités et 40 € : indicatifs, ajoutés seulement si le bureau le choisit', async () => {
    const plain = await invoice(25, { ttc: 1000.8 });
    const state = await view(plain.id);
    // 1 000,80 € × 12,4 % × 25 / 365 = 8,4999... €
    assert.equal(state.penaltyCents, Math.round((100080 * 0.124 * 25) / 365));
    assert.equal(state.feeCents, 4000);
    ok(await send(plain.id, 1));
    const [without] = await mails(plain.email);
    assert.doesNotMatch(without.Text, /[Pp]énalité|[Ii]ndemnité/);

    const added = await invoice(25, { ttc: 1000.8 });
    ok(await send(added.id, 1, { withPenalties: true, withFee: true }));
    const [mail] = await mails(added.email);
    assert.match(mail.Text, /Pénalités de retard \(12,4 % par an, 25 jours\) : 8,50 €/);
    assert.match(mail.Text, /Indemnité forfaitaire.* : 40,00 €/);
    assert.match(mail.Text, /Total : 1 049,30 €/);
    // La facture elle-même ne change pas : ces sommes ne sont pas du chiffre d'affaires
    assert.equal((await api('GET', `/invoices/${added.id}`, { token: compta })).body.balanceDue, '1000.8');
  });

  test('les niveaux se suivent et gardent leur écart, même quand on commence tard', async () => {
    const { id } = await invoice(40);
    assert.equal((await view(id)).next.level, 1, 'on commence toujours par le rappel');
    ok(await send(id, 1));
    const next = (await view(id)).next;
    assert.deepEqual([next.level, next.ready, next.on.slice(0, 10)], [2, false, dayAt(7)]);
    // Le bureau peut avancer un niveau déjà ouvert, jamais revenir en arrière
    ok(await send(id, 3));
    refused(await send(id, 2), 409, /plus ferme/);
  });

  test('mise en demeure : un PDF, jamais un e-mail', async () => {
    const { id, email } = await invoice(31);
    const state = await view(id);
    const { subject, body } = state.levels[3];
    refused(await api('POST', `/reminders/invoices/${id}/send`, { token: compta, body: { level: 4, subject, body, balanceDueCents: state.balanceDueCents } }), 400);
    const made = ok(await api('POST', `/reminders/invoices/${id}/formal-notice`, { token: compta, body: { subject, body, balanceDueCents: state.balanceDueCents, withFee: true } }));
    const [letter] = made.history;
    assert.equal(letter.status, 'PREPARED');
    const content = await pdf(`/files/${letter.letterId}`, compta);
    const text = pdfText(content);
    assert.match(text.replace(/\s+/g, ' '), /Mise en demeure de payer la facture/i);
    assert.match(text, /1 240,00 €/);
    refused(await api('GET', `/files/${letter.letterId}`, { token: exploitation }), 403);
    refused(await api('GET', `/files/${letter.letterId}`, { token: driver }), 403);
    assert.equal((await mails(email)).length, 0);
    // Refaisable tant qu'elle n'est pas postée, puis figée
    ok(await api('POST', `/reminders/invoices/${id}/formal-notice`, { token: compta, body: { subject, body, balanceDueCents: state.balanceDueCents } }));
    refused(await api('GET', `/files/${letter.letterId}`, { token: compta }), 404);
    refused(await api('POST', `/reminders/${letter.id}/posted`, { token: compta, body: { sentOn: dayAt(1) } }), 400);
    ok(await api('POST', `/reminders/${letter.id}/posted`, { token: compta, body: { sentOn: dayAt(0) } }));
    refused(await api('POST', `/reminders/invoices/${id}/formal-notice`, { token: compta, body: { subject, body, balanceDueCents: state.balanceDueCents } }), 409);
    assert.equal(await prisma.invoiceReminder.count({ where: { invoiceId: id, level: 4 } }), 1);
  });

  test('envoi interrompu par une coupure : rien ne repart tout seul, le bureau tranche', async () => {
    const { id, email } = await invoice(6);
    const { id: stuck } = await prisma.invoiceReminder.create({ data: { invoiceId: id, level: 1, status: 'SENDING', subject: 's', body: 'b', daysLate: 6, amountDueCents: 120000, toEmail: email, automatic: true, attempts: 1 } });
    refused(await send(id, 1), 409, /interrompu/);
    // Un envoi normal prend quelques secondes : on ne tranche pas pendant ce temps
    refused(await api('POST', `/reminders/${stuck}/resolve`, { token: compta, body: { sent: false } }), 409, /encore en cours/);
    // Le niveau suivant s'ouvre, mais ne part pas tout seul tant que le bureau n'a pas répondu
    await prisma.invoice.update({ where: { id }, data: { dueDate: dateAt(-40) } });
    await prisma.invoiceReminder.update({ where: { id: stuck }, data: { createdAt: dateAt(-30), updatedAt: dateAt(-30) } });
    ok(await settings({ automatic: true }));
    ok(await api('POST', '/reminders/run', { token: compta }));
    ok(await settings({ automatic: false }));
    assert.equal((await mails(email)).length, 0);
    ok(await api('POST', `/reminders/${stuck}/resolve`, { token: compta, body: { sent: false } }));
    ok(await send(id, 1));
    assert.equal((await mails(email)).length, 1);
    refused(await api('POST', `/reminders/${stuck}/resolve`, { token: compta, body: { sent: true } }), 409);
  });

  test('envoi automatique en option : une fois par niveau, jamais la mise en demeure ni une facture en litige', async () => {
    const [first, disputed, notice, noEmail, paid] = [await invoice(5), await invoice(5), await invoice(60), await invoice(5, { email: false }), await invoice(5)];
    ok(await api('POST', `/reminders/invoices/${disputed.id}/dispute`, { token: compta, body: { reason: 'Contestation' } }));
    ok(await api('POST', `/invoices/${paid.id}/payments`, { token: compta, body: { amount: 1200, paidOn: dayAt(0) } }), 201);
    for (const level of [1, 2, 3]) {
      await prisma.invoiceReminder.create({ data: { invoiceId: notice.id, level, status: 'SENT', sentAt: dateAt(-30 + level), subject: 's', body: 'b', daysLate: 30, amountDueCents: 120000 } });
    }
    ok(await settings({ automatic: true }));
    const once = ok(await api('POST', '/reminders/run', { token: compta }));
    assert.ok(once.sent >= 1 && once.failed === 0, JSON.stringify(once));
    const again = ok(await api('POST', '/reminders/run', { token: compta }));
    assert.equal(again.sent, 0, 'rien ne repart au second passage');
    ok(await settings({ automatic: false }));
    assert.equal((await mails(first.email)).length, 1);
    const [auto] = (await view(first.id)).history;
    assert.deepEqual([auto.automatic, auto.createdBy, auto.status], [true, null, 'SENT']);
    for (const { email } of [disputed, notice, paid]) assert.equal((await mails(email)).length, 0);
    assert.equal(await prisma.invoiceReminder.count({ where: { invoiceId: { in: [disputed.id, noEmail.id, paid.id] } } }), 0);
    assert.equal(await prisma.invoiceReminder.count({ where: { invoiceId: notice.id, level: 4 } }), 0);
  });

  test('réglages contrôlés : ordre des délais, variables, reste dû obligatoire dans le texte', async () => {
    const { defaults } = ok(await api('GET', '/settings/reminders', { token: admin }));
    const levels = (change) => defaults.levels.map(({ name: _, ...l }, i) => ({ ...l, ...(i === 1 ? change : {}) }));
    refused(await settings({ levels: levels({ days: 2 }) }), 400, /plus tard/);
    refused(await settings({ levels: levels({ body: 'Payez {montnat}' }) }), 400, /variable inconnue/);
    refused(await settings({ levels: levels({ body: 'Payez' }) }), 400, /\{montant\}/);
    refused(await settings({ penaltyRate: 99 }), 400);
    ok(await settings({ levels: levels({ days: 12, body: 'Reste {montant}, {client}' }), penaltyRate: 10 }));
    const { id } = await invoice(11);
    const state = await view(id);
    assert.equal(state.levels[1].refusal, 'Possible à partir de 12 jours de retard');
    assert.match(state.levels[1].body, /^Reste 1 200,00 €, Client relance/);
    assert.equal(state.penaltyCents, Math.round((120000 * 0.1 * 11) / 365));
    ok(await settings({}));
  });

  test('prescription : alerte à 9 puis 11 mois après la livraison, fermée dès que la facture est réglée', async () => {
    const months = (count) => {
      const d = dateAt(0);
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - count, Math.min(d.getUTCDate(), 28)));
    };
    const old = async (deliveredMonthsAgo) => {
      const made = await invoice(20);
      const l = await prisma.driver.findFirstOrThrow({ where: { user: { email: 'l.petit@convoi.example' } } });
      const mission = await prisma.mission.create({ data: { reference: `M-T-${run}-${++n}`, clientId: made.clientId, driverId: l.id, pickupAddress: 'a', pickupCity: 'Lyon', deliveryAddress: 'b', deliveryCity: 'Dijon', pickupAt: months(deliveredMonthsAgo), deliveryAt: months(deliveredMonthsAgo), deliveredAt: new Date(months(deliveredMonthsAgo).getTime() + 10 * 3_600_000), status: 'DELIVERED' } });
      const waybill = await prisma.waybill.create({ data: { driverId: l.id, missionId: mission.id, clientId: made.clientId, status: 'ASSIGNED' } });
      await prisma.invoiceLine.updateMany({ where: { invoiceId: made.id }, data: { waybillId: waybill.id } });
      return made;
    };
    const [eight, nine, eleven] = [await old(8), await old(9), await old(11)];
    // Tout règlement relance le calcul des alertes
    const other = await invoice(1);
    ok(await api('POST', `/invoices/${other.id}/payments`, { token: compta, body: { amount: 10, paidOn: dayAt(0) } }), 201);
    const alerts = async (token = compta) => ok(await api('GET', '/alerts?type=INVOICE_LIMITATION&pageSize=200', { token })).items;
    const open = await alerts();
    const of = ({ id }) => open.filter((a) => a.invoiceId === id);
    assert.equal(of(eight).length, 0);
    assert.deepEqual(of(nine).map((a) => a.thresholdDays ?? null), [null]);
    assert.equal(of(nine).length, 1);
    assert.equal(of(eleven).length, 1);
    assert.match(of(eleven)[0].title, /Prescription — facture F-.* : à réclamer avant le/);
    assert.ok(of(eleven)[0].daysLeft > 0 && of(eleven)[0].daysLeft <= 35);
    for (const token of [exploitation, rh, parc]) assert.equal((await alerts(token)).length, 0);
    // Un litige ne l'arrête pas ; un règlement complet la ferme aussitôt
    ok(await api('POST', `/reminders/invoices/${nine.id}/dispute`, { token: compta, body: { reason: 'Litige' } }));
    ok(await api('POST', `/invoices/${eleven.id}/payments`, { token: compta, body: { amount: 1200, paidOn: dayAt(0) } }), 201);
    const left = await alerts();
    assert.ok(left.some((a) => a.invoiceId === nine.id));
    assert.ok(!left.some((a) => a.invoiceId === eleven.id));
  });
});

describe('messagerie en panne', () => {
  let compta;
  // Un serveur qui coupe la connexion : l'envoi échoue tout de suite
  const broken = createServer((socket) => socket.destroy());
  before(async () => {
    await new Promise((resolve) => broken.listen(0, '127.0.0.1', resolve));
    await startApi({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(broken.address().port) });
    compta = (await login('compta@convoi.example')).accessToken;
  });
  after(async () => {
    await stopApi();
    broken.close();
  });

  test('la relance reste à refaire, avec un message clair, et n’est comptée comme envoyée nulle part', async () => {
    const client = (await api('POST', '/clients', { token: compta, body: { name: `Client panne ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon' } })).body;
    const invoice = (await api('POST', '/invoices', { token: compta, body: { clientId: client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: 100, vatRate: 20 }] } })).body;
    assert.equal((await api('POST', `/invoices/${invoice.id}/issue`, { token: compta })).status, 200);
    await prisma.invoice.update({ where: { id: invoice.id }, data: { dueDate: dateAt(-5) } });
    const read = () => api('GET', `/reminders/invoices/${invoice.id}`, { token: compta });
    const { body: state } = await read();
    const res = await api('POST', `/reminders/invoices/${invoice.id}/send`, { token: compta, body: { level: 1, to: 'a@exemple.test', subject: 'Rappel', body: 'Texte', balanceDueCents: state.balanceDueCents } });
    assert.equal(res.status, 503, JSON.stringify(res.body));
    const after = (await read()).body;
    assert.equal(after.history[0].status, 'FAILED');
    assert.ok(after.history[0].error);
    assert.equal(after.next.level, 1, 'le même niveau reste proposé');
    assert.equal(after.levels[0].refusal, null);
  });
});

describe('réponse du serveur d’e-mails perdue', () => {
  let compta, admin, id;
  let received = 0;
  let answer = 'coupe'; // « coupe » : message accepté puis connexion coupée ; « refuse » : refus net après lecture du message
  const smtp = createServer((socket) => {
    let content = null;
    socket.on('error', () => {});
    socket.write('220 essai\r\n');
    socket.on('data', (data) => {
      const text = data.toString('latin1');
      if (content !== null) {
        content += text;
        if (!content.endsWith('\r\n.\r\n')) return;
        content = null;
        if (answer === 'refuse') return void socket.write('554 message refuse\r\n');
        received++;
        socket.destroy();
      } else if (/^EHLO/i.test(text)) socket.write('250 essai\r\n');
      else if (/^DATA/i.test(text)) { content = ''; socket.write('354 envoyez\r\n'); }
      else if (/^QUIT/i.test(text)) socket.end('221 fin\r\n');
      else socket.write('250 ok\r\n');
    });
  });
  const read = async () => (await api('GET', `/reminders/invoices/${id}`, { token: compta })).body;
  const send = async () => {
    const state = await read();
    return api('POST', `/reminders/invoices/${id}/send`, { token: compta, body: { level: 1, to: 'b@exemple.test', subject: 'Rappel', body: 'Texte', balanceDueCents: state.balanceDueCents } });
  };

  before(async () => {
    await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));
    await startApi({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port) });
    [compta, admin] = (await Promise.all(['compta', 'admin'].map((name) => login(`${name}@convoi.example`)))).map((s) => s.accessToken);
    const client = (await api('POST', '/clients', { token: compta, body: { name: `Client doute ${run}`, address: '1 rue du Test', postalCode: '69000', city: 'Lyon', email: `doute.${run}@exemple.test` } })).body;
    const invoice = (await api('POST', '/invoices', { token: compta, body: { clientId: client.id, lines: [{ designation: 'Transport', quantity: 1, unitPriceHt: 100, vatRate: 20 }] } })).body;
    assert.equal((await api('POST', `/invoices/${invoice.id}/issue`, { token: compta })).status, 200);
    await prisma.invoice.update({ where: { id: invoice.id }, data: { dueDate: dateAt(-5) } });
    id = invoice.id;
  });
  after(async () => {
    await stopApi();
    smtp.close();
  });

  test('refus net du serveur : rien n’est parti, le niveau reste à refaire', async () => {
    answer = 'refuse';
    assert.equal((await send()).status, 503);
    const { history, levels } = await read();
    assert.deepEqual([history[0].status, levels[0].refusal, received], ['FAILED', null, 0]);
  });

  test('message remis mais réponse perdue : « à vérifier », jamais renvoyé sans décision du bureau', async () => {
    answer = 'coupe';
    const doubt = await send();
    assert.deepEqual([doubt.status, doubt.body.code], [503, 'MAIL_UNCONFIRMED']);
    assert.match(doubt.body.message, /peut-être parti/);
    const { history, levels } = await read();
    assert.equal(history[0].status, 'SENDING');
    assert.match(history[0].error, /peut-être parti/);
    assert.match(levels[0].refusal, /vérifiez avant de recommencer/);
    // Visible sans ouvrir la facture : page « Relances » (« À relancer »), pastille du menu et liste « À traiter »
    const list = async (view) => (await api('GET', `/reminders?view=${view}`, { token: compta })).body;
    const ready = await list('READY');
    assert.equal(ready.items.find((i) => i.id === id).toCheck, true);
    assert.deepEqual([ready.toCheck >= 1, ready.counts.READY >= 1], [true, true]);
    assert.ok(!(await list('WAITING')).items.some((i) => i.id === id));
    // Ni un nouveau clic, ni l'envoi automatique ne le refont
    assert.equal((await send()).status, 409);
    const { defaults } = (await api('GET', '/settings/reminders', { token: admin })).body;
    const automatic = (value) => api('PUT', '/settings/reminders', { token: admin, body: { ...defaults, levels: defaults.levels.map(({ name: _, ...l }) => l), automatic: value } });
    assert.equal((await automatic(true)).status, 200);
    const before = received;
    await prisma.invoice.updateMany({ where: { id: { not: id }, status: 'ISSUED', disputedAt: null }, data: { disputedAt: new Date(), disputeReason: 'essai' } });
    assert.equal((await api('POST', '/reminders/run', { token: compta })).status, 200);
    await prisma.invoice.updateMany({ where: { disputeReason: 'essai' }, data: { disputedAt: null, disputeReason: null } });
    assert.equal((await automatic(false)).status, 200);
    assert.deepEqual([before, received], [1, 1], 'un seul message chez le client');
    // Le bureau tranche
    assert.equal((await api('POST', `/reminders/${history[0].id}/resolve`, { token: compta, body: { sent: true } })).status, 200);
    assert.match((await read()).levels[0].refusal, /Déjà envoyée/);
    assert.equal((await list('ALL')).items.find((i) => i.id === id).toCheck, false);
    // Logiciel arrêté pendant l'envoi : à vérifier aussi, mais pas pendant les quelques secondes d'un envoi normal
    await prisma.invoiceReminder.update({ where: { id: history[0].id }, data: { status: 'SENDING', error: null } });
    assert.equal((await read()).toCheck, false);
    await prisma.invoiceReminder.update({ where: { id: history[0].id }, data: { updatedAt: new Date(Date.now() - 180_000) } });
    assert.equal((await read()).toCheck, true);
  });
});
