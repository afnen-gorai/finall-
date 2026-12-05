ALTER TABLE users
  ADD COLUMN role ENUM('entrepreneur', 'finance') NOT NULL DEFAULT 'entrepreneur';

ALTER TABLE order_proofs
  MODIFY COLUMN stored_filename VARCHAR(48) NOT NULL,
  ADD COLUMN reviewed_by INT NULL,
  ADD COLUMN review_note VARCHAR(500) NULL,
  ADD COLUMN reviewed_at TIMESTAMP NULL,
  ADD CONSTRAINT fk_order_proofs_reviewer
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL;
