const fs=require('node:fs');const {translate}=require('../apps/api/src/database/mysql.cjs');
const schema=JSON.parse(fs.readFileSync('database/legacy-schema.json','utf8'));
const quote=s=>'`'+s.replaceAll('`','``')+'`';
let ddl=['-- DianaLy Admin. MySQL 8.0+, utf8mb4. Generated from the audited POS schema.'];
for(const table of schema.tables){
 if(['sales','layaways'].includes(table.name)&&!table.columns.some(c=>c.name==='folio')){table.columns.push({name:'folio',type:'TEXT',notnull:0,pk:0,dflt_value:null});table.indexes.push({origin:'c',unique:1,columns:['folio']});}
 const composite=table.columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk);
 const fields=table.columns.map(c=>{
  let type=c.type.toUpperCase().includes('INT')?'INT':c.type.toUpperCase().includes('REAL')?'DECIMAL(14,2)':'VARCHAR(255)';
  if(['note','notes','comment','cancel_reason','reason'].includes(c.name))type='TEXT';
  if(c.name.endsWith('_at'))type='DATETIME';
  if(c.name==='due_date')type='DATE';
  if(c.name==='operation_kind')type='VARCHAR(32)';
  let value=quote(c.name)+' '+type;
  if(c.notnull||c.pk)value+=' NOT NULL';
  if(c.pk&&composite.length===1&&c.type==='INTEGER'&&/AUTOINCREMENT/i.test(table.sql))value+=' AUTO_INCREMENT';
  if(c.dflt_value!==null){let def=c.dflt_value;if(/datetime\('now'/i.test(def))def='CURRENT_TIMESTAMP';value+=' DEFAULT '+def;}
  return value;
 });
 if(composite.length)fields.push('PRIMARY KEY ('+composite.map(c=>quote(c.name)).join(',')+')');
 for(const index of table.indexes){if(index.origin==='pk')continue;fields.push((index.unique?'UNIQUE KEY':'KEY')+' '+quote(table.name+'_'+index.columns.join('_'))+' ('+index.columns.map(quote).join(',')+')');}
 ddl.push(`CREATE TABLE IF NOT EXISTS ${quote(table.name)} (\n  ${fields.join(',\n  ')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`);
}
for(const table of schema.tables)for(const fk of table.fks){ddl.push(`ALTER TABLE ${quote(table.name)} ADD CONSTRAINT ${quote('fk_'+table.name+'_'+fk.id)} FOREIGN KEY (${quote(fk.from)}) REFERENCES ${quote(fk.table)} (${quote(fk.to)}) ON DELETE ${fk.on_delete} ON UPDATE ${fk.on_update};`);}
for(const view of schema.views){let sql=view.sql;for(const [expr,replacement] of [["printf('BR-%04d',s.id)","COALESCE(s.folio,printf('BR-%04d',s.id))"],["printf('AP-%04d',l.id)","COALESCE(l.folio,printf('AP-%04d',l.id))"],["printf('BR-%04d',ca.sale_id)","COALESCE((SELECT folio FROM sales WHERE id=ca.sale_id),printf('BR-%04d',ca.sale_id))"]])sql=sql.replaceAll(expr,replacement);ddl.push(translate(sql.replace(/^CREATE VIEW/i,'CREATE OR REPLACE VIEW'))+';');}
ddl.push(`CREATE TABLE IF NOT EXISTS web_sessions (token_hash CHAR(64) PRIMARY KEY,user_id INT NOT NULL,expires_at DATETIME NOT NULL,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,KEY session_expiry(expires_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
ddl.push(`CREATE TABLE IF NOT EXISTS web_operations (user_id INT NOT NULL,request_key CHAR(36) NOT NULL,request_hash CHAR(64) NOT NULL,response JSON NOT NULL,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,request_key),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
ddl.push(`CREATE TABLE IF NOT EXISTS web_migrations (name VARCHAR(255) PRIMARY KEY,created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
fs.writeFileSync('database/schema.sql',ddl.join('\n\n')+'\n');
console.log('MySQL schema generated.');process.exit(0);
