const {chromium}=require('@playwright/test'),mysql=require('mysql2/promise'),assert=require('node:assert/strict');
(async()=>{const executable=process.env.PLAYWRIGHT_CHROMIUM_PATH;const browser=await chromium.launch({headless:true,...(executable?{executablePath:executable}:{})});let db;const ids={};
try{const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())});await page.addInitScript(()=>{window.print=()=>{};});await page.goto(process.env.TEST_WEB_URL||'http://127.0.0.1:3000');await page.getByPlaceholder('Tu usuario').fill(process.env.ADMIN_USERNAME);await page.getByPlaceholder('Tu contraseña').fill(process.env.ADMIN_PASSWORD);await page.getByRole('button',{name:'Entrar',exact:true}).click();await page.getByText('Ingresos netos de hoy',{exact:true}).waitFor();
for(const name of ['Inventario','Ventas','Apartados','Colegiaturas','Reportes','Corte de caja','Clientes','Sucursales','Usuarios','Resumen']){await page.locator('.sidebar').getByRole('button',{name,exact:true}).click();await page.waitForTimeout(250);console.log('Pantalla OK:',name);}
const tag='BROWSER-'+Date.now();
ids.customer=await page.evaluate(async name=>(await window.pos.addCustomer({name})).id,tag);
await page.evaluate(async sku=>window.pos.addProduct({name:'Brocha web prueba',sku,price:100,stock:10,low_stock:2,category:'Maquillaje',branchId:1}),tag);
const products=await page.evaluate(()=>window.pos.listProducts(1));ids.product=products.find(p=>p.sku===tag).id;
ids.sale=(await page.evaluate(async id=>window.pos.createSale({items:[{id,quantity:1}],payment:'Tarjeta',branchId:1}),ids.product)).id;
await page.locator('.sidebar').getByRole('button',{name:'Ventas',exact:true}).click();await page.getByText('BR-'+String(ids.sale).padStart(4,'0'),{exact:true}).first().waitFor();
await page.evaluate(async saleId=>window.pos.printReceipt({saleId}),ids.sale);await page.waitForTimeout(300);const ticket=page.frames().find(frame=>frame.url()==='about:srcdoc');assert.ok(ticket);assert.match(await ticket.locator('body').innerText(),/Brocha web prueba/);
await page.locator('.sidebar').getByRole('button',{name:'Punto de venta',exact:true}).click();await page.getByPlaceholder(/Buscar producto o escanear/).fill('Brocha web prueba');await page.waitForTimeout(300);await page.screenshot({path:'/tmp/dianaly-admin-verified.png',fullPage:true});
assert.deepEqual(errors,[]);console.log('Navegador OK: login, 10 módulos, venta, ticket HTML y buscador POS sin errores.');
await page.evaluate(async id=>window.pos.adminDeleteSale(id),ids.sale);ids.sale=null;
}finally{db=await mysql.createConnection(require('../apps/api/src/database/mysql.cjs').options());
if(ids.product){await db.query('DELETE FROM stock_movements WHERE product_id=?',[ids.product]);await db.query('DELETE FROM branch_stock WHERE product_id=?',[ids.product]);await db.query('DELETE FROM products WHERE id=?',[ids.product]);}if(ids.customer)await db.query('DELETE FROM customers WHERE id=?',[ids.customer]);await db.end();await require('../apps/api/src/database/mysql.cjs').pool.end();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
