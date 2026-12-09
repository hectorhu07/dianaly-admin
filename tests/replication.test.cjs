const {test}=require('node:test');
const assert=require('node:assert/strict');
process.env.DB_NAME='dianaly_web_test';
const {pool,configure}=require('../apps/api/src/database/mysql.cjs');
const replication=require('../apps/api/src/database/replication.cjs');

test('replicación exige la versión anterior y no pisa cambios simultáneos',async()=>{
 const connection=await pool.getConnection();
 try{
  await configure(connection);await connection.beginTransaction();
  const table=replication.tables.find(item=>item.name==='products');
  const [found]=await connection.query('SELECT '+table.columns.map(column=>'`'+column.name+'`').join(',')+' FROM products LIMIT 1');
  assert.ok(found.length,'La base de pruebas debe tener un producto');
  const before=found[0],after={...before,price:Number(before.price)+1};
  await replication.apply(connection,[{table:'products',key:[before.id],beforeHash:replication.digest(table,before),row:after}]);
  const [updated]=await connection.query('SELECT price FROM products WHERE id=?',[before.id]);
  assert.equal(Number(updated[0].price),Number(after.price));
  await assert.rejects(replication.apply(connection,[{table:'products',key:[before.id],beforeHash:replication.digest(table,before),row:before}]),/Conflicto de sincronización/);
 }finally{await connection.rollback();connection.release();await pool.end();}
});
