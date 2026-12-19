const crypto=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const schema=fs.existsSync(path.join(__dirname,'legacy-schema.json'))?require('./legacy-schema.json'):require('../../../../database/legacy-schema.json');

// Only business tables shared by the desktop SQLite and the web database.
// Session data and folio counters stay on the server that issued them.
const tables=schema.tables.filter(table=>!['app_migrations','folio_sequence'].includes(table.name));
const byName=new Map(tables.map(table=>[table.name,table]));
const ident=name=>'`'+name.replaceAll('`','``')+'`';
const columns=table=>table.columns.map(column=>column.name);
const primary=table=>table.columns.filter(column=>column.pk).sort((a,b)=>a.pk-b.pk).map(column=>column.name);
const normalized=(table,row)=>row==null?null:Object.fromEntries(table.columns.map(column=>{
 const value=row[column.name];
 if(value==null)return [column.name,null];
 if(/INT|REAL|NUMERIC|DECIMAL|FLOAT|DOUBLE/i.test(column.type))return [column.name,Number(value)];
 return [column.name,String(value)];
}));
const digest=(table,row)=>row==null?null:crypto.createHash('sha256').update(JSON.stringify(normalized(table,row))).digest('hex');
const where=(table,key)=>{const names=primary(table);if(!names.length||!Array.isArray(key)||key.length!==names.length)throw new Error('Clave de sincronización inválida.');return {clause:names.map(name=>ident(name)+'=?').join(' AND '),values:key};};

async function snapshot(db){
 const result={};
 for(const table of tables){
  const [rows]=await db.query('SELECT '+columns(table).map(ident).join(',')+' FROM '+ident(table.name));
  result[table.name]=rows.map(row=>({row,hash:digest(table,row)}));
 }
 return result;
}

async function apply(db,changes,inserted=null){
 if(!Array.isArray(changes)||changes.length>5000)throw new Error('Lote de sincronización inválido.');
 await db.query('SET FOREIGN_KEY_CHECKS=0');
 try{
  for(const change of changes){
   const table=byName.get(change?.table);if(!table)throw new Error('Tabla de sincronización no permitida.');
   const {clause,values}=where(table,change.key);
   const [found]=await db.query('SELECT '+columns(table).map(ident).join(',')+' FROM '+ident(table.name)+' WHERE '+clause+' FOR UPDATE',values);
   const current=found[0]||null,currentHash=digest(table,current);
   if(currentHash!==change.beforeHash)throw new Error('Conflicto de sincronización en '+table.name+' '+JSON.stringify(change.key)+'.');
   if(change.row==null){if(current)await db.query('DELETE FROM '+ident(table.name)+' WHERE '+clause,values);continue;}
   const row=change.row,names=columns(table),pk=primary(table);
   if(Object.keys(row).some(name=>!names.includes(name)))throw new Error('Columna de sincronización no permitida.');
   if(pk.some((name,index)=>String(row[name])!==String(values[index])))throw new Error('La clave de la fila no coincide.');
   if(names.some(name=>!Object.hasOwn(row,name)))throw new Error('Faltan columnas de la fila.');
   if(current){const updated=names.filter(name=>!pk.includes(name));await db.query('UPDATE '+ident(table.name)+' SET '+updated.map(name=>ident(name)+'=?').join(',')+' WHERE '+clause,[...updated.map(name=>row[name]),...values]);}
   else{await db.query('INSERT INTO '+ident(table.name)+' ('+names.map(ident).join(',')+') VALUES ('+names.map(()=>'?').join(',')+')',names.map(name=>row[name]));inserted?.push({table:table.name,key:change.key});}
  }
  for(const table of tables)for(const fk of table.fks){
   if(!byName.has(fk.table))continue;
   const [orphans]=await db.query('SELECT 1 FROM '+ident(table.name)+' child LEFT JOIN '+ident(fk.table)+' parent ON child.'+ident(fk.from)+'=parent.'+ident(fk.to)+' WHERE child.'+ident(fk.from)+' IS NOT NULL AND parent.'+ident(fk.to)+' IS NULL LIMIT 1');
   if(orphans.length)throw new Error('Referencia inválida en '+table.name+'.');
  }
 }finally{await db.query('SET FOREIGN_KEY_CHECKS=1');}
 return {applied:changes.length};
}

module.exports={snapshot,apply,digest,tables,primary};
