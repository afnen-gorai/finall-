ALTER TABLE orders
  ADD COLUMN materials_cost DECIMAL(15, 3) UNSIGNED NULL AFTER unit_price,
  MODIFY COLUMN amount DECIMAL(15, 3) UNSIGNED NOT NULL,
  MODIFY COLUMN deposit DECIMAL(15, 3) UNSIGNED NOT NULL,
  MODIFY COLUMN financing_cost DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0,
  MODIFY COLUMN seller_net_amount DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0;

CREATE TABLE order_offers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  version SMALLINT UNSIGNED NOT NULL,
  offer_json JSON NOT NULL,
  accepted_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_order_offers_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  UNIQUE KEY uq_order_offers_order_version (order_id, version),
  INDEX idx_order_offers_accepted (order_id, accepted_at)
);

ALTER TABLE order_production_lots
  DROP CHECK chk_production_lots_number,
  DROP CHECK chk_production_lots_quantity,
  DROP CHECK chk_production_lots_payout,
  MODIFY COLUMN lot_number SMALLINT UNSIGNED NOT NULL,
  MODIFY COLUMN payout_amount DECIMAL(15, 3) UNSIGNED NOT NULL,
  ADD COLUMN materials_amount DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0 AFTER payout_amount,
  ADD COLUMN materials_at_approval DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0 AFTER materials_amount,
  ADD COLUMN materials_at_mid_lot DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0 AFTER materials_at_approval,
  ADD COLUMN materials_released_on_validation DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0 AFTER materials_at_mid_lot,
  ADD CONSTRAINT chk_production_lots_number CHECK (lot_number > 0),
  ADD CONSTRAINT chk_production_lots_quantity CHECK (quantity > 0);

ALTER TABLE simulated_payments
  MODIFY COLUMN amount DECIMAL(15, 3) UNSIGNED NOT NULL;

ALTER TABLE order_proofs
  ADD COLUMN proof_type ENUM('end', 'mid_lot') NOT NULL DEFAULT 'end' AFTER stage;
