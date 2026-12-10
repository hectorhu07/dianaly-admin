const crypto=require('node:crypto');
async function migrateSync(db){
 await db.query(`CREATE TABLE IF NOT EXISTS web_sync_state (id INT PRIMARY KEY,server_id CHAR(36) NOT NULL,revision BIGINT NOT NULL DEFAULT 0,reset_epoch BIGINT NOT NULL DEFAULT 0,updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
 const [epochColumn]=await db.query("SELECT COLUMN_NAME FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='web_sync_state' AND COLUMN_NAME='reset_epoch'");
 if(!epochColumn.length)await db.query('ALTER TABLE web_sync_state ADD COLUMN reset_epoch BIGINT NOT NULL DEFAULT 0');
 await db.query('INSERT IGNORE INTO web_sync_state(id,server_id,revision) VALUES(1,?,0)',[crypto.randomUUID()]);
 await db.query("INSERT IGNORE INTO web_migrations(name) VALUES('002-online-sync')");
}
module.exports={migrateSync};
