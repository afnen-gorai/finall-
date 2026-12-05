require('dotenv').config({ path: '../.env' });
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../src/db');
const { calculateOffer } = require('../src/offer');
const {
  removeIntegrationTestOrders,
  removeProofFiles,
  resetBayaDemoOrder,
  validateStoredFilename,
} = require('./demo-state');

const demoAccounts = [
  {
    key: 'entrepreneur',
    email: 'baya.demo@arboun.test',
    role: 'entrepreneur',
    password: process.env.DEMO_ENTREPRENEUR_PASSWORD,
  },
  {
    key: 'finance',
    email: 'finance.demo@arboun.test',
    role: 'finance',
    password: process.env.DEMO_FINANCE_PASSWORD,
  },
  {
    key: 'twoLotArtisan',
    email: 'deuxlots.demo@arboun.test',
    role: 'entrepreneur',
    password: process.env.DEMO_ENTREPRENEUR_PASSWORD,
  },
];

const demoOrders = [
  {
    accountKey: 'entrepreneur',
    reference: 'ARB-BAYA-001',
    title: '100 sacs brodés',
    itemType: 'Sacs brodés',
    expectedQuantity: 100,
    supplier: 'Fournisseur d’alfa',
    buyerName: 'Maison Yasmine Déco, Tunis',
    buyerTaxId: '1234567/A/B/C/123',
    amount: 4500,
    materialsCost: '3000.000',
    deposit: 0,
    deliveryDate: '2027-01-20',
    orderDate: '2026-12-01',
    unitPrice: 45,
    paymentTermDays: 45,
    fundingModel: 'baya_demo',
    financingCost: 225,
    sellerNetAmount: 1275,
    document: {
      acheteur: 'Maison Yasmine Déco, Tunis',
      matricule_fiscal: '1234567/A/B/C/123',
      article: 'Sacs brodés',
      quantite: 100,
      prix_unitaire: 45,
      montant: 4500,
      date_commande: '2026-12-01',
      date_livraison: '2027-01-20',
      delai_paiement_jours: 45,
    },
  },
  {
    accountKey: 'twoLotArtisan',
    reference: 'ARB-BAYA-002',
    title: '100 paniers tressés',
    itemType: 'Paniers tressés',
    expectedQuantity: 100,
    supplier: 'Fournisseur de fibres',
    buyerName: 'Boutique Confiance, Tunis',
    buyerTaxId: '7654321/A/B/C/456',
    amount: 4500,
    materialsCost: '3000.000',
    deposit: 0,
    deliveryDate: '2027-03-20',
    orderDate: '2026-12-10',
    unitPrice: 45,
    paymentTermDays: 45,
    fundingModel: 'standard',
    financingCost: 225,
    sellerNetAmount: 1275,
    document: {
      acheteur: 'Boutique Confiance, Tunis',
      matricule_fiscal: '7654321/A/B/C/456',
      article: 'Paniers tressés',
      quantite: 100,
      prix_unitaire: 45,
      montant: 4500,
      date_commande: '2026-12-10',
      date_livraison: '2027-03-20',
      delai_paiement_jours: 45,
    },
  },
];

const historicalTwoLotOrders = [1, 2, 3].map((number) => ({
  reference: `ARB-DEMO-2H-${String(number).padStart(3, '0')}`,
  title: `Commande honorée ${number}`,
  itemType: 'Paniers tressés',
  amount: 4500,
  deliveryDate: `2016-0${number}-20`,
  deliveredAt: `2016-0${number}-15`,
  createdAt: `2016-0${number}-01 12:00:00`,
}));

async function ensureAccount(connection, account) {
  const [rows] = await connection.query('SELECT id, role FROM users WHERE email = ?', [account.email]);
  if (rows[0] && rows[0].role !== account.role) {
    throw new Error(`Le rôle du compte ${account.email} est « ${rows[0].role} », attendu « ${account.role} ». Aucun compte n’a été modifié.`);
  }

  const passwordHash = await bcrypt.hash(account.password, 12);
  if (rows[0]) {
    await connection.query('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, rows[0].id]);
    return rows[0].id;
  }

  const [result] = await connection.query(
    'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
    [account.email, passwordHash, account.role],
  );
  return result.insertId;
}

async function seedDemo() {
  if (process.env.SEED_DEMO !== 'true') {
    throw new Error('Activez explicitement le jeu de données avec SEED_DEMO=true dans .env.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Le jeu de données de démonstration est interdit en production.');
  }
  for (const account of demoAccounts) {
    if (typeof account.password !== 'string' || account.password.length < 12 || account.password.length > 72) {
      throw new Error(`Définissez un mot de passe de démonstration de 12 à 72 caractères pour ${account.email}.`);
    }
  }
  if (demoAccounts[0].password === demoAccounts[1].password) {
    throw new Error('Choisissez deux mots de passe distincts pour les comptes entrepreneur et financeur.');
  }

  const connection = await db.getConnection();
  const proofFilenames = [];
  let committed = false;
  try {
    await connection.beginTransaction();
    const userIds = {};
    for (const account of demoAccounts) {
      userIds[account.key] = await ensureAccount(connection, account);
    }
    proofFilenames.push(...await removeIntegrationTestOrders(connection));

    const [oldTwoLotOrders] = await connection.query(
      'SELECT id FROM orders WHERE user_id = ? FOR UPDATE',
      [userIds.twoLotArtisan],
    );
    for (const oldOrder of oldTwoLotOrders) {
      const [proofs] = await connection.query(
        'SELECT stored_filename FROM order_proofs WHERE order_id = ? FOR UPDATE',
        [oldOrder.id],
      );
      proofFilenames.push(...proofs.map((proof) => validateStoredFilename(proof.stored_filename)));
      await connection.query('DELETE FROM orders WHERE id = ?', [oldOrder.id]);
    }

    for (const order of demoOrders) {
      const ownerId = userIds[order.accountKey];
      const documentHash = crypto.createHash('sha256')
        .update(JSON.stringify(order.document))
        .digest('hex');
      const [existingOrders] = await connection.query(
        'SELECT id, user_id, funding_model, title, amount, supplier, item_type, expected_quantity, buyer_name, financing_cost, seller_net_amount FROM orders WHERE reference = ? FOR UPDATE',
        [order.reference],
      );
      if (existingOrders[0] && Number(existingOrders[0].user_id) !== Number(ownerId)) {
        throw new Error(`La référence ${order.reference} appartient déjà à un autre compte ; aucune commande n’a été modifiée.`);
      }
      if (existingOrders[0]) {
        const existing = existingOrders[0];
        if (
          existing.funding_model !== order.fundingModel
          || existing.title !== order.title
          || Number(existing.amount) !== order.amount
          || existing.supplier !== order.supplier
          || existing.item_type !== order.itemType
          || Number(existing.expected_quantity) !== order.expectedQuantity
          || !['Boutique acheteuse', 'Boutique Dar El Medina, Tunis', order.buyerName].includes(existing.buyer_name)
          || Number(existing.financing_cost) !== order.financingCost
          || Number(existing.seller_net_amount) !== order.sellerNetAmount
        ) {
          throw new Error(`La référence ${order.reference} existe avec des paramètres différents ; aucune commande n’a été modifiée.`);
        }
        await connection.query(
          `UPDATE orders SET buyer_name = ?, buyer_tax_id = ?, unit_price = ?, materials_cost = ?,
            order_date = ?, payment_term_days = ?, order_document_sha256 = ?, order_document_extracted = ?
           WHERE id = ?`,
          [
            order.buyerName,
            order.buyerTaxId,
            order.unitPrice,
            order.materialsCost,
            order.orderDate,
            order.paymentTermDays,
            documentHash,
            JSON.stringify(order.document),
            existing.id,
          ],
        );
        continue;
      }
      await connection.query(
        `INSERT INTO orders
          (reference, user_id, title, item_type, expected_quantity, supplier, amount, deposit, delivery_date, stage, status,
           funding_model, buyer_name, buyer_tax_id, unit_price, materials_cost, order_date, payment_term_days, delivered_at,
           order_document_sha256, order_document_extracted, financing_cost, seller_net_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          order.reference,
          ownerId,
          order.title,
          order.itemType,
          order.expectedQuantity,
          order.supplier,
          order.amount,
          order.deposit,
          order.deliveryDate,
          0,
          'review',
          order.fundingModel,
          order.buyerName,
          order.buyerTaxId,
          order.unitPrice,
          order.materialsCost,
          order.orderDate,
          order.paymentTermDays,
          null,
          documentHash,
          JSON.stringify(order.document),
          order.financingCost,
          order.sellerNetAmount,
        ],
      );
    }

    const [previousOrders] = await connection.query(
      'SELECT id FROM orders WHERE user_id = ? AND reference <> ? FOR UPDATE',
      [userIds.entrepreneur, 'ARB-BAYA-001'],
    );
    for (const previousOrder of previousOrders) {
      const [proofs] = await connection.query(
        'SELECT stored_filename FROM order_proofs WHERE order_id = ? FOR UPDATE',
        [previousOrder.id],
      );
      proofFilenames.push(...proofs.map((proof) => validateStoredFilename(proof.stored_filename)));
      await connection.query('DELETE FROM orders WHERE id = ?', [previousOrder.id]);
    }

    const [bayaOrderRows] = await connection.query(
      'SELECT id FROM orders WHERE reference = ? AND user_id = ? FOR UPDATE',
      ['ARB-BAYA-001', userIds.entrepreneur],
    );
    const [twoLotOrderRows] = await connection.query(
      'SELECT id FROM orders WHERE reference = ? AND user_id = ? FOR UPDATE',
      ['ARB-BAYA-002', userIds.twoLotArtisan],
    );
    if (!bayaOrderRows[0] || !twoLotOrderRows[0]) {
      throw new Error('Une commande de démonstration est introuvable après sa création.');
    }
    for (const order of demoOrders) {
      await connection.query(
        `INSERT INTO buyer_score_profiles
          (buyer_name, shop_age_years, honored_orders, average_payment_delay_days, late_orders)
         VALUES (?, 6, 14, 0, 0)
         ON DUPLICATE KEY UPDATE shop_age_years = VALUES(shop_age_years),
           honored_orders = VALUES(honored_orders), average_payment_delay_days = VALUES(average_payment_delay_days),
           late_orders = VALUES(late_orders)`,
        [order.buyerName],
      );
    }
    await connection.query(
      'DELETE FROM buyer_score_profiles WHERE buyer_name = ?',
      ['Boutique Dar El Medina, Tunis'],
    );

    for (const historicalOrder of historicalTwoLotOrders) {
      await connection.query(
        `INSERT INTO orders
          (reference, user_id, title, item_type, expected_quantity, supplier, amount, deposit, delivery_date,
           delivered_at, stage, status, buyer_name, created_at)
         VALUES (?, ?, ?, ?, 100, 'Fournisseur de fibres', ?, 0, ?, ?, 3, 'completed', 'Boutique historique', ?)`,
        [
          historicalOrder.reference,
          userIds.twoLotArtisan,
          historicalOrder.title,
          historicalOrder.itemType,
          historicalOrder.amount,
          historicalOrder.deliveryDate,
          historicalOrder.deliveredAt,
          historicalOrder.createdAt,
        ],
      );
    }

    const buyerFeatures = {
      anciennete_boutique: 6,
      nb_commandes_honorees: 14,
      retard_moyen_jours: 0,
      nb_retards: 0,
    };
    const [historyRows] = await connection.query(
      `SELECT COUNT(*) AS completed_count,
         COALESCE(SUM(CASE WHEN COALESCE(delivered_at, DATE(receipt_confirmed_at)) <= delivery_date THEN 1 ELSE 0 END), 0) AS on_time_count,
         TIMESTAMPDIFF(MONTH, MIN(created_at), CURRENT_DATE) AS active_months,
         AVG(amount) AS average_amount
       FROM orders WHERE user_id = ? AND id <> ? AND status = 'completed'`,
      [userIds.twoLotArtisan, twoLotOrderRows[0].id],
    );
    const history = historyRows[0];
    const deliveryFeatures = {
      hasHistory: Number(history.completed_count) > 0,
      features: {
        mois_activite: Math.max(0, Number(history.active_months || 0)),
        nb_commandes_livrees: Number(history.completed_count),
        nb_livraisons_a_temps: Number(history.on_time_count),
        incident_declare: 0,
        montant_commande_vs_historique: Number(history.average_amount) > 0
          ? demoOrders[1].amount / Number(history.average_amount)
          : 1,
      },
    };
    const { analyzeDossier } = require('../src/scores');
    const twoLotAnalysis = analyzeDossier(
      { amount: demoOrders[1].amount, financingCost: 225, sellerNetAmount: 1275 },
      buyerFeatures,
      deliveryFeatures,
    );
    if (twoLotAnalysis.delivery.score < 80 || Number(history.on_time_count) < 2) {
      throw new Error(`Le profil deux-lots doit dépasser le seuil de 80 ; score calculé : ${twoLotAnalysis.delivery.score}.`);
    }
    const bayaOffer = calculateOffer({
      orderAmount: '4500.000',
      materialsCost: '3000.000',
      orderQuantity: 100,
      buyerScore: 88,
      deliveryScore: 65,
      deliveriesOnTime: 0,
      artisanCompletedDeliveries: 0,
      artisanOnTimeDeliveries: 0,
      buyerKnown: true,
      documentValid: true,
    });
    const twoLotOffer = calculateOffer({
      orderAmount: '4500.000',
      materialsCost: '3000.000',
      orderQuantity: 100,
      buyerScore: twoLotAnalysis.buyer.score,
      deliveryScore: twoLotAnalysis.delivery.score,
      deliveriesOnTime: Number(history.on_time_count),
      artisanCompletedDeliveries: Number(history.completed_count),
      artisanOnTimeDeliveries: Number(history.on_time_count),
      buyerKnown: true,
      comparableAmountHonored: true,
      documentValid: true,
    });
    if (!bayaOffer.eligible || bayaOffer.nb_lots !== 4 || !twoLotOffer.eligible || twoLotOffer.nb_lots !== 2) {
      throw new Error('Les offres de démonstration ne respectent pas les profils Baya et deux-lots attendus.');
    }
    await connection.query(
      'DELETE FROM order_offers WHERE order_id IN (?, ?)',
      [bayaOrderRows[0].id, twoLotOrderRows[0].id],
    );
    await connection.query(
      `INSERT INTO order_offers (order_id, version, offer_json)
       VALUES (?, 1, ?), (?, 1, ?)`,
      [
        bayaOrderRows[0].id,
        JSON.stringify(bayaOffer),
        twoLotOrderRows[0].id,
        JSON.stringify(twoLotOffer),
      ],
    );
    for (const [orderId, offer] of [
      [bayaOrderRows[0].id, bayaOffer],
      [twoLotOrderRows[0].id, twoLotOffer],
    ]) {
      for (const lot of offer.montants_par_lot) {
        await connection.query(
          `INSERT INTO order_production_lots
            (order_id, lot_number, quantity, payout_amount, materials_amount, materials_at_approval,
             materials_at_mid_lot, materials_released_on_validation)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE quantity = VALUES(quantity), payout_amount = VALUES(payout_amount),
             materials_amount = VALUES(materials_amount), materials_at_approval = VALUES(materials_at_approval),
             materials_at_mid_lot = VALUES(materials_at_mid_lot),
             materials_released_on_validation = VALUES(materials_released_on_validation)`,
          [
            orderId,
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
    await connection.query(
      'UPDATE orders SET financing_cost = ?, seller_net_amount = ? WHERE id = ?',
      [bayaOffer.cout_financement, bayaOffer.net_artisane, bayaOrderRows[0].id],
    );
    await connection.query(
      'UPDATE orders SET financing_cost = ?, seller_net_amount = ? WHERE id = ?',
      [twoLotOffer.cout_financement, twoLotOffer.net_artisane, twoLotOrderRows[0].id],
    );
    proofFilenames.push(...await resetBayaDemoOrder(connection, bayaOrderRows[0].id));
    await connection.commit();
    committed = true;
    await removeProofFiles(proofFilenames);
    console.log('Profils Baya (4 lots) et deux-lots (3 livraisons à temps) prêts pour la démonstration.');
    console.log('Les paiements sont simulés ; aucun arboun ni décaissement réel n’est effectué.');
    console.log(`Comptes de démonstration traités : ${demoAccounts.map((account) => account.email).join(', ')}.`);
  } catch (error) {
    if (!committed) await connection.rollback();
    throw error;
  } finally {
    connection.release();
    await db.end();
  }
}

seedDemo().catch((error) => {
  console.error('Échec du seed de démonstration:', error.message);
  process.exitCode = 1;
});
