const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReviewAssistance } = require('./review-assistant');

const baseProof = {
  amount: 100000,
  deposit: 20000,
  deliveryDate: '2027-01-30',
  rejectedProofCount: 0,
  completedOrderCount: 2,
};

test('reports factual deposit ratio and no extra signal when checks are clear', () => {
  const result = buildReviewAssistance(baseProof);
  assert.equal(result.depositRatio, 20);
  assert.equal(result.signals.length, 1);
  assert.equal(result.signals[0].type, 'context');
  assert.match(result.disclaimer, /décider humainement/);
});

test('flags missing declared deposit, overdue delivery, rejected proofs and limited history', () => {
  const result = buildReviewAssistance({
    ...baseProof,
    deposit: 0,
    deliveryDate: '2020-01-01',
    rejectedProofCount: 2,
    completedOrderCount: 0,
  });
  assert.equal(result.depositRatio, 0);
  assert.equal(result.signals.length, 4);
  assert.equal(result.signals[1].type, 'urgent');
  assert.match(result.signals[2].message, /2 preuve/);
  assert.match(result.signals[3].message, /historique disponible est limité/);
});

test('flags delivery due within seven days', () => {
  const deliveryDate = new Date();
  deliveryDate.setUTCDate(deliveryDate.getUTCDate() + 5);
  const result = buildReviewAssistance({
    ...baseProof,
    deliveryDate: deliveryDate.toISOString().slice(0, 10),
  });
  assert.ok(result.signals.some((signal) => /Livraison prévue dans 5 jour/.test(signal.message)));
});
