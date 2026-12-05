CREATE TABLE IF NOT EXISTS orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  reference VARCHAR(32) UNIQUE NOT NULL,
  user_id INT NOT NULL,
  title VARCHAR(160) NOT NULL,
  supplier VARCHAR(160) NOT NULL,
  amount BIGINT UNSIGNED NOT NULL,
  deposit BIGINT UNSIGNED NOT NULL,
  delivery_date DATE NOT NULL,
  stage TINYINT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('review', 'in_progress', 'completed') NOT NULL DEFAULT 'review',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_orders_deposit CHECK (deposit < amount),
  CONSTRAINT chk_orders_stage CHECK (stage <= 3),
  INDEX idx_orders_user_created (user_id, created_at)
);

CREATE TABLE IF NOT EXISTS order_proofs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  stage TINYINT UNSIGNED NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  stored_filename VARCHAR(48) NOT NULL UNIQUE,
  mime_type ENUM('image/jpeg', 'image/png', 'image/webp') NOT NULL,
  file_size INT UNSIGNED NOT NULL,
  status ENUM('pending_review', 'approved', 'rejected') NOT NULL DEFAULT 'pending_review',
  uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_order_proofs_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT chk_order_proofs_stage CHECK (stage <= 2),
  INDEX idx_order_proofs_order_uploaded (order_id, uploaded_at)
);
