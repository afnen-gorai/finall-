const fs = require('fs/promises');
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const demoOrderReference = 'ARB-BAYA-001';
const demoAccountEmail = 'baya.demo@arboun.test';

function assertDemoMode() {
  if (process.env.SEED_DEMO !== 'true') {
    throw new Error('Cette commande exige SEED_DEMO=true dans .env.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Les commandes de démonstration sont interdites en production.');
  }
}

function validateLots(lots) {
  if (
    lots.length !== 4
    || lots.some((lot, index) => (
      Number(lot.lot_number) !== index + 1
      || Number(lot.quantity) !== 25
      || Number(lot.payout_amount) !== 150
    ))
  ) {
    throw new Error('ARB-BAYA-001 doit contenir exactement quatre lots de 25 articles avec un versement de 150 DT.');
  }
}

function validateStoredFilename(filename) {
  if (
    typeof filename !== 'string'
    || filename.length === 0
    || path.basename(filename) !== filename
    || filename.includes('/')
    || filename.includes('\\')
  ) {
    throw new Error('Un nom de fichier de preuve est invalide ; aucune photo n’a été supprimée.');
  }
  return filename;
}

async function runBayaDemoTransaction(operation) {
  assertDemoMode();
  const db = require('../src/db');
  const connection = await db.getConnection();
  let transactionStarted = false;
  let committed = false;

  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [orders] = await connection.query(
      `SELECT o.id, o.stage, o.status, o.buyer_arboun_confirmed_at, o.materials_released_at,
        o.offer_accepted_at, o.finance_approved_at, o.receipt_confirmed_at, o.final_balance_paid_at
       FROM orders o
       JOIN users u ON u.id = o.user_id
       WHERE o.reference = ? AND o.funding_model = 'baya_demo' AND u.email = ?
       FOR UPDATE`,
      [demoOrderReference, demoAccountEmail],
    );
    if (!orders[0]) {
      throw new Error(`${demoOrderReference} est introuvable pour ${demoAccountEmail}.`);
    }

    const result = await operation(connection, orders[0]);
    await connection.commit();
    committed = true;
    return result;
  } catch (error) {
    if (transactionStarted && !committed) await connection.rollback();
    throw error;
  } finally {
    connection.release();
    await db.end();
  }
}

async function resetBayaDemoOrder(connection, orderId) {
  const [lots] = await connection.query(
    `SELECT id, lot_number, quantity, payout_amount
     FROM order_production_lots WHERE order_id = ? ORDER BY lot_number FOR UPDATE`,
    [orderId],
  );
  validateLots(lots);

  const [proofs] = await connection.query(
    'SELECT stored_filename FROM order_proofs WHERE order_id = ? FOR UPDATE',
    [orderId],
  );
  const filenames = proofs.map((proof) => validateStoredFilename(proof.stored_filename));
  await connection.query('DELETE FROM order_proofs WHERE order_id = ?', [orderId]);
  await connection.query('DELETE FROM simulated_payments WHERE order_id = ?', [orderId]);
  // Litiges de la démo (table absente avant la migration 015 : ignorée).
  try {
    await connection.query('DELETE FROM order_disputes WHERE order_id = ?', [orderId]);
  } catch (error) {
    if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
  }
  await connection.query(
    `UPDATE order_production_lots
     SET status = 'awaiting_proof', decision_type = NULL, approved_at = NULL, paid_at = NULL
     WHERE order_id = ?`,
    [orderId],
  );
  await connection.query(
    'UPDATE order_offers SET accepted_at = NULL WHERE order_id = ?',
    [orderId],
  );
  await connection.query(
    `UPDATE orders SET deposit = 0, stage = 0, status = 'review',
      buyer_arboun_confirmed_at = NULL, offer_accepted_at = NULL, finance_approved_at = NULL,
      materials_released_at = NULL, receipt_confirmed_at = NULL, final_balance_paid_at = NULL,
      delivered_at = NULL
     WHERE id = ?`,
    [orderId],
  );
  await connection.query(
    'UPDATE shop_confirmation_links SET revoked_at = UTC_TIMESTAMP() WHERE order_id = ? AND revoked_at IS NULL',
    [orderId],
  );
  return filenames;
}

async function removeIntegrationTestOrders(connection) {
  const [orders] = await connection.query(
    `SELECT o.id FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE u.email LIKE 'integration-%@arboun.test'
     FOR UPDATE`,
  );
  if (!orders.length) return [];

  const orderIds = orders.map((order) => order.id);
  const [proofs] = await connection.query(
    'SELECT stored_filename FROM order_proofs WHERE order_id IN (?) FOR UPDATE',
    [orderIds],
  );
  const filenames = proofs.map((proof) => validateStoredFilename(proof.stored_filename));
  await connection.query('DELETE FROM orders WHERE id IN (?)', [orderIds]);
  return filenames;
}

async function removeProofFiles(filenames) {
  const proofDirectory = path.resolve(__dirname, '../uploads/proofs');
  const failures = [];

  for (const filename of filenames) {
    const safeFilename = validateStoredFilename(filename);
    const filePath = path.resolve(proofDirectory, safeFilename);
    if (!filePath.startsWith(`${proofDirectory}${path.sep}`)) {
      throw new Error('Un chemin de fichier de preuve sort du répertoire autorisé.');
    }
    try {
      await fs.unlink(filePath);
    } catch (error) {
      if (error.code !== 'ENOENT') failures.push(safeFilename);
    }
  }

  if (failures.length) {
    throw new Error(`Base réinitialisée, mais suppression impossible pour : ${failures.join(', ')}.`);
  }
}

module.exports = {
  removeProofFiles,
  removeIntegrationTestOrders,
  resetBayaDemoOrder,
  runBayaDemoTransaction,
  validateLots,
  validateStoredFilename,
};
