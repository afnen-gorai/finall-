const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuditLogger, createAuditListHandler, sanitizeDetails } = require('./audit');

const silent = { warn() {}, info() {} };

test('les secrets ne sont jamais écrits dans le journal', () => {
  assert.deepEqual(
    sanitizeDetails({ token: 'abc', password: 'x', passwordHash: 'y', purpose: 'arboun', amount: 450 }),
    { purpose: 'arboun', amount: 450 },
  );
  assert.equal(sanitizeDetails({ token: 'abc' }), null);
});

test('une action est enregistrée avec son auteur, sa commande et son adresse IP', async () => {
  const calls = [];
  const audit = createAuditLogger({ db: { query: async (sql, params) => { calls.push({ sql, params }); return [{}]; } }, logger: silent });
  await audit({ userId: 3, userRole: 'finance', ip: '127.0.0.1' }, 'review.dossier_approve', { orderReference: 'ARB-BAYA-001', details: { materialsReleased: true } });
  const [actor, role, action, reference, target, details, ip] = calls[0].params;
  assert.match(calls[0].sql, /INSERT INTO audit_logs/);
  assert.deepEqual([actor, role, action, reference, target, ip], [3, 'finance', 'review.dossier_approve', 'ARB-BAYA-001', null, '127.0.0.1']);
  assert.deepEqual(JSON.parse(details), { materialsReleased: true });
});

test('une panne du journal ne bloque pas l’action métier', async () => {
  const warnings = [];
  const audit = createAuditLogger({ db: { query: async () => { const error = new Error('table absente'); error.code = 'ER_NO_SUCH_TABLE'; throw error; } }, logger: { warn: (m) => warnings.push(m) } });
  await audit({ userId: 1, userRole: 'entrepreneur' }, 'offer.accept', {});
  assert.match(warnings[0], /ER_NO_SUCH_TABLE/);
});

test('une action publique (boutique) est enregistrée sans compte', async () => {
  const calls = [];
  const audit = createAuditLogger({ db: { query: async (_sql, params) => { calls.push(params); return [{}]; } }, logger: silent });
  await audit({ ip: '::1' }, 'shop.arboun_confirm', { actorRole: 'boutique', orderReference: 'ARB-BAYA-001' });
  assert.equal(calls[0][0], null);
  assert.equal(calls[0][1], 'boutique');
});

test('la liste du journal filtre par action et commande, avec libellés lisibles', async () => {
  let captured;
  const handler = createAuditListHandler({
    db: {
      query: async (sql, params) => {
        captured = { sql, params };
        return [[{ id: 1, actor_role: 'finance', action: 'review.proof_decision', order_reference: 'ARB-BAYA-001', target: 'preuve #4', details: '{"decision":"approved"}', ip_address: null, created_at: new Date('2026-12-05T10:00:00Z'), actor_email: 'finance.demo@arboun.test' }]];
      },
    },
  });
  const res = { json(body) { this.body = body; return this; } };
  await handler({ query: { action: 'review', reference: 'ARB-BAYA-001', limit: '9999' } }, res);
  assert.match(captured.sql, /a\.action LIKE \? AND a\.order_reference = \?/);
  assert.match(captured.sql, /LIMIT 500/);
  assert.deepEqual(captured.params, ['review%', 'ARB-BAYA-001']);
  assert.equal(res.body.entries[0].label, 'Décision sur une preuve');
  assert.deepEqual(res.body.entries[0].details, { decision: 'approved' });

  await handler({ query: { action: "x'; DROP TABLE users; --" } }, res);
  assert.doesNotMatch(captured.sql, /WHERE/, 'un filtre invalide est ignoré');
});
