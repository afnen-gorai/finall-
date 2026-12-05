CREATE TABLE IF NOT EXISTS buyer_score_profiles (
  buyer_name VARCHAR(160) PRIMARY KEY,
  shop_age_years DECIMAL(8, 2) UNSIGNED NOT NULL,
  honored_orders INT UNSIGNED NOT NULL,
  average_payment_delay_days DECIMAL(8, 2) UNSIGNED NOT NULL,
  late_orders INT UNSIGNED NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

INSERT INTO buyer_score_profiles
  (buyer_name, shop_age_years, honored_orders, average_payment_delay_days, late_orders)
VALUES ('Boutique Dar El Medina, Tunis', 6, 14, 0, 0)
ON DUPLICATE KEY UPDATE shop_age_years = VALUES(shop_age_years),
  honored_orders = VALUES(honored_orders), average_payment_delay_days = VALUES(average_payment_delay_days),
  late_orders = VALUES(late_orders);
