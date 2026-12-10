const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handlers}=require('../apps/api/src/domain/pos.cjs');
const {context}=require('../apps/api/src/database/mysql.cjs');

test('database reset requires admin confirmation and preserves user rows',async()=>{
 const statements=[];
 const connection={query:async(sql,params=[])=>{
  statements.push({sql,params});
  if(sql.includes('SELECT reset_epoch FROM web_sync_state'))return [[{reset_epoch:4}]];
  return [[]];
 }};
 const reset=handlers.get('database:reset');
 assert.ok(reset);
 await assert.rejects(context.run({user:{id:1,role:'vendedor'},connection},()=>reset({}, {confirmation:'BORRAR TODO'})),/administrador/);
 await assert.rejects(context.run({user:{id:1,role:'admin'},connection},()=>reset({}, {confirmation:'incorrecto'})),/BORRAR TODO/);
 assert.equal(statements.length,0);
 const result=await context.run({user:{id:1,role:'admin'},connection,origin:'web',lastInsertId:0},()=>reset({}, {confirmation:'BORRAR TODO'}));
 assert.equal(result.resetEpoch,4);
 assert.match(result.serverId,/^[a-f0-9-]{36}$/);
 assert.equal(statements.some(({sql})=>/^DELETE FROM [`]?users/.test(sql)),false);
 assert.ok(statements.some(({sql})=>sql.includes('UPDATE users SET branch_id=1')));
 assert.ok(statements.some(({sql})=>sql.includes('DELETE FROM `sales`')));
 assert.ok(statements.some(({sql})=>sql.includes('DELETE FROM `products`')));
 assert.ok(statements.some(({sql})=>sql.includes('SET reset_epoch=reset_epoch+1,server_id=')));
 assert.equal(statements.at(-1).sql,'SET FOREIGN_KEY_CHECKS=1');
});
