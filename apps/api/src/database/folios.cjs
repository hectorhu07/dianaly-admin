const {context,rows,run}=require('./mysql.cjs');
function branchPrefix(branchId){return Number(branchId)===1?'BR':'S'+String(Number(branchId)).padStart(2,'0');}
function format(prefix,number){return prefix+'-'+String(number).padStart(prefix==='BR'?4:6,'0');}
async function issueFolio(branchId){
 const ctx=context.getStore(),desktop=ctx.origin==='desktop';
 const key=desktop?(Number(branchId)===1&&ctx.requestedFolio?.prefix==='S01'?'S01':branchPrefix(branchId)):'WEB';
 await run('INSERT IGNORE INTO folio_series(series_key,branch_id,next_value) VALUES(?,?,1)',[key,desktop?Number(branchId):null]);
 const series=(await rows('SELECT * FROM folio_series WHERE series_key=? FOR UPDATE',[key]))[0];
 if(desktop){
  const terminal=(await rows('SELECT * FROM folio_terminals WHERE device_id=? AND branch_id=?',[ctx.deviceId,Number(branchId)]))[0];
  if(!terminal)throw new Error('Prepara esta caja para la sucursal antes de emitir folios.');
  if(!ctx.requestedFolio||ctx.requestedFolio.prefix!==key||Number(ctx.requestedFolio.number)!==Number(series.next_value))throw new Error('El consecutivo de esta caja no coincide. Sincroniza los movimientos pendientes.');
 }
 const folio=format(key,series.next_value);
 await run('UPDATE folio_series SET next_value=next_value+1 WHERE series_key=?',[key]);
 await run('INSERT INTO folio_issues(folio,series_key,number_value) VALUES(?,?,?)',[folio,key,Number(series.next_value)]);
 ctx.issuedFolio=folio;return folio;
}
async function claimSeries(branchId,deviceId,user){
 if(user.role!=='admin')throw new Error('La preparación de una caja requiere administración.');
 if(!/^[a-f0-9-]{36}$/i.test(deviceId||''))throw new Error('Identificador de caja no válido.');
 const branch=(await rows('SELECT * FROM branches WHERE id=? AND active=1',[Number(branchId)]))[0];if(!branch)throw new Error('Selecciona una sucursal activa.');
 const existing=(await rows('SELECT * FROM folio_terminals WHERE branch_id=? OR device_id=?',[Number(branchId),deviceId]));
 if(existing.some(t=>t.device_id!==deviceId||Number(t.branch_id)!==Number(branchId)))throw new Error('Esta sucursal o este equipo ya tiene otra caja asignada. Sincroniza y libera la caja anterior antes de sustituirla.');
 const prefix=branchPrefix(branch.id);
 await run('INSERT IGNORE INTO folio_series(series_key,branch_id,next_value) VALUES(?,?,1)',[prefix,branch.id]);
 await run('INSERT IGNORE INTO folio_terminals(device_id,branch_id) VALUES(?,?)',[deviceId,branch.id]);
 const series=(await rows('SELECT * FROM folio_series WHERE series_key=?',[prefix]))[0];return {branchId:branch.id,branchName:branch.name,prefix,next:Number(series.next_value),deviceId};
}
async function nextPreview(){const ctx=context.getStore();const device=ctx.deviceId&&(await rows('SELECT branch_id FROM folio_terminals WHERE device_id=?',[ctx.deviceId]))[0];const key=device?branchPrefix(device.branch_id):'WEB';const s=(await rows('SELECT next_value FROM folio_series WHERE series_key=?',[key]))[0];return format(key,s?.next_value||1);}
module.exports={issueFolio,claimSeries,nextPreview,format};
async function releaseSeries(branchId,deviceId,next,user){if(user.role!=='admin')throw new Error('Se requiere administración.');const terminal=(await rows('SELECT * FROM folio_terminals WHERE device_id=? AND branch_id=?',[deviceId,Number(branchId)]))[0];if(!terminal)throw new Error('Esta caja no está asignada a la sucursal.');const prefix=branchPrefix(branchId),series=(await rows('SELECT * FROM folio_series WHERE series_key=? FOR UPDATE',[prefix]))[0];if(Number(series.next_value)!==Number(next))throw new Error('Confirma todos los movimientos antes de liberar la caja.');await run('DELETE FROM folio_terminals WHERE device_id=?',[deviceId]);return true;}
module.exports.releaseSeries=releaseSeries;
