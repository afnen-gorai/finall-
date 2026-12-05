const test = require('node:test');
const assert = require('node:assert/strict');
const { buildFinancePortfolio, buildTransactionHistory, buildWallet } = require('./wallet');

const order = {
  id: 1,
  reference: 'ARB-BAYA-001',
  title: '100 sacs brodés',
  amount: 4500,
  deposit: 450,
  seller_net_amount: 1275,
  offer_accepted_at: '2026-01-01T10:00:00.000Z',
  buyer_arboun_confirmed_at: '2026-01-01T10:00:00.000Z',
  finance_approved_at: '2026-01-01T10:00:00.000Z',
  receipt_confirmed_at: null,
  updated_at: '2026-01-01T10:00:00.000Z',
};

test('le portefeuille après approbation du premier lot somme les opérations simulées', () => {
  const payments = [
    { id: 1, order_id: 1, event_type: 'arboun_locked', amount: 450, created_at: '2026-01-01T10:00:00.000Z' },
    { id: 2, order_id: 1, event_type: 'materials_supplier', amount: 750, created_at: '2026-01-02T10:00:00.000Z' },
    { id: 3, order_id: 1, event_type: 'production_lot', amount: 150, created_at: '2026-01-03T10:00:00.000Z' },
    { id: 4, order_id: 1, event_type: 'materials_supplier', amount: 750, created_at: '2026-01-03T10:00:00.000Z' },
  ];
  const wallet = buildWallet([order], payments);

  assert.deepEqual(wallet.totals, {
    receivedByMe: 150,
    paidToSupplier: 1500,
    arbounInEscrow: 450,
    upcomingBalance: 1125,
  });
  assert.equal(
    wallet.operations.every((operation, index, list) => (
      index === 0 || new Date(list[index - 1].date) >= new Date(operation.date)
    )),
    true,
  );
  const categories = {
    artisan_receipt: 'receivedByMe',
    supplier: 'paidToSupplier',
    escrow: 'arbounInEscrow',
    upcoming: 'upcomingBalance',
  };
  for (const [category, totalKey] of Object.entries(categories)) {
    assert.equal(
      wallet.operations.filter((operation) => operation.category === category)
        .reduce((sum, operation) => sum + operation.amount, 0),
      wallet.totals[totalKey],
    );
  }
});

test('demo:avance laisse le paiement final à venir et conserve le séquestre', () => {
  const payments = [
    { id: 1, order_id: 1, event_type: 'arboun_locked', amount: 450, created_at: '2026-01-01T10:00:00.000Z' },
    ...[1, 2, 3, 4].map((id) => ({
      id: id + 1,
      order_id: 1,
      event_type: 'materials_supplier',
      amount: 750,
      created_at: `2026-01-0${id + 1}T10:00:00.000Z`,
    })),
    ...[1, 2, 3, 4].map((id) => ({
      id: id + 5,
      order_id: 1,
      event_type: 'production_lot',
      amount: 150,
      created_at: `2026-01-0${id + 1}T10:00:00.000Z`,
    })),
  ];
  const wallet = buildWallet([order], payments);

  assert.deepEqual(wallet.totals, {
    receivedByMe: 600,
    paidToSupplier: 3000,
    arbounInEscrow: 450,
    upcomingBalance: 675,
  });
});

test('après réception, les versements, le séquestre, l’exposition et la créance suivent le journal', () => {
  const completedOrder = {
    ...order,
    receipt_confirmed_at: '2026-01-10T10:00:00.000Z',
  };
  const payments = [
    { id: 1, order_id: 1, event_type: 'arboun_locked', amount: 450, created_at: '2026-01-01T10:00:00.000Z' },
    ...[1, 2, 3, 4].map((id) => ({
      id: id + 1,
      order_id: 1,
      event_type: 'materials_supplier',
      amount: 750,
      created_at: `2026-01-0${id + 1}T10:00:00.000Z`,
    })),
    ...[1, 2, 3, 4].map((id) => ({
      id: id + 5,
      order_id: 1,
      event_type: 'production_lot',
      amount: 150,
      created_at: `2026-01-0${id + 1}T10:00:00.000Z`,
    })),
    { id: 10, order_id: 1, event_type: 'final_balance', amount: 675, created_at: '2026-01-10T10:00:00.000Z' },
    { id: 11, order_id: 1, event_type: 'financing_cost', amount: 225, created_at: '2026-01-10T10:00:00.000Z' },
    { id: 12, order_id: 1, event_type: 'arboun_released', amount: 450, created_at: '2026-01-10T10:00:00.000Z' },
  ];
  const wallet = buildWallet([completedOrder], payments);
  const portfolio = buildFinancePortfolio(completedOrder, payments);

  assert.deepEqual(wallet.totals, {
    receivedByMe: 1275,
    paidToSupplier: 3000,
    arbounInEscrow: 0,
    upcomingBalance: 0,
  });
  assert.deepEqual(portfolio, {
    supplierPaid: 3000,
    artisanPaid: 1275,
    arbounInEscrow: 0,
    exposure: 3825,
    shopReceivable: 4050,
  });
  assert.equal(
    wallet.operations.some((operation) => (
      operation.partnerLabel === 'assureur · couverture à la livraison'
      && operation.amount === 0
      && operation.simulatedLabel === 'opération simulée'
    )),
    true,
  );
});

test('signale un type de paiement du journal sans présentation définie', () => {
  assert.throws(
    () => buildWallet([order], [{
      id: 1,
      order_id: 1,
      event_type: 'unknown_payment',
      amount: 10,
      created_at: '2026-01-01T10:00:00.000Z',
    }]),
    /Type de paiement simulé non pris en charge/,
  );
});

test('expose une opération historique complète avec son statut persistant et sa contrepartie', () => {
  const [transaction] = buildTransactionHistory([{
    id: 8,
    order_reference: 'ARB-BAYA-001',
    order_title: '100 sacs brodés',
    event_type: 'arboun_locked',
    status: 'held',
    amount: 450,
    counterparty: 'Boutique acheteuse',
    created_at: '2026-01-01T10:00:00.000Z',
  }]);

  assert.deepEqual(transaction, {
    id: 8,
    orderReference: 'ARB-BAYA-001',
    orderTitle: '100 sacs brodés',
    date: '2026-01-01T10:00:00.000Z',
    eventType: 'arboun_locked',
    label: 'Arboun bloqué en séquestre',
    amount: 450,
    signedAmount: 450,
    direction: 'Entrée',
    category: 'escrow',
    partnerLabel: 'wallet agréé · séquestre',
    counterparty: 'Boutique acheteuse',
    status: 'Bloqué en séquestre',
    simulatedLabel: 'opération simulée',
  });
});
