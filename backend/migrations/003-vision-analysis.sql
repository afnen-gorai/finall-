ALTER TABLE orders
  ADD COLUMN item_type VARCHAR(160) NULL,
  ADD COLUMN expected_quantity INT UNSIGNED NULL;

ALTER TABLE order_proofs
  ADD COLUMN vision_consent TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN vision_consent_at TIMESTAMP NULL,
  ADD COLUMN vision_status ENUM('not_requested', 'unavailable', 'completed') NOT NULL DEFAULT 'not_requested',
  ADD COLUMN vision_article_count INT UNSIGNED NULL,
  ADD COLUMN vision_article_type VARCHAR(160) NULL,
  ADD COLUMN vision_matches_order TINYINT(1) NULL,
  ADD COLUMN vision_confidence DECIMAL(4, 3) NULL,
  ADD COLUMN vision_notes VARCHAR(500) NULL,
  ADD COLUMN vision_suggestion ENUM('likely_consistent', 'manual_review') NULL,
  ADD COLUMN vision_analyzed_at TIMESTAMP NULL;
