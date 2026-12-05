CREATE TABLE agri_simulations (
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
)
