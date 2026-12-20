const {test,after}=require('node:test');const assert=require('node:assert/strict');
process.env.DB_NAME='dianaly_web_test';
const {PosService}=require('../apps/api/dist/pos.service.js');const service=new PosService();
const {pool}=require('../apps/api/dist/database/mysql.cjs');
const analytics=require('../apps/api/dist/domain/analytics.cjs');
after(async()=>{await pool.end();});
const counts=async()=>Object.fromEntries(await Promise.all(['sales','sale_items','branch_stock','products','customers','layaways'].map(async t=>[t,(await pool.query(`SELECT COUNT(*) n FROM ${t}`))[0][0].n])));

test('el análisis de ventas cuadra con SQL y no modifica datos',async()=>{
 const login=await service.invoke('auth:login',{username:process.env.ADMIN_USERNAME,password:process.env.ADMIN_PASSWORD}),token=login.sessionToken;
 const before=await counts();
 for(const days of [7,30,90,365,'all']){
  const {result}=await service.invoke('analytics:overview',{days,branchId:'all'},token);
  assert.ok(result.period.from<=result.period.to);
  const [[sql]]=await pool.query("SELECT COUNT(*) n,COALESCE(SUM(total),0) t FROM sales WHERE status='completed' AND DATE(created_at) BETWEEN ? AND ?",[result.period.from,result.period.to]);
  assert.equal(result.kpis.current.tickets,Number(sql.n),'tickets '+days);
  assert.ok(Math.abs(result.kpis.current.gross-Number(sql.t))<0.01,'venta '+days);
  assert.equal(result.heatmap.cells.reduce((n,c)=>n+c.tickets,0),result.kpis.current.tickets);
  assert.equal(result.byHour.reduce((n,h)=>n+h.tickets,0),result.kpis.current.tickets);
  assert.ok(Array.isArray(result.insights));
 }
 const branch=(await pool.query('SELECT id FROM branches ORDER BY id LIMIT 1'))[0][0];
 if(branch){const {result}=await service.invoke('analytics:overview',{days:30,branchId:branch.id},token);const [[sql]]=await pool.query("SELECT COUNT(*) n FROM sales WHERE status='completed' AND branch_id=? AND DATE(created_at) BETWEEN ? AND ?",[branch.id,result.period.from,result.period.to]);assert.equal(result.kpis.current.tickets,Number(sql.n));}
 await assert.rejects(service.invoke('analytics:overview',{days:12},token),/Periodo no válido/);
 assert.deepEqual(await counts(),before);
});

test('las consultas del análisis corren en una conexión estricta de MySQL',async()=>{
 const connection=await pool.getConnection();
 try{await connection.query("SET SESSION sql_mode='ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES'");const raw=await analytics.load(connection);assert.ok(Array.isArray(raw.sales));const result=analytics.analyze(raw,{days:'all'});assert.ok(result.kpis.current.tickets>=0);}
 finally{connection.release();}
});
