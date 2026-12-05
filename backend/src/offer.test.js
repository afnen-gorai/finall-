const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateOffer } = require('./offer');

const baya = (overrides = {}) => calculateOffer({
  orderAmount: '4500.000',
  materialsCost: '3000.000',
  orderQuantity: 100,
  buyerScore: 88,
  deliveryScore: 65,
  deliveriesOnTime: 0,
  artisanCompletedDeliveries: 0,
  artisanOnTimeDeliveries: 0,
  buyerKnown: true,
  comparableAmountHonored: false,
  documentValid: true,
  ...overrides,
});

test('T01 calcule l’offre Baya au plancher 65 avec des montants exacts', () => {
  const offer = baya();

  assert.equal(offer.eligible, true);
  assert.equal(offer.nb_lots, 4);
  assert.equal(offer.arboun, '450.000');
  assert.equal(offer.cout_financement, '225.000');
  assert.equal(offer.net_artisane, '1275.000');
  assert.equal(offer.solde, '675.000');
  assert.equal(offer.reste_acheteur, '4050.000');
  assert.equal(offer.cout_matieres, '3000.000');
  assert.deepEqual(offer.montants_par_lot.map((lot) => lot.matieres_a_approbation), [
    '750.000', '0.000', '0.000', '0.000',
  ]);
  assert.deepEqual(offer.montants_par_lot.map((lot) => lot.remuneration_a_validation), [
    '150.000', '150.000', '150.000', '150.000',
  ]);
});

test('T03 projette l’exposition Baya sans matière après le dernier lot', () => {
  const offer = baya();

  assert.deepEqual(offer.exposition_pre_livraison, [
    '750.000', '1650.000', '2550.000', '3450.000', '3600.000',
  ]);
  assert.equal(offer.montants_par_lot.at(-1).matieres_liberees_a_validation, '0.000');
});

test('T04 bloque d’abord un document invalide et refuse les scores trop faibles', () => {
  const invalidDocument = baya({
    documentValid: false,
    buyerScore: 12,
    deliveryScore: 10,
  });
  assert.equal(invalidDocument.eligible, false);
  assert.match(invalidDocument.raisons[0], /document justificatif.*invalide/i);

  const lowScore = baya({ deliveryScore: 49 });
  assert.equal(lowScore.eligible, false);
  assert.match(lowScore.raisons[0], /score effectif/i);
});

test('T05 applique la priorité de 2 lots seulement avec historique comparable', () => {
  const twoLots = baya({
    deliveryScore: 88,
    deliveriesOnTime: 10,
    artisanCompletedDeliveries: 10,
    artisanOnTimeDeliveries: 10,
    comparableAmountHonored: true,
  });
  assert.equal(twoLots.nb_lots, 2);

  const oneDelivery = baya({
    deliveryScore: 88,
    deliveriesOnTime: 1,
    artisanCompletedDeliveries: 1,
    artisanOnTimeDeliveries: 1,
    comparableAmountHonored: true,
  });
  assert.equal(oneDelivery.nb_lots, 4);
});

test('T06 libère les matières en deux tranches pour les scores 50–64', () => {
  const offer = baya({
    deliveryScore: 60,
    materialsCost: '3000.000',
  });

  assert.equal(offer.nb_lots, 4);
  assert.equal(offer.montants_par_lot[0].matieres_a_approbation, '375.000');
  assert.equal(offer.montants_par_lot[0].matieres_a_mi_lot, '375.000');
  assert.equal(offer.montants_par_lot[0].matieres_liberees_a_validation, '375.000');
  assert.equal(offer.montants_par_lot[3].matieres_liberees_a_validation, '0.000');
});

test('T07 applique le plus petit plafond des deux parties', () => {
  const newParties = baya({
    buyerScore: null,
    buyerKnown: false,
    materialsCost: '1500.000',
  });
  assert.equal(newParties.plafond_financement, '1500.000');
  assert.equal(newParties.eligible, false);
  assert.match(newParties.raisons[0], /dépasse le plafond/);

  const establishedBuyer = baya({
    buyerScore: 88,
    buyerKnown: true,
    artisanCompletedDeliveries: 1,
    materialsCost: '3000.000',
  });
  assert.equal(establishedBuyer.plafond_financement, '6000.000');
  assert.equal(establishedBuyer.eligible, true);

  const newArtisanKnownBuyer = baya();
  assert.equal(newArtisanKnownBuyer.plafond_financement, '3600.000');
});

test('refuse une quantité qui ne peut pas former le nombre de lots calculé', () => {
  const offer = baya({ orderQuantity: 3 });
  assert.equal(offer.eligible, false);
  assert.match(offer.raisons[0], /ne permet pas de constituer 4 lots/i);
});

test('répartit les montants arrondis au millime avec reliquat sur le dernier lot', () => {
  const offer = baya({
    orderAmount: '4500.001',
    materialsCost: '3000.001',
    orderQuantity: 101,
    artisanCompletedDeliveries: 1,
  });

  assert.equal(offer.montants_par_lot.reduce(
    (sum, lot) => sum + Number(lot.remuneration_a_validation),
    0,
  ).toFixed(3), offer.remuneration_totale);
  assert.deepEqual(offer.montants_par_lot.map((lot) => lot.quantite), [25, 25, 25, 26]);
});
