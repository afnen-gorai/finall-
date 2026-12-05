const { runBayaDemoTransaction, validateLots } = require('./demo-state');

async function advanceDemo() {
  await runBayaDemoTransaction(async (connection, order) => {
    if (
      !order.buyer_arboun_confirmed_at
      || !order.offer_accepted_at
      || !order.finance_approved_at
      || !order.materials_released_at
      || order.receipt_confirmed_at
      || order.final_balance_paid_at
      || !['in_progress'].includes(order.status)
      || ![1, 2].includes(Number(order.stage))
    ) {
      throw new Error('Confirmez l’arboun et les matières avant de faire avancer les lots.');
    }

    const [lots] = await connection.query(
      `SELECT id, lot_number, quantity, payout_amount, materials_released_on_validation, status
       FROM order_production_lots WHERE order_id = ? ORDER BY lot_number FOR UPDATE`,
      [order.id],
    );
    validateLots(lots);
    if (lots[0].status !== 'approved') {
      throw new Error('Le lot 1 doit déjà être approuvé avant cette commande.');
    }

    for (const lot of lots.slice(1)) {
      await connection.query(
        `UPDATE order_production_lots
         SET status = 'approved', approved_at = COALESCE(approved_at, CURRENT_TIMESTAMP),
           paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP),
           decision_type = COALESCE(decision_type, 'demo_advance')
         WHERE id = ?`,
        [lot.id],
      );
      await connection.query(
        `UPDATE order_proofs
         SET status = 'approved', reviewed_by = NULL,
           review_note = 'Approbation simulée via npm run demo:avance.',
           reviewed_at = CURRENT_TIMESTAMP
         WHERE production_lot_id = ? AND status = 'pending_review'`,
        [lot.id],
      );
      await connection.query(
        `INSERT INTO simulated_payments
          (order_id, production_lot_id, event_key, event_type, amount, counterparty)
         VALUES (?, ?, ?, 'production_lot', ?, 'Baya')
         ON DUPLICATE KEY UPDATE production_lot_id = VALUES(production_lot_id),
           event_type = VALUES(event_type), amount = VALUES(amount), counterparty = VALUES(counterparty)`,
        [order.id, lot.id, `production-lot-${lot.lot_number}`, Number(lot.payout_amount)],
      );
      if (Number(lot.materials_released_on_validation) > 0) {
        const [nextLots] = await connection.query(
          `SELECT id, lot_number FROM order_production_lots
           WHERE order_id = ? AND lot_number = ? FOR UPDATE`,
          [order.id, Number(lot.lot_number) + 1],
        );
        if (!nextLots[0]) throw new Error(`Le lot ${Number(lot.lot_number) + 1} est absent de la commande Baya.`);
        await connection.query(
          `INSERT INTO simulated_payments
            (order_id, production_lot_id, event_key, event_type, amount, counterparty)
           VALUES (?, ?, ?, 'materials_supplier', ?, 'Fournisseur d’alfa')
           ON DUPLICATE KEY UPDATE production_lot_id = VALUES(production_lot_id),
             event_type = VALUES(event_type), amount = VALUES(amount), counterparty = VALUES(counterparty)`,
          [
            order.id,
            nextLots[0].id,
            `materials-lot-${nextLots[0].lot_number}`,
            lot.materials_released_on_validation,
          ],
        );
      }
    }

    await connection.query(
      "UPDATE orders SET stage = 2, status = 'in_progress' WHERE id = ?",
      [order.id],
    );
  });

  console.log('Lots suivants approuvés ; versements simulés enregistrés.');
  console.log('La commande attend maintenant la confirmation de réception par la boutique.');
}

advanceDemo().catch((error) => {
  console.error('Échec de demo:avance:', error.message);
  process.exitCode = 1;
});
