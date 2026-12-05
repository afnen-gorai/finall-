ALTER TABLE simulated_payments
  ADD COLUMN status ENUM('confirmed', 'held', 'released') NOT NULL DEFAULT 'confirmed' AFTER event_type;

UPDATE simulated_payments
SET status = CASE event_type
  WHEN 'arboun_locked' THEN 'held'
  WHEN 'arboun_released' THEN 'released'
  ELSE 'confirmed'
END;
