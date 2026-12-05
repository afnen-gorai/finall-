require('dotenv').config({ path: '../.env' });
const fs = require('fs/promises');
const path = require('path');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const multer = require('multer');
const db = require('./db');
const { buildReviewAssistance } = require('../../ai/review-assistant');
const { analyzeDossier } = require('./scores');
const { calculateOffer, money: formatOfferMoney, toMillimes } = require('./offer');
const { buildFinancePortfolio, buildTransactionHistory, buildWallet } = require('./wallet');
const { createLlmService } = require('./llm');
const { createRetriever } = require('./rag');
const { createAssistantHandlers } = require('./assistant');
const { createTtsService, createSpeechHandler } = require('./tts');
const { createSttService, createTranscribeHandler, MAX_AUDIO_BYTES } = require('./stt');
const { createVoiceService, createVoiceTranscribeHandler } = require('./voiceTranscribe');
const { loadExplainedFeed } = require('./notificationFeed');
const { createAgriHandlers } = require('./agriRoutes');
const { createAgentHandler } = require('./agent');
const { createKnowledgeBase } = require('./knowledge');
const { createAuditLogger, createAuditListHandler } = require('./audit');
const { createAdminHandlers } = require('./admin');
const { createDisputeHandlers, disputeCountsByOrder, DISPUTE_REASONS } = require('./disputes');
const { createBuyerOpinionService } = require('./buyerOpinion');
const { createOrderDocumentProof, verifyOrderDocumentProof } = require('./orderDocumentProof');
const {
  buildVisionSuggestion,
  createOrderDocumentAnalyzer,
  createGeminiTextJson,
  createVisionAnalyzer,
  redactVisionDiagnostic,
  visionUnavailableReason,
} = require('./vision');

if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET doit être défini dans le fichier .env.');

const app = express();
app.locals.analyzeProductionPhoto = createVisionAnalyzer();
app.locals.analyzeOrderDocument = createOrderDocumentAnalyzer();
const buyerOpinionService = createBuyerOpinionService({
  db,
  askGemini: createGeminiTextJson({ retries: 0 }),
});
app.locals.assistantLlm = createLlmService();
app.locals.assistantTts = createTtsService();
app.locals.assistantStt = createSttService();
// Voix → texte : service local faster-whisper (WHISPER_URL), repli sur whisper.cpp.
app.locals.voiceService = createVoiceService({ fallbackStt: app.locals.assistantStt });
// Journal d'audit des actions sensibles (étape 22 du plan).
const audit = createAuditLogger({ db });
app.use(cors());
app.use(express.json({ limit: '100kb' }));
const proofStoragePath = path.join(__dirname, '..', 'uploads', 'proofs');
const uploadProof = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowedTypes.has(file.mimetype)) return callback(new Error('Format non accepté. Utilisez une image JPG, PNG ou WEBP.'));
    return callback(null, true);
  },
});

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

async function insertNotification(connection, userId, notification) {
  await connection.query(
    `INSERT INTO notifications (user_id, event_key, title, message, destination, order_reference)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE event_key = VALUES(event_key)`,
    [
      userId,
      notification.eventKey,
      notification.title,
      notification.message,
      notification.destination,
      notification.orderReference || null,
    ],
  );
}

async function notifyRole(connection, role, notification) {
  await connection.query(
    `INSERT INTO notifications (user_id, event_key, title, message, destination, order_reference)
     SELECT id, ?, ?, ?, ?, ? FROM users WHERE role = ?
     ON DUPLICATE KEY UPDATE event_key = VALUES(event_key)`,
    [
      notification.eventKey,
      notification.title,
      notification.message,
      notification.destination,
      notification.orderReference || null,
      role,
    ],
  );
}

async function hasOpenDispute(connection, orderId) {
  const [rows] = await connection.query(
    `SELECT id FROM order_disputes
     WHERE order_id = ? AND status = 'ouvert'
     LIMIT 1 FOR UPDATE`,
    [orderId],
  );
  return rows.length > 0;
}

async function loadDossierAnalysis(order) {
  const [profiles] = await db.query(
    `SELECT shop_age_years, honored_orders, average_payment_delay_days, late_orders
     FROM buyer_score_profiles WHERE buyer_name = ?`,
    [order.buyer_name],
  );
  const profile = profiles[0];
  const buyerFeatures = profile && Number(profile.honored_orders) > 0
    ? {
      anciennete_boutique: Number(profile.shop_age_years),
      nb_commandes_honorees: Number(profile.honored_orders),
      retard_moyen_jours: Number(profile.average_payment_delay_days),
      nb_retards: Number(profile.late_orders),
    }
    : null;

  const [historyRows] = await db.query(
    `SELECT COUNT(*) AS completed_count,
       COALESCE(SUM(CASE
         WHEN COALESCE(delivered_at, DATE(receipt_confirmed_at)) IS NOT NULL
           AND COALESCE(delivered_at, DATE(receipt_confirmed_at)) <= delivery_date THEN 1
         ELSE 0
       END), 0) AS on_time_count,
       TIMESTAMPDIFF(MONTH, MIN(created_at), CURRENT_DATE) AS active_months,
       AVG(amount) AS average_amount
     FROM orders
     WHERE user_id = ? AND id <> ? AND status = 'completed'`,
    [order.user_id, order.id],
  );
  const history = historyRows[0];
  const completedCount = Number(history.completed_count);
  const deliveryFeatures = completedCount > 0
    ? {
      hasHistory: true,
      features: {
        mois_activite: Math.max(0, Number(history.active_months || 0)),
        nb_commandes_livrees: completedCount,
        nb_livraisons_a_temps: Number(history.on_time_count),
        incident_declare: 0,
        montant_commande_vs_historique: Number(history.average_amount) > 0
          ? Number(order.amount) / Number(history.average_amount)
          : 1,
      },
    }
    : null;

  return analyzeDossier(order, buyerFeatures, deliveryFeatures);
}

function parseStoredOffer(value) {
  if (!value) return null;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

async function loadLatestOffer(connection, orderId, { forUpdate = false } = {}) {
  const [rows] = await connection.query(
    `SELECT id, version, offer_json, accepted_at
     FROM order_offers WHERE order_id = ?
     ORDER BY version DESC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
    [orderId],
  );
  if (!rows[0]) return null;
  return {
    id: Number(rows[0].id),
    version: Number(rows[0].version),
    offer: parseStoredOffer(rows[0].offer_json),
    acceptedAt: rows[0].accepted_at,
  };
}

async function calculateOrderOffer(order) {
  const analysis = await loadDossierAnalysis(order);
  const deliveryFeatures = analysis.delivery.features;
  const deliveryCount = Number(deliveryFeatures?.nb_commandes_livrees || 0);
  const onTimeCount = Number(deliveryFeatures?.nb_livraisons_a_temps || 0);
  const amountRatio = Number(deliveryFeatures?.montant_commande_vs_historique || 0);
  const document = typeof order.order_document_extracted === 'string'
    ? JSON.parse(order.order_document_extracted)
    : order.order_document_extracted;
  const offer = calculateOffer({
    orderAmount: String(order.amount),
    materialsCost: String(order.materials_cost),
    orderQuantity: Number(order.expected_quantity),
    buyerScore: analysis.buyer.score,
    deliveryScore: Number(analysis.delivery.score),
    deliveriesOnTime: onTimeCount,
    artisanCompletedDeliveries: deliveryCount,
    artisanOnTimeDeliveries: onTimeCount,
    artisanNegativeSignal: Number(deliveryFeatures?.incident_declare || 0) > 0,
    buyerKnown: analysis.buyer.status === 'scored',
    comparableAmountHonored: deliveryCount >= 1 && amountRatio >= 0.8 && amountRatio <= 1.2,
    documentValid: Boolean(order.order_document_sha256 && document),
  });
  return {
    ...offer,
    inputs: {
      montant_commande: String(order.amount),
      cout_matieres: String(order.materials_cost),
      quantite: Number(order.expected_quantity),
      score_acheteur: analysis.buyer.score,
      score_effectif: Number(analysis.delivery.score),
      livraisons_honorees: deliveryCount,
      livraisons_a_temps: onTimeCount,
      montant_comparable_honore: deliveryCount >= 1 && amountRatio >= 0.8 && amountRatio <= 1.2,
      document_valide: Boolean(order.order_document_sha256 && document),
    },
  };
}

async function saveOfferVersion(connection, order) {
  const latest = await loadLatestOffer(connection, order.id, { forUpdate: true });
  if (latest?.acceptedAt) {
    throw new Error('Une offre acceptée est figée ; toute révision doit attendre une nouvelle commande.');
  }
  const offer = await calculateOrderOffer(order);
  const version = (latest?.version || 0) + 1;
  await connection.query(
    'INSERT INTO order_offers (order_id, version, offer_json) VALUES (?, ?, ?)',
    [order.id, version, JSON.stringify(offer)],
  );
  await connection.query(
    `UPDATE orders SET financing_cost = ?, seller_net_amount = ?, finance_approved_at = NULL
     WHERE id = ?`,
    [
      offer.eligible ? offer.cout_financement : '0.000',
      offer.eligible ? offer.net_artisane : '0.000',
      order.id,
    ],
  );
  return { version, offer };
}

const parseOrder = (body) => {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const itemType = typeof body.itemType === 'string' ? body.itemType.trim() : '';
  const expectedQuantity = Number(body.expectedQuantity);
  const supplier = typeof body.supplier === 'string' ? body.supplier.trim() : '';
  const amount = Number(body.amount);
  const deposit = Number(body.deposit);
  const buyerName = typeof body.buyerName === 'string' ? body.buyerName.trim() : '';
  const buyerTaxId = typeof body.buyerTaxId === 'string' ? body.buyerTaxId.trim() : '';
  const unitPrice = body.unitPrice === undefined || body.unitPrice === null || body.unitPrice === ''
    ? null
    : Number(body.unitPrice);
  const materialsCost = body.materialsCost === undefined || body.materialsCost === null || body.materialsCost === ''
    ? null
    : String(body.materialsCost).trim();
  const orderDate = typeof body.orderDate === 'string' && body.orderDate ? body.orderDate : null;
  const paymentTermDays = body.paymentTermDays === undefined || body.paymentTermDays === null || body.paymentTermDays === ''
    ? null
    : Number(body.paymentTermDays);
  const deliveryDate = typeof body.deliveryDate === 'string' ? body.deliveryDate : '';
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)
    ? new Date(`${deliveryDate}T00:00:00.000Z`)
    : null;
  const parsedOrderDate = orderDate && /^\d{4}-\d{2}-\d{2}$/.test(orderDate)
    ? new Date(`${orderDate}T00:00:00.000Z`)
    : null;

  if (!title || title.length > 160) return 'Le titre est obligatoire (160 caractères maximum).';
  if (!itemType || itemType.length > 160) return 'Le type d’article est obligatoire (160 caractères maximum).';
  if (!Number.isSafeInteger(expectedQuantity) || expectedQuantity < 1 || expectedQuantity > 1000000) {
    return 'La quantité attendue doit être un entier entre 1 et 1 000 000.';
  }
  if (!supplier || supplier.length > 160) return 'Le fournisseur est obligatoire (160 caractères maximum).';
  if (buyerName.length > 160) return 'Le nom de l’acheteur ne peut pas dépasser 160 caractères.';
  if (buyerTaxId.length > 64) return 'Le matricule fiscal ne peut pas dépasser 64 caractères.';
  if (!Number.isSafeInteger(amount) || amount < 100) return 'Le montant doit être un nombre entier d’au moins 100 DT.';
  if (!Number.isSafeInteger(deposit) || deposit < 0 || deposit >= amount) return 'L’arboun doit être positif ou nul et inférieur au montant.';
  if (unitPrice !== null) {
    if (!Number.isFinite(unitPrice) || unitPrice <= 0 || Math.round(unitPrice * 1000) / 1000 !== unitPrice) {
      return 'Le prix unitaire doit être un nombre positif avec au plus trois décimales.';
    }
    if (materialsCost !== null && !/^\d{1,12}(?:\.\d{1,3})?$/.test(materialsCost)) {
      return 'Le coût des matières doit être un montant positif avec au plus trois décimales.';
    }
    if (materialsCost !== null && Number(materialsCost) <= 0) {
      return 'Le coût des matières doit être supérieur à zéro.';
    }
    if (Math.abs(unitPrice * expectedQuantity - amount) > 0.000001) {
      return 'Le montant doit être égal à la quantité multipliée par le prix unitaire.';
    }
  }
  if (orderDate && (
    !parsedOrderDate
    || Number.isNaN(parsedOrderDate.getTime())
    || parsedOrderDate.toISOString().slice(0, 10) !== orderDate
  )) {
    return 'La date de commande est invalide.';
  }
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== deliveryDate) {
    return 'La date de livraison est invalide.';
  }
  if (orderDate && deliveryDate <= orderDate) {
    return 'La date de livraison doit être postérieure à la date de commande.';
  }
  if (
    paymentTermDays !== null
    && (!Number.isSafeInteger(paymentTermDays) || paymentTermDays < 0 || paymentTermDays > 36500)
  ) {
    return 'Le délai de paiement doit être un entier entre 0 et 36 500 jours.';
  }

  return {
    title,
    itemType,
    expectedQuantity,
    supplier,
    amount,
    deposit,
    buyerName,
    buyerTaxId,
    unitPrice,
    materialsCost,
    orderDate,
    paymentTermDays,
    deliveryDate,
  };
};

const serializeOrder = (row) => {
  const date = row.delivery_date;
  const deliveryDate = typeof date === 'string'
    ? date.slice(0, 10)
    : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const deliveredAt = row.delivered_at
    ? typeof row.delivered_at === 'string'
      ? row.delivered_at.slice(0, 10)
      : `${row.delivered_at.getFullYear()}-${String(row.delivered_at.getMonth() + 1).padStart(2, '0')}-${String(row.delivered_at.getDate()).padStart(2, '0')}`
    : null;
  const deliveryDelayDays = deliveredAt
    ? Math.max(0, Math.round(
      (Date.parse(`${deliveredAt}T00:00:00Z`) - Date.parse(`${deliveryDate}T00:00:00Z`)) / 86400000,
    ))
    : null;
  const receiptConfirmedAt = row.receipt_confirmed_at
    ? typeof row.receipt_confirmed_at === 'string'
      ? row.receipt_confirmed_at.replace(' ', 'T')
      : row.receipt_confirmed_at.toISOString()
    : null;
  return {
    id: row.reference,
    title: row.title,
    itemType: row.item_type,
    expectedQuantity: row.expected_quantity === null ? null : Number(row.expected_quantity),
    supplier: row.supplier,
    amount: Number(row.amount),
    deposit: Number(row.deposit),
    buyerName: row.buyer_name || null,
    buyerTaxId: row.buyer_tax_id || null,
    unitPrice: row.unit_price === null || row.unit_price === undefined ? null : Number(row.unit_price),
    orderDate: row.order_date
      ? typeof row.order_date === 'string'
        ? row.order_date.slice(0, 10)
        : `${row.order_date.getFullYear()}-${String(row.order_date.getMonth() + 1).padStart(2, '0')}-${String(row.order_date.getDate()).padStart(2, '0')}`
      : null,
    paymentTermDays: row.payment_term_days === null || row.payment_term_days === undefined
      ? null
      : Number(row.payment_term_days),
    deliveredAt,
    deliveryDelayDays,
    deliveredOnTime: Boolean(deliveredAt && deliveredAt <= deliveryDate),
    deliveryDate,
    stage: Number(row.stage),
    status: row.status,
    fundingModel: row.funding_model || 'standard',
    materialsCost: row.materials_cost === null || row.materials_cost === undefined
      ? null
      : Number(row.materials_cost),
    offer: parseStoredOffer(row.latest_offer_json),
    offerVersion: row.latest_offer_version === null || row.latest_offer_version === undefined
      ? null
      : Number(row.latest_offer_version),
    buyerArbounConfirmed: Boolean(row.buyer_arboun_confirmed_at),
    offerAccepted: Boolean(row.offer_accepted_at),
    financeApproved: Boolean(row.finance_approved_at),
    materialsReleased: Boolean(row.materials_released_at),
    receiptConfirmed: Boolean(row.receipt_confirmed_at),
    receiptConfirmedAt,
    financingCost: Number(row.financing_cost || 0),
    sellerNetAmount: Number(row.seller_net_amount || 0),
    fundedExposure: Number(row.funded_exposure || 0),
    materialsReleasedAmount: Number(row.materials_released_amount || 0),
    approvedLotCount: Number(row.approved_lot_count || 0),
    totalLotCount: Number(row.total_lot_count || 0),
    currentLotNumber: row.current_lot_number === null || row.current_lot_number === undefined
      ? null
      : Number(row.current_lot_number),
    productionLots: (row.production_lots || []).map((lot) => ({
      lotNumber: Number(lot.lot_number),
      quantity: Number(lot.quantity),
      payoutAmount: Number(lot.payout_amount),
      materialsAmount: Number(lot.materials_amount || 0),
      materialsAtApproval: Number(lot.materials_at_approval || 0),
      materialsAtMidLot: Number(lot.materials_at_mid_lot || 0),
      status: lot.status,
      decisionType: lot.decision_type,
      materialsReleased: Boolean(lot.materials_released),
      supplierDeliveryConfirmed: Boolean(lot.supplier_delivery_confirmed),
    })),
    proof: row.proof_id ? {
      id: Number(row.proof_id),
      name: row.proof_filename,
      status: row.proof_status,
      stage: Number(row.proof_stage),
      proofType: row.proof_type || 'end',
      productionLotNumber: row.proof_lot_number === null || row.proof_lot_number === undefined
        ? null
        : Number(row.proof_lot_number),
      note: row.proof_note,
    } : null,
    createdAt: row.created_at,
  };
};

const hashShopToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const isValidShopToken = (token) => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);

async function loadPublicShop(token) {
  const [orders] = await db.query(
    `SELECT o.id, o.reference, o.buyer_name, o.title, o.item_type, o.expected_quantity, o.amount, o.deposit,
      o.delivery_date, o.payment_term_days, o.stage, o.status, o.buyer_arboun_confirmed_at,
      o.materials_released_at, o.receipt_confirmed_at, offer.offer_json, l.purpose AS link_purpose,
      l.used_at AS link_used_at,
      DATE_FORMAT(l.expires_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS link_expires_at
     FROM shop_confirmation_links l
     JOIN orders o ON o.id = l.order_id
     LEFT JOIN order_offers offer ON offer.order_id = o.id
       AND offer.version = (SELECT MAX(current_offer.version) FROM order_offers current_offer WHERE current_offer.order_id = o.id)
     WHERE l.token_hash = ? AND l.revoked_at IS NULL AND l.expires_at > UTC_TIMESTAMP()
       AND EXISTS (SELECT 1 FROM order_offers offer WHERE offer.order_id = o.id)`,
    [hashShopToken(token)],
  );
  if (!orders[0]) return null;
  const [lots] = await db.query(
    `SELECT lot_number, quantity, status, decision_type
     FROM order_production_lots WHERE order_id = ? ORDER BY lot_number`,
    [orders[0].id],
  );
  const order = orders[0];
  const offer = parseStoredOffer(order.offer_json);
  const approvedLotCount = lots.filter((lot) => lot.status === 'approved').length;
  const date = order.delivery_date;
  return {
    reference: order.reference,
    buyerName: order.buyer_name,
    title: order.title,
    itemType: order.item_type,
    expectedQuantity: Number(order.expected_quantity),
    amount: Number(order.amount),
    deposit: Number(order.deposit),
    remainingAmount: Number(order.amount) - Number(offer?.arboun ?? order.deposit),
    paymentTermDays: order.payment_term_days === null ? 45 : Number(order.payment_term_days),
    deliveryDate: typeof date === 'string'
      ? date.slice(0, 10)
      : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
    stage: Number(order.stage),
    status: order.status,
    buyerArbounConfirmed: Boolean(order.buyer_arboun_confirmed_at),
    materialsReleased: Boolean(order.materials_released_at),
    receiptConfirmed: Boolean(order.receipt_confirmed_at),
    offer,
    linkPurpose: order.link_purpose,
    linkUsed: Boolean(order.link_used_at),
    linkExpiresAt: order.link_expires_at,
    approvedLotCount,
    productionLots: lots.length
      ? lots.map((lot) => ({
        lotNumber: Number(lot.lot_number),
        quantity: Number(lot.quantity),
        status: lot.status,
        decisionType: lot.decision_type,
      }))
      : (offer?.montants_par_lot ?? []).map((lot) => ({
        lotNumber: lot.lot,
        quantity: lot.quantite,
        status: 'awaiting',
        decisionType: null,
      })),
  };
}

async function lockPublicShopOrder(connection, token, purpose) {
  const [links] = await connection.query(
    'SELECT id, order_id, purpose FROM shop_confirmation_links WHERE token_hash = ?',
    [hashShopToken(token)],
  );
  const link = links[0];
  if (!link || link.purpose !== purpose) return null;

  const [orders] = await connection.query(
    `SELECT id, user_id, reference, title, buyer_name, amount, deposit, stage, status, buyer_arboun_confirmed_at,
      offer_accepted_at, finance_approved_at, materials_released_at, receipt_confirmed_at
     FROM orders WHERE id = ?
       AND EXISTS (SELECT 1 FROM order_offers offer WHERE offer.order_id = orders.id)
     FOR UPDATE`,
    [link.order_id],
  );
  if (!orders[0]) return null;

  const [lockedLinks] = await connection.query(
    `SELECT id, purpose, used_at, revoked_at, expires_at <= UTC_TIMESTAMP() AS expired
     FROM shop_confirmation_links WHERE id = ? FOR UPDATE`,
    [link.id],
  );
  const lockedLink = lockedLinks[0];
  if (
    !lockedLink
    || lockedLink.purpose !== purpose
    || lockedLink.revoked_at
    || Number(lockedLink.expired)
  ) return null;
  return { order: orders[0], link: lockedLink };
}

async function loadPublicSupplierDelivery(token) {
  const [rows] = await db.query(
    `SELECT o.reference, o.title, o.supplier, p.counterparty, p.amount, lot.lot_number, lot.quantity,
      (SELECT JSON_UNQUOTE(JSON_EXTRACT(offer.offer_json, '$.nb_lots'))
       FROM order_offers offer WHERE offer.order_id = o.id ORDER BY offer.version DESC LIMIT 1) AS total_lots,
      q.confirmed_at,
      DATE_FORMAT(q.expires_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS expires_at
     FROM supplier_delivery_qrs q
     JOIN simulated_payments p ON p.id = q.payment_id
     JOIN orders o ON o.id = p.order_id
     JOIN order_production_lots lot ON lot.id = p.production_lot_id
     WHERE q.token_hash = ? AND q.revoked_at IS NULL AND q.expires_at > UTC_TIMESTAMP()
       AND p.event_type = 'materials_supplier'
       AND EXISTS (SELECT 1 FROM order_offers offer
                   WHERE offer.order_id = o.id AND offer.accepted_at IS NOT NULL)`,
    [hashShopToken(token)],
  );
  const delivery = rows[0];
  if (!delivery) return null;
  return {
    orderReference: delivery.reference,
    orderTitle: delivery.title,
    supplier: delivery.supplier || delivery.counterparty,
    lotNumber: Number(delivery.lot_number),
    totalLotCount: Number(delivery.total_lots),
    quantity: Number(delivery.quantity),
    amount: Number(delivery.amount),
    confirmed: Boolean(delivery.confirmed_at),
    expiresAt: delivery.expires_at,
  };
}

async function lockPublicSupplierDelivery(connection, token) {
  const tokenHash = hashShopToken(token);
  const [links] = await connection.query(
    `SELECT q.payment_id, payment.order_id
     FROM supplier_delivery_qrs q
     JOIN simulated_payments payment ON payment.id = q.payment_id
     WHERE q.token_hash = ? AND payment.event_type = 'materials_supplier'`,
    [tokenHash],
  );
  const link = links[0];
  if (!link) return null;

  const [orders] = await connection.query(
    `SELECT id, user_id, reference, title FROM orders
     WHERE id = ? AND EXISTS (SELECT 1 FROM order_offers offer
                              WHERE offer.order_id = orders.id AND offer.accepted_at IS NOT NULL)
     FOR UPDATE`,
    [link.order_id],
  );
  if (!orders[0]) return null;

  const [payments] = await connection.query(
    `SELECT payment.id, payment.order_id, payment.production_lot_id, payment.amount, payment.counterparty,
      lot.lot_number, lot.quantity
     FROM simulated_payments payment
     JOIN order_production_lots lot ON lot.id = payment.production_lot_id
     WHERE payment.id = ? AND payment.order_id = ? AND payment.event_type = 'materials_supplier'
     FOR UPDATE`,
    [link.payment_id, orders[0].id],
  );
  if (!payments[0]) return null;

  const [qrRows] = await connection.query(
    `SELECT token_hash, confirmed_at, revoked_at, expires_at <= UTC_TIMESTAMP(3) AS expired
     FROM supplier_delivery_qrs WHERE payment_id = ? FOR UPDATE`,
    [link.payment_id],
  );
  const qr = qrRows[0];
  if (!qr || qr.token_hash !== tokenHash || qr.revoked_at || Number(qr.expired)) return null;
  return { order: orders[0], payment: payments[0], qr };
}

async function recordSimulatedPayment(connection, orderId, eventKey, eventType, amount, counterparty, lotId = null) {
  const status = eventType === 'arboun_locked'
    ? 'held'
    : eventType === 'arboun_released'
      ? 'released'
      : 'confirmed';
  await connection.query(
    `INSERT INTO simulated_payments
      (order_id, production_lot_id, event_key, event_type, status, amount, counterparty)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE event_key = VALUES(event_key)`,
    [orderId, lotId, eventKey, eventType, status, amount, counterparty],
  );
}

async function releaseInitialOfferMaterials(connection, orderId) {
  const [orders] = await connection.query(
    `SELECT id, supplier, status, stage, buyer_arboun_confirmed_at, offer_accepted_at, finance_approved_at,
      materials_released_at, receipt_confirmed_at
     FROM orders WHERE id = ? FOR UPDATE`,
    [orderId],
  );
  const order = orders[0];
  if (
    !order
    || order.status === 'completed'
    || order.receipt_confirmed_at
    || !order.buyer_arboun_confirmed_at
    || !order.offer_accepted_at
    || !order.finance_approved_at
  ) {
    return false;
  }
  if (await hasOpenDispute(connection, order.id)) return false;

  const acceptedOffer = await loadLatestOffer(connection, order.id, { forUpdate: true });
  if (!acceptedOffer?.acceptedAt || acceptedOffer.offer.eligible !== true) return false;
  const [lots] = await connection.query(
    `SELECT id, lot_number, materials_at_approval FROM order_production_lots
     WHERE order_id = ? AND lot_number = 1 FOR UPDATE`,
    [order.id],
  );
  if (!lots[0]) throw new Error('Le lot 1 est absent de la commande financée.');

  if (!order.materials_released_at) {
    await connection.query(
      `UPDATE orders SET materials_released_at = CURRENT_TIMESTAMP, stage = 1, status = 'in_progress'
       WHERE id = ?`,
      [order.id],
    );
  }
  const amount = String(lots[0].materials_at_approval);
  if (Number(amount) > 0) {
    await recordSimulatedPayment(
      connection,
      order.id,
      'materials-lot-1',
      'materials_supplier',
      amount,
      order.supplier,
      lots[0].id,
    );
  }
  return true;
}

const identifyImage = (buffer) => {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
};

const safeOriginalFilename = (filename) =>
  filename.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || 'preuve';

const toCachedAnalysis = (row) => ({
  articleCount: Number(row.vision_article_count),
  articleType: row.vision_article_type,
  matchesOrder: Boolean(row.vision_matches_order),
  confidence: Number(row.vision_confidence),
  notes: row.vision_notes,
});

async function saveVisionAnalysisCache(fileSha256, analysis) {
  await db.query(
    `INSERT INTO vision_analysis_cache
      (file_sha256, vision_article_count, vision_article_type, vision_matches_order, vision_confidence, vision_notes)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE file_sha256 = VALUES(file_sha256)`,
    [
      fileSha256,
      analysis.articleCount,
      analysis.articleType,
      analysis.matchesOrder,
      analysis.confidence,
      analysis.notes,
    ],
  );
  const [rows] = await db.query(
    `SELECT vision_article_count, vision_article_type, vision_matches_order, vision_confidence, vision_notes
     FROM vision_analysis_cache WHERE file_sha256 = ?`,
    [fileSha256],
  );
  if (!rows[0]) throw new Error('Le résultat Gemini n’a pas pu être enregistré dans le cache.');
  return toCachedAnalysis(rows[0]);
}

async function loadVisionAnalysisCache(fileSha256) {
  const [cachedRows] = await db.query(
    `SELECT vision_article_count, vision_article_type, vision_matches_order, vision_confidence, vision_notes
     FROM vision_analysis_cache WHERE file_sha256 = ?`,
    [fileSha256],
  );
  if (cachedRows[0]) return toCachedAnalysis(cachedRows[0]);

  const [previousProofs] = await db.query(
    `SELECT vision_article_count, vision_article_type, vision_matches_order, vision_confidence, vision_notes
     FROM order_proofs
     WHERE file_sha256 = ? AND vision_status = 'completed'
     ORDER BY vision_analyzed_at DESC LIMIT 1`,
    [fileSha256],
  );
  if (!previousProofs[0]) return null;

  return saveVisionAnalysisCache(fileSha256, toCachedAnalysis(previousProofs[0]));
}

async function saveProofVisionResult(proofId, analysis, expectedQuantity, cacheHit) {
  const suggestion = buildVisionSuggestion(analysis, expectedQuantity);
  const [result] = await db.query(
    `UPDATE order_proofs
     SET vision_status = 'completed', vision_article_count = ?, vision_article_type = ?,
       vision_matches_order = ?, vision_confidence = ?, vision_notes = ?,
       vision_suggestion = ?, vision_analyzed_at = CURRENT_TIMESTAMP,
       vision_error_type = NULL, vision_cache_hit = ?
     WHERE id = ? AND status = 'pending_review'`,
    [
      analysis.articleCount,
      analysis.articleType,
      analysis.matchesOrder,
      analysis.confidence,
      analysis.notes,
      suggestion,
      cacheHit,
      proofId,
    ],
  );
  if (result.affectedRows !== 1) throw new Error('La preuve n’est plus disponible pour enregistrer son analyse.');
  return suggestion;
}

function logVisionAnalysisFailure(error, proofId) {
  const errorType = error.errorType || (error.name === 'AbortError' ? 'timeout' : 'service_unavailable');
  const errorTypeLabel = {
    quota: 'quota',
    key: 'clé',
    timeout: 'délai dépassé',
    model_not_found: 'modèle introuvable',
    service_unavailable: 'service indisponible',
    provider_error: 'erreur fournisseur',
  }[errorType] || 'erreur fournisseur';
  const httpStatus = error.httpStatus ?? 'N/A';
  const providerMessage = redactVisionDiagnostic(error.providerMessage || error.message || 'Erreur fournisseur inconnue');
  console.error(`[Gemini Vision] preuve=${proofId} HTTP=${httpStatus} type=${errorTypeLabel} message=${providerMessage}`);
}

async function markProofVisionUnavailable(proofId, errorType) {
  await db.query(
    `UPDATE order_proofs
     SET vision_status = 'unavailable', vision_error_type = ?, vision_cache_hit = 0,
       vision_article_count = NULL, vision_article_type = NULL, vision_matches_order = NULL,
       vision_confidence = NULL, vision_notes = NULL, vision_suggestion = NULL,
       vision_analyzed_at = NULL
     WHERE id = ? AND status = 'pending_review'`,
    [errorType, proofId],
  );
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

app.post('/api/register', asyncRoute(async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
    return res.status(400).json({ error: 'Adresse e-mail invalide.' });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: 'Le mot de passe doit contenir entre 8 et 72 caractères.' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const [result] = await db.query(
      'INSERT INTO users (email, password_hash) VALUES (?, ?)',
      [email, passwordHash],
    );
    const token = jwt.sign({ id: result.insertId }, process.env.JWT_SECRET, { expiresIn: '2h' });
    await audit(req, 'auth.register', { actorUserId: result.insertId, actorRole: 'entrepreneur', target: email });
    return res.status(201).json({ token });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Cette adresse e-mail est déjà utilisée.' });
    throw error;
  }
}));

app.post('/api/login', asyncRoute(async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!email || !password) return res.status(400).json({ error: 'E-mail et mot de passe requis.' });

  const [rows] = await db.query('SELECT id, email, password_hash, role FROM users WHERE email = ?', [email]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) {
    await audit(req, 'auth.login_failed', { actorUserId: rows[0]?.id ?? null, actorRole: 'public', target: email.slice(0, 160) });
    return res.status(401).json({ error: 'Identifiants invalides.' });
  }
  const token = jwt.sign({ id: rows[0].id }, process.env.JWT_SECRET, { expiresIn: '2h' });
  await audit(req, 'auth.login', { actorUserId: rows[0].id, actorRole: rows[0].role, target: email });
  return res.json({ token });
}));

const requireAuth = asyncRoute(async (req, res, next) => {
  const authorization = req.get('authorization') || '';
  const [scheme, token] = authorization.split(' ');
  if (scheme !== 'Bearer' || !token) return res.status(401).json({ error: 'Authentification requise.' });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (_error) {
    return res.status(401).json({ error: 'Session invalide ou expirée.' });
  }
  if (!payload || !Number.isInteger(payload.id)) return res.status(401).json({ error: 'Session invalide.' });

  const [users] = await db.query('SELECT id, email, role FROM users WHERE id = ?', [payload.id]);
  if (!users[0]) return res.status(401).json({ error: 'Compte introuvable.' });
  req.userId = users[0].id;
  req.userEmail = users[0].email;
  req.userRole = users[0].role;
  return next();
});

const ROLE_LABELS = { finance: 'financeur', entrepreneur: 'entrepreneur', admin: 'administrateur' };
const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.userRole)) {
    const roleLabel = roles.map((role) => ROLE_LABELS[role] || role).join(' ou ');
    return res.status(403).json({ error: `Accès réservé au rôle ${roleLabel}.` });
  }
  return next();
};

// Assistant IA (Qwen via Ollama + RAG). Ollama n'est jamais exposé au navigateur :
// seul ce backend l'appelle, et uniquement pour un utilisateur connecté.
let assistantRetriever = null;
const assistant = createAssistantHandlers({
  db,
  getLlm: () => app.locals.assistantLlm,
  getTts: () => app.locals.assistantTts,
  getStt: () => app.locals.voiceService,
  getRetriever: () => {
    if (!assistantRetriever) assistantRetriever = createRetriever({ llm: app.locals.assistantLlm });
    return assistantRetriever;
  },
});
app.get('/api/assistant/status', requireAuth, asyncRoute(assistant.status));
app.post('/api/assistant', requireAuth, asyncRoute(assistant.ask));
// Réponse en derja latine → derja en lettres arabes, pour la lecture par une voix tunisienne.
app.post('/api/assistant/speech-text', requireAuth, asyncRoute(assistant.speechText));
// Lecture vocale arabe / derja par Piper (local) quand le navigateur n'a pas de voix arabe.
app.post('/api/assistant/speech', requireAuth, asyncRoute(createSpeechHandler({ getTts: () => app.locals.assistantTts })));
// Question vocale : transcription locale par Whisper (la voix ne quitte pas le serveur).
app.post(
  '/api/assistant/transcribe',
  requireAuth,
  express.raw({ type: ['audio/wav', 'audio/wave', 'audio/x-wav'], limit: MAX_AUDIO_BYTES }),
  asyncRoute(createTranscribeHandler({ getStt: () => app.locals.assistantStt })),
);

// Question vocale (derja, arabe, français) : audio du micro → service faster-whisper local.
app.post(
  '/api/voice/transcribe',
  requireAuth,
  express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '10mb' }),
  asyncRoute(createVoiceTranscribeHandler({ getVoice: () => app.locals.voiceService })),
);

// Simulation agricole avec analyse de la pluie (Open-Meteo). Simulation : aucun financement accordé.
const agri = createAgriHandlers({ db, audit });
app.post('/api/simulations/agri', requireAuth, asyncRoute(agri.simulate));
app.get('/api/simulations/agri/latest', requireAuth, asyncRoute(agri.latest));

// Agent Arboun (phase 5) : étapes fixes (données → 3 règles → météo si utile → un appel Qwen local).
let knowledgeBase = null;
const askGemini = createGeminiTextJson();
app.post('/api/assistant/agent', requireAuth, asyncRoute(createAgentHandler({
  db,
  getLlm: () => app.locals.assistantLlm,
  getKnowledge: () => {
    if (!knowledgeBase) knowledgeBase = createKnowledgeBase({ translate: askGemini });
    return knowledgeBase;
  },
})));

// Administration : rôles et journal d'audit (rôle admin uniquement).
const admin = createAdminHandlers({ db, audit });
app.get('/api/admin/users', requireAuth, requireRole('admin'), asyncRoute(admin.listUsers));
app.post('/api/admin/users/:userId/role', requireAuth, requireRole('admin'), asyncRoute(admin.setRole));
app.get('/api/admin/audit', requireAuth, requireRole('admin'), asyncRoute(createAuditListHandler({ db })));

// Litiges : l'artisane signale sur ses commandes, le financeur signale ou clôture.
const disputes = createDisputeHandlers({
  db,
  audit,
  onClose: async ({ order }) => {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const [orders] = await connection.query(
        'SELECT id FROM orders WHERE reference = ? FOR UPDATE',
        [order.reference],
      );
      if (orders[0]) await releaseInitialOfferMaterials(connection, orders[0].id);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
  notify: async ({ dispute, order, openedByRole, closed }) => {
    if (closed) {
      await insertNotification(db, order.user_id, {
        eventKey: `dispute-${dispute.id}-closed`,
        title: dispute.status === 'resolu' ? 'Litige résolu' : 'Litige rejeté',
        message: `Le financeur a clôturé le litige sur ${order.title}. Consultez la commande pour voir l’explication.`,
        destination: 'orders',
        orderReference: order.reference,
      });
      return;
    }
    const notification = {
      eventKey: `dispute-${dispute.id}-open`,
      title: 'Nouveau litige',
      message: `Litige « ${DISPUTE_REASONS[dispute.reason]} » signalé sur ${order.title}.`,
      orderReference: order.reference,
    };
    if (openedByRole === 'entrepreneur') await notifyRole(db, 'finance', { ...notification, destination: 'review' });
    else await insertNotification(db, order.user_id, { ...notification, destination: 'orders' });
  },
});
app.get('/api/disputes', requireAuth, asyncRoute(disputes.list));
app.post('/api/orders/:reference/disputes', requireAuth, requireRole('entrepreneur', 'finance'), asyncRoute(disputes.open));
app.post('/api/disputes/:disputeId/resolve', requireAuth, requireRole('finance'), asyncRoute(disputes.close));

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: { id: req.userId, email: req.userEmail, role: req.userRole } });
});

app.get('/api/notifications', requireAuth, asyncRoute(async (req, res) => {
  const [rows] = await db.query(
    `SELECT id, title, message, destination, order_reference, created_at, read_at
     FROM notifications WHERE user_id = ?
     ORDER BY created_at DESC, id DESC LIMIT 50`,
    [req.userId],
  );
  const [counts] = await db.query(
    'SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND read_at IS NULL',
    [req.userId],
  );
  // Notifications expliquées (date, titre, montant, raison), recalculées depuis les événements en base.
  // L'état « lu » de ce fil est gardé dans le navigateur. Une erreur ici ne bloque pas la cloche.
  let explained = [];
  try {
    explained = (await loadExplainedFeed(db, { userId: req.userId, role: req.userRole })).reverse().slice(0, 100);
  } catch (error) {
    console.warn(`[notifications] fil expliqué indisponible : ${error.code || error.message}`);
  }
  return res.json({
    explained,
    notifications: rows.map((row) => ({
      id: Number(row.id),
      title: row.title,
      message: row.message,
      destination: row.destination,
      orderReference: row.order_reference,
      createdAt: row.created_at,
      readAt: row.read_at,
    })),
    unreadCount: Number(counts[0].unread_count),
  });
}));

app.post('/api/notifications/read-all', requireAuth, asyncRoute(async (req, res) => {
  await db.query(
    'UPDATE notifications SET read_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND read_at IS NULL',
    [req.userId],
  );
  return res.json({ success: true });
}));

app.post('/api/notifications/:notificationId/read', requireAuth, asyncRoute(async (req, res) => {
  const notificationId = /^\d+$/.test(req.params.notificationId)
    ? Number(req.params.notificationId)
    : 0;
  if (!Number.isSafeInteger(notificationId) || notificationId < 1) {
    return res.status(400).json({ error: 'Identifiant de notification invalide.' });
  }
  await db.query(
    'UPDATE notifications SET read_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND user_id = ? AND read_at IS NULL',
    [notificationId, req.userId],
  );
  return res.json({ success: true });
}));

app.post('/api/order-documents/analyze', requireAuth, requireRole('entrepreneur'), uploadProof.single('document'), asyncRoute(async (req, res) => {
  if (req.body.consent !== 'true') {
    return res.status(400).json({ error: 'Le consentement à l’analyse du bon de commande est requis.' });
  }
  if (!req.file) return res.status(400).json({ error: 'Sélectionnez une photo du bon de commande.' });
  const mimeType = identifyImage(req.file.buffer);
  if (!mimeType || mimeType !== req.file.mimetype) {
    return res.status(400).json({ error: 'Le contenu du fichier ne correspond pas à une image JPG, PNG ou WEBP valide.' });
  }
  try {
    const document = await app.locals.analyzeOrderDocument({ imageBuffer: req.file.buffer, mimeType });
    const fileSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const documentProofToken = createOrderDocumentProof({
      userId: req.userId,
      fileSha256,
      document,
    });
    return res.json({ document, documentProofToken });
  } catch (error) {
    console.warn('Lecture du bon de commande indisponible ; saisie manuelle requise:', error.message);
    return res.status(503).json({
      error: 'Lecture du bon indisponible. Vous pouvez saisir les champs manuellement.',
    });
  }
}));

app.get('/api/orders', requireAuth, asyncRoute(async (req, res) => {
  const [rows] = await db.query(
    `SELECT o.id AS order_id, o.reference, o.title, o.item_type, o.expected_quantity, o.supplier, o.amount, o.deposit, o.delivery_date, o.stage, o.status, o.created_at,
      o.funding_model, o.buyer_name, o.buyer_tax_id, o.unit_price, o.order_date, o.payment_term_days, o.delivered_at,
      o.materials_cost, oo.offer_json AS latest_offer_json, oo.version AS latest_offer_version,
      o.buyer_arboun_confirmed_at, o.offer_accepted_at, o.finance_approved_at, o.materials_released_at, o.receipt_confirmed_at,
      o.financing_cost, o.seller_net_amount,
      (SELECT COALESCE(SUM(payment.amount), 0) FROM simulated_payments payment
       WHERE payment.order_id = o.id AND payment.event_type IN ('materials_supplier', 'production_lot')) AS funded_exposure,
      (SELECT COALESCE(SUM(payment.amount), 0) FROM simulated_payments payment
       WHERE payment.order_id = o.id AND payment.event_type = 'materials_supplier') AS materials_released_amount,
      p.id AS proof_id, p.original_filename AS proof_filename, p.status AS proof_status,
      p.stage AS proof_stage, p.proof_type AS proof_type, p.review_note AS proof_note,
      proof_lot.lot_number AS proof_lot_number,
      (SELECT COUNT(*) FROM order_production_lots l WHERE l.order_id = o.id AND l.status = 'approved') AS approved_lot_count,
      (SELECT COUNT(*) FROM order_production_lots l WHERE l.order_id = o.id) AS total_lot_count,
      (SELECT MIN(l.lot_number) FROM order_production_lots l
       WHERE l.order_id = o.id AND l.status <> 'approved') AS current_lot_number
     FROM orders o
     LEFT JOIN order_offers oo ON oo.order_id = o.id
       AND oo.version = (SELECT MAX(current_offer.version) FROM order_offers current_offer WHERE current_offer.order_id = o.id)
     LEFT JOIN order_proofs p ON p.id = (
       SELECT MAX(latest.id) FROM order_proofs latest WHERE latest.order_id = o.id
     )
     LEFT JOIN order_production_lots proof_lot ON proof_lot.id = p.production_lot_id
     WHERE o.user_id = ? ORDER BY o.created_at DESC`,
    [req.userId],
  );
  const productionLotsByOrder = new Map();
  if (rows.length) {
    const references = rows.map((row) => row.reference);
    const [lots] = await db.query(
      `SELECT o.reference, l.lot_number, l.quantity, l.payout_amount, l.materials_amount,
        l.materials_at_approval, l.materials_at_mid_lot, l.status, l.decision_type,
        EXISTS(SELECT 1 FROM simulated_payments payment
          WHERE payment.production_lot_id = l.id AND payment.event_type = 'materials_supplier') AS materials_released,
        EXISTS(SELECT 1 FROM simulated_payments payment
          JOIN supplier_delivery_qrs delivery_qr ON delivery_qr.payment_id = payment.id
          WHERE payment.production_lot_id = l.id AND payment.event_type = 'materials_supplier'
            AND delivery_qr.confirmed_at IS NOT NULL) AS supplier_delivery_confirmed
       FROM order_production_lots l JOIN orders o ON o.id = l.order_id
       WHERE o.reference IN (?) ORDER BY o.reference, l.lot_number`,
      [references],
    );
    for (const lot of lots) {
      if (!productionLotsByOrder.has(lot.reference)) productionLotsByOrder.set(lot.reference, []);
      productionLotsByOrder.get(lot.reference).push(lot);
    }
  }
  // Litiges par commande (null si la migration 015 n'est pas appliquée : « Non suivis »).
  const disputeCounts = await disputeCountsByOrder(db, rows.map((row) => row.order_id));
  return res.json({
    orders: rows.map((row) => ({
      ...serializeOrder({
        ...row,
        production_lots: productionLotsByOrder.get(row.reference) || [],
      }),
      disputes: disputeCounts ? disputeCounts.get(row.order_id) : null,
    })),
  });
}));

app.get('/api/wallet', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  const [rows] = await db.query(
    `SELECT o.id, o.reference, o.title, o.amount, o.deposit, o.seller_net_amount,
       o.offer_accepted_at, o.buyer_arboun_confirmed_at, o.finance_approved_at,
       o.receipt_confirmed_at, o.created_at, o.updated_at,
       payment.id AS payment_id, payment.event_type, payment.status AS payment_status,
       payment.counterparty, payment.amount AS payment_amount,
       payment.created_at AS payment_created_at
     FROM orders o
     LEFT JOIN simulated_payments payment ON payment.order_id = o.id
     WHERE o.user_id = ?
     ORDER BY o.created_at DESC, payment.created_at DESC, payment.id DESC`,
    [req.userId],
  );
  const ordersById = new Map();
  const payments = [];
  for (const row of rows) {
    const orderId = Number(row.id);
    if (!ordersById.has(orderId)) {
      ordersById.set(orderId, {
        id: orderId,
        reference: row.reference,
        title: row.title,
        amount: row.amount,
        deposit: row.deposit,
        seller_net_amount: row.seller_net_amount,
        offer_accepted_at: row.offer_accepted_at,
        buyer_arboun_confirmed_at: row.buyer_arboun_confirmed_at,
        finance_approved_at: row.finance_approved_at,
        receipt_confirmed_at: row.receipt_confirmed_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
      });
    }
    if (row.payment_id !== null) {
      payments.push({
        id: row.payment_id,
        order_id: orderId,
        event_type: row.event_type,
        status: row.payment_status,
        amount: row.payment_amount,
        counterparty: row.counterparty,
        created_at: row.payment_created_at,
      });
    }
  }
  return res.json({
    portfolio: buildWallet([...ordersById.values()], payments),
  });
}));

app.get('/api/transactions', requireAuth, asyncRoute(async (req, res) => {
  const [rows] = await db.query(
    `SELECT payment.id, payment.event_type, payment.status, payment.amount, payment.counterparty,
      payment.created_at, o.reference AS order_reference, o.title AS order_title
     FROM simulated_payments payment
     JOIN orders o ON o.id = payment.order_id
     WHERE (? = 'finance' OR o.user_id = ?)
     ORDER BY payment.created_at DESC, payment.id DESC`,
    [req.userRole, req.userId],
  );
  return res.json({ transactions: buildTransactionHistory(rows) });
}));

app.get('/api/orders/:reference/analysis', requireAuth, asyncRoute(async (req, res) => {
  const [rows] = await db.query(
    `SELECT o.id, o.user_id, o.reference, o.amount, o.buyer_name, o.financing_cost, o.seller_net_amount
     FROM orders o
     WHERE o.reference = ? AND (o.user_id = ? OR ? = 'finance')`,
    [req.params.reference, req.userId, req.userRole],
  );
  if (!rows[0]) return res.status(404).json({ error: 'Commande introuvable.' });
  return res.json({ analysis: await loadDossierAnalysis(rows[0]) });
}));

app.get('/api/orders/:reference/offer', requireAuth, asyncRoute(async (req, res) => {
  const [orders] = await db.query(
    `SELECT o.id FROM orders o
     WHERE o.reference = ? AND (o.user_id = ? OR ? = 'finance')`,
    [req.params.reference, req.userId, req.userRole],
  );
  if (!orders[0]) return res.status(404).json({ error: 'Commande introuvable.' });
  const offer = await loadLatestOffer(db, orders[0].id);
  if (!offer) return res.status(404).json({ error: 'Aucune offre n’est enregistrée pour cette commande.' });
  return res.json({ version: offer.version, accepted: Boolean(offer.acceptedAt), offer: offer.offer });
}));

app.post('/api/orders/:reference/analyze-offer', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query(
      `SELECT id, user_id, amount, expected_quantity, buyer_name, materials_cost,
        order_document_sha256, order_document_extracted
       FROM orders WHERE reference = ? AND user_id = ? FOR UPDATE`,
      [req.params.reference, req.userId],
    );
    if (!orders[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Commande introuvable.' });
    }
    if (req.body?.materialsCost !== undefined) {
      let materialAmount;
      try {
        materialAmount = formatOfferMoney(toMillimes(String(req.body.materialsCost), 'Le coût des matières'));
      } catch (error) {
        await connection.rollback();
        return res.status(400).json({ error: error.message });
      }
      await connection.query('UPDATE orders SET materials_cost = ? WHERE id = ?', [
        materialAmount,
        orders[0].id,
      ]);
      orders[0].materials_cost = materialAmount;
    }
    if (orders[0].materials_cost === null) {
      await connection.rollback();
      return res.status(400).json({ error: 'Le coût des matières doit être renseigné avant le calcul de l’offre.' });
    }
    const result = await saveOfferVersion(connection, orders[0]);
    await connection.commit();
    await audit(req, 'offer.analyze', {
      orderReference: req.params.reference,
      details: { version: result.version, eligible: result.offer.eligible },
    });
    return res.json(result);
  } catch (error) {
    await connection.rollback();
    if (error.message.startsWith('Une offre acceptée est figée')) {
      return res.status(409).json({ error: error.message });
    }
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/orders', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  let documentProof = null;
  if (req.body && req.body.documentProofToken !== undefined) {
    documentProof = verifyOrderDocumentProof({
      token: req.body.documentProofToken,
      userId: req.userId,
    });
    if (!documentProof) {
      return res.status(400).json({ error: 'La preuve OCR du bon est invalide ou expirée. Relisez le document.' });
    }
  }
  const order = parseOrder(req.body);
  if (typeof order === 'string') return res.status(400).json({ error: order });

  const reference = `ARB-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const connection = await db.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [result] = await connection.query(
      `INSERT INTO orders
        (reference, user_id, title, item_type, expected_quantity, supplier, amount, deposit, delivery_date,
         buyer_name, buyer_tax_id, unit_price, materials_cost, order_date, payment_term_days,
         order_document_sha256, order_document_extracted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reference,
        req.userId,
        order.title,
        order.itemType,
        order.expectedQuantity,
        order.supplier,
        order.amount,
        order.deposit,
        order.deliveryDate,
        order.buyerName || null,
        order.buyerTaxId || null,
        order.unitPrice,
        order.materialsCost,
        order.orderDate,
        order.paymentTermDays,
        documentProof?.fileSha256 || null,
        documentProof ? JSON.stringify(documentProof.document) : null,
      ],
    );
    let storedOffer = null;
    if (order.materialsCost !== null) {
      const { version, offer } = await saveOfferVersion(connection, {
        id: result.insertId,
        user_id: req.userId,
        amount: order.amount,
        expected_quantity: order.expectedQuantity,
        buyer_name: order.buyerName || null,
        materials_cost: order.materialsCost,
        order_document_sha256: documentProof?.fileSha256 || null,
        order_document_extracted: documentProof ? JSON.stringify(documentProof.document) : null,
      });
      storedOffer = { version, offer };
    }
    const [rows] = await connection.query(
      `SELECT o.reference, o.title, o.item_type, o.expected_quantity, o.supplier, o.amount, o.deposit, o.delivery_date, o.stage, o.status, o.created_at,
        o.funding_model, o.buyer_name, o.buyer_tax_id, o.unit_price, o.materials_cost, o.order_date, o.payment_term_days, o.delivered_at,
        o.buyer_arboun_confirmed_at, o.offer_accepted_at, o.finance_approved_at, o.materials_released_at, o.receipt_confirmed_at,
        o.financing_cost, o.seller_net_amount, 0 AS approved_lot_count, 0 AS total_lot_count, NULL AS current_lot_number,
        0 AS funded_exposure,
        NULL AS proof_id, NULL AS proof_filename, NULL AS proof_status, NULL AS proof_stage, NULL AS proof_note,
        NULL AS proof_lot_number
       FROM orders o WHERE o.id = ? AND o.user_id = ?`,
      [result.insertId, req.userId],
    );
    await notifyRole(connection, 'finance', {
      eventKey: `order-created:${reference}`,
      title: 'Nouvelle commande à examiner',
      message: `${order.title} (${reference}) est en attente d’examen.`,
      destination: 'review',
      orderReference: reference,
    });
    await connection.commit();
    transactionStarted = false;
    await audit(req, 'order.create', { orderReference: rows[0].reference, details: { amount: Number(rows[0].amount) } });
    return res.status(201).json({
      order: serializeOrder({
        ...rows[0],
        latest_offer_json: storedOffer ? storedOffer.offer : null,
        latest_offer_version: storedOffer ? storedOffer.version : null,
      }),
    });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/orders/:reference/accept-offer', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  const connection = await db.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [orders] = await connection.query(
      `SELECT id, status, offer_accepted_at, receipt_confirmed_at
       FROM orders WHERE reference = ? AND user_id = ? FOR UPDATE`,
      [req.params.reference, req.userId],
    );
    if (!orders[0]) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Commande introuvable.' });
    }
    if (orders[0].status === 'completed' || orders[0].receipt_confirmed_at) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({ error: 'Cette offre ne peut plus être acceptée.' });
    }
    const currentOffer = await loadLatestOffer(connection, orders[0].id, { forUpdate: true });
    if (!currentOffer || currentOffer.offer.eligible !== true) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({
        error: currentOffer?.offer.raisons?.[0] || 'Aucune offre éligible n’est disponible pour cette commande.',
      });
    }
    if (!currentOffer.acceptedAt) {
      await connection.query(
        'UPDATE order_offers SET accepted_at = CURRENT_TIMESTAMP WHERE id = ? AND accepted_at IS NULL',
        [currentOffer.id],
      );
      await connection.query(
        'UPDATE orders SET offer_accepted_at = COALESCE(offer_accepted_at, CURRENT_TIMESTAMP) WHERE id = ?',
        [orders[0].id],
      );
      const [existingLots] = await connection.query(
        `SELECT lot_number, quantity, payout_amount, materials_amount, materials_at_approval,
          materials_at_mid_lot, materials_released_on_validation
         FROM order_production_lots WHERE order_id = ? ORDER BY lot_number FOR UPDATE`,
        [orders[0].id],
      );
      if (existingLots.length && existingLots.length !== currentOffer.offer.montants_par_lot.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({ error: 'Les lots enregistrés ne correspondent plus à la version de l’offre.' });
      }
      if (existingLots.some((existing, index) => {
        const lot = currentOffer.offer.montants_par_lot[index];
        return Number(existing.lot_number) !== lot.lot
          || Number(existing.quantity) !== lot.quantite
          || Number(existing.payout_amount) !== Number(lot.remuneration_a_validation)
          || Number(existing.materials_amount) !== Number(lot.matieres_totales)
          || Number(existing.materials_at_approval) !== Number(lot.matieres_a_approbation)
          || Number(existing.materials_at_mid_lot) !== Number(lot.matieres_a_mi_lot)
          || Number(existing.materials_released_on_validation) !== Number(lot.matieres_liberees_a_validation);
      })) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({ error: 'Les montants des lots ne correspondent plus à la version de l’offre.' });
      }
      if (!existingLots.length) {
        for (const lot of currentOffer.offer.montants_par_lot) {
          await connection.query(
            `INSERT INTO order_production_lots
              (order_id, lot_number, quantity, payout_amount, materials_amount, materials_at_approval,
               materials_at_mid_lot, materials_released_on_validation)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              orders[0].id,
              lot.lot,
              lot.quantite,
              lot.remuneration_a_validation,
              lot.matieres_totales,
              lot.matieres_a_approbation,
              lot.matieres_a_mi_lot,
              lot.matieres_liberees_a_validation,
            ],
          );
        }
      }
    }
    const materialsReleased = await releaseInitialOfferMaterials(connection, orders[0].id);
    await notifyRole(connection, 'finance', {
      eventKey: `offer-accepted:${orders[0].id}`,
      title: 'Offre de financement acceptée',
      message: `L’entrepreneur a accepté l’offre version ${currentOffer.version} pour la commande ${req.params.reference}.`,
      destination: 'review',
      orderReference: req.params.reference,
    });
    await connection.commit();
    transactionStarted = false;
    await audit(req, 'offer.accept', {
      orderReference: req.params.reference,
      details: { version: currentOffer.version, materialsReleased },
    });
    return res.json({ offerAccepted: true, offerVersion: currentOffer.version, materialsReleased });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/orders/:reference/shop-link', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  const connection = await db.getConnection();
  let token;
  let purpose;
  let expiresAt;
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query(
      `SELECT id, buyer_arboun_confirmed_at, receipt_confirmed_at, status
       FROM orders
       WHERE reference = ? AND user_id = ?
         AND EXISTS (SELECT 1 FROM order_offers offer WHERE offer.order_id = orders.id)
       FOR UPDATE`,
      [req.params.reference, req.userId],
    );
    const order = orders[0];
    if (!order) {
      await connection.rollback();
      return res.status(404).json({ error: 'Commande financée introuvable.' });
    }
    if (order.receipt_confirmed_at || order.status === 'completed') {
      await connection.rollback();
      return res.status(409).json({ error: 'La commande est terminée ; aucun nouveau lien n’est nécessaire.' });
    }

    if (!order.buyer_arboun_confirmed_at) {
      purpose = 'arboun';
    } else {
      const [lots] = await connection.query(
        `SELECT COUNT(*) AS total_lots,
          SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_lots
         FROM order_production_lots WHERE order_id = ?`,
        [order.id],
      );
      if (!Number(lots[0].total_lots) || Number(lots[0].approved_lots) !== Number(lots[0].total_lots)) {
        await connection.rollback();
        return res.status(409).json({ error: 'Le lien de réception sera disponible après validation de tous les lots.' });
      }
      purpose = 'receipt';
    }

    token = crypto.randomBytes(32).toString('base64url');
    await connection.query(
      `UPDATE shop_confirmation_links
       SET revoked_at = UTC_TIMESTAMP()
       WHERE order_id = ? AND revoked_at IS NULL AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()`,
      [order.id],
    );
    const [linkResult] = await connection.query(
      `INSERT INTO shop_confirmation_links (order_id, purpose, token_hash, expires_at)
       VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 24 HOUR))`,
      [order.id, purpose, hashShopToken(token)],
    );
    const [links] = await connection.query(
      `SELECT DATE_FORMAT(expires_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS expires_at
       FROM shop_confirmation_links WHERE id = ?`,
      [linkResult.insertId],
    );
    expiresAt = links[0].expires_at;
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit(req, 'shop_link.create', { orderReference: req.params.reference, details: { purpose, expiresAt } });
  return res.json({ token, purpose, expiresAt });
}));

app.post('/api/orders/:reference/shop-link/revoke', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query(
      `SELECT id FROM orders
       WHERE reference = ? AND user_id = ?
         AND EXISTS (SELECT 1 FROM order_offers offer WHERE offer.order_id = orders.id)
       FOR UPDATE`,
      [req.params.reference, req.userId],
    );
    if (!orders[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Commande financée introuvable.' });
    }
    const [result] = await connection.query(
      `UPDATE shop_confirmation_links
       SET revoked_at = UTC_TIMESTAMP()
       WHERE order_id = ? AND revoked_at IS NULL AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()`,
      [orders[0].id],
    );
    await connection.commit();
    await audit(req, 'shop_link.revoke', { orderReference: req.params.reference, details: { revokedCount: result.affectedRows } });
    return res.json({ revokedCount: result.affectedRows });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.post('/api/orders/:reference/lots/:lotNumber/delivery-qr', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  const lotNumber = Number(req.params.lotNumber);
  if (!Number.isSafeInteger(lotNumber) || lotNumber < 1 || lotNumber > 65535) {
    return res.status(400).json({ error: 'Numéro de lot invalide.' });
  }
  const connection = await db.getConnection();
  let token;
  let expiresAt;
  let amount;
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query(
      `SELECT id, status, offer_accepted_at FROM orders
       WHERE reference = ? AND user_id = ?
         AND EXISTS (SELECT 1 FROM order_offers offer
                     WHERE offer.order_id = orders.id)
       FOR UPDATE`,
      [req.params.reference, req.userId],
    );
    if (!orders[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Commande financée introuvable.' });
    }
    if (orders[0].status === 'completed') {
      await connection.rollback();
      return res.status(409).json({ error: 'La commande est terminée ; aucun nouveau QR n’est nécessaire.' });
    }
    if (!orders[0].offer_accepted_at) {
      await connection.rollback();
      return res.status(409).json({ error: 'L’offre doit être acceptée avant de créer un QR fournisseur.' });
    }
    const [lots] = await connection.query(
      'SELECT id FROM order_production_lots WHERE order_id = ? AND lot_number = ? FOR UPDATE',
      [orders[0].id, lotNumber],
    );
    if (!lots[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Lot introuvable.' });
    }
    const [payments] = await connection.query(
      `SELECT id, amount FROM simulated_payments
       WHERE order_id = ? AND production_lot_id = ? AND event_type = 'materials_supplier'
       FOR UPDATE`,
      [orders[0].id, lots[0].id],
    );
    const payment = payments[0];
    if (!payment) {
      await connection.rollback();
      return res.status(409).json({ error: 'Les matières de ce lot ne sont pas encore financées.' });
    }
    const [existingQrs] = await connection.query(
      'SELECT confirmed_at FROM supplier_delivery_qrs WHERE payment_id = ? FOR UPDATE',
      [payment.id],
    );
    if (existingQrs[0]?.confirmed_at) {
      await connection.rollback();
      return res.status(409).json({ error: 'La livraison de matières de ce lot est déjà confirmée.' });
    }

    token = crypto.randomBytes(32).toString('base64url');
    amount = Number(payment.amount);
    await connection.query(
      `INSERT INTO supplier_delivery_qrs (payment_id, token_hash, expires_at)
       VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 24 HOUR))
       ON DUPLICATE KEY UPDATE token_hash = VALUES(token_hash), expires_at = VALUES(expires_at),
         confirmed_at = NULL, revoked_at = NULL`,
      [payment.id, hashShopToken(token)],
    );
    const [qrRows] = await connection.query(
      `SELECT DATE_FORMAT(expires_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS expires_at
       FROM supplier_delivery_qrs WHERE payment_id = ?`,
      [payment.id],
    );
    expiresAt = qrRows[0].expires_at;
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit(req, 'delivery_qr.create', { orderReference: req.params.reference, details: { lotNumber, amount, expiresAt } });
  return res.json({ token, lotNumber, amount, expiresAt });
}));

app.post('/api/orders/:reference/lots/:lotNumber/delivery-qr/revoke', requireAuth, requireRole('entrepreneur'), asyncRoute(async (req, res) => {
  const lotNumber = Number(req.params.lotNumber);
  if (!Number.isSafeInteger(lotNumber) || lotNumber < 1 || lotNumber > 65535) {
    return res.status(400).json({ error: 'Numéro de lot invalide.' });
  }
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.query(
      `SELECT id FROM orders
       WHERE reference = ? AND user_id = ?
         AND EXISTS (SELECT 1 FROM order_offers offer
                     WHERE offer.order_id = orders.id AND offer.accepted_at IS NOT NULL)
       FOR UPDATE`,
      [req.params.reference, req.userId],
    );
    if (!orders[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Commande financée introuvable.' });
    }
    const [lots] = await connection.query(
      'SELECT id FROM order_production_lots WHERE order_id = ? AND lot_number = ? FOR UPDATE',
      [orders[0].id, lotNumber],
    );
    if (!lots[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Lot introuvable.' });
    }
    const [payments] = await connection.query(
      `SELECT id FROM simulated_payments
       WHERE order_id = ? AND production_lot_id = ? AND event_type = 'materials_supplier'
       FOR UPDATE`,
      [orders[0].id, lots[0].id],
    );
    if (!payments[0]) {
      await connection.rollback();
      return res.status(409).json({ error: 'Les matières de ce lot ne sont pas encore financées.' });
    }
    const [result] = await connection.query(
      `UPDATE supplier_delivery_qrs SET revoked_at = UTC_TIMESTAMP(3)
       WHERE payment_id = ? AND confirmed_at IS NULL AND revoked_at IS NULL`,
      [payments[0].id],
    );
    await connection.commit();
    await audit(req, 'delivery_qr.revoke', { orderReference: req.params.reference, details: { lotNumber: req.params.lotNumber, revokedCount: result.affectedRows } });
    return res.json({ revokedCount: result.affectedRows });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.get('/api/public/supplier-delivery/:token', asyncRoute(async (req, res) => {
  if (!isValidShopToken(req.params.token)) return res.status(404).json({ error: 'Lien fournisseur introuvable.' });
  const delivery = await loadPublicSupplierDelivery(req.params.token);
  if (!delivery) return res.status(404).json({ error: 'Lien fournisseur introuvable.' });
  return res.json({ delivery });
}));

app.post('/api/public/supplier-delivery/:token/confirm', asyncRoute(async (req, res) => {
  const token = req.params.token;
  if (!isValidShopToken(token)) return res.status(404).json({ error: 'Lien fournisseur introuvable.' });
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const locked = await lockPublicSupplierDelivery(connection, token);
    if (!locked) {
      await connection.rollback();
      return res.status(404).json({ error: 'Lien fournisseur introuvable.' });
    }
    if (locked.qr.confirmed_at) {
      await connection.rollback();
      return res.status(409).json({ error: 'Ce QR à usage unique a déjà confirmé la livraison.' });
    }
    const [result] = await connection.query(
      `UPDATE supplier_delivery_qrs SET confirmed_at = UTC_TIMESTAMP(3)
       WHERE payment_id = ? AND token_hash = ? AND confirmed_at IS NULL AND revoked_at IS NULL
         AND expires_at > UTC_TIMESTAMP(3)`,
      [locked.payment.id, hashShopToken(token)],
    );
    if (result.affectedRows !== 1) {
      await connection.rollback();
      return res.status(409).json({ error: 'Ce QR ne peut plus confirmer la livraison.' });
    }
    await insertNotification(connection, locked.order.user_id, {
      eventKey: `supplier-delivery-confirmed:${locked.payment.id}`,
      title: 'Livraison fournisseur confirmée',
      message: `Le fournisseur a confirmé la livraison des matériaux du lot ${locked.payment.lot_number} pour ${locked.order.title}.`,
      destination: 'orders',
      orderReference: locked.order.reference,
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const delivery = await loadPublicSupplierDelivery(token);
  await audit(req, 'supplier.delivery_confirm', { actorRole: 'fournisseur', orderReference: delivery?.orderReference, details: { lotNumber: delivery?.lotNumber } });
  return res.json({ delivery });
}));

app.get('/api/public/shop/:token', asyncRoute(async (req, res) => {
  if (!isValidShopToken(req.params.token)) return res.status(404).json({ error: 'Lien boutique introuvable.' });
  const shop = await loadPublicShop(req.params.token);
  if (!shop) return res.status(404).json({ error: 'Lien boutique introuvable.' });
  return res.json({ shop });
}));

app.post('/api/public/shop/:token/confirm-arboun', asyncRoute(async (req, res) => {
  const token = req.params.token;
  if (!isValidShopToken(token)) return res.status(404).json({ error: 'Lien boutique introuvable.' });
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const locked = await lockPublicShopOrder(connection, token, 'arboun');
    if (!locked) {
      await connection.rollback();
      return res.status(404).json({ error: 'Lien boutique introuvable.' });
    }
    const { order, link } = locked;
    if (link.used_at) {
      await connection.rollback();
      return res.status(409).json({ error: 'Ce lien à usage unique a déjà été utilisé.' });
    }
    if (order.buyer_arboun_confirmed_at) {
      await connection.rollback();
      return res.status(409).json({ error: 'L’arboun a déjà été confirmé.' });
    }
    if (Number(order.stage) !== 0 || order.status === 'completed') {
      await connection.rollback();
      return res.status(409).json({ error: 'La commande ne peut plus recevoir cette confirmation.' });
    }
    const currentOffer = await loadLatestOffer(connection, order.id, { forUpdate: true });
    if (!currentOffer || currentOffer.offer.eligible !== true) {
      await connection.rollback();
      return res.status(409).json({ error: 'Aucune offre éligible n’est disponible pour cette commande.' });
    }
    const arbounAmount = currentOffer.offer.arboun;
    await connection.query(
      `UPDATE orders SET deposit = ?, buyer_arboun_confirmed_at = CURRENT_TIMESTAMP,
        stage = 0, status = 'review'
       WHERE id = ?`,
      [arbounAmount, order.id],
    );
    await recordSimulatedPayment(
      connection,
      order.id,
      'shop-arboun',
      'arboun_locked',
      arbounAmount,
      order.buyer_name || 'Boutique acheteuse',
    );
    await releaseInitialOfferMaterials(connection, order.id);
    await connection.query(
      'UPDATE shop_confirmation_links SET used_at = UTC_TIMESTAMP() WHERE id = ?',
      [link.id],
    );
    await insertNotification(connection, order.user_id, {
      eventKey: `shop-arboun-confirmed:${order.id}`,
      title: 'Arboun confirmé',
      message: `La boutique a confirmé l’arboun pour la commande ${order.title}.`,
      destination: 'orders',
      orderReference: order.reference,
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const shop = await loadPublicShop(token);
  await audit(req, 'shop.arboun_confirm', { actorRole: 'boutique', orderReference: shop?.reference });
  return res.json({ shop });
}));

app.post('/api/public/shop/:token/confirm-receipt', asyncRoute(async (req, res) => {
  const token = req.params.token;
  if (!isValidShopToken(token)) return res.status(404).json({ error: 'Lien boutique introuvable.' });
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const locked = await lockPublicShopOrder(connection, token, 'receipt');
    if (!locked) {
      await connection.rollback();
      return res.status(404).json({ error: 'Lien boutique introuvable.' });
    }
    const { order, link } = locked;
    if (link.used_at) {
      await connection.rollback();
      return res.status(409).json({ error: 'Ce lien à usage unique a déjà été utilisé.' });
    }
    if (order.receipt_confirmed_at) {
      await connection.rollback();
      return res.status(409).json({ error: 'La réception a déjà été confirmée.' });
    }
    if (
      !order.buyer_arboun_confirmed_at
      || !order.offer_accepted_at
      || !order.finance_approved_at
      || !order.materials_released_at
    ) {
      await connection.rollback();
      return res.status(409).json({ error: 'La réception attend la validation des trois conditions de financement.' });
    }
    if (await hasOpenDispute(connection, order.id)) {
      await connection.rollback();
      return res.status(409).json({ error: 'Un litige est ouvert : le versement du solde est suspendu jusqu’à sa clôture.' });
    }
    const [lots] = await connection.query(
      `SELECT COUNT(*) AS total_lots,
        SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved_lots
       FROM order_production_lots WHERE order_id = ?`,
      [order.id],
    );
    if (
      Number(order.stage) !== 2
      || !Number(lots[0].total_lots)
      || Number(lots[0].approved_lots) !== Number(lots[0].total_lots)
    ) {
      await connection.rollback();
      return res.status(409).json({ error: 'La réception pourra être confirmée après validation de tous les lots.' });
    }
    const acceptedOffer = await loadLatestOffer(connection, order.id, { forUpdate: true });
    if (!acceptedOffer?.acceptedAt || acceptedOffer.offer.eligible !== true) {
      await connection.rollback();
      return res.status(409).json({ error: 'Aucune offre acceptée n’est disponible pour cette commande.' });
    }
    await connection.query(
      `UPDATE orders SET receipt_confirmed_at = CURRENT_TIMESTAMP, final_balance_paid_at = CURRENT_TIMESTAMP,
        delivered_at = CURRENT_DATE,
        stage = 3, status = 'completed' WHERE id = ?`,
      [order.id],
    );
    await recordSimulatedPayment(
      connection,
      order.id,
      'arboun-release',
      'arboun_released',
      Number(order.deposit),
      'Institution agréée',
    );
    await recordSimulatedPayment(
      connection,
      order.id,
      'final-balance',
      'final_balance',
      acceptedOffer.offer.solde,
      'Entrepreneur',
    );
    await recordSimulatedPayment(
      connection,
      order.id,
      'financing-cost',
      'financing_cost',
      acceptedOffer.offer.cout_financement,
      'Coût du financement',
    );
    await connection.query(
      'UPDATE shop_confirmation_links SET used_at = UTC_TIMESTAMP() WHERE id = ?',
      [link.id],
    );
    await insertNotification(connection, order.user_id, {
      eventKey: `shop-receipt-confirmed:${order.id}`,
      title: 'Réception confirmée',
      message: `La boutique a confirmé la réception de la commande ${order.title}.`,
      destination: 'orders',
      orderReference: order.reference,
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const shop = await loadPublicShop(token);
  await audit(req, 'shop.receipt_confirm', { actorRole: 'boutique', orderReference: shop?.reference });
  return res.json({ shop });
}));

const requireOwnedOrder = asyncRoute(async (req, res, next) => {
  const [rows] = await db.query(
    `SELECT id, stage, status, buyer_arboun_confirmed_at, offer_accepted_at,
      finance_approved_at, materials_released_at,
      EXISTS (SELECT 1 FROM order_offers offer
        WHERE offer.order_id = orders.id) AS has_offer
     FROM orders WHERE reference = ? AND user_id = ?`,
    [req.params.reference, req.userId],
  );
  if (!rows[0]) return res.status(404).json({ error: 'Commande introuvable.' });
  if (rows[0].status === 'completed') return res.status(409).json({ error: 'Cette commande est terminée ; les preuves ne peuvent plus être modifiées.' });
  if (Number(rows[0].stage) >= 3) return res.status(409).json({ error: 'Toutes les étapes de cette commande sont déjà terminées.' });
  if (Number(rows[0].has_offer)) {
    if (
      Number(rows[0].stage) !== 1
      || !rows[0].buyer_arboun_confirmed_at
      || !rows[0].offer_accepted_at
      || !rows[0].finance_approved_at
      || !rows[0].materials_released_at
    ) {
      return res.status(409).json({
        error: Number(rows[0].stage) === 0
          ? 'Les photos seront disponibles après acceptation de l’offre, blocage de l’arboun et approbation du financeur.'
          : 'Les quatre lots ont déjà été approuvés.',
      });
    }
    const [lots] = await db.query(
      `SELECT id, lot_number, quantity, status, materials_at_mid_lot FROM order_production_lots
       WHERE order_id = ? AND status <> 'approved'
       ORDER BY lot_number LIMIT 1`,
      [rows[0].id],
    );
    if (!lots[0]) return res.status(409).json({ error: 'Tous les lots ont déjà été approuvés.' });
    const [pendingProofs] = await db.query(
      "SELECT id FROM order_proofs WHERE production_lot_id = ? AND status = 'pending_review' LIMIT 1",
      [lots[0].id],
    );
    if (pendingProofs.length) return res.status(409).json({ error: 'La photo de ce lot attend déjà une vérification.' });
    req.order = rows[0];
    req.productionLot = lots[0];
    return next();
  }
  const [pendingProofs] = await db.query(
    "SELECT id FROM order_proofs WHERE order_id = ? AND status = 'pending_review' LIMIT 1",
    [rows[0].id],
  );
  if (pendingProofs.length) return res.status(409).json({ error: 'Une preuve de cette étape attend déjà une vérification.' });
  req.order = rows[0];
  return next();
});

app.post(
  '/api/orders/:reference/proofs',
  requireAuth,
  requireRole('entrepreneur'),
  requireOwnedOrder,
  uploadProof.single('proof'),
  asyncRoute(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Sélectionnez une image JPG, PNG ou WEBP.' });
    const mimeType = identifyImage(req.file.buffer);
    if (!mimeType || mimeType !== req.file.mimetype) {
      return res.status(400).json({ error: 'Le contenu du fichier ne correspond pas à une image JPG, PNG ou WEBP valide.' });
    }
    if (req.body.visionConsent !== undefined && !['true', 'false'].includes(req.body.visionConsent)) {
      return res.status(400).json({ error: 'La valeur du consentement à l’analyse est invalide.' });
    }
    const visionConsent = req.body.visionConsent === 'true';

    const storedFilename = `${crypto.randomUUID()}.${mimeType.slice('image/'.length)}`;
    const filePath = path.join(proofStoragePath, storedFilename);
    const fileSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const connection = await db.getConnection();
    let fileWritten = false;
    let proofId;
    let proofOrder;
    let proofProductionLotQuantity = null;
    try {
      await connection.beginTransaction();
      const [orders] = await connection.query(
        `SELECT id, reference, title, stage, status, buyer_arboun_confirmed_at, offer_accepted_at,
          finance_approved_at, materials_released_at, item_type, expected_quantity,
          EXISTS (SELECT 1 FROM order_offers offer
            WHERE offer.order_id = orders.id) AS has_offer
         FROM orders WHERE id = ? AND user_id = ? FOR UPDATE`,
        [req.order.id, req.userId],
      );
      if (!orders[0] || orders[0].status === 'completed' || Number(orders[0].stage) >= 3) {
        await connection.rollback();
        return res.status(409).json({ error: 'La commande ne peut plus recevoir de preuve.' });
      }
      let productionLotId = null;
      let proofStage = Number(orders[0].stage);
      const proofType = req.body.proofType === undefined ? 'end' : req.body.proofType;
      if (!['end', 'mid_lot'].includes(proofType)) {
        await connection.rollback();
        return res.status(400).json({ error: 'Le type de preuve doit être « mid_lot » ou « end ».' });
      }
      if (Number(orders[0].has_offer)) {
        if (
          proofStage !== 1
          || !orders[0].buyer_arboun_confirmed_at
          || !orders[0].offer_accepted_at
          || !orders[0].finance_approved_at
          || !orders[0].materials_released_at
        ) {
          await connection.rollback();
          return res.status(409).json({ error: 'La production ne peut pas encore recevoir de preuve.' });
        }
        const [lots] = await connection.query(
          `SELECT id, lot_number, quantity, status, materials_at_mid_lot FROM order_production_lots
           WHERE order_id = ? AND status <> 'approved'
           ORDER BY lot_number LIMIT 1 FOR UPDATE`,
          [orders[0].id],
        );
        if (!lots[0] || Number(lots[0].id) !== Number(req.productionLot.id)) {
          await connection.rollback();
          return res.status(409).json({ error: 'Le lot actif a changé ; actualisez la commande.' });
        }
        const [midLotPayments] = await connection.query(
          `SELECT id FROM simulated_payments
           WHERE order_id = ? AND production_lot_id = ? AND event_key = ?
           FOR UPDATE`,
          [orders[0].id, lots[0].id, `materials-mid-lot-${lots[0].lot_number}`],
        );
        if (proofType === 'mid_lot' && (
          Number(lots[0].materials_at_mid_lot) <= 0 || midLotPayments.length
        )) {
          await connection.rollback();
          return res.status(409).json({ error: 'Aucune tranche de matières de mi-lot n’attend de preuve.' });
        }
        if (proofType === 'end' && Number(lots[0].materials_at_mid_lot) > 0 && !midLotPayments.length) {
          await connection.rollback();
          return res.status(409).json({ error: 'La photo de mi-lot doit être approuvée avant la preuve de fin de lot.' });
        }
        productionLotId = lots[0].id;
        proofProductionLotQuantity = Number(lots[0].quantity);
        proofStage = 1;
        req.proofType = proofType;
      } else if (proofType !== 'end') {
        await connection.rollback();
        return res.status(400).json({ error: 'Une preuve de mi-lot nécessite une offre de financement acceptée.' });
      }
      const [pendingProofs] = await connection.query(
        Number(orders[0].has_offer)
          ? "SELECT id FROM order_proofs WHERE production_lot_id = ? AND status = 'pending_review' LIMIT 1"
          : "SELECT id FROM order_proofs WHERE order_id = ? AND status = 'pending_review' LIMIT 1",
        [productionLotId || orders[0].id],
      );
      if (pendingProofs.length) {
        await connection.rollback();
        return res.status(409).json({ error: 'Une preuve de cette étape attend déjà une vérification.' });
      }

      await fs.mkdir(proofStoragePath, { recursive: true });
      await fs.writeFile(filePath, req.file.buffer, { flag: 'wx' });
      fileWritten = true;
      const [result] = await connection.query(
        `INSERT INTO order_proofs
          (order_id, production_lot_id, stage, proof_type, original_filename, stored_filename, mime_type, file_size,
           file_sha256, vision_consent, vision_consent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(?, CURRENT_TIMESTAMP, NULL))`,
        [
          orders[0].id,
          productionLotId,
          proofStage,
          req.proofType || 'end',
          safeOriginalFilename(req.file.originalname),
          storedFilename,
          mimeType,
          req.file.size,
          fileSha256,
          visionConsent,
          visionConsent,
        ],
      );
      if (productionLotId) {
        await connection.query(
          "UPDATE order_production_lots SET status = 'pending_review' WHERE id = ?",
          [productionLotId],
        );
      }
      const proofLabel = productionLotId
        ? `du lot ${req.productionLot.lot_number}`
        : `de l’étape ${proofStage + 1}`;
      await notifyRole(connection, 'finance', {
        eventKey: `proof-submitted:${result.insertId}`,
        title: 'Nouvelle preuve à examiner',
        message: `La preuve ${proofLabel} de ${orders[0].title} (${orders[0].reference}) attend votre examen.`,
        destination: 'review',
        orderReference: orders[0].reference,
      });
      await connection.commit();
      proofId = result.insertId;
      proofOrder = orders[0];
    } catch (error) {
      await connection.rollback();
      if (fileWritten) {
        try {
          await fs.unlink(filePath);
        } catch (cleanupError) {
          if (cleanupError.code !== 'ENOENT') console.error('Échec du nettoyage du fichier de preuve:', cleanupError);
        }
      }
      throw error;
    } finally {
      connection.release();
    }

    let visionStatus = 'not_requested';
    let visionErrorType = null;
    let analysisReused = false;
    if (visionConsent) {
      visionStatus = 'unavailable';
      if (proofOrder.item_type && proofOrder.expected_quantity !== null) {
        const visionExpectedQuantity = proofProductionLotQuantity ?? Number(proofOrder.expected_quantity);
        let analysis = await loadVisionAnalysisCache(fileSha256);
        analysisReused = Boolean(analysis);
        if (!analysis) {
          try {
            analysis = await app.locals.analyzeProductionPhoto({
              imageBuffer: req.file.buffer,
              mimeType,
              expectedQuantity: visionExpectedQuantity,
              itemType: proofOrder.item_type,
              onRetry: (error) => logVisionAnalysisFailure(error, proofId),
            });
          } catch (error) {
            visionErrorType = error.errorType || (error.name === 'AbortError' ? 'timeout' : 'service_unavailable');
            logVisionAnalysisFailure(error, proofId);
          }
        }

        if (analysis) {
          analysis = await saveVisionAnalysisCache(fileSha256, analysis);
          await saveProofVisionResult(proofId, analysis, visionExpectedQuantity, analysisReused);
          visionStatus = 'completed';
        } else {
          await markProofVisionUnavailable(proofId, visionErrorType);
        }
      } else {
        visionErrorType = 'service_unavailable';
        logVisionAnalysisFailure(new Error('Le type ou la quantité attendue est absent de la commande.'), proofId);
        await markProofVisionUnavailable(proofId, visionErrorType);
      }
    }

    await audit(req, 'proof.upload', { orderReference: req.params.reference, target: `preuve #${proofId}`, details: { visionConsent } });
    return res.status(201).json({
      proof: {
        id: proofId,
        name: safeOriginalFilename(req.file.originalname),
        status: 'pending_review',
        stage: Number(proofOrder.stage),
        productionLotNumber: req.productionLot ? Number(req.productionLot.lot_number) : null,
        proofType: req.proofType || 'end',
        note: null,
        visionStatus,
        visionErrorType,
        visionReason: visionErrorType ? visionUnavailableReason(visionErrorType) : null,
        analysisReused,
      },
    });
  }),
);

app.get('/api/orders/:reference/proofs/:proofId/file', requireAuth, asyncRoute(async (req, res) => {
  if (!/^\d+$/.test(req.params.proofId)) return res.status(404).json({ error: 'Preuve introuvable.' });
  const [rows] = await db.query(
    `SELECT p.stored_filename, p.original_filename, p.mime_type
     FROM order_proofs p
     JOIN orders o ON o.id = p.order_id
     WHERE p.id = ? AND o.reference = ? AND (o.user_id = ? OR ? = 'finance')`,
    [Number(req.params.proofId), req.params.reference, req.userId, req.userRole],
  );
  if (!rows[0]) return res.status(404).json({ error: 'Preuve introuvable.' });

  const filePath = path.join(proofStoragePath, rows[0].stored_filename);
  res.set({
    'Content-Type': rows[0].mime_type,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(rows[0].original_filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  try {
    await fs.access(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return res.status(404).json({ error: 'Le fichier de preuve est introuvable.' });
    throw error;
  }
  return res.sendFile(filePath);
}));

app.get('/api/review/baya-orders', requireAuth, requireRole('finance'), asyncRoute(async (_req, res) => {
  const [rows] = await db.query(
    `SELECT o.id, o.user_id, o.reference, o.title, o.amount, o.deposit, o.stage, o.status, o.buyer_name,
      o.expected_quantity, o.order_document_sha256, o.order_document_extracted,
      latest_offer.offer_json, latest_offer.version AS offer_version,
      o.financing_cost, o.seller_net_amount,
      o.buyer_arboun_confirmed_at, o.offer_accepted_at, o.finance_approved_at, o.materials_released_at,
      o.receipt_confirmed_at, o.payment_term_days,
      (SELECT COALESCE(SUM(payment.amount), 0) FROM simulated_payments payment
       WHERE payment.order_id = o.id AND payment.event_type IN ('materials_supplier', 'production_lot')) AS funded_exposure,
      (SELECT COALESCE(SUM(payment.amount), 0) FROM simulated_payments payment
       WHERE payment.order_id = o.id AND payment.event_type = 'arboun_locked') AS arboun_received_amount,
      (SELECT COALESCE(SUM(payment.amount), 0) FROM simulated_payments payment
       WHERE payment.order_id = o.id AND payment.event_type = 'final_balance') AS final_balance_paid_amount
     FROM orders o
     JOIN order_offers latest_offer ON latest_offer.order_id = o.id
       AND latest_offer.version = (SELECT MAX(current_offer.version)
         FROM order_offers current_offer WHERE current_offer.order_id = o.id)
     ORDER BY o.created_at DESC`,
  );
  const [paymentRows] = rows.length
    ? await db.query(
      `SELECT payment.order_id, payment.event_type, payment.amount, payment.counterparty, lot.lot_number
       FROM simulated_payments payment
       LEFT JOIN order_production_lots lot ON lot.id = payment.production_lot_id
       WHERE payment.order_id IN (?) AND payment.event_type IN ('materials_supplier', 'production_lot')
       ORDER BY payment.created_at DESC, payment.id DESC`,
      [rows.map((row) => row.id)],
    )
    : [[]];
  const [portfolioPaymentRows] = rows.length
    ? await db.query(
      `SELECT order_id, event_type, amount
       FROM simulated_payments
       WHERE order_id IN (?)`,
      [rows.map((row) => row.id)],
    )
    : [[]];
  const [lotRows] = rows.length
    ? await db.query(
      `SELECT order_id, lot_number, quantity, payout_amount, status, decision_type
       FROM order_production_lots WHERE order_id IN (?) ORDER BY order_id, lot_number`,
      [rows.map((row) => row.id)],
    )
    : [[]];
  const latestPayments = new Map();
  const portfolioPaymentsByOrder = new Map();
  const productionLotsByOrder = new Map();
  for (const payment of paymentRows) {
    if (!latestPayments.has(Number(payment.order_id))) latestPayments.set(Number(payment.order_id), payment);
  }
  for (const payment of portfolioPaymentRows) {
    const orderId = Number(payment.order_id);
    if (!portfolioPaymentsByOrder.has(orderId)) portfolioPaymentsByOrder.set(orderId, []);
    portfolioPaymentsByOrder.get(orderId).push(payment);
  }
  for (const lot of lotRows) {
    const orderId = Number(lot.order_id);
    if (!productionLotsByOrder.has(orderId)) productionLotsByOrder.set(orderId, []);
    productionLotsByOrder.get(orderId).push({
      lotNumber: Number(lot.lot_number),
      quantity: Number(lot.quantity),
      payoutAmount: Number(lot.payout_amount),
      status: lot.status,
      decisionType: lot.decision_type,
    });
  }
  const analyses = await Promise.all(rows.map((row) => loadDossierAnalysis(row)));
  const documentHashes = [...new Set(rows
    .map((row) => row.order_document_sha256)
    .filter((hash) => typeof hash === 'string'))];
  const [duplicateRows] = documentHashes.length
    ? await db.query(
      `SELECT order_document_sha256, COUNT(*) AS use_count
       FROM orders WHERE order_document_sha256 IN (?) GROUP BY order_document_sha256`,
      [documentHashes],
    )
    : [[]];
  const duplicateHashes = new Set(duplicateRows
    .filter((row) => Number(row.use_count) > 1)
    .map((row) => row.order_document_sha256));
  const [cachedOpinionRows] = rows.length
    ? await db.query(
      `SELECT order_id, input_sha256, level, advice, points_to_verify, controls, advice_source
       FROM buyer_ai_reviews WHERE order_id IN (?)`,
      [rows.map((row) => row.id)],
    )
    : [[]];
  const cachedOpinions = new Map(cachedOpinionRows.map((row) => [Number(row.order_id), row]));
  const buyerOpinions = await Promise.all(rows.map((row, index) => (
    row.finance_approved_at || row.status === 'completed'
      ? null
      : buyerOpinionService.getOpinion({
        order: row,
        analysis: analyses[index],
        duplicateDocument: duplicateHashes.has(row.order_document_sha256),
        cachedOpinion: cachedOpinions.get(Number(row.id)),
      })
  )));
  const disputeCounts = await disputeCountsByOrder(db, rows.map((row) => row.id));
  return res.json({
    orders: rows.map((row, index) => {
      const fundedExposure = Number(row.funded_exposure);
      const arbounReceivedAmount = Number(row.arboun_received_amount);
      const finalBalancePaidAmount = Number(row.final_balance_paid_amount);
      const receiptConfirmed = Boolean(row.receipt_confirmed_at);
      const portfolio = buildFinancePortfolio(
        row,
        portfolioPaymentsByOrder.get(Number(row.id)) || [],
      );
      const lastPayment = latestPayments.get(Number(row.id));
      const openDisputeCount = disputeCounts?.get(Number(row.id))?.open ?? null;
      return {
        reference: row.reference,
        title: row.title,
        amount: Number(row.amount),
        financingCost: Number(row.financing_cost),
        sellerNetAmount: Number(row.seller_net_amount),
        deposit: Number(row.deposit),
        paymentTermDays: row.payment_term_days === null ? 45 : Number(row.payment_term_days),
        stage: Number(row.stage),
        status: row.status,
        buyerArbounConfirmed: Boolean(row.buyer_arboun_confirmed_at),
        offerAccepted: Boolean(row.offer_accepted_at),
        financeApproved: Boolean(row.finance_approved_at),
        materialsReleased: Boolean(row.materials_released_at),
        receiptConfirmed,
        fundedExposure,
        exposure: receiptConfirmed
          ? fundedExposure + finalBalancePaidAmount - arbounReceivedAmount
          : fundedExposure,
        openDisputeCount,
        reviewState: openDisputeCount === null ? 'non suivi' : openDisputeCount > 0 ? 'en revue humaine' : null,
        arbounReceivedAmount,
        finalBalancePaidAmount,
        portfolio,
        lastPayment: lastPayment ? {
          eventType: lastPayment.event_type,
          amount: Number(lastPayment.amount),
          counterparty: lastPayment.counterparty,
          lotNumber: lastPayment.lot_number === null ? null : Number(lastPayment.lot_number),
        } : null,
        productionLots: productionLotsByOrder.get(Number(row.id)) || [],
        offer: parseStoredOffer(row.offer_json),
        offerVersion: Number(row.offer_version),
        analysis: analyses[index],
        buyerOpinion: buyerOpinions[index],
      };
    }),
  });
}));

app.post('/api/review/baya-orders/:reference/approve', requireAuth, requireRole('finance'), asyncRoute(async (req, res) => {
  const connection = await db.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [orders] = await connection.query(
      `SELECT id, user_id, reference, title, status, finance_approved_at, receipt_confirmed_at
       FROM orders
       WHERE reference = ?
         AND EXISTS (SELECT 1 FROM order_offers offer WHERE offer.order_id = orders.id)
       FOR UPDATE`,
      [req.params.reference],
    );
    if (!orders[0]) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Dossier avec offre introuvable.' });
    }
    if (orders[0].status === 'completed' || orders[0].receipt_confirmed_at) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({ error: 'Ce dossier est déjà terminé.' });
    }
    const currentOffer = await loadLatestOffer(connection, orders[0].id, { forUpdate: true });
    if (!currentOffer || currentOffer.offer.eligible !== true) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({
        error: currentOffer?.offer.raisons?.[0] || 'Aucune offre éligible n’est disponible pour ce dossier.',
      });
    }
    await connection.query(
      'UPDATE orders SET finance_approved_at = COALESCE(finance_approved_at, CURRENT_TIMESTAMP) WHERE id = ?',
      [orders[0].id],
    );
    const materialsReleased = await releaseInitialOfferMaterials(connection, orders[0].id);
    await insertNotification(connection, orders[0].user_id, {
      eventKey: `finance-approved:${orders[0].id}`,
      title: 'Dossier approuvé',
      message: `Le financeur a approuvé le dossier de la commande ${orders[0].title}.`,
      destination: 'orders',
      orderReference: orders[0].reference,
    });
    await connection.commit();
    transactionStarted = false;
    await audit(req, 'review.dossier_approve', { orderReference: req.params.reference, details: { materialsReleased } });
    return res.json({ financeApproved: true, materialsReleased });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.get('/api/review/proofs', requireAuth, requireRole('finance'), asyncRoute(async (_req, res) => {
  const [rows] = await db.query(
    `SELECT p.id AS proof_id, p.stage AS proof_stage, p.proof_type, p.original_filename, p.file_size, p.mime_type, p.uploaded_at,
      p.vision_consent, p.vision_status, p.vision_article_count, p.vision_article_type,
      p.vision_matches_order, p.vision_confidence, p.vision_notes, p.vision_suggestion, p.vision_analyzed_at,
      p.vision_error_type, p.vision_cache_hit,
      (SELECT COUNT(*) FROM order_proofs duplicate
       WHERE duplicate.file_sha256 = p.file_sha256 AND duplicate.id <> p.id) AS duplicate_proof_count,
      lot.lot_number AS production_lot_number, lot.quantity AS production_lot_quantity,
      o.reference, o.title, o.item_type, o.expected_quantity, o.supplier, o.amount, o.deposit, o.delivery_date,
      o.stage AS order_stage, o.funding_model,
      (SELECT JSON_UNQUOTE(JSON_EXTRACT(offer.offer_json, '$.nb_lots'))
       FROM order_offers offer WHERE offer.order_id = o.id ORDER BY offer.version DESC LIMIT 1) AS total_lot_count,
      u.email AS entrepreneur_email,
      (SELECT COUNT(*) FROM orders previous
       WHERE previous.user_id = o.user_id AND previous.status = 'completed') AS completed_order_count,
      (SELECT COUNT(*) FROM order_proofs rejected
       WHERE rejected.order_id = o.id AND rejected.stage = p.stage AND rejected.status = 'rejected') AS rejected_proof_count
     FROM order_proofs p
     JOIN orders o ON o.id = p.order_id
     LEFT JOIN order_production_lots lot ON lot.id = p.production_lot_id
     JOIN users u ON u.id = o.user_id
     WHERE p.status = 'pending_review' AND p.stage = o.stage AND o.status <> 'completed'
     ORDER BY p.uploaded_at ASC`,
  );
  return res.json({
    proofs: rows.map((row) => ({
      id: Number(row.proof_id),
      stage: Number(row.proof_stage),
      proofType: row.proof_type,
      productionLotNumber: row.production_lot_number === null ? null : Number(row.production_lot_number),
      productionLotQuantity: row.production_lot_quantity === null ? null : Number(row.production_lot_quantity),
      vision: row.vision_status === 'completed' ? {
        articleCount: Number(row.vision_article_count),
        articleType: row.vision_article_type,
        matchesOrder: Boolean(row.vision_matches_order),
        confidence: Number(row.vision_confidence),
        notes: row.vision_notes,
        suggestion: row.vision_suggestion,
        analyzedAt: row.vision_analyzed_at,
        reusedFromCache: Boolean(row.vision_cache_hit),
      } : {
        status: row.vision_status,
        consentGranted: Boolean(row.vision_consent),
        errorType: row.vision_error_type,
        unavailableReason: row.vision_error_type
          ? visionUnavailableReason(row.vision_error_type)
          : null,
      },
      name: row.original_filename,
      size: Number(row.file_size),
      mimeType: row.mime_type,
      possibleDuplicate: Number(row.duplicate_proof_count) > 0,
      uploadedAt: row.uploaded_at,
      order: {
        reference: row.reference,
        title: row.title,
        itemType: row.item_type,
        expectedQuantity: row.expected_quantity === null ? null : Number(row.expected_quantity),
        supplier: row.supplier,
        amount: Number(row.amount),
        deposit: Number(row.deposit),
        deliveryDate: typeof row.delivery_date === 'string'
          ? row.delivery_date.slice(0, 10)
          : `${row.delivery_date.getFullYear()}-${String(row.delivery_date.getMonth() + 1).padStart(2, '0')}-${String(row.delivery_date.getDate()).padStart(2, '0')}`,
        stage: Number(row.order_stage),
        fundingModel: row.funding_model,
        totalLotCount: row.total_lot_count === null || row.total_lot_count === undefined
          ? null
          : Number(row.total_lot_count),
      },
      entrepreneurEmail: row.entrepreneur_email,
      assistance: buildReviewAssistance({
        amount: row.amount,
        deposit: row.deposit,
        deliveryDate: typeof row.delivery_date === 'string'
          ? row.delivery_date.slice(0, 10)
          : `${row.delivery_date.getFullYear()}-${String(row.delivery_date.getMonth() + 1).padStart(2, '0')}-${String(row.delivery_date.getDate()).padStart(2, '0')}`,
        rejectedProofCount: row.rejected_proof_count,
        completedOrderCount: row.completed_order_count,
      }),
    })),
  });
}));

app.post('/api/review/proofs/:proofId/reanalyze', requireAuth, requireRole('finance'), asyncRoute(async (req, res) => {
  const proofId = /^\d+$/.test(req.params.proofId) ? Number(req.params.proofId) : 0;
  if (!proofId) return res.status(400).json({ error: 'Identifiant de preuve invalide.' });

  const [rows] = await db.query(
    `SELECT p.id, p.order_id, p.stage AS proof_stage, p.status AS proof_status, p.vision_status, p.stored_filename,
      p.mime_type, p.file_sha256, p.vision_consent,
      o.stage AS order_stage, o.status AS order_status, o.funding_model, o.item_type, o.expected_quantity,
      lot.quantity AS production_lot_quantity
     FROM order_proofs p
     JOIN orders o ON o.id = p.order_id
     LEFT JOIN order_production_lots lot ON lot.id = p.production_lot_id
     WHERE p.id = ?`,
    [proofId],
  );
  const proof = rows[0];
  if (!proof) return res.status(404).json({ error: 'Preuve introuvable.' });
  if (
    proof.proof_status !== 'pending_review'
    || proof.vision_status !== 'unavailable'
    || Number(proof.proof_stage) !== Number(proof.order_stage)
    || proof.order_status === 'completed'
  ) {
    return res.status(409).json({ error: 'Cette preuve ne peut plus être analysée.' });
  }
  if (!proof.vision_consent) {
    return res.status(409).json({ error: 'Le consentement à l’analyse Gemini n’a pas été donné.' });
  }
  if (!proof.item_type || proof.expected_quantity === null) {
    return res.status(409).json({ error: 'Le type ou la quantité attendue manque à cette commande.' });
  }
  if (path.basename(proof.stored_filename) !== proof.stored_filename) {
    return res.status(409).json({ error: 'Le nom du fichier de preuve est invalide.' });
  }

  let imageBuffer;
  try {
    imageBuffer = await fs.readFile(path.join(proofStoragePath, proof.stored_filename));
  } catch (error) {
    if (error.code === 'ENOENT') return res.status(404).json({ error: 'Le fichier de preuve est introuvable.' });
    throw error;
  }
  const mimeType = identifyImage(imageBuffer);
  if (!mimeType || mimeType !== proof.mime_type) {
    return res.status(409).json({ error: 'Le contenu du fichier ne correspond plus à la preuve enregistrée.' });
  }
  const fileSha256 = crypto.createHash('sha256').update(imageBuffer).digest('hex');
  if (proof.file_sha256 && proof.file_sha256 !== fileSha256) {
    return res.status(409).json({ error: 'L’empreinte du fichier ne correspond plus à la preuve enregistrée.' });
  }
  if (!proof.file_sha256) {
    await db.query('UPDATE order_proofs SET file_sha256 = ? WHERE id = ?', [fileSha256, proofId]);
  }

  const expectedQuantity = proof.production_lot_quantity === null
    ? Number(proof.expected_quantity)
    : Number(proof.production_lot_quantity);
  let analysis = await loadVisionAnalysisCache(fileSha256);
  const analysisReused = Boolean(analysis);
  if (!analysis) {
    try {
      analysis = await app.locals.analyzeProductionPhoto({
        imageBuffer,
        mimeType,
        expectedQuantity,
        itemType: proof.item_type,
        onRetry: (error) => logVisionAnalysisFailure(error, proofId),
      });
    } catch (error) {
      const errorType = error.errorType || (error.name === 'AbortError' ? 'timeout' : 'service_unavailable');
      logVisionAnalysisFailure(error, proofId);
      await markProofVisionUnavailable(proofId, errorType);
      return res.status(503).json({ error: visionUnavailableReason(errorType), visionStatus: 'unavailable' });
    }
  }

  analysis = await saveVisionAnalysisCache(fileSha256, analysis);
  await saveProofVisionResult(proofId, analysis, expectedQuantity, analysisReused);
  await audit(req, 'review.proof_reanalyze', { target: `preuve #${proofId}`, details: { analysisReused } });
  return res.json({
    visionStatus: 'completed',
    analysisReused,
    message: analysisReused ? 'Analyse déjà réalisée.' : 'Analyse relancée.',
  });
}));

app.post('/api/review/proofs/:proofId/decision', requireAuth, requireRole('finance'), asyncRoute(async (req, res) => {
  const proofId = /^\d+$/.test(req.params.proofId) ? Number(req.params.proofId) : 0;
  const decision = req.body.decision;
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  if (!proofId) return res.status(400).json({ error: 'Identifiant de preuve invalide.' });
  if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'La décision doit être « approved » ou « rejected ».' });
  if (note.length > 500) return res.status(400).json({ error: 'Le commentaire ne peut pas dépasser 500 caractères.' });
  if (decision === 'rejected' && !note) return res.status(400).json({ error: 'Un motif est requis pour refuser une preuve.' });

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [proofRefs] = await connection.query(
      'SELECT order_id FROM order_proofs WHERE id = ?',
      [proofId],
    );
    if (!proofRefs[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Preuve introuvable.' });
    }
    const [orders] = await connection.query(
      `SELECT id, user_id, reference, title, supplier, stage, status, buyer_arboun_confirmed_at, offer_accepted_at,
        finance_approved_at, materials_released_at,
        EXISTS (SELECT 1 FROM order_offers offer
          WHERE offer.order_id = orders.id) AS has_offer
       FROM orders WHERE id = ? FOR UPDATE`,
      [proofRefs[0].order_id],
    );
    if (!orders[0]) {
      await connection.rollback();
      return res.status(404).json({ error: 'Commande introuvable.' });
    }
    const [proofs] = await connection.query(
      'SELECT id, order_id, stage, proof_type, status, production_lot_id FROM order_proofs WHERE id = ? FOR UPDATE',
      [proofId],
    );
    const proof = proofs[0];
    if (!proof) {
      await connection.rollback();
      return res.status(404).json({ error: 'Preuve introuvable.' });
    }
    if (proof.status !== 'pending_review') {
      await connection.rollback();
      return res.status(409).json({ error: 'Cette preuve a déjà été examinée.' });
    }
    if (Number(proof.stage) !== Number(orders[0].stage) || orders[0].status === 'completed') {
      await connection.rollback();
      return res.status(409).json({ error: 'Cette preuve ne correspond plus à l’étape actuelle de la commande.' });
    }
    if (decision === 'approved' && Number(orders[0].has_offer) && await hasOpenDispute(connection, orders[0].id)) {
      await connection.rollback();
      return res.status(409).json({ error: 'Un litige est ouvert : aucun nouveau versement ne peut être approuvé avant sa clôture.' });
    }

    if (Number(orders[0].has_offer)) {
      if (
        Number(orders[0].stage) !== 1
        || !orders[0].buyer_arboun_confirmed_at
        || !orders[0].offer_accepted_at
        || !orders[0].finance_approved_at
        || !orders[0].materials_released_at
        || !proof.production_lot_id
      ) {
        await connection.rollback();
        return res.status(409).json({ error: 'La preuve ne correspond pas à un lot de production actif.' });
      }
      const [lots] = await connection.query(
        `SELECT id, lot_number, payout_amount, materials_at_mid_lot,
          materials_released_on_validation, status
         FROM order_production_lots WHERE id = ? AND order_id = ? FOR UPDATE`,
        [proof.production_lot_id, proof.order_id],
      );
      if (!lots[0] || lots[0].status !== 'pending_review') {
        await connection.rollback();
        return res.status(409).json({ error: 'Ce lot n’attend plus de vérification.' });
      }
    }

    await connection.query(
      'UPDATE order_proofs SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = CURRENT_TIMESTAMP WHERE id = ?',
      [decision, req.userId, note || null, proofId],
    );
    let orderStage = Number(orders[0].stage);
    let orderStatus = orders[0].status;
    let decisionLabel = `de l’étape ${Number(proof.stage) + 1}`;
    if (Number(orders[0].has_offer)) {
      const [lotRows] = await connection.query(
        `SELECT id, lot_number, payout_amount, materials_at_mid_lot,
          materials_released_on_validation
         FROM order_production_lots WHERE id = ? AND order_id = ?`,
        [proof.production_lot_id, proof.order_id],
      );
      const lot = lotRows[0];
      decisionLabel = proof.proof_type === 'mid_lot'
        ? `de mi-lot du lot ${lot.lot_number}`
        : `du lot ${lot.lot_number}`;
      if (proof.proof_type === 'mid_lot') {
        if (decision === 'approved') {
          await recordSimulatedPayment(
            connection,
            proof.order_id,
            `materials-mid-lot-${lot.lot_number}`,
            'materials_supplier',
            String(lot.materials_at_mid_lot),
            orders[0].supplier,
            lot.id,
          );
        }
        await connection.query(
          "UPDATE order_production_lots SET status = 'awaiting_proof' WHERE id = ?",
          [lot.id],
        );
      } else {
        if (decision === 'approved') {
          await connection.query(
            `UPDATE order_production_lots SET status = 'approved', decision_type = 'finance_review',
              approved_at = CURRENT_TIMESTAMP, paid_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [lot.id],
          );
          await recordSimulatedPayment(
            connection,
            proof.order_id,
            `production-lot-${lot.lot_number}`,
            'production_lot',
            String(lot.payout_amount),
            'Entrepreneur',
            lot.id,
          );
          if (Number(lot.materials_released_on_validation) > 0) {
            const [nextLots] = await connection.query(
              `SELECT id, lot_number FROM order_production_lots
               WHERE order_id = ? AND lot_number = ? FOR UPDATE`,
              [proof.order_id, Number(lot.lot_number) + 1],
            );
            if (!nextLots[0]) throw new Error(`Le lot suivant celui du lot ${lot.lot_number} est absent.`);
            await recordSimulatedPayment(
              connection,
              proof.order_id,
              `materials-lot-${nextLots[0].lot_number}`,
              'materials_supplier',
              String(lot.materials_released_on_validation),
              orders[0].supplier,
              nextLots[0].id,
            );
          }
          const [approvedLots] = await connection.query(
            `SELECT COUNT(*) AS count,
              (SELECT COUNT(*) FROM order_production_lots WHERE order_id = ?) AS total
             FROM order_production_lots WHERE order_id = ? AND status = 'approved'`,
            [proof.order_id, proof.order_id],
          );
          orderStage = Number(approvedLots[0].count) === Number(approvedLots[0].total) ? 2 : 1;
          orderStatus = 'in_progress';
          await connection.query('UPDATE orders SET stage = ?, status = ? WHERE id = ?', [
            orderStage,
            orderStatus,
            proof.order_id,
          ]);
        } else {
          await connection.query(
            "UPDATE order_production_lots SET status = 'rejected', decision_type = NULL WHERE id = ?",
            [lot.id],
          );
        }
      }
    } else if (decision === 'approved') {
      orderStage += 1;
      orderStatus = orderStage >= 3 ? 'completed' : 'in_progress';
      await connection.query('UPDATE orders SET stage = ?, status = ? WHERE id = ?', [
        orderStage,
        orderStatus,
        proof.order_id,
      ]);
    }
    await insertNotification(connection, orders[0].user_id, {
      eventKey: `proof-decision:${proofId}`,
      title: decision === 'approved' ? 'Preuve validée' : 'Preuve refusée',
      message: decision === 'approved'
        ? `Votre preuve ${decisionLabel} pour ${orders[0].title} a été validée.`
        : `Votre preuve ${decisionLabel} pour ${orders[0].title} a été refusée. Consultez la commande pour voir le motif.`,
      destination: 'orders',
      orderReference: orders[0].reference,
    });
    await connection.commit();
    await audit(req, 'review.proof_decision', { orderReference: orders[0].reference, target: `preuve #${proofId}`, details: { decision, note: note || null } });
    return res.json({
      proof: { id: proofId, status: decision, note: note || null },
      order: { stage: orderStage, status: orderStatus },
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.use((error, _req, res, _next) => {
  console.error('API error:', error);
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Corps JSON invalide.' });
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'La photo doit faire 5 Mo maximum.' });
    if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      const field = _req.path === '/api/order-documents/analyze' ? 'document' : 'proof';
      return res.status(400).json({ error: `Envoyez une seule image dans le champ « ${field} ».` });
    }
    return res.status(400).json({ error: 'Fichier de preuve invalide.' });
  }
  if (error.message.startsWith('Format non accepté.')) return res.status(400).json({ error: error.message });
  return res.status(500).json({ error: 'Une erreur interne est survenue.' });
});

const port = process.env.PORT || 5000;
if (require.main === module) {
  app.listen(port, () => console.log('API sur le port', port));
}

module.exports = { app };
