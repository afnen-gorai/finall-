ALTER TABLE orders
  ADD COLUMN funding_model ENUM('standard', 'baya_demo') NOT NULL DEFAULT 'standard',
  ADD COLUMN buyer_name VARCHAR(160) NULL,
  ADD COLUMN shop_link_token_hash CHAR(64) NULL,
  ADD COLUMN buyer_arboun_confirmed_at TIMESTAMP NULL,
  ADD COLUMN materials_released_at TIMESTAMP NULL,
  ADD COLUMN receipt_confirmed_at TIMESTAMP NULL,
  ADD COLUMN final_balance_paid_at TIMESTAMP NULL,
  ADD COLUMN financing_cost BIGINT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN seller_net_amount BIGINT UNSIGNED NOT NULL DEFAULT 0,
  ADD UNIQUE KEY uq_orders_shop_link_token_hash (shop_link_token_hash);

CREATE TABLE IF NOT EXISTS order_production_lots (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  lot_number TINYINT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  payout_amount BIGINT UNSIGNED NOT NULL,
  status ENUM('awaiting_proof', 'pending_review', 'rejected', 'approved') NOT NULL DEFAULT 'awaiting_proof',
  approved_at TIMESTAMP NULL,
  paid_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_production_lots_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT chk_production_lots_number CHECK (lot_number BETWEEN 1 AND 4),
  CONSTRAINT chk_production_lots_quantity CHECK (quantity = 25),
  CONSTRAINT chk_production_lots_payout CHECK (payout_amount = 150),
  UNIQUE KEY uq_production_lots_order_number (order_id, lot_number)
);

CREATE TABLE IF NOT EXISTS simulated_payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  production_lot_id INT NULL,
  event_key VARCHAR(64) NOT NULL,
  event_type ENUM('arboun_locked', 'materials_supplier', 'production_lot', 'final_balance', 'financing_cost') NOT NULL,
  amount BIGINT UNSIGNED NOT NULL,
  counterparty VARCHAR(160) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_simulated_payments_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_simulated_payments_lot FOREIGN KEY (production_lot_id) REFERENCES order_production_lots(id) ON DELETE SET NULL,
  CONSTRAINT chk_simulated_payments_amount CHECK (amount > 0),
  UNIQUE KEY uq_simulated_payments_order_event (order_id, event_key)
);

ALTER TABLE order_proofs
  ADD COLUMN production_lot_id INT NULL,
  ADD CONSTRAINT fk_order_proofs_production_lot
    FOREIGN KEY (production_lot_id) REFERENCES order_production_lots(id) ON DELETE SET NULL,
  ADD INDEX idx_order_proofs_production_lot (production_lot_id);
