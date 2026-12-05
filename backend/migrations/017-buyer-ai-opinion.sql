ALTER TABLE orders
  ADD COLUMN order_document_sha256 CHAR(64) NULL,
  ADD COLUMN order_document_extracted JSON NULL,
  ADD INDEX idx_orders_document_hash (order_document_sha256);

CREATE TABLE buyer_ai_reviews (
  order_id INT PRIMARY KEY,
  input_sha256 CHAR(64) NOT NULL,
  level VARCHAR(20) NOT NULL,
  advice VARCHAR(700) NOT NULL,
  points_to_verify JSON NOT NULL,
  controls JSON NOT NULL,
  advice_source ENUM('gemini', 'fallback') NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_buyer_ai_reviews_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);
