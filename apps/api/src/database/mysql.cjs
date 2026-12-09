const mysql=require('mysql2/promise');
const fs=require('node:fs');
const path=require('node:path');
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage();
const identitySchema=fs.existsSync(path.join(__dirname,'legacy-schema.json'))?require('./legacy-schema.json'):require('../../../../database/legacy-schema.json');
const identityTables=new Set(identitySchema.tables.filter(table=>table.columns.filter(column=>column.pk).map(column=>column.name).join(',')==='id').map(table=>table.name));
function options(){return {host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME,charset:'utf8mb4',decimalNumbers:true,dateStrings:true,connectionLimit:10,timezone:'-06:00',multipleStatements:false,...(process.env.DB_SERVER_PUBLIC_KEY?{serverPublicKey:fs.readFileSync(process.env.DB_SERVER_PUBLIC_KEY)}:{}),...(process.env.DB_SSL==='true'?{ssl:{rejectUnauthorized:true}}:{})};}
const pool=mysql.createPool(options());
// Converts the small set of legacy SQL expressions while keeping parameter binding.
// PIPES_AS_CONCAT is enabled per connection for the POS's || expressions.
function argsOf(text){const out=[];let start=0,depth=0,quote=null;for(let i=0;i<text.length;i++){const c=text[i];if(quote){if(c===quote&&text[i+1]===quote){i++;continue}if(c===quote&&text[i-1]!=='\\')quote=null;continue}if(c==="'"||c==='"'||c==='`'){quote=c;continue}if(c==='(')depth++;else if(c===')')depth--;else if(c===','&&depth===0){out.push(text.slice(start,i).trim());start=i+1}}out.push(text.slice(start).trim());return out;}
function functions(sql){let out='';for(let i=0;i<sql.length;){if(sql[i]==="'"||sql[i]==='"'||sql[i]==='`'){const quote=sql[i];let end=i+1;while(end<sql.length){if(sql[end]===quote&&sql[end+1]===quote){end+=2;continue}if(sql[end]===quote&&sql[end-1]!=='\\'){end++;break}end++}out+=sql.slice(i,end);i=end;continue}const match=sql.slice(i).match(/^([a-z_][a-z_0-9]*)\s*\(/i);if(!match){out+=sql[i++];continue}let end=i+match[0].length,depth=1,quote=null;const start=end;for(;end<sql.length;end++){const c=sql[end];if(quote){if(c===quote&&sql[end+1]===quote){end++;continue}if(c===quote&&sql[end-1]!=='\\')quote=null;continue}if(c==="'"||c==='"'||c==='`'){quote=c;continue}if(c==='(')depth++;if(c===')'&&!--depth)break;}
 const name=match[1],args=argsOf(sql.slice(start,end)).map(functions),upper=name.toUpperCase();let value;
 if(upper==='PRINTF'&&/^'([A-Z]+)-%04d'$/.test(args[0])){const prefix=args[0].match(/^'([A-Z]+)/)[1],id=args[1];value=`CONCAT('${prefix}-',LPAD(${id},GREATEST(4,CHAR_LENGTH(CAST(${id} AS CHAR))),'0')) COLLATE utf8mb4_unicode_ci`;}
 else if(upper==='GROUP_CONCAT'&&args.length===2)value=`GROUP_CONCAT(${args[0]} SEPARATOR ${args[1]})`;
 else if(['MAX','MIN'].includes(upper)&&args.length>1)value=`${upper==='MAX'?'GREATEST':'LEAST'}(${args.join(',')})`;
 else if(['DATE','DATETIME'].includes(upper)&&args[0]==="'now'")value=upper==='DATE'?'CURRENT_DATE()':'CURRENT_TIMESTAMP()';
 else value=`${name}(${args.join(',')})`;
 out+=value;i=end+1;
 }return out;}
function translate(sql){return functions(sql)
 .replace(/\bINSERT OR IGNORE\b/gi,'INSERT IGNORE')
 .replace(/\bON CONFLICT\s*\([^)]*\)\s*DO UPDATE SET\s*/gi,'ON DUPLICATE KEY UPDATE ')
 .replace(/\bexcluded\.([a-z_]+)/gi,'VALUES($1)')
 .replace(/\bAS INTEGER\b/gi,'AS SIGNED').replace(/\bAS TEXT\b/gi,'AS CHAR')
 .replace(/\blast_insert_rowid\s*\(\s*\)/gi,'LAST_INSERT_ID()');}
async function configure(connection){await connection.query('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci');await connection.query("SET SESSION time_zone='-06:00'");await connection.query("SET SESSION sql_mode='STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION,PIPES_AS_CONCAT'");await connection.query('SET SESSION group_concat_max_len=1048576');}
async function rows(sql,params=[]){const store=context.getStore();if(!store)throw new Error('Consulta fuera de una transacción.');if(/^SELECT last_insert_rowid\(\) id$/i.test(sql.trim()))return [{id:store.lastInsertId}];try{const [result]=await store.connection.query(translate(sql),params);return result;}catch(error){error.queryContext=sql.slice(0,300);throw error;}}
async function run(sql,params=[]){if(/^(BEGIN|COMMIT|ROLLBACK)\s*;?$/i.test(sql.trim()))return;const store=context.getStore();let reservedId=null;const insert=store.origin==='web'&&sql.match(/^INSERT(?: OR IGNORE| IGNORE)? INTO ([a-z_]+)\s*\(([^)]*)\)\s*VALUES\s*\(/i);if(insert&&identityTables.has(insert[1])&&!insert[2].split(',').some(column=>column.trim().replaceAll('`','').toLowerCase()==='id')){const [existing]=await store.connection.query('SELECT MIN(`id`) minimum FROM `'+insert[1]+'`');reservedId=Math.min(0,Number(existing[0]?.minimum)||0)-1;sql=sql.replace(insert[0],insert[0].replace('('+insert[2]+')','(id,'+insert[2]+')').replace(/VALUES\s*\($/i,'VALUES(?,'));params=[reservedId,...params];}const [result]=await store.connection.query(translate(sql),params);if(reservedId!==null)store.lastInsertId=reservedId;else if(result.insertId)store.lastInsertId=Number(result.insertId);return result;}
// Sequential iteration also preserves the previous domain's mutation ordering.
async function asyncMap(list,fn){const out=[];for(let i=0;i<list.length;i++)out.push(await fn(list[i],i,list));return out;}
async function asyncFilter(list,fn){const out=[];for(let i=0;i<list.length;i++)if(await fn(list[i],i,list))out.push(list[i]);return out;}
async function asyncFind(list,fn){for(let i=0;i<list.length;i++)if(await fn(list[i],i,list))return list[i];}
async function asyncSome(list,fn){for(let i=0;i<list.length;i++)if(await fn(list[i],i,list))return true;return false;}
async function asyncEvery(list,fn){for(let i=0;i<list.length;i++)if(!await fn(list[i],i,list))return false;return true;}
async function asyncForEach(list,fn){for(let i=0;i<list.length;i++)await fn(list[i],i,list);}
async function asyncReduce(list,fn,initial){let value=initial,start=0;if(arguments.length<3){value=list[0];start=1}for(let i=start;i<list.length;i++)value=await fn(value,list[i],i,list);return value;}
module.exports={pool,options,context,rows,run,translate,configure,asyncMap,asyncFilter,asyncFind,asyncSome,asyncEvery,asyncForEach,asyncReduce};
