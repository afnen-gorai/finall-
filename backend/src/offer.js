const { buyerTerms } = require('./scores');

const BASIS_POINTS = 10000n;
const DEFAULT_DELIVERY_LOTS = 4;

function toMillimes(value, label) {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string' || !/^\d{1,12}(?:\.\d{1,3})?$/.test(text)) {
    throw new Error(`${label} doit être un montant positif avec au plus trois décimales.`);
  }
  const [whole, fraction = ''] = text.split('.');
  const millimes = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  if (millimes <= 0n) throw new Error(`${label} doit être supérieur à zéro.`);
  return millimes;
}

function toRateBasisPoints(value) {
  const text = String(value);
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(text)) throw new Error('Taux invalide.');
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function roundRatio(numerator, denominator) {
  return (numerator + denominator / 2n) / denominator;
}

function applyRate(amount, ratePercent) {
  return roundRatio(amount * toRateBasisPoints(ratePercent), BASIS_POINTS);
}

function money(millimes) {
  const whole = millimes / 1000n;
  const fraction = String(millimes % 1000n).padStart(3, '0');
  return `${whole}.${fraction}`;
}

function allocate(total, weights) {
  const weightTotal = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
  let remainder = total;
  return weights.map((weight, index) => {
    if (index === weights.length - 1) return remainder;
    const proportional = roundRatio(total * BigInt(weight), weightTotal);
    const amount = proportional > remainder ? remainder : proportional;
    remainder -= amount;
    return amount;
  });
}

function validScore(score, label) {
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    throw new Error(`${label} doit être un entier entre 0 et 100.`);
  }
  return score;
}

function makeRefusal(reason, advice, values = {}) {
  return {
    eligible: false,
    simulation: true,
    nb_lots: 0,
    raisons: [reason],
    conseil: advice,
    montants_par_lot: [],
    ...values,
  };
}

function calculateOffer({
  orderAmount,
  materialsCost,
  orderQuantity,
  buyerScore,
  deliveryScore,
  deliveriesOnTime = 0,
  artisanCompletedDeliveries = 0,
  artisanOnTimeDeliveries = deliveriesOnTime,
  artisanNegativeSignal = false,
  buyerKnown = buyerScore !== null && buyerScore !== undefined,
  comparableAmountHonored = false,
  documentValid = false,
}) {
  if (documentValid !== true) {
    return makeRefusal(
      'Le document justificatif est absent ou invalide.',
      'Vérifier le bon de commande et les justificatifs avant de recalculer l’offre.',
    );
  }

  const amount = toMillimes(orderAmount, 'Le montant de la commande');
  const materials = toMillimes(materialsCost, 'Le coût des matières');
  if (!Number.isSafeInteger(orderQuantity) || orderQuantity < 1) {
    throw new Error('La quantité de la commande doit être un entier positif.');
  }
  if (!Number.isSafeInteger(artisanCompletedDeliveries) || artisanCompletedDeliveries < 0) {
    throw new Error('Le nombre de livraisons honorées doit être un entier positif ou nul.');
  }

  const effectiveScore = validScore(deliveryScore, 'Le score effectif');
  const scoredBuyer = buyerScore === null || buyerScore === undefined
    ? null
    : validScore(buyerScore, 'Le score acheteur');
  const terms = buyerTerms(scoredBuyer === null ? 50 : scoredBuyer);
  const artisanCap = artisanNegativeSignal || effectiveScore < 50
    ? 0n
    : artisanOnTimeDeliveries >= 2 && effectiveScore >= 80
      ? 12000000n
      : artisanCompletedDeliveries >= 1
        ? 6000000n
        : 3600000n;
  const buyerCap = scoredBuyer !== null && scoredBuyer < 50
    ? 0n
    : !buyerKnown || scoredBuyer === null || scoredBuyer < 65
      ? 1500000n
      : scoredBuyer >= 80
        ? 12000000n
        : 6000000n;
  const cap = artisanCap < buyerCap ? artisanCap : buyerCap;
  const refusalValues = {
    montant_commande: money(amount),
    cout_matieres: money(materials),
    plafond_financement: money(cap),
  };

  if (effectiveScore < 50) {
    return makeRefusal(
      `Score effectif insuffisant : ${effectiveScore}, inférieur à 50.`,
      'Améliorer l’historique de livraison et demander une nouvelle évaluation.',
      refusalValues,
    );
  }
  if (scoredBuyer !== null && scoredBuyer < 50) {
    return makeRefusal(
      `Score acheteur insuffisant : ${scoredBuyer}, inférieur à 50.`,
      'Faire examiner le dossier par le financeur avant toute nouvelle demande.',
      refusalValues,
    );
  }
  if (!terms.eligible) {
    return makeRefusal(
      'Le barème acheteur ne permet pas de calculer une offre.',
      'Faire vérifier les informations de l’acheteur.',
      refusalValues,
    );
  }

  const financingRate = 3 + terms.premiumRatePercent;
  const financingCost = applyRate(amount, financingRate);
  const remaining = amount - materials - financingCost;
  if (remaining <= 0n) {
    return makeRefusal(
      'Le coût des matières et du financement ne laisse aucun solde positif.',
      'Vérifier le montant de la commande et le coût des matières.',
      { ...refusalValues, cout_financement: money(financingCost) },
    );
  }
  const remuneration = remaining < roundRatio((amount - materials) * 4000n, BASIS_POINTS)
    ? remaining
    : roundRatio((amount - materials) * 4000n, BASIS_POINTS);
  if (materials + remuneration > cap) {
    return makeRefusal(
      `Le besoin de financement de ${money(materials + remuneration)} DT dépasse le plafond de ${money(cap)} DT.`,
      'Réduire le montant ou les matières demandées, ou présenter un historique plus solide.',
      {
        ...refusalValues,
        cout_financement: money(financingCost),
        remuneration_totale: money(remuneration),
      },
    );
  }

  const buyerDeposit = applyRate(amount, terms.arbounRatePercent);
  const finalBalance = remaining - remuneration;
  const buyerRemainder = amount - buyerDeposit;
  const lotCount = effectiveScore >= 50 && effectiveScore <= 64
    ? DEFAULT_DELIVERY_LOTS
    : effectiveScore >= 80
      && artisanOnTimeDeliveries >= 2
      && comparableAmountHonored
      ? 2
      : DEFAULT_DELIVERY_LOTS;
  if (orderQuantity < lotCount) {
    return makeRefusal(
      `La quantité de ${orderQuantity} articles ne permet pas de constituer ${lotCount} lots positifs.`,
      'Augmenter la quantité commandée ou faire examiner une autre répartition par le financeur.',
      { ...refusalValues, cout_financement: money(financingCost) },
    );
  }
  const quantities = Array.from({ length: lotCount }, (_, index) => (
    Math.floor(orderQuantity / lotCount) + (index === lotCount - 1 ? orderQuantity % lotCount : 0)
  ));
  const materialsByLot = allocate(materials, quantities);
  const remunerationByLot = allocate(remuneration, quantities);
  const splitMaterials = effectiveScore >= 50 && effectiveScore <= 64;
  const materialsAtStart = materialsByLot.map((value) => (
    splitMaterials ? roundRatio(value, 2n) : value
  ));
  const materialsAtMidLot = materialsByLot.map((value, index) => (
    splitMaterials ? value - materialsAtStart[index] : 0n
  ));

  let exposure = materialsAtStart[0];
  const exposures = [money(exposure)];
  const lots = materialsByLot.map((_, index) => {
    const nextMaterials = index < lotCount - 1 ? materialsAtStart[index + 1] : 0n;
    const lot = {
      lot: index + 1,
      quantite: quantities[index],
      matieres_totales: money(materialsByLot[index]),
      matieres_a_approbation: money(index === 0 ? materialsAtStart[index] : 0n),
      matieres_a_mi_lot: money(materialsAtMidLot[index]),
      remuneration_a_validation: money(remunerationByLot[index]),
      matieres_liberees_a_validation: money(nextMaterials),
      exposition_pre_livraison: money(exposure),
    };
    exposure += materialsAtMidLot[index] + remunerationByLot[index] + nextMaterials;
    exposures.push(money(exposure));
    return lot;
  });

  return {
    eligible: true,
    simulation: true,
    montant_commande: money(amount),
    cout_matieres: money(materials),
    taux_arboun: terms.arbounRatePercent,
    taux_prime: terms.premiumRatePercent,
    arboun: money(buyerDeposit),
    cout_financement: money(financingCost),
    remuneration_totale: money(remuneration),
    solde: money(finalBalance),
    reste_acheteur: money(buyerRemainder),
    net_artisane: money(remaining),
    nb_lots: lotCount,
    plafond_financement: money(cap),
    exposition_pre_livraison: exposures,
    raisons: [
      `Score effectif ${effectiveScore} et score acheteur ${scoredBuyer ?? 'inconnu'}.`,
      `Besoin matières + rémunération : ${money(materials + remuneration)} DT sur un plafond de ${money(cap)} DT.`,
    ],
    conseil: 'Soumettre le dossier au financeur ; cette simulation ne remplace pas sa décision.',
    montants_par_lot: lots,
  };
}

module.exports = { calculateOffer, toMillimes, money };
