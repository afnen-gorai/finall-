function buildReviewAssistance(proof) {
  const signals = [];
  const today = new Date();
  const deliveryDate = new Date(`${proof.deliveryDate}T00:00:00.000Z`);
  const daysUntilDelivery = Math.ceil((deliveryDate.getTime() - Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  )) / 86400000);

  if (Number(proof.deposit) === 0) {
    signals.push({
      type: 'check',
      message: 'Aucun arboun déclaré : confirmer avec le dossier si un acompte client est prévu. Le paiement n’est pas vérifié automatiquement.',
    });
  }
  if (daysUntilDelivery < 0) {
    signals.push({
      type: 'urgent',
      message: `La date de livraison prévue est dépassée de ${Math.abs(daysUntilDelivery)} jour(s). Vérifier l’avancement avec l’entrepreneur.`,
    });
  } else if (daysUntilDelivery <= 7) {
    signals.push({
      type: 'check',
      message: `Livraison prévue dans ${daysUntilDelivery} jour(s) : vérifier que le calendrier reste réaliste.`,
    });
  }
  if (Number(proof.rejectedProofCount) > 0) {
    signals.push({
      type: 'check',
      message: `${proof.rejectedProofCount} preuve(s) précédente(s) de cette commande ont été refusées. Comparer les motifs de refus avec le nouveau document.`,
    });
  }
  if (Number(proof.completedOrderCount) === 0) {
    signals.push({
      type: 'context',
      message: 'Aucune commande terminée n’est enregistrée sur ce compte : l’historique disponible est limité.',
    });
  }
  if (signals.length === 0) {
    signals.push({
      type: 'context',
      message: 'Aucun signal de vérification supplémentaire détecté par les règles de démonstration.',
    });
  }

  return {
    method: 'Règles transparentes de démonstration — aucun modèle IA génératif',
    daysUntilDelivery,
    depositRatio: Number(proof.amount) > 0
      ? Number((Number(proof.deposit) / Number(proof.amount) * 100).toFixed(1))
      : null,
    signals,
    disclaimer: 'Ces éléments sont des repères factuels, pas un score de crédit ni une recommandation de financement. Vérifier les pièces et décider humainement.',
  };
}

module.exports = { buildReviewAssistance };
