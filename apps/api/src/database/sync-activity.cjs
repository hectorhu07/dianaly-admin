// What each POS sent and when. The page "Sincronización" reads this to show which register is
// behind, which sales arrived days after they were made, and which folios a register renumbered.
const fs=require('node:fs'),path=require('node:path');
const TRACKED=new Set(['sales','layaways','layaway_payments','credit_payments','folio_aliases']);
const meridaNow=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Merida',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date());

async function migrateSyncActivity(db){
 await db.query(`CREATE TABLE IF NOT EXISTS web_sync_devices (device_id CHAR(36) PRIMARY KEY,name VARCHAR(80) NULL,last_contact_at DATETIME NULL,last_upload_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
 await db.query(`CREATE TABLE IF NOT EXISTS web_sync_arrivals (id BIGINT AUTO_INCREMENT PRIMARY KEY,device_id CHAR(36) NOT NULL,table_name VARCHAR(40) NOT NULL,row_key VARCHAR(190) NOT NULL,received_at DATETIME NOT NULL,UNIQUE KEY arrival_row(table_name,row_key),KEY arrival_received(received_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
 await db.query("INSERT IGNORE INTO web_migrations(name) VALUES('003-sync-activity')");
}

async function touch(db,deviceId,{uploaded=false}={}){
 if(!deviceId)return;
 const now=meridaNow();
 await db.query('INSERT INTO web_sync_devices(device_id,last_contact_at,last_upload_at) VALUES(?,?,?) ON DUPLICATE KEY UPDATE last_contact_at=VALUES(last_contact_at),last_upload_at=COALESCE(VALUES(last_upload_at),last_upload_at)',[deviceId,now,uploaded?now:null]);
}

async function recordArrivals(db,deviceId,inserted){
 const rows=inserted.filter(item=>TRACKED.has(item.table));
 if(!deviceId||!rows.length)return;
 const now=meridaNow();
 await db.query('INSERT IGNORE INTO web_sync_arrivals(device_id,table_name,row_key,received_at) VALUES '+rows.map(()=>'(?,?,?,?)').join(','),rows.flatMap(item=>[deviceId,item.table,JSON.stringify(item.key),now]));
}

function registeredDevices(){
 try{const file=fs.existsSync(path.join(__dirname,'..','sync-device.json'))?path.join(__dirname,'..','sync-device.json'):path.join(__dirname,'sync-device.json');const config=JSON.parse(fs.readFileSync(file,'utf8'));return [config.deviceId,...(config.additionalDevices||[]).map(item=>item.deviceId)].filter(Boolean);}catch{return [];}
}

async function activity(db,{days=60}={}){
 for(const deviceId of registeredDevices())await db.query('INSERT IGNORE INTO web_sync_devices(device_id) VALUES(?)',[deviceId]);
 const [devices]=await db.query("SELECT device_id,name,DATE_FORMAT(last_contact_at,'%Y-%m-%d %H:%i:%s') last_contact_at,DATE_FORMAT(last_upload_at,'%Y-%m-%d %H:%i:%s') last_upload_at FROM web_sync_devices ORDER BY name IS NULL,name,device_id");
 // Sales and abonos whose day had already passed when they reached the web.
 const [late]=await db.query(`SELECT a.device_id,DATE_FORMAT(MAX(op.day),'%Y-%m-%d') sale_day,DATE_FORMAT(MAX(a.received_at),'%Y-%m-%d') received_day,DATE_FORMAT(MAX(a.received_at),'%Y-%m-%d %H:%i:%s') received_at,
   SUM(op.kind='sale') sales,ROUND(SUM(CASE WHEN op.kind='sale' THEN op.amount ELSE 0 END),2) sales_total,
   SUM(op.kind='payment') payments,ROUND(SUM(CASE WHEN op.kind='payment' THEN op.amount ELSE 0 END),2) payments_total
  FROM web_sync_arrivals a JOIN (
   SELECT 'sales' t,CAST(id AS CHAR) id,'sale' kind,DATE(created_at) day,CASE WHEN status='cancelled' THEN 0 ELSE total END amount FROM sales
   UNION ALL SELECT 'layaway_payments',CAST(id AS CHAR),'payment',DATE(created_at),CASE WHEN cancelled_at IS NULL THEN amount ELSE 0 END FROM layaway_payments WHERE sale_id IS NULL
   UNION ALL SELECT 'credit_payments',CAST(id AS CHAR),'payment',DATE(created_at),CASE WHEN cancelled_at IS NULL THEN amount ELSE 0 END FROM credit_payments WHERE sale_id IS NULL
  ) op ON a.table_name=op.t COLLATE utf8mb4_unicode_ci AND a.row_key=CONCAT('[',op.id,']') COLLATE utf8mb4_unicode_ci
  WHERE op.day<DATE(a.received_at) AND a.received_at>=DATE_SUB(CURRENT_DATE,INTERVAL ? DAY)
  GROUP BY a.device_id,op.day,DATE(a.received_at) ORDER BY received_day DESC,sale_day DESC`,[days]);
 // Folios a register changed because another one had already used them.
 const [renumbered]=await db.query(`SELECT a.device_id,DATE_FORMAT(a.received_at,'%Y-%m-%d %H:%i:%s') received_at,f.operation_kind kind,f.operation_id,f.old_folio,f.new_folio,
   DATE_FORMAT(COALESCE(s.created_at,l.created_at,lp.created_at,cp.created_at),'%Y-%m-%d %H:%i:%s') occurred_at,
   COALESCE(s.total,l.total,lp.amount,cp.amount) amount,COALESCE(s.status,l.status,CASE WHEN COALESCE(lp.cancelled_at,cp.cancelled_at) IS NULL THEN 'completed' ELSE 'cancelled' END) status
  FROM web_sync_arrivals a JOIN folio_aliases f ON a.table_name='folio_aliases' COLLATE utf8mb4_unicode_ci AND a.row_key=CONCAT('["',f.operation_kind,'",',f.operation_id,',"',f.old_folio,'"]') COLLATE utf8mb4_unicode_ci
  LEFT JOIN sales s ON f.operation_kind='sale' AND s.id=f.operation_id
  LEFT JOIN layaways l ON f.operation_kind='layaway' AND l.id=f.operation_id
  LEFT JOIN layaway_payments lp ON f.operation_kind='payment' AND lp.id=f.operation_id AND lp.folio=f.new_folio
  LEFT JOIN credit_payments cp ON f.operation_kind='payment' AND cp.id=f.operation_id AND cp.folio=f.new_folio
  WHERE a.received_at>=DATE_SUB(CURRENT_DATE,INTERVAL ? DAY) ORDER BY a.received_at DESC,f.old_folio LIMIT 500`,[days]);
 return {devices,late,renumbered,now:meridaNow()};
}

async function renameDevice(db,deviceId,name){
 const clean=String(name||'').trim().slice(0,80);
 if(!/^[0-9a-f-]{36}$/i.test(String(deviceId||'')))throw new Error('Equipo inválido.');
 if(clean.length<2)throw new Error('Escribe un nombre de al menos 2 letras.');
 await db.query('INSERT INTO web_sync_devices(device_id,name) VALUES(?,?) ON DUPLICATE KEY UPDATE name=VALUES(name)',[deviceId,clean]);
 return true;
}

module.exports={migrateSyncActivity,touch,recordArrivals,activity,renameDevice,meridaNow};
