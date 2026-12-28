CREATE TABLE IF NOT EXISTS clients (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  delivery_rules TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS checks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id INT UNSIGNED NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  status VARCHAR(32) NOT NULL,
  summary TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_checks_client_created (client_id, created_at),
  CONSTRAINT fk_checks_client
    FOREIGN KEY (client_id) REFERENCES clients(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS check_issues (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  check_id INT UNSIGNED NOT NULL,
  source VARCHAR(32) NOT NULL,
  timestamp_sec DECIMAL(10, 2) NULL,
  rule_text TEXT NOT NULL,
  detail TEXT NOT NULL,
  severity VARCHAR(16) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_check_issues_check_id (check_id),
  CONSTRAINT fk_check_issues_check
    FOREIGN KEY (check_id) REFERENCES checks(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
