const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeDossier, buyerTerms, deliveryLotCount } = require('./scores');

test('la boutique de démonstration dépasse 80 sans modifier les montants de l’offre', () => {
  const analysis = analyzeDossier(
    { amount: 4500, financingCost: 225, sellerNetAmount: 1275 },
    {
      anciennete_boutique: 6,
      nb_commandes_honorees: 14,
      retard_moyen_jours: 0,
      nb_retards: 0,
    },
    null,
  );

  assert.equal(analysis.buyer.score, 88);
  assert.equal(analysis.arbounAmount, 450);
  assert.equal(analysis.arbounRatePercent, 10);
  assert.equal(analysis.premiumRatePercent, 2);
  assert.equal(analysis.financingCost, 225);
  assert.equal(analysis.sellerNetAmount, 1275);
  assert.equal(analysis.delivery.score, 65);
  assert.equal(analysis.delivery.label, 'Plancher, sans historique');
  assert.equal(analysis.recommendedLots, 4);
  assert.ok(analysis.buyer.reasons.every((reason) => reason.includes('contribution')));
});

test('les explications Baya affichent exactement les quatre valeurs utilisées par le modèle', () => {
  const buyerFeatures = {
    anciennete_boutique: 7.5,
    nb_commandes_honorees: 18,
    retard_moyen_jours: 12,
    nb_retards: 2,
  };
  const analysis = analyzeDossier(
    { amount: 4500, financingCost: 225, sellerNetAmount: 1275 },
    buyerFeatures,
    null,
  );

  assert.deepEqual(analysis.buyer.features, buyerFeatures);
  assert.deepEqual(analysis.bayaReasons.slice(0, 2), [
    '− Retard moyen de 12 jours après échéance ; 2 retards sur 18 commandes',
    '+ Boutique active depuis 7,5 ans',
  ]);
  assert.ok(analysis.buyer.reasons.some((reason) => reason.startsWith('retard moyen après échéance (jours)')));
});

test('un acheteur sans historique reste non noté et le plancher livraison est explicite', () => {
  const analysis = analyzeDossier({ amount: 4500, financingCost: 225, sellerNetAmount: 1275 }, null, null);

  assert.equal(analysis.buyer.score, null);
  assert.equal(analysis.buyer.status, 'no_history');
  assert.equal(analysis.arbounRatePercent, null);
  assert.equal(analysis.delivery.score, 65);
  assert.equal(analysis.delivery.status, 'floor');
});

test('le barème acheteur applique chaque seuil confirmé', () => {
  assert.deepEqual(buyerTerms(80), { arbounRatePercent: 10, premiumRatePercent: 2, eligible: true });
  assert.deepEqual(buyerTerms(65), { arbounRatePercent: 15, premiumRatePercent: 2.5, eligible: true });
  assert.deepEqual(buyerTerms(50), { arbounRatePercent: 20, premiumRatePercent: 3, eligible: true });
  assert.deepEqual(buyerTerms(49), { arbounRatePercent: null, premiumRatePercent: null, eligible: false });
});

test('le barème livraison recommande deux ou quatre lots selon le score et les livraisons à temps', () => {
  assert.equal(deliveryLotCount(80, 2), 2);
  assert.equal(deliveryLotCount(90, 1), 4);
  assert.equal(deliveryLotCount(65, 0), 4);
  assert.equal(deliveryLotCount(50, 0), 4);
  assert.equal(deliveryLotCount(49, 4), null);
});

test('le modèle livraison recommande deux lots à un profil fiable entraîné', () => {
  const analysis = analyzeDossier(
    { amount: 4500, financingCost: 225, sellerNetAmount: 1275 },
    {
      anciennete_boutique: 6,
      nb_commandes_honorees: 14,
      retard_moyen_jours: 0,
      nb_retards: 0,
    },
    {
      hasHistory: true,
      features: {
        mois_activite: 36,
        nb_commandes_livrees: 15,
        nb_livraisons_a_temps: 14,
        incident_declare: 0,
        montant_commande_vs_historique: 1,
      },
    },
  );

  assert.ok(analysis.delivery.score >= 80);
  assert.equal(analysis.recommendedLots, 2);
});
