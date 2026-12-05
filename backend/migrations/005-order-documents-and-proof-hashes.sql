ALTER TABLE orders
  ADD COLUMN buyer_tax_id VARCHAR(64) NULL,
  ADD COLUMN unit_price DECIMAL(15, 3) NULL,
  ADD COLUMN order_date DATE NULL,
  ADD COLUMN payment_term_days SMALLINT UNSIGNED NULL,
  ADD COLUMN delivered_at DATE NULL;

ALTER TABLE order_proofs
  ADD COLUMN file_sha256 CHAR(64) NULL,
  ADD INDEX idx_order_proofs_file_sha256 (file_sha256);
