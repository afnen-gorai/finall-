require('dotenv').config({ path: '../.env' });
const bcrypt = require('bcryptjs');
const db = require('../src/db');
const {
  removeIntegrationTestOrders,
  removeProofFiles,
  resetBayaDemoOrder,
  validateStoredFilename,
} = require('./demo-state');

const demoAccounts = [
  {
    email: 'baya.demo@arboun.test',
    role: 'entrepreneur',
    password: process.env.DEMO_ENTREPRENEUR_PASSWORD,
  },
  {
    email: 'finance.demo@arboun.test',
    role: 'finance',
    password: process.env.DEMO_FINANCE_PASSWORD,
  },
];

const demoOrders = [
  {
    reference: 'ARB-BAYA-001',
    title: '100 sacs brodés',
    itemType: 'Sacs brodés',
    expectedQuantity: 100,
    supplier: 'Fournisseur d’alfa',
    buyerName: 'Maison Yasmine Déco, Tunis',
    amount: 4500,
    deposit: 0,
    deliveryDate: '2027-01-20',
    orderDate: '2026-12-01',
    unitPrice: 45,
    paymentTermDays: 45,
    fundingModel: 'baya_demo',
    financingCost: 225,
    sellerNetAmount: 1275,
  },
];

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
      userIds[account.role] = await ensureAccount(connection, account);
    }
    proofFilenames.push(...await removeIntegrationTestOrders(connection));

    for (const order of demoOrders) {
      const [existingOrders] = await connection.query(
        'SELECT id, user_id, funding_model, title, amount, supplier, item_type, expected_quantity, buyer_name, financing_cost, seller_net_amount FROM orders WHERE reference = ? FOR UPDATE',
        [order.reference],
      );
      if (existingOrders[0] && Number(existingOrders[0].user_id) !== Number(userIds.entrepreneur)) {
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
          `UPDATE orders SET buyer_name = ?, unit_price = ?, order_date = ?, payment_term_days = ?
           WHERE id = ?`,
          [order.buyerName, order.unitPrice, order.orderDate, order.paymentTermDays, existing.id],
        );
        continue;
      }
      await connection.query(
        `INSERT INTO orders
          (reference, user_id, title, item_type, expected_quantity, supplier, amount, deposit, delivery_date, stage, status,
           funding_model, buyer_name, buyer_tax_id, unit_price, order_date, payment_term_days, delivered_at,
           financing_cost, seller_net_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        [
          order.reference,
          userIds.entrepreneur,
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
          order.unitPrice,
          order.orderDate,
          order.paymentTermDays,
          null,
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
    if (!bayaOrderRows[0]) throw new Error('La commande ARB-BAYA-001 est introuvable pour le compte de démonstration.');
    await connection.query(
      `INSERT INTO buyer_score_profiles
        (buyer_name, shop_age_years, honored_orders, average_payment_delay_days, late_orders)
       VALUES (?, 6, 14, 0, 0)
       ON DUPLICATE KEY UPDATE shop_age_years = VALUES(shop_age_years),
         honored_orders = VALUES(honored_orders), average_payment_delay_days = VALUES(average_payment_delay_days),
         late_orders = VALUES(late_orders)`,
      [demoOrders[0].buyerName],
    );
    await connection.query(
      'DELETE FROM buyer_score_profiles WHERE buyer_name = ?',
      ['Boutique Dar El Medina, Tunis'],
    );
    for (let lotNumber = 1; lotNumber <= 4; lotNumber += 1) {
      await connection.query(
        `INSERT INTO order_production_lots (order_id, lot_number, quantity, payout_amount)
         VALUES (?, ?, 25, 150) ON DUPLICATE KEY UPDATE lot_number = VALUES(lot_number)`,
        [bayaOrderRows[0].id, lotNumber],
      );
    }

    proofFilenames.push(...await resetBayaDemoOrder(connection, bayaOrderRows[0].id));
    await connection.commit();
    committed = true;
    await removeProofFiles(proofFilenames);
    console.log('Compte Baya sans historique antérieur et commande ARB-BAYA-001 prêtes pour la démonstration.');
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
