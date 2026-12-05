// Fonction de coût unique : frais + prime d'assurance, en pourcentage du montant de la commande (ou du contrat).
// Pour Baya : 4 500 DT, frais 3 %, prime 2 % (acheteur noté 88, barème ≥ 80) → 135 + 90 = 225 DT,
// la valeur affichée dans l'offre (backend/scripts/seed-demo.js). La simulation agricole utilise la même fonction.
// Le modèle de langage ne calcule jamais ces montants : ils lui sont fournis.

const FEE_RATE_PERCENT = 3;
const MAX_PREMIUM_RATE_PERCENT = 3; // plafond : jamais plus de 3 % de prime

const roundDt = (value) => Math.round(value * 1000) / 1000; // le dinar compte 1 000 millimes

function financingCost({ amount, premiumRatePercent, feeRatePercent = FEE_RATE_PERCENT }) {
  const base = Number(amount);
  if (!Number.isFinite(base) || base <= 0) throw new Error('Montant invalide.');
  const premiumRate = Math.min(Number(premiumRatePercent), MAX_PREMIUM_RATE_PERCENT);
  if (!Number.isFinite(premiumRate) || premiumRate < 0) throw new Error('Taux de prime invalide.');
  const fees = roundDt((base * feeRatePercent) / 100);
  const premium = roundDt((base * premiumRate) / 100);
  return {
    amount: base,
    feeRatePercent,
    premiumRatePercent: premiumRate,
    fees,
    premium,
    total: roundDt(fees + premium),
  };
}

module.exports = { financingCost, FEE_RATE_PERCENT, MAX_PREMIUM_RATE_PERCENT };
