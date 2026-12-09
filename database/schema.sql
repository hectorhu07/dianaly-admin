-- DianaLy Admin. MySQL 8.0+, utf8mb4. Generated from the audited POS schema.

CREATE TABLE IF NOT EXISTS `products` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `category` VARCHAR(255) NOT NULL DEFAULT 'Maquillaje',
  `sku` VARCHAR(255),
  `price` DECIMAL(14,2) NOT NULL,
  `stock` INT NOT NULL DEFAULT 0,
  `low_stock` INT NOT NULL DEFAULT 5,
  `color` VARCHAR(255) DEFAULT '#e8b7ad',
  `brand` VARCHAR(255),
  `tone` VARCHAR(255),
  `tone_code` VARCHAR(255),
  `barcode` VARCHAR(255),
  `source_code` VARCHAR(255),
  `content` VARCHAR(255),
  `unit_measure` VARCHAR(255) NOT NULL DEFAULT 'pzas.',
  `discount_percent` DECIMAL(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `products_sku` (`sku`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sales` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `total` DECIMAL(14,2) NOT NULL,
  `payment` VARCHAR(255) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `credit_account_id` INT,
  `layaway_id` INT,
  `status` VARCHAR(255) NOT NULL DEFAULT 'completed',
  `cancel_reason` TEXT,
  `cancelled_at` DATETIME,
  `cancelled_by` INT,
  `cash_received` DECIMAL(14,2),
  `change_amount` DECIMAL(14,2),
  `sold_by` INT,
  `discount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `comment` TEXT,
  `credit_concept` VARCHAR(255),
  `branch_id` INT,
  `customer_id` INT,
  `customer_name` VARCHAR(255),
  `balance_after` DECIMAL(14,2),
  `folio` VARCHAR(255),
  PRIMARY KEY (`id`),
  UNIQUE KEY `sales_folio` (`folio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `folio_sequence` (
  `id` INT NOT NULL,
  `next_value` INT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sale_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `sale_id` INT NOT NULL,
  `product_id` INT,
  `quantity` INT NOT NULL,
  `price` DECIMAL(14,2) NOT NULL,
  `product_name` VARCHAR(255),
  `product_sku` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(255) NOT NULL,
  `display_name` VARCHAR(255) NOT NULL,
  `password_salt` VARCHAR(255) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` VARCHAR(255) NOT NULL,
  `active` INT NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `branch_id` INT,
  PRIMARY KEY (`id`),
  UNIQUE KEY `users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `branches` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `address` VARCHAR(255),
  `phone` VARCHAR(255),
  `active` INT NOT NULL DEFAULT 1,
  `is_default` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `branches_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `customers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(255),
  `email` VARCHAR(255),
  `notes` TEXT,
  `active` INT NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `is_student` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sale_payments` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `sale_id` INT NOT NULL,
  `method` VARCHAR(255) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `folio` VARCHAR(255),
  PRIMARY KEY (`id`),
  KEY `sale_payments_folio` (`folio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `credit_accounts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `sale_id` INT NOT NULL,
  `customer_id` INT NOT NULL,
  `branch_id` INT NOT NULL,
  `original_amount` DECIMAL(14,2) NOT NULL,
  `balance` DECIMAL(14,2) NOT NULL,
  `status` VARCHAR(255) NOT NULL DEFAULT 'open',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `closed_at` DATETIME,
  `status_manual` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `credit_accounts_sale_id` (`sale_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `credit_payments` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `account_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `method` VARCHAR(255) NOT NULL,
  `user_id` INT,
  `note` TEXT,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `user_name` VARCHAR(255),
  `folio` VARCHAR(255),
  `sale_id` INT,
  `cancelled_at` DATETIME,
  `cancel_reason` TEXT,
  `cancelled_by` INT,
  PRIMARY KEY (`id`),
  KEY `credit_payments_folio` (`folio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `layaways` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `customer_id` INT NOT NULL,
  `branch_id` INT NOT NULL,
  `total` DECIMAL(14,2) NOT NULL,
  `balance` DECIMAL(14,2) NOT NULL,
  `status` VARCHAR(255) NOT NULL DEFAULT 'open',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `due_date` DATE,
  `cancelled_at` DATETIME,
  `cancel_reason` TEXT,
  `cancelled_by` INT,
  `folio` VARCHAR(255),
  PRIMARY KEY (`id`),
  UNIQUE KEY `layaways_folio` (`folio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `layaway_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `layaway_id` INT NOT NULL,
  `product_id` INT,
  `name` VARCHAR(255) NOT NULL,
  `quantity` INT NOT NULL,
  `price` DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `layaway_payments` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `layaway_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `method` VARCHAR(255) NOT NULL,
  `user_id` INT,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `folio` VARCHAR(255),
  `sale_id` INT,
  `note` TEXT,
  `initial_payment` INT NOT NULL DEFAULT 0,
  `cancelled_at` DATETIME,
  `cancel_reason` TEXT,
  `cancelled_by` INT,
  PRIMARY KEY (`id`),
  KEY `layaway_payments_folio` (`folio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `layaway_refunds` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `layaway_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `method` VARCHAR(255) NOT NULL,
  `reason` TEXT NOT NULL,
  `user_id` INT,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sales_returns` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `sale_id` INT NOT NULL,
  `branch_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `method` VARCHAR(255) NOT NULL,
  `reason` TEXT NOT NULL,
  `user_id` INT,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sales_return_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `return_id` INT NOT NULL,
  `sale_item_id` INT NOT NULL,
  `product_id` INT,
  `product_name` VARCHAR(255) NOT NULL,
  `quantity` INT NOT NULL,
  `unit_amount` DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `branch_stock` (
  `branch_id` INT NOT NULL,
  `product_id` INT NOT NULL,
  `stock` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`branch_id`,`product_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_movements` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `branch_id` INT NOT NULL,
  `product_id` INT,
  `product_name` VARCHAR(255) NOT NULL,
  `movement_type` VARCHAR(255) NOT NULL,
  `quantity` INT NOT NULL,
  `stock_before` INT NOT NULL,
  `stock_after` INT NOT NULL,
  `note` TEXT,
  `sale_id` INT,
  `user_id` INT,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payment_refunds` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `credit_payment_id` INT,
  `layaway_payment_id` INT,
  `branch_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `method` VARCHAR(255) NOT NULL,
  `reason` TEXT NOT NULL,
  `user_id` INT,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `payment_refunds_layaway_payment_id` (`layaway_payment_id`),
  UNIQUE KEY `payment_refunds_credit_payment_id` (`credit_payment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `folio_aliases` (
  `operation_kind` VARCHAR(32) NOT NULL,
  `operation_id` INT NOT NULL,
  `old_folio` VARCHAR(255) NOT NULL,
  `new_folio` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`operation_kind`,`operation_id`,`old_folio`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `app_migrations` (
  `name` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `sales` ADD CONSTRAINT `fk_sales_0` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales` ADD CONSTRAINT `fk_sales_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales` ADD CONSTRAINT `fk_sales_2` FOREIGN KEY (`layaway_id`) REFERENCES `layaways` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales` ADD CONSTRAINT `fk_sales_3` FOREIGN KEY (`credit_account_id`) REFERENCES `credit_accounts` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sale_items` ADD CONSTRAINT `fk_sale_items_0` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sale_items` ADD CONSTRAINT `fk_sale_items_1` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `users` ADD CONSTRAINT `fk_users_0` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sale_payments` ADD CONSTRAINT `fk_sale_payments_0` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE `credit_accounts` ADD CONSTRAINT `fk_credit_accounts_0` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `credit_accounts` ADD CONSTRAINT `fk_credit_accounts_1` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `credit_accounts` ADD CONSTRAINT `fk_credit_accounts_2` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `credit_payments` ADD CONSTRAINT `fk_credit_payments_0` FOREIGN KEY (`cancelled_by`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `credit_payments` ADD CONSTRAINT `fk_credit_payments_1` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `credit_payments` ADD CONSTRAINT `fk_credit_payments_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `credit_payments` ADD CONSTRAINT `fk_credit_payments_3` FOREIGN KEY (`account_id`) REFERENCES `credit_accounts` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaways` ADD CONSTRAINT `fk_layaways_0` FOREIGN KEY (`cancelled_by`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaways` ADD CONSTRAINT `fk_layaways_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaways` ADD CONSTRAINT `fk_layaways_2` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_items` ADD CONSTRAINT `fk_layaway_items_0` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_items` ADD CONSTRAINT `fk_layaway_items_1` FOREIGN KEY (`layaway_id`) REFERENCES `layaways` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_payments` ADD CONSTRAINT `fk_layaway_payments_0` FOREIGN KEY (`cancelled_by`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_payments` ADD CONSTRAINT `fk_layaway_payments_1` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_payments` ADD CONSTRAINT `fk_layaway_payments_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_payments` ADD CONSTRAINT `fk_layaway_payments_3` FOREIGN KEY (`layaway_id`) REFERENCES `layaways` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_refunds` ADD CONSTRAINT `fk_layaway_refunds_0` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `layaway_refunds` ADD CONSTRAINT `fk_layaway_refunds_1` FOREIGN KEY (`layaway_id`) REFERENCES `layaways` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales_returns` ADD CONSTRAINT `fk_sales_returns_0` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales_returns` ADD CONSTRAINT `fk_sales_returns_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales_returns` ADD CONSTRAINT `fk_sales_returns_2` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales_return_items` ADD CONSTRAINT `fk_sales_return_items_0` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales_return_items` ADD CONSTRAINT `fk_sales_return_items_1` FOREIGN KEY (`sale_item_id`) REFERENCES `sale_items` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `sales_return_items` ADD CONSTRAINT `fk_sales_return_items_2` FOREIGN KEY (`return_id`) REFERENCES `sales_returns` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `branch_stock` ADD CONSTRAINT `fk_branch_stock_0` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `branch_stock` ADD CONSTRAINT `fk_branch_stock_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `stock_movements` ADD CONSTRAINT `fk_stock_movements_0` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `stock_movements` ADD CONSTRAINT `fk_stock_movements_1` FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `stock_movements` ADD CONSTRAINT `fk_stock_movements_2` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `stock_movements` ADD CONSTRAINT `fk_stock_movements_3` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `payment_refunds` ADD CONSTRAINT `fk_payment_refunds_0` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `payment_refunds` ADD CONSTRAINT `fk_payment_refunds_1` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE `payment_refunds` ADD CONSTRAINT `fk_payment_refunds_2` FOREIGN KEY (`layaway_payment_id`) REFERENCES `layaway_payments` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE `payment_refunds` ADD CONSTRAINT `fk_payment_refunds_3` FOREIGN KEY (`credit_payment_id`) REFERENCES `credit_payments` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION;

CREATE OR REPLACE VIEW credit_payment_entries AS
    SELECT p.id,p.account_id,
      CASE WHEN p.cancelled_at IS NOT NULL OR s.status='cancelled' OR ca.status='cancelled' THEN 0 ELSE p.amount END amount,
      p.amount original_amount,p.method,p.user_id,p.note,p.created_at,p.user_name,p.folio,p.sale_id,
      COALESCE(p.cancelled_at,s.cancelled_at,CASE WHEN ca.status='cancelled' THEN COALESCE(ca.closed_at,ca.created_at) END) cancelled_at,
      COALESCE(p.cancel_reason,s.cancel_reason) cancel_reason
    FROM credit_payments p JOIN credit_accounts ca ON ca.id=p.account_id LEFT JOIN sales s ON s.id=p.sale_id;

CREATE OR REPLACE VIEW layaway_payment_entries AS
    SELECT p.id,p.layaway_id,
      CASE WHEN p.cancelled_at IS NOT NULL OR s.status='cancelled' OR l.status='cancelled' THEN 0 ELSE p.amount END amount,
      p.amount original_amount,p.method,p.user_id,p.note,p.created_at,p.folio,p.sale_id,
      COALESCE(p.cancelled_at,s.cancelled_at,CASE WHEN l.status='cancelled' THEN COALESCE(l.cancelled_at,l.created_at) END) cancelled_at,
      COALESCE(p.cancel_reason,s.cancel_reason,l.cancel_reason) cancel_reason
    FROM layaway_payments p JOIN layaways l ON l.id=p.layaway_id LEFT JOIN sales s ON s.id=p.sale_id;

CREATE OR REPLACE VIEW cash_ledger AS
      SELECT s.branch_id,s.customer_id,s.created_at,sp.method,sp.amount,'sale' kind,
        'sale-payment-'||sp.id entry_id,COALESCE(sp.folio,COALESCE(s.folio,CONCAT('BR-',LPAD(s.id,GREATEST(4,CHAR_LENGTH(CAST(s.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci)) folio,
        COALESCE(s.folio,CONCAT('BR-',LPAD(s.id,GREATEST(4,CHAR_LENGTH(CAST(s.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci) reference_folio,
        COALESCE((SELECT GROUP_CONCAT(COALESCE(si.product_name,'Producto')||' x'||si.quantity SEPARATOR '; ') FROM sale_items si WHERE si.sale_id=s.id),'Venta') description,
        CASE WHEN s.status='cancelled' THEN 'cancelled'
          WHEN EXISTS(SELECT 1 FROM sales_returns r WHERE r.sale_id=s.id) THEN
            CASE WHEN EXISTS(SELECT 1 FROM sale_items si WHERE si.sale_id=s.id AND si.quantity>COALESCE((SELECT SUM(ri.quantity) FROM sales_return_items ri WHERE ri.sale_item_id=si.id),0)) THEN 'partial_return' ELSE 'returned' END
          ELSE 'completed' END status
      FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id
      WHERE s.credit_account_id IS NULL AND s.layaway_id IS NULL AND NOT EXISTS(SELECT 1 FROM credit_accounts ca WHERE ca.sale_id=s.id) AND sp.amount>0
      UNION ALL
      SELECT ca.branch_id,ca.customer_id,cp.created_at,cp.method,cp.amount,CASE WHEN cp.sale_id=ca.sale_id THEN 'sale' ELSE 'credit' END,
        'credit-payment-'||cp.id,cp.folio,COALESCE((SELECT folio FROM sales WHERE id=ca.sale_id),CONCAT('BR-',LPAD(ca.sale_id,GREATEST(4,CHAR_LENGTH(CAST(ca.sale_id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci),COALESCE(cp.note,'Abono de crédito'),
        CASE WHEN ce.cancelled_at IS NOT NULL THEN 'cancelled' ELSE 'completed' END
      FROM credit_payments cp JOIN credit_accounts ca ON ca.id=cp.account_id JOIN credit_payment_entries ce ON ce.id=cp.id
      UNION ALL
      SELECT l.branch_id,l.customer_id,lp.created_at,lp.method,lp.amount,CASE WHEN lp.initial_payment=1 THEN 'layaway_initial' ELSE 'layaway' END,
        'layaway-payment-'||lp.id,lp.folio,COALESCE(l.folio,CONCAT('AP-',LPAD(l.id,GREATEST(4,CHAR_LENGTH(CAST(l.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci),COALESCE(lp.note,'Abono de apartado'),
        CASE WHEN le.cancelled_at IS NOT NULL THEN 'cancelled' ELSE 'completed' END
      FROM layaway_payments lp JOIN layaways l ON l.id=lp.layaway_id JOIN layaway_payment_entries le ON le.id=lp.id
      UNION ALL
      SELECT sr.branch_id,s.customer_id,sr.created_at,sr.method,-sr.amount,'refund',
        'sale-refund-'||sr.id,COALESCE(s.folio,CONCAT('BR-',LPAD(s.id,GREATEST(4,CHAR_LENGTH(CAST(s.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci),COALESCE(s.folio,CONCAT('BR-',LPAD(s.id,GREATEST(4,CHAR_LENGTH(CAST(s.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci),sr.reason,
        CASE WHEN s.status='cancelled' OR sr.reason LIKE 'Devolución por cancelación%' THEN 'cancelled' ELSE 'returned' END
      FROM sales_returns sr JOIN sales s ON s.id=sr.sale_id WHERE sr.amount>0
      UNION ALL
      SELECT l.branch_id,l.customer_id,lr.created_at,lr.method,-lr.amount,'refund',
        'layaway-refund-'||lr.id,COALESCE(l.folio,CONCAT('AP-',LPAD(l.id,GREATEST(4,CHAR_LENGTH(CAST(l.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci),COALESCE(l.folio,CONCAT('AP-',LPAD(l.id,GREATEST(4,CHAR_LENGTH(CAST(l.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci),lr.reason,'cancelled'
      FROM layaway_refunds lr JOIN layaways l ON l.id=lr.layaway_id
      UNION ALL
      SELECT pr.branch_id,COALESCE(ca.customer_id,l.customer_id),pr.created_at,pr.method,-pr.amount,'refund',
        'payment-refund-'||pr.id,COALESCE(cp.folio,lp.folio),
        CASE WHEN ca.id IS NOT NULL THEN COALESCE((SELECT folio FROM sales WHERE id=ca.sale_id),CONCAT('BR-',LPAD(ca.sale_id,GREATEST(4,CHAR_LENGTH(CAST(ca.sale_id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci) ELSE COALESCE(l.folio,CONCAT('AP-',LPAD(l.id,GREATEST(4,CHAR_LENGTH(CAST(l.id AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci) END,pr.reason,'cancelled'
      FROM payment_refunds pr LEFT JOIN credit_payments cp ON cp.id=pr.credit_payment_id
        LEFT JOIN credit_accounts ca ON ca.id=cp.account_id LEFT JOIN layaway_payments lp ON lp.id=pr.layaway_payment_id
        LEFT JOIN layaways l ON l.id=lp.layaway_id;

CREATE TABLE IF NOT EXISTS web_sessions (token_hash CHAR(64) PRIMARY KEY,user_id INT NOT NULL,expires_at DATETIME NOT NULL,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,KEY session_expiry(expires_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS web_operations (user_id INT NOT NULL,request_key CHAR(36) NOT NULL,request_hash CHAR(64) NOT NULL,response JSON NOT NULL,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,request_key),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS web_migrations (name VARCHAR(255) PRIMARY KEY,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;
