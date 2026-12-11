const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {pool,configure}=require('../apps/api/src/database/mysql.cjs');
const {migrateFolios}=require('../apps/api/src/database/folio-migration.cjs');
const {migrateSync}=require('../apps/api/src/database/sync-migration.cjs');
function statements(sql){const result=[];let start=0,quote=null;for(let i=0;i<sql.length;i++){const c=sql[i];if(quote){if(c===quote&&sql[i+1]===quote){i++;continue}if(c===quote&&sql[i-1]!=='\\')quote=null;}else if(c==="'"||c==='`'||c==='"')quote=c;else if(c===';'){result.push(sql.slice(start,i).trim());start=i+1;}}return result.filter(Boolean);}
async function migrate(){
 const db=await pool.getConnection();
 try{
  await configure(db);
  await db.query('CREATE TABLE IF NOT EXISTS web_migrations (name VARCHAR(255) PRIMARY KEY,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB');
  const [done]=await db.query("SELECT name FROM web_migrations WHERE name='001-initial-mysql'");
  const sql=statements(fs.readFileSync(path.join(__dirname,'../database/schema.sql'),'utf8'));
  if(!done.length){
   const password=process.env.ADMIN_PASSWORD;
   if(!password||password.length<12)throw new Error('Define ADMIN_PASSWORD con al menos 12 caracteres antes de migrar.');
   for(const statement of sql){try{await db.query(statement)}catch(e){if(e.code!=='ER_FK_DUP_NAME')throw e;}}
   await db.query('INSERT IGNORE INTO branches(id,name,address,phone,active,is_default) VALUES(1,?,?,?,?,?)',['Sucursal principal','','',1,1]);
   await db.query('INSERT IGNORE INTO folio_sequence(id,next_value) VALUES(1,1)');
   const salt=crypto.randomBytes(16).toString('hex'),hash=crypto.scryptSync(password,salt,64).toString('hex');
   await db.query('INSERT IGNORE INTO users(username,display_name,password_salt,password_hash,role,branch_id) VALUES(?,?,?,?,?,1)',[process.env.ADMIN_USERNAME||'admin',process.env.ADMIN_NAME||'Administración',salt,hash,'admin']);
   await db.query("INSERT IGNORE INTO app_migrations(name) VALUES('one-folio-per-operation-v1')");
   await db.query("INSERT INTO web_migrations(name) VALUES('001-initial-mysql')");
  }
  await migrateSync(db);
  await require('../apps/api/src/database/recovery.cjs').migrateRecovery(db);
  await migrateFolios(db);
  const [collation]=await db.query("SELECT name FROM web_migrations WHERE name='005-canonical-folio-views'");
  if(!collation.length){for(const statement of sql.filter(s=>/^CREATE OR REPLACE VIEW/i.test(s)))await db.query(statement);await db.query("INSERT INTO web_migrations(name) VALUES('005-canonical-folio-views')");}
  console.log(done.length?'Database is up to date.':'Esquema MySQL creado. Usuario administrador configurado desde el entorno.');
 }finally{db.release();}
}
if(require.main===module)migrate().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.end());
module.exports={migrate};
