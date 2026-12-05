const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminHandlers, validateRoleChange } = require('./admin');

const fakeRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
};

test('les règles de changement de rôle protègent les administrateurs', () => {
  assert.equal(validateRoleChange({ actorId: 1, target: { id: 2, role: 'entrepreneur' }, role: 'finance' }), null);
  assert.equal(validateRoleChange({ actorId: 1, target: { id: 2, role: 'entrepreneur' }, role: 'admin' }).status, 400, 'admin non attribuable');
  assert.equal(validateRoleChange({ actorId: 1, target: { id: 1, role: 'admin' }, role: 'finance' }).status, 400, 'pas son propre rôle');
  assert.equal(validateRoleChange({ actorId: 1, target: { id: 3, role: 'admin' }, role: 'finance' }).status, 403, 'pas un autre admin');
  assert.equal(validateRoleChange({ actorId: 1, target: null, role: 'finance' }).status, 404);
  assert.equal(validateRoleChange({ actorId: 1, target: { id: 2, role: 'finance' }, role: 'finance' }).status, 409);
});

test('donner le rôle financeur met à jour le compte et l’écrit dans le journal', async () => {
  const queries = [];
  const audits = [];
  const db = {
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (sql.startsWith('SELECT id, email, role')) return [[{ id: 2, email: 'banque@test.tn', role: 'entrepreneur' }]];
      return [{ affectedRows: 1 }];
    },
  };
  const admin = createAdminHandlers({ db, audit: async (...args) => audits.push(args) });
  const res = fakeRes();
  await admin.setRole({ userId: 1, userRole: 'admin', params: { userId: '2' }, body: { role: 'finance' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.user, { id: 2, email: 'banque@test.tn', role: 'finance' });
  assert.match(queries[1].sql, /UPDATE users SET role = \? WHERE id = \? AND role <> \?/);
  assert.equal(audits[0][1], 'admin.role_change');
  assert.deepEqual(audits[0][2].details, { userId: 2, from: 'entrepreneur', to: 'finance' });
});

test('une demande invalide ne touche pas la base', async () => {
  const queries = [];
  const db = { query: async (sql) => { queries.push(sql); return [[{ id: 1, email: 'moi@test.tn', role: 'admin' }]]; } };
  const admin = createAdminHandlers({ db, audit: async () => {} });
  const res = fakeRes();
  await admin.setRole({ userId: 1, params: { userId: '1' }, body: { role: 'finance' } }, res);
  assert.equal(res.statusCode, 400);
  assert.ok(queries.every((sql) => !sql.startsWith('UPDATE')));
});
