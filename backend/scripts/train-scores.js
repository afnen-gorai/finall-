const fs = require('fs/promises');
const path = require('path');

const SEED = 42;
const SAMPLE_COUNT = 1000;
const BUYER_FEATURES = [
  'anciennete_boutique',
  'nb_commandes_honorees',
  'retard_moyen_jours',
  'nb_retards',
];
const DELIVERY_FEATURES = [
  'mois_activite',
  'nb_commandes_livrees',
  'nb_livraisons_a_temps',
  'incident_declare',
  'montant_commande_vs_historique',
];

function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function between(random, min, max) {
  return min + random() * (max - min);
}

function integerBetween(random, min, max) {
  return Math.floor(between(random, min, max + 1));
}

function sigmoid(value) {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

function createBuyerDataset(random) {
  return Array.from({ length: SAMPLE_COUNT }, (_, index) => {
    const profile = index % 10 < 4 ? 'reliable' : index % 10 < 7 ? 'intermediate' : 'late';
    const values = profile === 'reliable'
      ? [
        integerBetween(random, 5, 12),
        integerBetween(random, 12, 40),
        between(random, 0, 6),
        integerBetween(random, 0, 2),
      ]
      : profile === 'intermediate'
        ? [
          integerBetween(random, 1, 8),
          integerBetween(random, 3, 20),
          between(random, 3, 24),
          integerBetween(random, 1, 7),
        ]
        : [
          integerBetween(random, 0, 4),
          integerBetween(random, 0, 12),
          between(random, 12, 50),
          integerBetween(random, 3, 14),
        ];
    const [age, orders, lateDays, lateOrders] = values;
    const probability = sigmoid(-1.5 + 0.35 * age + 0.08 * orders - 0.1 * lateDays - 0.2 * lateOrders);
    return { values, label: random() < probability ? 1 : 0 };
  });
}

function createDeliveryDataset(random) {
  return Array.from({ length: SAMPLE_COUNT }, (_, index) => {
    const profile = index % 10 < 4 ? 'reliable' : index % 10 < 7 ? 'intermediate' : 'late';
    const months = profile === 'reliable'
      ? integerBetween(random, 12, 120)
      : profile === 'intermediate'
        ? integerBetween(random, 3, 48)
        : integerBetween(random, 0, 24);
    const orders = profile === 'reliable'
      ? integerBetween(random, 8, 45)
      : profile === 'intermediate'
        ? integerBetween(random, 2, 20)
        : integerBetween(random, 0, 12);
    const onTime = profile === 'reliable'
      ? orders - integerBetween(random, 0, Math.min(3, orders))
      : profile === 'intermediate'
        ? integerBetween(random, 0, orders)
        : integerBetween(random, 0, Math.floor(orders * 0.6));
    const incident = profile === 'reliable'
      ? (random() < 0.04 ? 1 : 0)
      : profile === 'intermediate'
        ? (random() < 0.25 ? 1 : 0)
        : (random() < 0.65 ? 1 : 0);
    const amountRatio = profile === 'reliable'
      ? between(random, 0.5, 1.5)
      : profile === 'intermediate'
        ? between(random, 0.7, 2)
        : between(random, 1, 3);
    const values = [months, orders, onTime, incident, amountRatio];
    const probability = sigmoid(
      -1.8 + 0.025 * months + 0.1 * orders + 0.12 * onTime
      - 1.7 * incident - 1.1 * Math.max(0, amountRatio - 1),
    );
    return { values, label: random() < probability ? 1 : 0 };
  });
}

function standardize(dataset, trainingIndices) {
  const featureCount = dataset[0].values.length;
  const means = Array.from({ length: featureCount }, (_, column) => (
    trainingIndices.reduce((sum, index) => sum + dataset[index].values[column], 0) / trainingIndices.length
  ));
  const standardDeviations = means.map((mean, column) => {
    const variance = trainingIndices.reduce((sum, index) => (
      sum + (dataset[index].values[column] - mean) ** 2
    ), 0) / trainingIndices.length;
    return Math.sqrt(variance) || 1;
  });
  return { means, standardDeviations };
}

function trainModel(dataset, featureNames, target, random) {
  const indices = dataset.map((_example, index) => index);
  for (let index = indices.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [indices[index], indices[swapIndex]] = [indices[swapIndex], indices[index]];
  }
  const testSize = Math.round(dataset.length * 0.2);
  const testIndices = indices.slice(0, testSize);
  const trainingIndices = indices.slice(testSize);
  const { means, standardDeviations } = standardize(dataset, trainingIndices);
  const coefficients = Array(featureNames.length).fill(0);
  let intercept = 0;
  const learningRate = 0.12;
  const epochs = 5000;

  for (let epoch = 0; epoch < epochs; epoch += 1) {
    const gradients = Array(featureNames.length).fill(0);
    let interceptGradient = 0;
    for (const index of trainingIndices) {
      const example = dataset[index];
      const standardized = example.values.map((value, featureIndex) => (
        (value - means[featureIndex]) / standardDeviations[featureIndex]
      ));
      const prediction = sigmoid(intercept + standardized.reduce(
        (sum, value, featureIndex) => sum + value * coefficients[featureIndex],
        0,
      ));
      const error = prediction - example.label;
      interceptGradient += error;
      for (let featureIndex = 0; featureIndex < featureNames.length; featureIndex += 1) {
        gradients[featureIndex] += error * standardized[featureIndex];
      }
    }
    intercept -= learningRate * interceptGradient / trainingIndices.length;
    for (let featureIndex = 0; featureIndex < featureNames.length; featureIndex += 1) {
      coefficients[featureIndex] -= learningRate * (
        gradients[featureIndex] / trainingIndices.length + 0.001 * coefficients[featureIndex]
      );
    }
  }

  const predictions = testIndices.map((index) => {
    const example = dataset[index];
    const standardized = example.values.map((value, featureIndex) => (
      (value - means[featureIndex]) / standardDeviations[featureIndex]
    ));
    const probability = sigmoid(intercept + standardized.reduce(
      (sum, value, featureIndex) => sum + value * coefficients[featureIndex],
      0,
    ));
    return { label: example.label, probability, predicted: probability >= 0.5 ? 1 : 0 };
  });
  const correct = predictions.filter((prediction) => prediction.predicted === prediction.label).length;
  const recallByClass = {};
  for (const label of [0, 1]) {
    const actual = predictions.filter((prediction) => prediction.label === label);
    recallByClass[label] = actual.length
      ? predictions.filter((prediction) => prediction.label === label && prediction.predicted === label).length / actual.length
      : 0;
  }
  let concordantPairs = 0;
  let tiedPairs = 0;
  let positiveNegativePairs = 0;
  for (const positive of predictions.filter((prediction) => prediction.label === 1)) {
    for (const negative of predictions.filter((prediction) => prediction.label === 0)) {
      positiveNegativePairs += 1;
      if (positive.probability > negative.probability) concordantPairs += 1;
      else if (positive.probability === negative.probability) tiedPairs += 1;
    }
  }
  const rocAuc = positiveNegativePairs
    ? (concordantPairs + tiedPairs / 2) / positiveNegativePairs
    : 0;

  return {
    algorithm: 'regression_logistique',
    target,
    seed: SEED,
    trainingExamples: dataset.length,
    testFraction: 0.2,
    featureNames,
    means,
    standardDeviations,
    coefficients,
    intercept,
    metrics: {
      accuracy: correct / predictions.length,
      recallByClass,
      rocAuc,
    },
  };
}

async function trainScores() {
  const buyerRandom = createRandom(SEED);
  const deliveryRandom = createRandom(SEED + 1);
  const buyerModel = trainModel(
    createBuyerDataset(buyerRandom),
    BUYER_FEATURES,
    'paiement_a_temps',
    createRandom(SEED + 2),
  );
  const deliveryModel = trainModel(
    createDeliveryDataset(deliveryRandom),
    DELIVERY_FEATURES,
    'livraison_a_temps',
    createRandom(SEED + 3),
  );
  const outputDirectory = path.join(__dirname, '..', 'models');
  await fs.mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(outputDirectory, 'acheteur.json'), `${JSON.stringify(buyerModel, null, 2)}\n`),
    fs.writeFile(path.join(outputDirectory, 'livraison.json'), `${JSON.stringify(deliveryModel, null, 2)}\n`),
  ]);
  return { buyerModel, deliveryModel };
}

if (require.main === module) {
  trainScores().then(({ buyerModel, deliveryModel }) => {
    for (const [name, model] of [['acheteur', buyerModel], ['livraison', deliveryModel]]) {
      console.log(`${name} : AUC ${model.metrics.rocAuc.toFixed(3)}, exactitude ${model.metrics.accuracy.toFixed(3)}, rappel classe 0 ${model.metrics.recallByClass[0].toFixed(3)}, classe 1 ${model.metrics.recallByClass[1].toFixed(3)}.`);
    }
    console.log('Modèles écrits dans backend/models/.');
  }).catch((error) => {
    console.error('Échec de l’entraînement des scores :', error.message);
    process.exitCode = 1;
  });
}

module.exports = { trainScores };
