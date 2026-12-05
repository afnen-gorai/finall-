CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('entrepreneur', 'finance', 'admin') NOT NULL DEFAULT 'entrepreneur',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  event_key VARCHAR(160) NOT NULL,
  title VARCHAR(120) NOT NULL,
  message VARCHAR(500) NOT NULL,
  destination ENUM('orders', 'review') NOT NULL,
  order_reference VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  read_at DATETIME(3) NULL,
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_notifications_user_event (user_id, event_key),
  INDEX idx_notifications_user_unread (user_id, read_at, created_at)
);

CREATE TABLE IF NOT EXISTS orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  reference VARCHAR(32) UNIQUE NOT NULL,
  user_id INT NOT NULL,
  title VARCHAR(160) NOT NULL,
  item_type VARCHAR(160) NOT NULL,
  expected_quantity INT UNSIGNED NOT NULL,
  supplier VARCHAR(160) NOT NULL,
  amount DECIMAL(15, 3) UNSIGNED NOT NULL,
  deposit DECIMAL(15, 3) UNSIGNED NOT NULL,
  delivery_date DATE NOT NULL,
  stage TINYINT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('review', 'in_progress', 'completed') NOT NULL DEFAULT 'review',
  funding_model ENUM('standard', 'baya_demo') NOT NULL DEFAULT 'standard',
  buyer_name VARCHAR(160) NULL,
  buyer_tax_id VARCHAR(64) NULL,
  unit_price DECIMAL(15, 3) NULL,
  materials_cost DECIMAL(15, 3) UNSIGNED NULL,
  order_date DATE NULL,
  order_document_sha256 CHAR(64) NULL,
  order_document_extracted JSON NULL,
  payment_term_days SMALLINT UNSIGNED NULL,
  delivered_at DATE NULL,
  buyer_arboun_confirmed_at TIMESTAMP NULL,
  offer_accepted_at TIMESTAMP NULL,
  finance_approved_at TIMESTAMP NULL,
  materials_released_at TIMESTAMP NULL,
  receipt_confirmed_at TIMESTAMP NULL,
  final_balance_paid_at TIMESTAMP NULL,
  financing_cost DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0,
  seller_net_amount DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_orders_deposit CHECK (deposit < amount),
  CONSTRAINT chk_orders_stage CHECK (stage <= 3),
  INDEX idx_orders_user_created (user_id, created_at),
  INDEX idx_orders_document_hash (order_document_sha256)
);

CREATE TABLE IF NOT EXISTS order_offers (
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

CREATE TABLE IF NOT EXISTS buyer_ai_reviews (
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

CREATE TABLE IF NOT EXISTS shop_confirmation_links (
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

CREATE TABLE IF NOT EXISTS buyer_score_profiles (
  buyer_name VARCHAR(160) PRIMARY KEY,
  shop_age_years DECIMAL(8, 2) UNSIGNED NOT NULL,
  honored_orders INT UNSIGNED NOT NULL,
  average_payment_delay_days DECIMAL(8, 2) UNSIGNED NOT NULL,
  late_orders INT UNSIGNED NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS order_production_lots (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  lot_number SMALLINT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  payout_amount DECIMAL(15, 3) UNSIGNED NOT NULL,
  materials_amount DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0,
  materials_at_approval DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0,
  materials_at_mid_lot DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0,
  materials_released_on_validation DECIMAL(15, 3) UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('awaiting_proof', 'pending_review', 'rejected', 'approved') NOT NULL DEFAULT 'awaiting_proof',
  decision_type ENUM('finance_review', 'demo_advance') NULL,
  approved_at TIMESTAMP NULL,
  paid_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_production_lots_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT chk_production_lots_number CHECK (lot_number > 0),
  CONSTRAINT chk_production_lots_quantity CHECK (quantity > 0),
  UNIQUE KEY uq_production_lots_order_number (order_id, lot_number)
);

CREATE TABLE IF NOT EXISTS simulated_payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  production_lot_id INT NULL,
  event_key VARCHAR(64) NOT NULL,
  event_type ENUM('arboun_locked', 'materials_supplier', 'production_lot', 'final_balance', 'financing_cost', 'arboun_released') NOT NULL,
  status ENUM('confirmed', 'held', 'released') NOT NULL DEFAULT 'confirmed',
  amount DECIMAL(15, 3) UNSIGNED NOT NULL,
  counterparty VARCHAR(160) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_simulated_payments_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_simulated_payments_lot FOREIGN KEY (production_lot_id) REFERENCES order_production_lots(id) ON DELETE SET NULL,
  CONSTRAINT chk_simulated_payments_amount CHECK (amount > 0),
  UNIQUE KEY uq_simulated_payments_order_event (order_id, event_key)
);

CREATE TABLE IF NOT EXISTS supplier_delivery_qrs (
  payment_id INT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME(3) NOT NULL,
  confirmed_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_supplier_delivery_qrs_payment FOREIGN KEY (payment_id) REFERENCES simulated_payments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS order_proofs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  production_lot_id INT NULL,
  stage TINYINT UNSIGNED NOT NULL,
  proof_type ENUM('end', 'mid_lot') NOT NULL DEFAULT 'end',
  original_filename VARCHAR(255) NOT NULL,
  stored_filename VARCHAR(48) NOT NULL UNIQUE,
  mime_type ENUM('image/jpeg', 'image/png', 'image/webp') NOT NULL,
  file_size INT UNSIGNED NOT NULL,
  file_sha256 CHAR(64) NULL,
  status ENUM('pending_review', 'approved', 'rejected') NOT NULL DEFAULT 'pending_review',
  reviewed_by INT NULL,
  review_note VARCHAR(500) NULL,
  reviewed_at TIMESTAMP NULL,
  vision_consent TINYINT(1) NOT NULL DEFAULT 0,
  vision_consent_at TIMESTAMP NULL,
  vision_status ENUM('not_requested', 'unavailable', 'completed') NOT NULL DEFAULT 'not_requested',
  vision_article_count INT UNSIGNED NULL,
  vision_article_type VARCHAR(160) NULL,
  vision_matches_order TINYINT(1) NULL,
  vision_confidence DECIMAL(4, 3) NULL,
  vision_notes VARCHAR(500) NULL,
  vision_suggestion ENUM('likely_consistent', 'manual_review') NULL,
  vision_analyzed_at TIMESTAMP NULL,
  vision_error_type VARCHAR(32) NULL,
  vision_cache_hit TINYINT(1) NOT NULL DEFAULT 0,
  uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_order_proofs_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_proofs_production_lot FOREIGN KEY (production_lot_id) REFERENCES order_production_lots(id) ON DELETE SET NULL,
  CONSTRAINT fk_order_proofs_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_order_proofs_stage CHECK (stage <= 2),
  INDEX idx_order_proofs_order_uploaded (order_id, uploaded_at),
  INDEX idx_order_proofs_production_lot (production_lot_id),
  INDEX idx_order_proofs_file_sha256 (file_sha256)
);

CREATE TABLE IF NOT EXISTS vision_analysis_cache (
  file_sha256 CHAR(64) PRIMARY KEY,
  vision_article_count INT UNSIGNED NOT NULL,
  vision_article_type VARCHAR(160) NOT NULL,
  vision_matches_order TINYINT(1) NOT NULL,
  vision_confidence DECIMAL(4, 3) NOT NULL,
  vision_notes VARCHAR(500) NOT NULL,
  analyzed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  actor_user_id INT NULL,
  actor_role VARCHAR(20) NOT NULL,
  action VARCHAR(64) NOT NULL,
  order_reference VARCHAR(32) NULL,
  target VARCHAR(160) NULL,
  details JSON NULL,
  ip_address VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_audit_logs_created (created_at),
  INDEX idx_audit_logs_action (action, created_at),
  INDEX idx_audit_logs_order (order_reference, created_at)
);

CREATE TABLE IF NOT EXISTS order_disputes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  opened_by_user_id INT NULL,
  opened_by_role VARCHAR(20) NOT NULL,
  reason ENUM('qualite', 'quantite', 'retard', 'paiement', 'autre') NOT NULL,
  description VARCHAR(1000) NOT NULL,
  status ENUM('ouvert', 'resolu', 'rejete') NOT NULL DEFAULT 'ouvert',
  resolution VARCHAR(1000) NULL,
  resolved_by_user_id INT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  resolved_at DATETIME(3) NULL,
  CONSTRAINT fk_order_disputes_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_disputes_opened_by FOREIGN KEY (opened_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_order_disputes_resolved_by FOREIGN KEY (resolved_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_order_disputes_order (order_id, status),
  INDEX idx_order_disputes_status (status, created_at)
);

CREATE TABLE IF NOT EXISTS agri_simulations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  gouvernorat VARCHAR(40) NOT NULL,
  culture VARCHAR(60) NOT NULL,
  montant_contrat DECIMAL(12, 3) NOT NULL,
  montant_intrants DECIMAL(12, 3) NOT NULL,
  irrigation BOOLEAN NOT NULL,
  weather_status ENUM('live', 'cache', 'indisponible') NOT NULL,
  risk_level ENUM('normal', 'modéré', 'élevé') NULL,
  cause VARCHAR(400) NOT NULL,
  result JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_agri_simulations_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_agri_simulations_user (user_id, created_at)
);
