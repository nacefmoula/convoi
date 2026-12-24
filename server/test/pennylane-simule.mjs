// Faux Pennylane pour les tests : mêmes adresses et mêmes règles que la documentation (https://pennylane.readme.io, API Entreprise v2).
// Aucun appel ne part jamais vers le vrai service.
import { once } from 'node:events';
import { createServer } from 'node:http';

export const TOKEN = 'jeton-de-test-jamais-affiche-0123456789';

/** `port` : fixe pour un essai à l'écran, libre pour les tests. */
export async function simulator(port = 0) {
  const state = {
    company: { id: 77, name: 'CONVOI', reg_no: '000000000' },
    customers: [], suppliers: [], files: [], invoices: [], supplierInvoices: [],
    /** Requêtes reçues : { method, path, body, at }. */
    calls: [],
    /** Pannes à jouer, dans l'ordre : (méthode, chemin) => réponse à donner, 'cut' (coupure avant), 'cut-after' (traité, réponse perdue), ou undefined. */
    failure: () => undefined,
    /** Recherche en retard : les factures dont l'identifiant y figure existent, mais ne sont pas encore trouvées. */
    unindexed: new Set(),
    /** Vrai : deux documents avec le même PDF sont acceptés. */
    acceptTwins: false,
    limit: 25,
  };
  let nextId = 1000;

  const list = (rows) => ({ items: rows, has_more: false, next_cursor: null });
  const money = (value) => typeof value === 'string' && /^-?\d+\.\d{2}$/.test(value);
  const near = (a, b) => Math.abs(a - b) < 0.005;

  function importInvoice(body, target, party, partyField) {
    const required = ['file_attachment_id', partyField, 'date', 'deadline', 'currency_amount_before_tax', 'currency_amount', 'currency_tax', 'invoice_lines'];
    const missing = required.filter((f) => body[f] === undefined || body[f] === null);
    if (missing.length) return [400, { error: 'Bad request', message: `missing ${missing.join(', ')}`, details: {} }];
    if (!state.files.some((f) => f.id === body.file_attachment_id)) return [409, { status: 409, error: 'File is not available yet' }];
    if (!party.some((p) => p.id === body[partyField])) return [422, { error: `${partyField} not found`, status: 422 }];
    const [ht, vat, ttc] = ['currency_amount_before_tax', 'currency_tax', 'currency_amount'].map((f) => (money(body[f]) ? Number(body[f]) : NaN));
    const sum = (field) => body.invoice_lines.reduce((total, line) => total + (money(line[field]) ? Number(line[field]) : NaN), 0);
    if (!near(ht + vat, ttc) || !near(sum('currency_amount'), ttc) || !near(sum('currency_tax'), vat)) return [422, { error: 'Entry lines are not balanced', status: 422 }];
    const file = state.files.find((f) => f.id === body.file_attachment_id);
    const twin = [...state.invoices, ...state.supplierInvoices].find((i) => state.files.find((f) => f.id === i.file_attachment_id)?.content === file.content);
    if (twin && !state.acceptTwins) return [409, { status: 409, error: `A document with ID ${twin.id} already exists with such attachment.` }];
    if (body.credited_invoice_id !== undefined && !(ttc < 0 && state.invoices.some((i) => i.id === body.credited_invoice_id))) return [422, { error: 'credited invoice', status: 422 }];
    const created = { id: nextId++, ...body, status: ttc < 0 ? 'credit_note' : 'upcoming', paid: false, remaining_amount_with_tax: body.currency_amount };
    target.push(created);
    return [201, created];
  }

  function route(method, url, body) {
    const path = url.pathname.replace('/api/external/v2', '');
    const filter = JSON.parse(url.searchParams.get('filter') ?? '[]');
    const matching = (rows, allowed) => {
      for (const { field, operator } of filter) if (!(allowed[field] ?? []).includes(operator)) return [400, { error: `invalid filter ${field}`, status: 400 }];
      return [200, list(rows.filter((r) => filter.every(({ field, operator, value }) => (operator === 'eq' ? String(r[field] ?? '') === value : String(r[field] ?? '').startsWith(value)))))];
    };
    if (method === 'GET' && path === '/me') return [200, { user: { id: 1 }, company: state.company }];
    if (method === 'GET' && path === '/customers') return matching(state.customers, { external_reference: ['eq'], reg_no: ['eq'], name: ['start_with'] });
    if (method === 'GET' && path === '/suppliers') return matching(state.suppliers, { external_reference: ['eq'], name: ['start_with'] });
    if (method === 'GET' && path === '/customer_invoices') return matching(state.invoices.filter((i) => !state.unindexed.has(i.id)), { external_reference: ['eq'], invoice_number: ['eq'] });
    if (method === 'GET' && path === '/supplier_invoices') return matching(state.supplierInvoices, { external_reference: ['eq'], invoice_number: ['eq'] });
    const one = /^\/(customer|supplier)_invoices\/(\d+)$/.exec(path);
    if (method === 'GET' && one) {
      const found = (one[1] === 'customer' ? state.invoices : state.supplierInvoices).find((i) => i.id === Number(one[2]));
      return found ? [200, found] : [404, { error: 'Not found', status: 404 }];
    }
    if (method !== 'POST') return [404, { error: 'Not found', status: 404 }];
    if (path === '/company_customers') {
      const address = body.billing_address ?? {};
      if (!body.name || !address.address || !address.postal_code || !address.city || !address.country_alpha2) return [400, { error: 'invalid', status: 400 }];
      if (state.customers.some((c) => c.external_reference === body.external_reference)) return [409, { error: 'Resource already exists.', status: 409 }];
      const created = { id: nextId++, ...body };
      state.customers.push(created);
      return [201, created];
    }
    if (path === '/suppliers') {
      if (!body.name) return [400, { error: 'invalid', status: 400 }];
      const created = { id: nextId++, ...body };
      state.suppliers.push(created);
      return [201, created];
    }
    if (path === '/file_attachments') {
      const created = { id: nextId++, filename: body.filename, content: body.content };
      state.files.push(created);
      return [201, { id: created.id, url: 'http://127.0.0.1/' }];
    }
    if (path === '/customer_invoices/import') return importInvoice(body, state.invoices, state.customers, 'customer_id');
    if (path === '/supplier_invoices/import') return importInvoice(body, state.supplierInvoices, state.suppliers, 'supplier_id');
    return [404, { error: 'Not found', status: 404 }];
  }

  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const url = new URL(request.url, 'http://127.0.0.1');
    const type = request.headers['content-type'] ?? '';
    let body = {};
    if (type.startsWith('application/json')) body = JSON.parse(raw.toString());
    else if (type.startsWith('multipart/form-data')) {
      const form = await new Response(raw, { headers: { 'content-type': type } }).formData();
      const file = form.get('file');
      body = { filename: form.get('filename') ?? file.name, type: file.type, content: Buffer.from(await file.arrayBuffer()).toString('latin1') };
    }
    const path = url.pathname.replace('/api/external/v2', '');
    const now = Date.now();
    state.calls.push({ method: request.method, path, body, at: now });
    const reply = (status, json, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify(json));
    };
    if (request.headers.authorization !== `Bearer ${TOKEN}` || state.revoked) return reply(401, { error: 'Unauthorized', status: 401 });
    if (state.calls.filter((c) => c.at > now - 5000).length > state.limit) return reply(429, { error: 'Too many requests', status: 429 }, { 'retry-after': '1' });
    const failure = state.failure(request.method, path, body);
    if (failure === 'cut') return request.socket.destroy();
    if (Array.isArray(failure)) return reply(failure[0], failure[1] ?? {}, failure[2]);
    const [status, json] = route(request.method, url, body);
    if (failure === 'cut-after') return request.socket.destroy();
    reply(status, json);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return { state, url: `http://127.0.0.1:${server.address().port}/api/external/v2/`, stop: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}
