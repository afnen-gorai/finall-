ALTER TABLE order_production_lots
  ADD COLUMN decision_type ENUM('finance_review', 'demo_advance') NULL;

UPDATE order_production_lots
SET decision_type = 'finance_review'
WHERE status = 'approved';
