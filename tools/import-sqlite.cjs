// Read-only source import. This never writes to the original desktop SQLite file.
const fs=require('node:fs'),initSqlJs=require('sql.js');
const {pool,configure}=require('../apps/api/src/database/mysql.cjs');
const schema=require('../database/legacy-schema.json');
async function main(){
 const source=process.argv[process.argv.indexOf('--source')+1];
 if(!process.argv.includes('--source')||!source)throw new Error('Uso: npm run db:import -- --source /ruta/dianaly.sqlite');
 const SQL=await initSqlJs(),sqlite=new SQL.Database(fs.readFileSync(source));
 const read=sql=>{const stmt=sqlite.prepare(sql),items=[];while(stmt.step())items.push(stmt.getAsObject());stmt.free();return items;};
 const db=await pool.getConnection();let begun=false;
 try{await configure(db);
  for(const table of ['products','sales','customers','layaways','credit_accounts']){const [r]=await db.query('SELECT COUNT(*) n FROM `'+table+'`');if(r[0].n>0)throw new Error('La base destino debe estar vacía. El importador no mezcla ni sobrescribe registros existentes.');}
  const sources=new Set(read("SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name));
  for(const required of ['products','sales','users','branches','folio_sequence'])if(!sources.has(required))throw new Error('Actualiza primero el POS original. Falta la tabla '+required+'.');
  await db.query('SET FOREIGN_KEY_CHECKS=0');await db.beginTransaction();begun=true;
  await db.query('DELETE FROM web_sessions');await db.query('DELETE FROM web_operations');
  for(const table of schema.tables)await db.query('DELETE FROM `'+table.name+'`');
  const counts={};
  for(const table of schema.tables){if(!sources.has(table.name))continue;
   const sourceColumns=new Set(read('PRAGMA table_info('+table.name+')').map(c=>c.name));
   const columns=table.columns.map(c=>c.name).filter(name=>sourceColumns.has(name));
   const data=read('SELECT * FROM '+table.name);counts[table.name]=data.length;
   for(const record of data){await db.query('INSERT INTO `'+table.name+'` ('+columns.map(c=>'`'+c+'`').join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')',columns.map(c=>record[c]));}
  }
  // FK checks are not retroactive in MySQL. Validate every reference before committing.
  for(const table of schema.tables)for(const fk of table.fks){const [orphans]=await db.query(`SELECT 1 FROM \`${table.name}\` child LEFT JOIN \`${fk.table}\` parent ON child.\`${fk.from}\`=parent.\`${fk.to}\` WHERE child.\`${fk.from}\` IS NOT NULL AND parent.\`${fk.to}\` IS NULL LIMIT 1`);if(orphans.length)throw new Error('Referencia inválida en '+table.name+'. No se importó ningún dato.');}
  await db.query('UPDATE web_sync_state SET revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=1');
  await db.commit();begun=false;console.log('Importación terminada. Registros por tabla:',counts);
 }catch(error){if(begun)await db.rollback();throw error;}finally{await db.query('SET FOREIGN_KEY_CHECKS=1');db.release();sqlite.close();}}
main().catch(error=>{console.error(error.message);process.exitCode=1}).finally(()=>pool.end());
