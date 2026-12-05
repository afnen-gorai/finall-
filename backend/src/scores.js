const fs = require('fs');
const path = require('path');

function loadModel(filename) {
  const modelPath = path.join(__dirname, '..', 'models', filename);
  try {
    return JSON.parse(fs.readFileSync(modelPath, 'utf8'));
  } catch (error) {
    throw new Error(`Impossible de charger le modèle ${filename}. Exécutez npm run scores:train. Détail : ${error.message}`);
  }
}

const buyerModel = loadModel('acheteur.json');
const deliveryModel = loadModel('livraison.json');

const buyerFeatureLabels = {
  anciennete_boutique: 'L’ancienneté de la boutique',
  nb_commandes_honorees: 'Le nombre de commandes honorées',
  retard_moyen_jours: 'retard moyen après échéance (jours)',
  nb_retards: 'Le nombre de retards',
};

const deliveryFeatureLabels = {
  mois_activite: 'Les mois d’activité',
  nb_commandes_livrees: 'Le nombre de commandes livrées',
  nb_livraisons_a_temps: 'Les livraisons à temps',
  incident_declare: 'Les incidents déclarés',
  montant_commande_vs_historique: 'Le montant par rapport à l’historique',
};

function sigmoid(value) {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

function roundPercent(value) {
  return Math.round(value * 100);
}

function scoreModel(model, features, labels) {
  const standardizedValues = model.featureNames.map((name, index) => (
    (Number(features[name]) - model.means[index]) / model.standardDeviations[index]
  ));
  const logit = model.intercept + standardizedValues.reduce(
    (sum, value, index) => sum + value * model.coefficients[index],
    0,
  );
  const contributions = standardizedValues.map((value, index) => ({
    feature: model.featureNames[index],
    value: value * model.coefficients[index],
  })).sort((left, right) => Math.abs(right.value) - Math.abs(left.value)).slice(0, 3);
  const reasons = contributions.map(({ feature, value }) => (
    `${labels[feature]} ${value >= 0 ? 'renforce' : 'réduit'} le score estimé (contribution ${value >= 0 ? '+' : ''}${value.toFixed(2)}).`
  ));
  return {
    score: roundPercent(sigmoid(logit)),
    probability: sigmoid(logit),
    status: 'scored',
    features,
    reasons,
  };
}

function buyerTerms(score) {
  if (score >= 80) return { arbounRatePercent: 10, premiumRatePercent: 2, eligible: true };
  if (score >= 65) return { arbounRatePercent: 15, premiumRatePercent: 2.5, eligible: true };
  if (score >= 50) return { arbounRatePercent: 20, premiumRatePercent: 3, eligible: true };
  return { arbounRatePercent: null, premiumRatePercent: null, eligible: false };
}

function deliveryLotCount(score, deliveriesOnTime) {
  if (score >= 80 && deliveriesOnTime >= 2) return 2;
  if (score >= 50) return 4;
  return null;
}

function formatFeatureValue(value) {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value);
}

function buildBayaReasons(buyer, delivery, recommendedLots) {
  const features = buyer.features;
  const reasons = features
    ? [
      features.retard_moyen_jours === 0 && features.nb_retards === 0
        ? `+ Aucun retard de paiement sur ses ${formatFeatureValue(features.nb_commandes_honorees)} commandes`
        : `− Retard moyen de ${formatFeatureValue(features.retard_moyen_jours)} jours après échéance ; ${formatFeatureValue(features.nb_retards)} retard${features.nb_retards === 1 ? '' : 's'} sur ${formatFeatureValue(features.nb_commandes_honorees)} commandes`,
      `+ Boutique active depuis ${formatFeatureValue(features.anciennete_boutique)} ans`,
    ]
    : ['− Historique de paiement indisponible : une vérification manuelle est nécessaire'];

  if (delivery.status === 'floor') {
    reasons.push(`− Vous n’avez pas encore d’historique : vous démarrez à ${delivery.score}, ce qui ouvre un financement en ${recommendedLots} lots`);
  } else {
    reasons.push(`+ ${formatFeatureValue(delivery.features.nb_livraisons_a_temps)} livraisons à temps sur ${formatFeatureValue(delivery.features.nb_commandes_livrees)}`);
  }
  return reasons;
}

function analyzeDossier(order, buyerFeatures, deliveryFeatures) {
  const buyer = buyerFeatures
    ? scoreModel(buyerModel, buyerFeatures, buyerFeatureLabels)
    : {
      score: null,
      probability: null,
      status: 'no_history',
      features: null,
      reasons: ['Aucun historique de paiement exploitable : l’acheteur n’est pas noté par le modèle.'],
    };
  const hasDeliveryHistory = Boolean(deliveryFeatures && deliveryFeatures.hasHistory);
  const delivery = hasDeliveryHistory
    ? scoreModel(deliveryModel, deliveryFeatures.features, deliveryFeatureLabels)
    : {
      score: 65,
      probability: null,
      status: 'floor',
      label: 'Plancher, sans historique',
      features: null,
      reasons: ['Aucun historique de livraison : le plancher de 65 est appliqué, sans score modèle.'],
    };
  const buyerRecommendations = buyer.score === null ? null : buyerTerms(buyer.score);
  const deliveryLots = deliveryLotCount(
    delivery.score,
    Number(delivery.features?.nb_livraisons_a_temps || 0),
  );
  const amount = Number(order.amount);
  const arbounAmount = buyerRecommendations?.arbounRatePercent === null
    || buyerRecommendations?.arbounRatePercent === undefined
    ? null
    : Math.round(amount * buyerRecommendations.arbounRatePercent / 100);
  const financingCost = Number(order.financingCost ?? order.financing_cost ?? 0);
  const sellerNetAmount = Number(order.sellerNetAmount ?? order.seller_net_amount ?? 0);
  const eligible = buyerRecommendations?.eligible === true && delivery.score >= 50;

  const reasons = [...buyer.reasons, ...delivery.reasons];
  let advice;
  if (buyer.score === null) {
    advice = 'Demander un historique de paiement vérifiable avant toute décision de financement.';
  } else if (!eligible) {
    advice = 'Le dossier ne satisfait pas les seuils indicatifs du prototype ; une revue humaine est nécessaire.';
  } else if (delivery.status === 'floor') {
    advice = 'Le plancher de livraison recommande au plus quatre lots ; confirmer manuellement avant toute décision.';
  } else if (deliveryLots === 2) {
    advice = 'Les résultats indicatifs permettent d’envisager deux lots, sous réserve d’une validation humaine.';
  } else {
    advice = 'Les résultats indicatifs recommandent quatre lots, sous réserve d’une validation humaine.';
  }

  if (buyer.status === 'scored') {
    buyer.advice = buyerRecommendations.eligible
      ? `Barème indicatif : arboun ${buyerRecommendations.arbounRatePercent} %, prime ${buyerRecommendations.premiumRatePercent} %.`
      : 'Score inférieur à 50 : non éligible selon le barème indicatif.';
  } else {
    buyer.advice = 'Acheteur sans historique : non noté par le modèle.';
  }
  delivery.advice = delivery.status === 'floor'
    ? 'Plancher de 65 sans historique ; quatre lots au maximum, à confirmer manuellement.'
    : deliveryLots === null
      ? 'Score inférieur à 50 : non éligible selon le barème indicatif.'
      : `Le barème indicatif recommande ${deliveryLots} lot${deliveryLots > 1 ? 's' : ''}.`;

  return {
    buyer,
    delivery: { ...delivery, recommendedLots: deliveryLots },
    recommendedLots: deliveryLots,
    arbounRatePercent: buyerRecommendations?.arbounRatePercent ?? null,
    arbounAmount,
    premiumRatePercent: buyerRecommendations?.premiumRatePercent ?? null,
    financingCost,
    sellerNetAmount,
    eligible,
    reasons,
    bayaReasons: buildBayaReasons(buyer, delivery, deliveryLots),
    advice,
    modelNotice: 'Modèle entraîné sur données synthétiques, prototype.',
  };
}

module.exports = { analyzeDossier, buyerTerms, deliveryLotCount };
