CREATE TABLE shop_confirmation_links (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  purpose ENUM('arboun', 'receipt') NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME(3) NOT NULL,
  used_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_shop_confirmation_links_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  INDEX idx_shop_confirmation_links_order (order_id, purpose, revoked_at, used_at, expires_at)
);

ALTER TABLE orders
  DROP INDEX uq_orders_shop_link_token_hash,
  DROP COLUMN shop_link_token_hash;
