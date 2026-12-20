import { Injectable, BadRequestException, UnauthorizedException, NotFoundException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { validateInput } from './validate';
const { pool, configure, context } = require('./database/mysql.cjs');
const {claimSeries,releaseSeries}=require('./database/folios.cjs');
const replication=require('./database/replication.cjs');
const syncActivity=require('./database/sync-activity.cjs');
const analytics=require('./domain/analytics.cjs');
const { handlers, publicUser } = require('./domain/pos.cjs');
const readOperations=new Set(['auth:session','branches:list','customers:list','customers:history','products:list','sales:detail','sales:list','sales:cut','sales:cut:movements','layaways:list','layaways:detail','layaways:receipt','credits:list','credits:detail','movements:list','users:list','returns:list','reports:get','reports:dataset','dashboard:get','payments:detail','web:receipt','web:payment-receipt','sync:state','sync:summary','sync:snapshot','sync:activity','analytics:overview']);
@Injectable()
export class PosService {
 private readonly logger = new Logger(PosService.name);
 // The Sincronización page is informative: a failure recording it must never block a register's sync.
 private async trackSync(connection:any,deviceId:string|undefined,inserted:any[]|null){try{await syncActivity.touch(connection,deviceId,{uploaded:!!inserted});if(inserted)await syncActivity.recordArrivals(connection,deviceId,inserted);}catch(error:any){this.logger.warn('No se registró la actividad de sincronización: '+(error?.message||error));}}
 async health() { await pool.query('SELECT 1'); return {status:'ok',database:'mysql'}; }
 async syncInfo(){const [rows]=await pool.query('SELECT server_id,revision,reset_epoch,updated_at FROM web_sync_state WHERE id=1');return {...rows[0],protocol:1};}
 async invoke(operation:string,data:any,token?:string,requestKey?:string,expectedServerId?:string,terminal?:{deviceId:string},trustedDevice=false) {
  validateInput(operation,data);
  if(!handlers.has(operation)&&!['sync:state','sync:summary','sync:claim-series','sync:release-series','sync:snapshot','sync:apply','sync:activity','sync:device:rename','analytics:overview'].includes(operation)) throw new NotFoundException('Operación no disponible.');
  if(operation==='auth:login'&&(!data||typeof data.username!=='string'||typeof data.password!=='string'||data.username.length>64||data.password.length>256))throw new BadRequestException('Revisa tus datos de acceso.');
  const connection=await pool.getConnection();
  let begun=false;
  try {
   await configure(connection);
   let user=null;
   const tokenHash=token?createHash('sha256').update(token).digest('hex'):null;
   if(tokenHash){const [found]=await connection.query('SELECT u.* FROM web_sessions ws JOIN users u ON u.id=ws.user_id WHERE ws.token_hash=? AND ws.expires_at>CURRENT_TIMESTAMP AND u.active=1',[tokenHash]);if(found[0])user=publicUser(found[0]);}
   if(trustedDevice){if(!['sync:snapshot','sync:apply'].includes(operation))throw new ForbiddenException('Operación no permitida para este equipo.');const [admins]=await connection.query("SELECT * FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1");if(!admins[0])throw new ForbiddenException('No hay una cuenta administradora activa.');user=publicUser(admins[0]);}
   if(!user&&!['auth:login','auth:session','auth:logout'].includes(operation))throw new UnauthorizedException('Inicia sesión para continuar.');
   if(['sync:snapshot','sync:apply'].includes(operation)&&(!terminal||user?.role!=='admin'))throw new ForbiddenException('La sincronización requiere la cuenta administradora del equipo.');
   await connection.beginTransaction();begun=true;
   if(expectedServerId){const [info]=await connection.query('SELECT server_id FROM web_sync_state WHERE id=1');if(info[0]?.server_id!==expectedServerId)throw new ConflictException('El servidor cambió. Revisa la conexión antes de reenviar movimientos.');}
   const writing=!readOperations.has(operation);
   // One shared row serializes mutations, preserving stock/balances and the common folio sequence.
   if(writing)await connection.query('SELECT next_value FROM folio_sequence WHERE id=1 FOR UPDATE');
   const idempotent=writing&&!operation.startsWith('auth:');
   const requestHash=createHash('sha256').update(JSON.stringify([operation,data??null])).digest('hex');
   if(idempotent){
    if(!requestKey||!/^[a-f0-9-]{36}$/i.test(requestKey))throw new BadRequestException('Falta una referencia válida de la operación.');
    const [previous]=await connection.query('SELECT request_hash,response FROM web_operations WHERE user_id=? AND request_key=?',[user.id,requestKey]);
    if(previous[0]){if(previous[0].request_hash!==requestHash)throw new ConflictException('La referencia ya se utilizó para otra operación.');await connection.commit();return {result:typeof previous[0].response==='string'?JSON.parse(previous[0].response):previous[0].response};}
   }
   const store:any={connection,user,lastInsertId:0,origin:terminal?'desktop':'web',deviceId:terminal?.deviceId,requestedFolio:data?.__folio,terminalSale:!!terminal&&operation==='sales:create'&&!!data?.__offlineSnapshot};
   if(store.terminalSale){
    if(data.creditEnabled)throw new BadRequestException('El crédito requiere una operación online.');
    for(const item of data.items||[]){if(!item.custom){const [exists]=await connection.query('SELECT id FROM products WHERE id=?',[Number(item.id)]);if(!exists.length){item.custom=true;item.name=String(item.name||'Producto histórico');}}}
   }
   let result:any;
   if(operation==='sync:snapshot'){result=await replication.snapshot(connection);if(trustedDevice)await this.trackSync(connection,terminal?.deviceId,null);}
   else if(operation==='sync:apply'){const inserted:any[]=[];try{result=await replication.apply(connection,data?.changes,inserted);}catch(error:any){if(error.message?.startsWith('Conflicto de sincronización'))throw new ConflictException(error.message);throw error;}if(trustedDevice)await this.trackSync(connection,terminal?.deviceId,inserted);}
   else if(operation==='sync:activity'){if(user.role!=='admin')throw new ForbiddenException('Esta acción requiere administración.');result=await syncActivity.activity(connection);}
   else if(operation==='analytics:overview'){if(user.role!=='admin')throw new ForbiddenException('Esta acción requiere administración.');const days=data?.days==='all'?'all':Number(data?.days||30);if(days!=='all'&&![7,30,90,365].includes(days))throw new BadRequestException('Periodo no válido.');const branchId=data?.branchId==null||data?.branchId==='all'?null:Number(data.branchId);if(branchId!==null&&!Number.isInteger(branchId))throw new BadRequestException('Sucursal no válida.');result=analytics.analyze(await analytics.load(connection),{days,branchId});}
   else if(operation==='sync:device:rename'){if(user.role!=='admin')throw new ForbiddenException('Esta acción requiere administración.');try{result=await syncActivity.renameDevice(connection,data?.deviceId,data?.name);}catch(error:any){throw new BadRequestException(error.message);}}
   else if(operation==='sync:claim-series')result=await context.run(store,()=>claimSeries(data?.branchId,terminal?.deviceId,user));
   else if(operation==='sync:release-series')result=await context.run(store,()=>releaseSeries(data?.branchId,terminal?.deviceId,data?.next,user));
   else if(operation==='sync:state')result=(await connection.query('SELECT server_id,revision,updated_at FROM web_sync_state WHERE id=1'))[0][0];
   else if(operation==='sync:summary'){
    if(user.role!=='admin')throw new ForbiddenException('Esta acción requiere administración.');
    result=(await connection.query('SELECT (SELECT COUNT(*) FROM products) products,(SELECT COUNT(*) FROM sales) sales,(SELECT COUNT(*) FROM customers) customers,(SELECT COUNT(*) FROM layaways) layaways,(SELECT COUNT(*) FROM credit_accounts) credits'))[0][0];
   }else result=await context.run(store,()=>handlers.get(operation)({},data));
   let sessionToken:string|undefined;
   if(store.issuedFolio&&result&&typeof result==='object')result={...result,folio:store.issuedFolio};
   if(store.terminalSale&&result?.id){
    const occurred=Date.parse(data.__occurredAt);if(!Number.isFinite(occurred)||occurred>Date.now()+300000||occurred<Date.now()-31*86400000)throw new BadRequestException('Fecha de venta offline no válida.');
    const local=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Merida',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(occurred);
    await connection.query('UPDATE sales SET created_at=? WHERE id=?',[local,result.id]);await connection.query('UPDATE stock_movements SET created_at=? WHERE sale_id=?',[local,result.id]);
   }
   if(operation==='auth:login'){
    sessionToken=randomBytes(32).toString('hex');
    if(tokenHash)await connection.query('DELETE FROM web_sessions WHERE token_hash=?',[tokenHash]);
    await connection.query('DELETE FROM web_sessions WHERE expires_at<CURRENT_TIMESTAMP');
    await connection.query('INSERT INTO web_sessions(token_hash,user_id,expires_at) VALUES(?,?,DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 8 HOUR))',[createHash('sha256').update(sessionToken).digest('hex'),store.user.id]);
   }
   if(operation==='auth:logout'&&tokenHash)await connection.query('DELETE FROM web_sessions WHERE token_hash=?',[tokenHash]);
   if(idempotent)await connection.query('UPDATE web_sync_state SET revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=1');
   if(idempotent)await connection.query('INSERT INTO web_operations(user_id,request_key,request_hash,response) VALUES(?,?,?,?)',[user.id,requestKey,requestHash,JSON.stringify(result??null)]);
   await connection.commit();begun=false;
   return {result:result??null,sessionToken};
  } catch(error:any) {
   if(begun)await connection.rollback();
   if(error.getStatus)throw error;
   if(error.code){this.logger.error(`${operation}: ${error.code} ${error.message} ${error.queryContext||''}`);throw new BadRequestException(error.code==='ER_DUP_ENTRY'?'Ya existe un registro con esos datos.':'No se pudo completar la operación. Intenta de nuevo.');}
   throw new BadRequestException(error.message||'No se pudo completar la operación.');
  } finally { connection.release(); }
 }
}
