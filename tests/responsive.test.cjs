const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium}=require('@playwright/test');
const user={id:1,name:'Administración de prueba',username:'demo',role:'admin',branchId:1};
const products=[{id:1,name:'Paleta de sombras con nombre largo para comprobar el ancho',category:'Maquillaje',sku:'PRUEBA-001',price:250,stock:12,low_stock:5,color:'#dca6b4',brand:'Marca de prueba',tone:'Rosa',unit_measure:'pzas.'}];
const account={id:602,customer_id:1,branch_id:1,customer_name:'Clienta de prueba con nombre largo',branch_name:'Francisco de Montejo',phone:'',total:555,original_amount:555,balance:277,status:'recovery_pending',created_at:'2026-11-27 13:29:56',sale_id:246,units:2};
const dashboard={today:{total:1483,transactions:12},unitsSold:12,low:1,recent:[],week:['vie','sáb','dom','lun','mar','mié','jue'].map((label,i)=>({label,total:i===5?1483:0})),topProducts:[],pendingCustomers:[]};
const report={total:1483,transactions:12,discounts:0,returned:0,byMethod:[]};
const dataset={methods:[],products:[],customers:[],payments:[],returns:[],daily:[],warehouse:[],totals:{}};
async function mock(route){const op=decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1));let data=[];
 switch(op){case 'auth:session':case 'auth:login':data=user;break;case 'products:list':data=products;break;case 'branches:list':data=[{id:1,name:'Francisco de Montejo',active:1,is_default:1}];break;case 'dashboard:get':data=dashboard;break;case 'users:list':data=[{...user,display_name:user.name,active:1}];break;case 'customers:list':data=[{id:1,name:account.customer_name,active:1}];break;case 'credits:list':case 'layaways:list':data=[account];break;case 'credits:detail':case 'layaways:detail':data={...account,items:[],payments:[]};break;case 'reports:get':case 'sales:cut':data=report;break;case 'reports:dataset':data=dataset;break;case 'sync:state':data={server_id:'responsive-test',revision:1};break;}
 await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data})});}
async function noPageOverflow(page,context){const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(size.width<=page.viewportSize().width+1&&size.scroll<=page.viewportSize().width+1,`${context}: página ${size.scroll}px / pantalla ${size.width}px`);}
test('admin responsive con RPC simulado: menú, módulos, cuentas y formularios',{skip:!process.env.TEST_WEB_URL},async()=>{
 const browser=await chromium.launch({headless:true});
 try{for(const width of [320,390,768,1024,1440]){
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width<600,hasTouch:width<1024});page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>errors.push(e.message));let loggedIn=false;await page.route('**/api/rpc/**',async route=>{const op=decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1));if(op==='auth:session'&&!loggedIn)return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:null})});if(op==='auth:login')loggedIn=true;return mock(route);});
  await page.goto(process.env.TEST_WEB_URL||'http://127.0.0.1:3401');await page.getByRole('heading',{name:'Iniciar sesión'}).waitFor();await noPageOverflow(page,`${width} inicio de sesión`);
  await page.getByPlaceholder('Tu usuario').fill('demo');await page.getByPlaceholder('Tu contraseña').fill('solo-prueba-responsive');await page.getByRole('button',{name:'Entrar',exact:true}).click();await page.getByText('Ingresos netos de hoy',{exact:true}).waitFor();
  await noPageOverflow(page,`${width} Resumen`);
  for(const label of ['Inventario','Ventas','Apartados','Colegiaturas','Reportes','Corte de caja','Clientes','Sucursales','Usuarios','Punto de venta']){
   if(width<1024){await page.getByRole('button',{name:'Abrir menú',exact:true}).click();await page.getByRole('dialog',{name:'Menú principal'}).waitFor();}
   await page.locator('.sidebar').getByRole('button',{name:label,exact:true}).click();await page.waitForTimeout(80);await noPageOverflow(page,`${width} ${label}`);console.log(width,label);
   if(width<1024){assert.equal(await page.locator('.sidebar').getAttribute('aria-hidden'),'true');assert.equal(await page.locator('main').getAttribute('inert'),null);}
   if(label==='Inventario'){
    await page.getByRole('button',{name:'Agregar producto',exact:true}).click();await page.locator('.modal-backdrop').waitFor();await noPageOverflow(page,`${width} formulario producto`);
    const box=await page.locator('.modal-backdrop>form').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1,JSON.stringify(box));await page.locator('.modal-backdrop .modal-head button').click();
   }
   if(label==='Punto de venta'){
    await page.getByPlaceholder(/Buscar producto o escanear/).fill('Paleta');await page.locator('.pos-search-results button').first().click();
    await page.locator('.register-cart-item').waitFor();if(width<1024)assert.equal(await page.locator('.checkout-btn').evaluate(el=>getComputedStyle(el).position),'static');await noPageOverflow(page,`${width} POS con producto`);
   }
   if(label==='Colegiaturas'||label==='Apartados'){
    await page.getByRole('button',{name:'Ver pendientes de revisión',exact:true}).click();await page.locator('.credit-row').first().click();await noPageOverflow(page,`${width} detalle ${label}`);
    await page.getByRole('button',{name:'Confirmar saldo y habilitar abonos',exact:true}).click();await page.getByRole('heading',{name:'Confirmar saldo de partida'}).waitFor();await noPageOverflow(page,`${width} validar saldo ${label}`);
   }
  }
  if(width===390)await page.screenshot({path:'/tmp/dianaly-responsive-pos.png',fullPage:true});
  if(width<1024){await page.getByRole('button',{name:'Abrir menú',exact:true}).click();await page.keyboard.press('Escape');assert.equal(await page.locator('.sidebar').getAttribute('aria-hidden'),'true');}
  assert.deepEqual(errors,[]);await page.close();console.log(`OK ${width}px: módulos, detalle de cuentas y formulario sin desbordar`);
 }}finally{await browser.close();}
});
test('calendario y menú caben en un teléfono horizontal',{skip:!process.env.TEST_WEB_URL},async()=>{
 const browser=await chromium.launch({headless:true});try{
  const page=await browser.newPage({viewport:{width:844,height:390},isMobile:true,hasTouch:true});await page.route('**/api/rpc/**',mock);await page.goto(process.env.TEST_WEB_URL);await page.getByText('Ingresos netos de hoy',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Abrir menú',exact:true}).click();await page.locator('.sidebar').getByRole('button',{name:'Ventas',exact:true}).click();
  await page.locator('.date-field-trigger').first().click();const calendar=page.locator('.date-calendar');await calendar.waitFor();const box=await calendar.boundingBox();assert.ok(box.y>=0&&box.y+box.height<=391&&box.x>=0&&box.x+box.width<=845,JSON.stringify(box));await noPageOverflow(page,'844x390 calendario');await page.keyboard.press('Escape');await page.close();
 }finally{await browser.close();}
});
