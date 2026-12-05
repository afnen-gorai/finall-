// Notifications expliquées : construites à partir des événements déjà en base (aucune table nouvelle).
// Chaque notification porte une date, un titre, un montant éventuel et une « raison » en une phrase,
// calculée par le code (jamais par un modèle de langage). Tous les paiements sont simulés.

const formatDt = (value) => `${new Intl.NumberFormat('fr-FR').format(Number(value)).replace(/ | /g, ' ')} DT`;
const iso = (value) => (value ? new Date(value).toISOString() : null);

// Ordre d'affichage quand deux événements ont la même date (même transaction).
const RANK = { arboun: 1, dossier: 2, lot: 3, payment_lot: 4, payment_materials: 5, receipt: 6, payment_final: 7, dispute: 8, agri: 9, action: 10 };

// Notifications enregistrées gardées telles quelles : elles signalent une action à faire et
// ne correspondent à aucun événement expliqué ci-dessous (pas de doublon dans la cloche).
const ACTION_EVENT_PREFIXES = ['order-created:', 'offer-accepted:', 'proof-submitted:', 'supplier-delivery-confirmed:'];

function arbounEvent(order) {
  const percent = Math.round((Number(order.deposit) * 100) / Number(order.amount));
  return {
    id: `arboun:${order.reference}`,
    type: 'arboun',
    title: 'Arboun bloqué',
    amount: Number(order.deposit),
    reason: `La boutique a bloqué ${formatDt(order.deposit)} en séquestre, soit ${percent} % de la commande de ${formatDt(order.amount)}.`,
    createdAt: iso(order.buyer_arboun_confirmed_at),
    orderReference: order.reference,
  };
}

function dossierEvent(order) {
  const missing = [
    !order.offer_accepted_at && 'l’acceptation de l’offre',
    !order.buyer_arboun_confirmed_at && 'l’arboun de la boutique',
  ].filter(Boolean);
  return {
    id: `dossier:${order.reference}`,
    type: 'dossier',
    title: 'Dossier approuvé',
    amount: null,
    reason: missing.length
      ? `Le financeur a approuvé le dossier ; il manque encore ${missing.join(' et ')} avant tout versement.`
      : 'Le financeur a approuvé le dossier : les trois conditions sont réunies, le financement des matières démarre.',
    createdAt: iso(order.finance_approved_at),
    orderReference: order.reference,
  };
}

function lotDecisionEvent(proof) {
  const label = proof.lot_number ? `Lot ${proof.lot_number}` : `Étape ${Number(proof.stage) + 1}`;
  const counted = proof.vision_status === 'completed' && proof.vision_article_count !== null && proof.vision_article_count !== undefined;
  const expected = proof.lot_quantity ?? proof.expected_quantity;
  const count = counted ? `${proof.vision_article_count} articles visibles sur ${expected} attendus` : null;
  const note = proof.review_note ? String(proof.review_note).trim().replace(/[.\s]+$/, '') : '';
  let reason;
  if (proof.status === 'rejected') {
    reason = count ? `${label} refusé : ${count}.` : note ? `${label} refusé : ${note}.` : `${label} refusé par le financeur.`;
  } else {
    reason = count
      ? `${label} approuvé : ${count}, preuve validée par le financeur.`
      : `${label} approuvé : preuve photo validée par le financeur.`;
  }
  return {
    id: `proof:${proof.id}`,
    type: 'lot',
    title: `${label} ${proof.status === 'rejected' ? 'refusé' : 'approuvé'}`,
    amount: null,
    reason,
    createdAt: iso(proof.reviewed_at),
    orderReference: proof.reference,
    lotNumber: proof.lot_number ?? null,
  };
}

function demoAdvanceEvent(lot) {
  return {
    id: `lot-demo:${lot.reference}:${lot.lot_number}`,
    type: 'lot',
    title: `Lot ${lot.lot_number} approuvé`,
    amount: null,
    reason: `Lot ${lot.lot_number} approuvé par avance de démonstration, sans examen de photo.`,
    createdAt: iso(lot.approved_at),
    orderReference: lot.reference,
    lotNumber: lot.lot_number,
  };
}

function paymentEvent(payment) {
  const lot = payment.lot_number ? ` du lot ${payment.lot_number}` : '';
  const reasons = {
    production_lot: `${formatDt(payment.amount)} versés à ${payment.counterparty} pour le lot${lot.replace(' du lot', '')} validé (paiement simulé).`,
    materials_supplier: `${formatDt(payment.amount)} versés au fournisseur (${payment.counterparty}) pour les matières${lot} (paiement simulé).`,
    final_balance: `Solde de ${formatDt(payment.amount)} versé à ${payment.counterparty} après la réception confirmée par la boutique (paiement simulé).`,
  };
  const type = { production_lot: 'payment_lot', materials_supplier: 'payment_materials', final_balance: 'payment_final' }[payment.event_type];
  return {
    id: `payment:${payment.id}`,
    type,
    title: 'Paiement simulé versé',
    amount: Number(payment.amount),
    reason: reasons[payment.event_type],
    createdAt: iso(payment.created_at),
    orderReference: payment.reference,
    lotNumber: payment.lot_number ?? null,
  };
}

function receiptEvent(order) {
  return {
    id: `receipt:${order.reference}`,
    type: 'receipt',
    title: 'Réception confirmée',
    amount: null,
    reason: `La boutique a confirmé avoir reçu la commande « ${order.title} » : la créance existe et le solde peut être versé.`,
    createdAt: iso(order.receipt_confirmed_at),
    orderReference: order.reference,
  };
}

const DISPUTE_REASONS = { qualite: 'qualité', quantite: 'quantité', retard: 'retard', paiement: 'paiement', autre: 'autre motif' };
function disputeEvents(dispute) {
  const events = [{
    id: `dispute:${dispute.id}:open`,
    type: 'dispute',
    title: 'Litige ouvert',
    amount: null,
    reason: `Litige (${DISPUTE_REASONS[dispute.reason] || dispute.reason}) signalé par ${dispute.opened_by_role === 'finance' ? 'le financeur' : 'l’artisane'} sur la commande ${dispute.reference}.`,
    createdAt: iso(dispute.created_at),
    orderReference: dispute.reference,
  }];
  if (dispute.resolved_at) {
    events.push({
      id: `dispute:${dispute.id}:closed`,
      type: 'dispute',
      title: dispute.status === 'resolu' ? 'Litige résolu' : 'Litige rejeté',
      amount: null,
      reason: `Le financeur a ${dispute.status === 'resolu' ? 'résolu' : 'rejeté'} le litige (${DISPUTE_REASONS[dispute.reason] || dispute.reason}) sur la commande ${dispute.reference}.`,
      createdAt: iso(dispute.resolved_at),
      orderReference: dispute.reference,
    });
  }
  return events;
}

// Simulation agricole : « Proposition agricole » avec sa cause (calculée par le code).
function agriEvent(row) {
  return {
    id: `agri:${row.id}`,
    type: 'agri',
    title: 'Proposition agricole',
    amount: null,
    reason: row.cause,
    createdAt: iso(row.created_at),
    orderReference: null,
    destination: 'agri',
  };
}

function actionEvent(row) {
  return {
    id: `stored:${row.id}`,
    type: 'action',
    title: row.title,
    amount: null,
    reason: row.message,
    createdAt: iso(row.created_at),
    orderReference: row.order_reference,
    destination: row.destination,
  };
}

// Assemble et trie (du plus ancien au plus récent) les événements déjà chargés. Fonction pure, testée.
function buildExplainedFeed({ role, orders = [], proofs = [], demoLots = [], payments = [], disputes = [], actions = [], simulations = [] }) {
  const events = [];
  for (const order of orders) {
    if (order.buyer_arboun_confirmed_at) events.push(arbounEvent(order));
    if (order.finance_approved_at) events.push(dossierEvent(order));
    if (order.receipt_confirmed_at) events.push(receiptEvent(order));
  }
  for (const proof of proofs) events.push(lotDecisionEvent(proof));
  for (const lot of demoLots) events.push(demoAdvanceEvent(lot));
  for (const payment of payments) {
    if (['production_lot', 'materials_supplier', 'final_balance'].includes(payment.event_type)) events.push(paymentEvent(payment));
  }
  for (const dispute of disputes) events.push(...disputeEvents(dispute));
  for (const action of actions) events.push(actionEvent(action));
  for (const simulation of simulations) events.push(agriEvent(simulation));

  const destination = role === 'finance' ? 'review' : 'orders';
  return events
    .filter((event) => event.createdAt)
    .map((event) => ({ ...event, destination: event.destination || (event.type === 'dispute' ? 'disputes' : destination), message: event.reason }))
    .sort((a, b) => (Date.parse(a.createdAt) - Date.parse(b.createdAt))
      || (RANK[a.type] - RANK[b.type])
      || ((a.lotNumber ?? 0) - (b.lotNumber ?? 0)));
}

// Charge les événements visibles par l'utilisateur : ses commandes (entrepreneur) ou toutes (financeur).
async function loadExplainedFeed(db, { userId, role }) {
  if (!['entrepreneur', 'finance'].includes(role)) return [];
  const own = role === 'entrepreneur';
  const scope = own ? 'WHERE o.user_id = ?' : '';
  const scopeAnd = own ? 'AND o.user_id = ?' : '';
  const params = own ? [userId] : [];

  const [orders] = await db.query(
    `SELECT o.id, o.reference, o.title, o.amount, o.deposit, o.buyer_arboun_confirmed_at, o.offer_accepted_at,
       o.finance_approved_at, o.receipt_confirmed_at
     FROM orders o ${scope}`,
    params,
  );
  const [proofs] = await db.query(
    `SELECT p.id, p.status, p.stage, p.reviewed_at, p.review_note, p.vision_status, p.vision_article_count,
       l.lot_number, l.quantity AS lot_quantity, o.expected_quantity, o.reference
     FROM order_proofs p JOIN orders o ON o.id = p.order_id
     LEFT JOIN order_production_lots l ON l.id = p.production_lot_id
     WHERE p.status IN ('approved', 'rejected') AND p.reviewed_at IS NOT NULL ${scopeAnd}`,
    params,
  );
  const [demoLots] = await db.query(
    `SELECT l.lot_number, l.approved_at, o.reference
     FROM order_production_lots l JOIN orders o ON o.id = l.order_id
     WHERE l.decision_type = 'demo_advance' AND l.approved_at IS NOT NULL ${scopeAnd}`,
    params,
  );
  const [payments] = await db.query(
    `SELECT pay.id, pay.event_type, pay.amount, pay.counterparty, pay.created_at, l.lot_number, o.reference
     FROM simulated_payments pay JOIN orders o ON o.id = pay.order_id
     LEFT JOIN order_production_lots l ON l.id = pay.production_lot_id
     WHERE pay.event_type IN ('production_lot', 'materials_supplier', 'final_balance') ${scopeAnd}`,
    params,
  );
  let disputes = [];
  try {
    [disputes] = await db.query(
      `SELECT d.id, d.reason, d.status, d.opened_by_role, d.created_at, d.resolved_at, o.reference
       FROM order_disputes d JOIN orders o ON o.id = d.order_id ${scope}`,
      params,
    );
  } catch (error) {
    if (error.code !== 'ER_NO_SUCH_TABLE') throw error; // litiges non suivis sans la migration 015
  }
  // Simulations agricoles de l'utilisateur lui-même (migration 016 ; absente = aucune).
  let simulations = [];
  try {
    [simulations] = await db.query('SELECT id, cause, created_at FROM agri_simulations WHERE user_id = ? ORDER BY created_at DESC LIMIT 20', [userId]);
  } catch (error) {
    if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
  }
  const [actions] = await db.query(
    `SELECT id, title, message, destination, order_reference, created_at, event_key
     FROM notifications WHERE user_id = ? AND (${ACTION_EVENT_PREFIXES.map(() => 'event_key LIKE ?').join(' OR ')})`,
    [userId, ...ACTION_EVENT_PREFIXES.map((prefix) => `${prefix}%`)],
  );
  return buildExplainedFeed({ role, orders, proofs, demoLots, payments, disputes, actions, simulations });
}

module.exports = { buildExplainedFeed, loadExplainedFeed, ACTION_EVENT_PREFIXES };
