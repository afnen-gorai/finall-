ALTER TABLE users
  MODIFY role ENUM('entrepreneur', 'finance', 'admin') NOT NULL DEFAULT 'entrepreneur';

CREATE TABLE audit_logs (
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

CREATE TABLE order_disputes (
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
