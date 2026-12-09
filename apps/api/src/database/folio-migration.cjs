async function migrateFolios(db){
 for(const table of ['sales','layaways']){const [found]=await db.query('SELECT COLUMN_NAME FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=\'folio\'',[table]);if(!found.length)await db.query('ALTER TABLE `'+table+'` ADD COLUMN folio VARCHAR(255) NULL, ADD UNIQUE KEY '+table+'_folio (folio)');}
 await db.query(`CREATE TABLE IF NOT EXISTS folio_series (series_key VARCHAR(32) PRIMARY KEY,branch_id INT UNIQUE,next_value BIGINT NOT NULL DEFAULT 1,FOREIGN KEY(branch_id) REFERENCES branches(id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
 await db.query(`CREATE TABLE IF NOT EXISTS folio_terminals (device_id CHAR(36) PRIMARY KEY,branch_id INT NOT NULL UNIQUE,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(branch_id) REFERENCES branches(id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
 await db.query(`CREATE TABLE IF NOT EXISTS folio_issues (folio VARCHAR(255) PRIMARY KEY,series_key VARCHAR(32) NOT NULL,number_value BIGINT NOT NULL,UNIQUE(series_key,number_value)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
 await db.query("UPDATE sales SET folio=CONCAT('BR-',LPAD(id,GREATEST(4,CHAR_LENGTH(CAST(id AS CHAR))),'0')) WHERE folio IS NULL");
 await db.query("UPDATE layaways SET folio=CONCAT('AP-',LPAD(id,GREATEST(4,CHAR_LENGTH(CAST(id AS CHAR))),'0')) WHERE folio IS NULL");
 await db.query("INSERT IGNORE INTO folio_series(series_key,branch_id,next_value) SELECT CASE WHEN id=1 THEN 'BR' ELSE CONCAT('S',LPAD(id,GREATEST(2,CHAR_LENGTH(CAST(id AS CHAR))),'0')) END,id,1 FROM branches");
 await db.query("INSERT IGNORE INTO folio_series(series_key,next_value) VALUES('WEB',1)");
 await db.query("INSERT IGNORE INTO web_migrations(name) VALUES('004-branch-folios')");
 // BR continues the historical shared counter, including later payments and deleted IDs.
 const [principalDone]=await db.query("SELECT name FROM web_migrations WHERE name='006-principal-br-series'");
 if(!principalDone.length){
  await db.query("UPDATE folio_series SET branch_id=NULL WHERE series_key='S01' AND branch_id=1");
  const [history]=await db.query(`SELECT MAX(n) largest FROM (
   SELECT next_value-1 n FROM folio_sequence WHERE id=1
   UNION ALL SELECT CAST(SUBSTRING(folio,4) AS UNSIGNED) FROM sales WHERE folio REGEXP '^BR-[0-9]+$'
   UNION ALL SELECT CAST(SUBSTRING(folio,4) AS UNSIGNED) FROM layaways WHERE folio REGEXP '^BR-[0-9]+$'
   UNION ALL SELECT CAST(SUBSTRING(folio,4) AS UNSIGNED) FROM credit_payments WHERE folio REGEXP '^BR-[0-9]+$'
   UNION ALL SELECT CAST(SUBSTRING(folio,4) AS UNSIGNED) FROM layaway_payments WHERE folio REGEXP '^BR-[0-9]+$'
   UNION ALL SELECT number_value FROM folio_issues WHERE series_key='BR'
  ) numbers`);
  await db.query("INSERT INTO folio_series(series_key,branch_id,next_value) VALUES('BR',1,?) ON DUPLICATE KEY UPDATE next_value=GREATEST(next_value,VALUES(next_value)),branch_id=1",[Number(history[0]?.largest||0)+1]);
  await db.query("INSERT INTO web_migrations(name) VALUES('006-principal-br-series')");
 }

}
module.exports={migrateFolios};
