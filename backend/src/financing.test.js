const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { financingCost } = require('./financing');
const { buyerTerms } = require('./scores');

test('la fonction de coût redonne exactement l’offre de Baya (225 DT = 135 + 90)', () => {
  const cost = financingCost({ amount: 4500, premiumRatePercent: buyerTerms(88).premiumRatePercent });
  assert.deepEqual(cost, { amount: 4500, feeRatePercent: 3, premiumRatePercent: 2, fees: 135, premium: 90, total: 225 });
  // Même valeur que le seed de démonstration, qui n'est pas modifié.
  const seed = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'seed-demo.js'), 'utf8');
  assert.match(seed, /financingCost: 225,/);
});

test('la prime ne dépasse jamais 3 %', () => {
  assert.equal(financingCost({ amount: 8000, premiumRatePercent: 5 }).premiumRatePercent, 3);
  assert.equal(financingCost({ amount: 8000, premiumRatePercent: 2.5 }).premium, 200);
  assert.throws(() => financingCost({ amount: 0, premiumRatePercent: 2 }));
});
