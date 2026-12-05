ALTER TABLE order_proofs
  ADD COLUMN vision_error_type VARCHAR(32) NULL,
  ADD COLUMN vision_cache_hit TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS vision_analysis_cache (
  file_sha256 CHAR(64) PRIMARY KEY,
  vision_article_count INT UNSIGNED NOT NULL,
  vision_article_type VARCHAR(160) NOT NULL,
  vision_matches_order TINYINT(1) NOT NULL,
  vision_confidence DECIMAL(4, 3) NOT NULL,
  vision_notes VARCHAR(500) NOT NULL,
  analyzed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
