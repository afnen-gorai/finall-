const test = require('node:test');
const assert = require('node:assert/strict');
const { buildExplainedFeed, loadExplainedFeed } = require('./notificationFeed');

const at = (minute) => new Date(Date.UTC(2026, 11, 5, 9, minute, 0));

// Parcours Baya complet : arboun, dossier, lot 1 refusé puis approuvé, lots 2 à 4 en avance de démo,
// réception et solde. Montants et quantités de la démo (4 500 DT, arboun 450, lots de 25, 150 / 750 DT).
const bayaJourney = () => ({
  orders: [{
    id: 1, reference: 'ARB-BAYA-001', title: 'Sacs brodés', amount: 4500, deposit: 450,
    offer_accepted_at: at(0), buyer_arboun_confirmed_at: at(1), finance_approved_at: at(2), receipt_confirmed_at: at(20),
  }],
  proofs: [
    { id: 11, status: 'rejected', stage: 1, reviewed_at: at(4), review_note: 'Photo floue', vision_status: 'completed', vision_article_count: 20, lot_number: 1, lot_quantity: 25, expected_quantity: 100, reference: 'ARB-BAYA-001' },
    { id: 12, status: 'approved', stage: 1, reviewed_at: at(6), review_note: null, vision_status: 'completed', vision_article_count: 25, lot_number: 1, lot_quantity: 25, expected_quantity: 100, reference: 'ARB-BAYA-001' },
  ],
  demoLots: [2, 3, 4].map((lot) => ({ lot_number: lot, approved_at: at(8 + lot), reference: 'ARB-BAYA-001' })),
  payments: [
    { id: 1, event_type: 'materials_supplier', amount: 750, counterparty: 'Fournisseur d’alfa', created_at: at(2), lot_number: 1, reference: 'ARB-BAYA-001' },
    { id: 2, event_type: 'production_lot', amount: 150, counterparty: 'Baya', created_at: at(6), lot_number: 1, reference: 'ARB-BAYA-001' },
    { id: 3, event_type: 'materials_supplier', amount: 750, counterparty: 'Fournisseur d’alfa', created_at: at(6), lot_number: 2, reference: 'ARB-BAYA-001' },
    { id: 9, event_type: 'final_balance', amount: 675, counterparty: 'Baya', created_at: at(20), lot_number: null, reference: 'ARB-BAYA-001' },
    { id: 10, event_type: 'arboun_locked', amount: 450, counterparty: 'Maison Yasmine Déco', created_at: at(1), lot_number: null, reference: 'ARB-BAYA-001' },
  ],
});

test('le parcours Baya produit les notifications attendues, dans l’ordre, avec leur raison chiffrée', () => {
  const feed = buildExplainedFeed({ role: 'entrepreneur', ...bayaJourney() });
  assert.deepEqual(feed.map((event) => event.title), [
    'Arboun bloqué',
    'Dossier approuvé',
    'Paiement simulé versé', // matières du lot 1, à l'approbation du dossier
    'Lot 1 refusé',
    'Lot 1 approuvé',
    'Paiement simulé versé', // 150 DT à Baya
    'Paiement simulé versé', // matières du lot 2
    'Lot 2 approuvé',
    'Lot 3 approuvé',
    'Lot 4 approuvé',
    'Réception confirmée',
    'Paiement simulé versé', // solde 675 DT
  ]);
  const byId = Object.fromEntries(feed.map((event) => [event.id, event]));
  assert.equal(byId['proof:11'].reason, 'Lot 1 refusé : 20 articles visibles sur 25 attendus.');
  assert.equal(byId['arboun:ARB-BAYA-001'].reason, 'La boutique a bloqué 450 DT en séquestre, soit 10 % de la commande de 4 500 DT.');
  assert.equal(byId['arboun:ARB-BAYA-001'].amount, 450);
  assert.match(byId['dossier:ARB-BAYA-001'].reason, /trois conditions sont réunies/);
  assert.equal(byId['payment:2'].amount, 150);
  assert.match(byId['payment:2'].reason, /150 DT versés à Baya pour le lot 1 validé \(paiement simulé\)/);
  assert.match(byId['payment:9'].reason, /Solde de 675 DT versé à Baya/);
  assert.match(byId['lot-demo:ARB-BAYA-001:3'].reason, /avance de démonstration/);
  assert.ok(!feed.some((event) => event.id === 'payment:10'), 'le blocage de l’arboun n’est pas un versement');
  assert.ok(feed.every((event) => event.createdAt && event.title && event.reason && 'amount' in event));
});

test('un lot refusé sans comptage d’image donne le motif du financeur', () => {
  const [event] = buildExplainedFeed({
    role: 'entrepreneur',
    proofs: [{ id: 5, status: 'rejected', stage: 1, reviewed_at: at(1), review_note: 'Les sacs ne sont pas visibles.', vision_status: 'not_requested', vision_article_count: null, lot_number: 2, lot_quantity: 25, reference: 'X' }],
  });
  assert.equal(event.reason, 'Lot 2 refusé : Les sacs ne sont pas visibles.');
});

test('un dossier approuvé sans arboun dit ce qu’il manque', () => {
  const [event] = buildExplainedFeed({
    role: 'finance',
    orders: [{ reference: 'X', title: 'T', amount: 1000, deposit: 100, offer_accepted_at: at(0), finance_approved_at: at(1) }],
  });
  assert.equal(event.destination, 'review');
  assert.match(event.reason, /il manque encore l’arboun de la boutique/);
});

test('une entrepreneuse ne voit jamais les événements d’une autre ; le financeur voit tout ; l’admin rien', async () => {
  const queries = [];
  const db = { query: async (sql, params) => { queries.push({ sql, params }); return [[]]; } };
  await loadExplainedFeed(db, { userId: 7, role: 'entrepreneur' });
  const isOwnScoped = (sql) => /FROM notifications|FROM agri_simulations/.test(sql);
  const eventQueries = queries.filter(({ sql }) => !isOwnScoped(sql));
  assert.equal(eventQueries.length, 5);
  for (const { sql, params } of eventQueries) {
    assert.match(sql, /o\.user_id = \?/, sql.slice(0, 60));
    assert.deepEqual(params, [7]);
  }
  const stored = queries.find(({ sql }) => /FROM notifications/.test(sql));
  assert.match(stored.sql, /WHERE user_id = \?/);
  assert.equal(stored.params[0], 7);

  const agriQuery = queries.find(({ sql }) => /FROM agri_simulations/.test(sql));
  assert.deepEqual(agriQuery.params, [7], 'simulations agricoles : seulement les siennes');

  queries.length = 0;
  await loadExplainedFeed(db, { userId: 3, role: 'finance' });
  assert.ok(queries.filter(({ sql }) => !isOwnScoped(sql)).every(({ sql }) => !/user_id = \?/.test(sql)));
  assert.deepEqual(queries.find(({ sql }) => /FROM agri_simulations/.test(sql)).params, [3], 'même le financeur ne voit que ses simulations');

  queries.length = 0;
  assert.deepEqual(await loadExplainedFeed(db, { userId: 1, role: 'admin' }), []);
  assert.equal(queries.length, 0);
});

test('sans la table des litiges (migration 015 absente), le fil reste disponible', async () => {
  const db = {
    query: async (sql) => {
      if (/order_disputes/.test(sql)) { const error = new Error('absente'); error.code = 'ER_NO_SUCH_TABLE'; throw error; }
      return [[]];
    },
  };
  assert.deepEqual(await loadExplainedFeed(db, { userId: 7, role: 'entrepreneur' }), []);
});
