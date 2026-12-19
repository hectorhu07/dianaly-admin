const {test,after}=require('node:test');const assert=require('node:assert/strict');const crypto=require('node:crypto');
process.env.DB_NAME='dianaly_web_test';
const {pool}=require('../apps/api/src/database/mysql.cjs');const {PosService}=require('../apps/api/dist/pos.service.js');const service=new PosService();
const {migrateSyncActivity}=require('../apps/api/dist/database/sync-activity.cjs');
const replication=require('../apps/api/dist/database/replication.cjs');
after(async()=>{await pool.end();await require('../apps/api/dist/database/mysql.cjs').pool.end();});
const day=offset=>{const d=new Date(Date.now()+offset*86400000);return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Merida'}).format(d);};
const rowFor=(name,values)=>{const table=replication.tables.find(t=>t.name===name);return Object.fromEntries(table.columns.map(c=>[c.name,values[c.name]??null]));};

test('la página de sincronización muestra cajas, ventas tardías y folios ajustados',async()=>{
 await migrateSyncActivity(pool);
 const login=await service.invoke('auth:login',{username:process.env.ADMIN_USERNAME,password:process.env.ADMIN_PASSWORD}),token=login.sessionToken;
 const info=(await service.invoke('sync:state',null,token)).result;
 const montejo=crypto.randomUUID(),granPlaza=crypto.randomUUID();
 const device=(id,op,data)=>service.invoke(op,data,undefined,crypto.randomUUID(),info.server_id,{deviceId:id},true);
 const [[max]]=await pool.query('SELECT GREATEST(COALESCE(MAX(id),0),9000000) m FROM sales'),base=Number(max.m)+1,ids=[base,base+1,base+2];
 const sale=(id,created,total)=>({table:'sales',key:[id],beforeHash:null,row:rowFor('sales',{id,total,payment:'Efectivo',created_at:created,status:'completed',discount:0,branch_id:1,folio:null})});
 const sold=day(-2)+' 11:15:00',alias={operation_kind:'sale',operation_id:ids[1],old_folio:'BR-0825',new_folio:'BR-'+String(ids[1]).padStart(4,'0')};
 try{
  await service.invoke('sync:device:rename',{deviceId:montejo,name:'Fco de Montejo'},token,crypto.randomUUID());
  await service.invoke('sync:device:rename',{deviceId:granPlaza,name:'Gran Plaza'},token,crypto.randomUUID());
  await assert.rejects(service.invoke('sync:device:rename',{deviceId:'no',name:'X'},token,crypto.randomUUID()),/inválido|2 letras/);
  // Fco de Montejo sells today and syncs right away.
  await device(montejo,'sync:snapshot');
  await device(montejo,'sync:apply',{changes:[sale(ids[0],day(0)+' 10:00:00',100)]});
  // Gran Plaza sold two days ago offline; one folio had to change.
  await device(granPlaza,'sync:apply',{changes:[sale(ids[1],sold,2559),sale(ids[2],day(-2)+' 12:30:00',441)]});
  await device(granPlaza,'sync:apply',{changes:[{table:'folio_aliases',key:[alias.operation_kind,alias.operation_id,alias.old_folio],beforeHash:null,row:rowFor('folio_aliases',alias)}]});
  // Uploading the same rows again (a retry) must not count them twice.
  await assert.rejects(device(granPlaza,'sync:apply',{changes:[sale(ids[1],sold,2559)]}),/Conflicto/);

  const result=(await service.invoke('sync:activity',null,token)).result;
  const names=Object.fromEntries(result.devices.map(d=>[d.device_id,d]));
  assert.equal(names[montejo].name,'Fco de Montejo');assert.equal(names[granPlaza].name,'Gran Plaza');
  assert.ok(names[montejo].last_contact_at&&names[montejo].last_upload_at);assert.ok(names[granPlaza].last_upload_at);
  const late=result.late.filter(r=>r.device_id===granPlaza);
  assert.equal(late.length,1);assert.equal(late[0].sale_day,day(-2));assert.equal(late[0].received_day,day(0));
  assert.equal(Number(late[0].sales),2);assert.equal(Number(late[0].sales_total),3000);
  assert.equal(result.late.filter(r=>r.device_id===montejo).length,0,'lo vendido y subido el mismo día no es tardío');
  const adjusted=result.renumbered.filter(r=>r.device_id===granPlaza);
  assert.equal(adjusted.length,1);assert.equal(adjusted[0].old_folio,'BR-0825');assert.equal(adjusted[0].new_folio,alias.new_folio);
  assert.equal(Number(adjusted[0].amount),2559);assert.equal(adjusted[0].occurred_at,sold);
  // Same query on a plain connection (strict GROUP BY, default collation), as on a fresh MySQL server.
  const raw=await pool.getConnection();try{await raw.query("SET SESSION sql_mode=CONCAT(@@sql_mode,',ONLY_FULL_GROUP_BY')");const direct=await require('../apps/api/dist/database/sync-activity.cjs').activity(raw);assert.ok(direct.late.some(r=>r.device_id===granPlaza));}finally{raw.release();}
  // A cashier cannot read this page.
  await assert.rejects(service.invoke('sync:activity',null,undefined),/Inicia sesión/);
 }finally{
  await pool.query('DELETE FROM folio_aliases WHERE operation_kind=? AND operation_id=? AND old_folio=?',[alias.operation_kind,alias.operation_id,alias.old_folio]);
  await pool.query('DELETE FROM sales WHERE id IN (?)',[ids]);
  await pool.query('DELETE FROM web_sync_arrivals WHERE device_id IN (?)',[[montejo,granPlaza]]);
  await pool.query('DELETE FROM web_sync_devices WHERE device_id IN (?)',[[montejo,granPlaza]]);
  await service.invoke('auth:logout',null,token);
 }
});
