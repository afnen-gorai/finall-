ALTER TABLE simulated_payments
  MODIFY event_type ENUM(
    'arboun_locked',
    'materials_supplier',
    'production_lot',
    'final_balance',
    'financing_cost',
    'arboun_released'
  ) NOT NULL;

INSERT INTO simulated_payments (order_id, event_key, event_type, amount, counterparty)
SELECT order_id, 'arboun-release', 'arboun_released', SUM(amount), 'Institution agréée'
FROM simulated_payments
WHERE event_type = 'arboun_locked'
  AND order_id IN (SELECT id FROM orders WHERE receipt_confirmed_at IS NOT NULL)
GROUP BY order_id
HAVING SUM(amount) > 0
ON DUPLICATE KEY UPDATE event_key = VALUES(event_key);
