const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createDisputeHandlers, disputeCountsByOrder, validateDisputeOpening, validateDisputeClosing,
} = require('./disputes');

const fakeRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
};

const disputeRow = (overrides = {}) => ({
  id: 7, reference: 'ARB-BAYA-001', title: 'Sacs brodés', user_id: 10, reason: 'qualite',
  description: 'Deux sacs abîmés à la livraison.', status: 'ouvert', resolution: null,
  opened_by_role: 'entrepreneur', created_at: new Date('2026-12-05T10:00:00Z'), resolved_at: null, ...overrides,
});

test('l’ouverture et la clôture d’un litige sont validées', () => {
  assert.equal(validateDisputeOpening({ reason: 'qualite', description: 'Deux sacs abîmés.' }), null);
  assert.match(validateDisputeOpening({ reason: 'fraude', description: 'Deux sacs abîmés.' }), /motif/);
  assert.match(validateDisputeOpening({ reason: 'retard', description: 'court' }), /10 caractères/);
  assert.equal(validateDisputeClosing({ status: 'resolu', resolution: 'Sacs remplacés.' }), null);
  assert.match(validateDisputeClosing({ status: 'ouvert', resolution: 'Sacs remplacés.' }), /Statut/);
});

test('une artisane ne peut signaler un litige que sur ses propres commandes', async () => {
  const queries = [];
  const db = { query: async (sql, params) => { queries.push({ sql, params }); return [[]]; } };
  const handlers = createDisputeHandlers({ db, audit: async () => {} });
  const res = fakeRes();
  await handlers.open({ userId: 10, userRole: 'entrepreneur', params: { reference: 'ARB-AUTRE' }, body: { reason: 'qualite', description: 'Deux sacs abîmés à la livraison.' } }, res);
  assert.equal(res.statusCode, 404);
  assert.match(queries[0].sql, /AND user_id = \?/);
  assert.deepEqual(queries[0].params, ['ARB-AUTRE', 10]);
});

test('ouvrir un litige l’enregistre, le journalise et prévient le financeur', async () => {
  const audits = [];
  const notified = [];
  const db = {
    query: async (sql) => {
      if (sql.startsWith('SELECT id, reference')) return [[{ id: 1, reference: 'ARB-BAYA-001', title: 'Sacs brodés', user_id: 10 }]];
      if (sql.startsWith('INSERT INTO order_disputes')) return [{ insertId: 7 }];
      return [[disputeRow()]];
    },
  };
  const handlers = createDisputeHandlers({ db, audit: async (...args) => audits.push(args), notify: async (payload) => notified.push(payload) });
  const res = fakeRes();
  await handlers.open({ userId: 10, userRole: 'entrepreneur', params: { reference: 'ARB-BAYA-001' }, body: { reason: 'qualite', description: 'Deux sacs abîmés à la livraison.' } }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.dispute.reasonLabel, 'Qualité');
  assert.equal(audits[0][1], 'dispute.open');
  assert.equal(notified[0].openedByRole, 'entrepreneur');
});

test('un litige déjà clôturé ne peut pas l’être deux fois', async () => {
  const db = {
    query: async (sql) => (sql.startsWith('UPDATE') ? [{ affectedRows: 0 }] : [[disputeRow({ status: 'resolu' })]]),
  };
  const handlers = createDisputeHandlers({ db, audit: async () => {} });
  const res = fakeRes();
  await handlers.close({ userId: 3, userRole: 'finance', params: { disputeId: '7' }, body: { status: 'rejete', resolution: 'Photos conformes.' } }, res);
  assert.equal(res.statusCode, 409);
});

test('sans la migration 015, les litiges sont « non suivis » (null) et non zéro', async () => {
  const missing = { query: async () => { const error = new Error('absente'); error.code = 'ER_NO_SUCH_TABLE'; throw error; } };
  assert.equal(await disputeCountsByOrder(missing, [1, 2]), null);
  const present = { query: async () => [[{ order_id: 2, total: 3, open_count: '1' }]] };
  const counts = await disputeCountsByOrder(present, [1, 2]);
  assert.deepEqual(counts.get(1), { total: 0, open: 0 });
  assert.deepEqual(counts.get(2), { total: 3, open: 1 });
});
