CREATE TABLE supplier_delivery_qrs (
  payment_id INT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME(3) NOT NULL,
  confirmed_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_supplier_delivery_qrs_payment FOREIGN KEY (payment_id) REFERENCES simulated_payments(id) ON DELETE CASCADE
);
