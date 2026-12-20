// Read-only sales analysis for the "Análisis" page. load() only runs SELECTs; analyze() is a pure
// function over plain rows, so the same code runs on MySQL rows and on a SQLite copy in tests.
const DAY=86400000;
const WEEKDAYS=['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
const round=(n,d=2)=>{const f=10**d;return Math.round((Number(n)||0)*f)/f;};
const dateOf=text=>String(text||'').slice(0,10);
const parseDay=day=>Date.UTC(+day.slice(0,4),+day.slice(5,7)-1,+day.slice(8,10));
const dayString=ms=>new Date(ms).toISOString().slice(0,10);
const addDays=(day,n)=>dayString(parseDay(day)+n*DAY);
const daysBetween=(a,b)=>Math.round((parseDay(b)-parseDay(a))/DAY);
const normalize=name=>String(name||'Sin nombre').trim().replace(/\s+/g,' ').toUpperCase();
const COURSE=/DIPLOMADO|CURSO|COLEGIATURA|MASTERCLASS|MASTER CLASS|TALLER|CLASE|INSCRIPCI|SEMINARIO|CERTIFICACI/;
const PAYMENT_LINE=/^(ABONO|ANTICIPO|PAGO|LIQUIDACI)/;
const kindOf=name=>COURSE.test(name)?'Cursos y diplomados':PAYMENT_LINE.test(name)?'Abonos y pagos capturados':'Productos';
const meridaToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Merida'}).format(new Date());

async function load(db,{historyDays=400}={}){
 const since=addDays(meridaToday(),-historyDays)+' 00:00:00';
 const q=async(sql,params=[])=>(await db.query(sql,params))[0];
 const [sales,items,payments,returns,products,stock,customers,users,branches,layaways,credits]=await Promise.all([
  q('SELECT id,total,payment,created_at,status,discount,branch_id,customer_id,sold_by FROM sales WHERE created_at>=?',[since]),
  q('SELECT i.sale_id,i.product_id,i.quantity,i.price,i.product_name FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE s.created_at>=?',[since]),
  q('SELECT p.sale_id,p.method,p.amount FROM sale_payments p JOIN sales s ON s.id=p.sale_id WHERE s.created_at>=?',[since]),
  q('SELECT sale_id,branch_id,amount,created_at FROM sales_returns WHERE created_at>=?',[since]),
  q('SELECT id,name,brand,price,low_stock FROM products'),
  q('SELECT branch_id,product_id,stock FROM branch_stock'),
  q('SELECT id,name FROM customers'),
  q('SELECT id,display_name FROM users'),
  q('SELECT id,name,active FROM branches'),
  q('SELECT branch_id,balance,status FROM layaways'),
  q('SELECT branch_id,balance,status FROM credit_accounts'),
 ]);
 return {sales,items,payments,returns,products,stock,customers,users,branches,layaways,credits};
}

function analyze(raw,{days=30,branchId=null,today=meridaToday()}={}){
 const inBranch=row=>branchId==null||Number(row.branch_id)===Number(branchId);
 const completed=raw.sales.filter(s=>s.status==='completed'&&inBranch(s));
 const firstDay=completed.reduce((min,s)=>dateOf(s.created_at)<min?dateOf(s.created_at):min,today);
 const all=!days||days==='all';
 const from=all?firstDay:addDays(today,-(Number(days)-1)),span=daysBetween(from,today)+1;
 const prevFrom=all?null:addDays(from,-span),prevTo=all?null:addDays(from,-1);
 const within=(day,a,b)=>day>=a&&day<=b;
 const period=completed.filter(s=>within(dateOf(s.created_at),from,today));
 const previous=all?[]:completed.filter(s=>within(dateOf(s.created_at),prevFrom,prevTo));
 const returnsIn=(a,b)=>raw.returns.filter(r=>inBranch(r)&&within(dateOf(r.created_at),a,b));
 const itemsBySale=new Map();for(const item of raw.items){const list=itemsBySale.get(item.sale_id)||[];list.push(item);itemsBySale.set(item.sale_id,list);}
 const productById=new Map(raw.products.map(p=>[Number(p.id),p]));
 const users=new Map(raw.users.map(u=>[Number(u.id),u.display_name]));
 const customers=new Map(raw.customers.map(c=>[Number(c.id),c.name]));

 // Each line's share of what the ticket really charged, so a general discount is spread across its lines.
 const lines=sales=>sales.flatMap(sale=>{const list=itemsBySale.get(sale.id)||[];const gross=list.reduce((a,i)=>a+Number(i.quantity)*Number(i.price),0);const factor=gross>0?Number(sale.total)/gross:0;
  return list.map(i=>{const name=normalize(i.product_name||productById.get(Number(i.product_id))?.name);const product=productById.get(Number(i.product_id));
   return {sale,name,kind:kindOf(name),productId:i.product_id==null?null:Number(i.product_id),manual:i.product_id==null,brand:product?.brand?String(product.brand).trim().toUpperCase()||null:null,quantity:Number(i.quantity),revenue:Number(i.quantity)*Number(i.price)*factor};});});

 const kpis=(sales,a,b)=>{
  const gross=sales.reduce((n,s)=>n+Number(s.total),0),refunds=a?returnsIn(a,b).reduce((n,r)=>n+Number(r.amount),0):0;
  const pieces=sales.reduce((n,s)=>n+(itemsBySale.get(s.id)||[]).reduce((m,i)=>m+Number(i.quantity),0),0);
  const discount=sales.reduce((n,s)=>n+Number(s.discount||0),0),tickets=sales.length;
  return {net:round(gross-refunds),gross:round(gross),refunds:round(refunds),tickets,average:tickets?round(gross/tickets):0,pieces,piecesPerTicket:tickets?round(pieces/tickets,1):0,discount:round(discount),discountShare:gross+discount>0?round(discount/(gross+discount)*100,1):0};
 };
 const current=kpis(period,from,today),before=all?null:kpis(previous,prevFrom,prevTo);
 const cancelled=raw.sales.filter(s=>s.status==='cancelled'&&inBranch(s)&&within(dateOf(s.created_at),from,today));

 // Month projection by run rate, independent of the selected period.
 const monthStart=today.slice(0,8)+'01',elapsed=daysBetween(monthStart,today)+1,monthDays=new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7),0)).getUTCDate();
 const monthSales=kpis(completed.filter(s=>within(dateOf(s.created_at),monthStart,today)),monthStart,today).net;
 const lastMonthStart=addDays(monthStart,-1).slice(0,8)+'01',lastMonthEnd=addDays(monthStart,-1);
 const lastMonth=kpis(completed.filter(s=>within(dateOf(s.created_at),lastMonthStart,lastMonthEnd)),lastMonthStart,lastMonthEnd).net;
 const projection={monthToDate:monthSales,projected:round(monthSales/elapsed*monthDays),elapsed,monthDays,lastMonth,month:today.slice(0,7)};

 // Daily trend with a trailing 7-day average (computed over real history, so the first days are not cut short).
 const dailyNet=new Map();for(const s of completed){const d=dateOf(s.created_at);dailyNet.set(d,(dailyNet.get(d)||0)+Number(s.total));}
 for(const r of raw.returns.filter(inBranch)){const d=dateOf(r.created_at);dailyNet.set(d,(dailyNet.get(d)||0)-Number(r.amount));}
 const dailyTickets=new Map();for(const s of completed){const d=dateOf(s.created_at);dailyTickets.set(d,(dailyTickets.get(d)||0)+1);}
 const daily=[];for(let d=from;d<=today;d=addDays(d,1)){let sum=0,count=0;for(let k=6;k>=0;k--){const day=addDays(d,-k);if(day<firstDay)continue;sum+=dailyNet.get(day)||0;count++;}daily.push({day:d,net:round(dailyNet.get(d)||0),tickets:dailyTickets.get(d)||0,average7:count?round(sum/count):0});}

 // When people buy: weekday × hour.
 const heat=new Map();let minHour=23,maxHour=0;
 for(const s of period){const date=new Date(parseDay(dateOf(s.created_at))),weekday=date.getUTCDay(),hour=Number(String(s.created_at).slice(11,13));minHour=Math.min(minHour,hour);maxHour=Math.max(maxHour,hour);const k=weekday+':'+hour,cell=heat.get(k)||{weekday,hour,tickets:0,net:0};cell.tickets++;cell.net+=Number(s.total);heat.set(k,cell);}
 const heatmap={hours:period.length?Array.from({length:maxHour-minHour+1},(_,i)=>minHour+i):[],weekdays:[1,2,3,4,5,6,0].map(i=>({index:i,name:WEEKDAYS[i]})),cells:[...heat.values()].map(c=>({...c,net:round(c.net)}))};
 const weekdayTotals=[1,2,3,4,5,6,0].map(i=>{const list=period.filter(s=>new Date(parseDay(dateOf(s.created_at))).getUTCDay()===i);const occurrences=daily.filter(d=>new Date(parseDay(d.day)).getUTCDay()===i).length||1;return {weekday:WEEKDAYS[i],net:round(list.reduce((n,s)=>n+Number(s.total),0)),perDay:round(list.reduce((n,s)=>n+Number(s.total),0)/occurrences),tickets:list.length};});

 // Products, mix, brands.
 const periodLines=lines(period);
 const byProduct=new Map();for(const l of periodLines){const p=byProduct.get(l.name)||{name:l.name,kind:l.kind,revenue:0,units:0,tickets:new Set(),manual:0,catalog:0};p.revenue+=l.revenue;p.units+=l.quantity;p.tickets.add(l.sale.id);l.manual?p.manual++:p.catalog++;byProduct.set(l.name,p);}
 const productList=[...byProduct.values()].map(p=>({name:p.name,kind:p.kind,revenue:round(p.revenue),units:p.units,tickets:p.tickets.size,manualShare:round(p.manual/(p.manual+p.catalog)*100,0)})).sort((a,b)=>b.revenue-a.revenue);
 const totalLineRevenue=productList.reduce((n,p)=>n+p.revenue,0);
 const mix=['Productos','Cursos y diplomados','Abonos y pagos capturados'].map(kind=>{const list=periodLines.filter(l=>l.kind===kind);return {kind,revenue:round(list.reduce((n,l)=>n+l.revenue,0)),units:list.reduce((n,l)=>n+l.quantity,0)};}).filter(m=>m.revenue>0||m.units>0);
 const brandTotals=new Map();for(const l of periodLines.filter(l=>l.kind==='Productos')){const key=l.brand||(l.manual?'Captura manual':'Sin marca');brandTotals.set(key,(brandTotals.get(key)||0)+l.revenue);}
 const brandsSorted=[...brandTotals].map(([brand,revenue])=>({brand,revenue:round(revenue)})).sort((a,b)=>b.revenue-a.revenue);
 const namedBrands=brandsSorted.filter(b=>!['Captura manual','Sin marca'].includes(b.brand));
 const brands=[...namedBrands.slice(0,8),...(namedBrands.length>8?[{brand:'Otras marcas',revenue:round(namedBrands.slice(8).reduce((n,b)=>n+b.revenue,0)),other:true}]:[]),...brandsSorted.filter(b=>['Captura manual','Sin marca'].includes(b.brand)).map(b=>({...b,other:true}))];
 const manualLines=periodLines.filter(l=>l.manual&&l.kind==='Productos'),productLines=periodLines.filter(l=>l.kind==='Productos');
 const capture={manualLines:manualLines.length,lines:productLines.length,manualRevenue:round(manualLines.reduce((n,l)=>n+l.revenue,0)),share:productLines.length?round(manualLines.length/productLines.length*100,0):0,top:[...new Map(manualLines.map(l=>[l.name,0])).keys()].map(name=>({name,revenue:round(manualLines.filter(l=>l.name===name).reduce((n,l)=>n+l.revenue,0)),units:manualLines.filter(l=>l.name===name).reduce((n,l)=>n+l.quantity,0)})).sort((a,b)=>b.revenue-a.revenue).slice(0,8)};

 // Price vs volume: what is cheap but sells a lot, what is expensive and still moves.
 const median=list=>{if(!list.length)return 0;const v=[...list].sort((x,y)=>x-y),m=Math.floor(v.length/2);return v.length%2?v[m]:(v[m-1]+v[m])/2;};
 const priced=productList.filter(p=>p.kind==='Productos'&&p.units>0).map(p=>({name:p.name,units:p.units,revenue:p.revenue,price:round(p.revenue/p.units),tickets:p.tickets}));
 const medianPrice=round(median(priced.map(p=>p.price))),medianUnits=median(priced.map(p=>p.units));
 const quadrantOf=p=>p.price<=medianPrice?(p.units>medianUnits?'Baratos que se venden mucho':'Baratos de poca salida'):(p.units>medianUnits?'Caros que se venden bien':'Caros de poca salida');
 const priceVolume={medianPrice,medianUnits,points:priced.map(p=>({...p,quadrant:quadrantOf(p)})).sort((x,y)=>y.units-x.units).slice(0,150),
  quadrants:['Baratos que se venden mucho','Caros que se venden bien','Baratos de poca salida','Caros de poca salida'].map(q=>{const list=priced.filter(p=>quadrantOf(p)===q);return {quadrant:q,products:list.length,units:list.reduce((n,p)=>n+p.units,0),revenue:round(list.reduce((n,p)=>n+p.revenue,0))};}),
  cheapPopular:priced.filter(p=>p.price<=medianPrice).sort((x,y)=>y.units-x.units||y.revenue-x.revenue).slice(0,8),
  premiumMovers:priced.filter(p=>p.price>medianPrice).sort((x,y)=>y.units-x.units||y.revenue-x.revenue).slice(0,8)};
 // Hour of day and weekday, as simple bars.
 const byHour=heatmap.hours.map(hour=>{const list=period.filter(s=>Number(String(s.created_at).slice(11,13))===hour);return {hour,tickets:list.length,net:round(list.reduce((n,s)=>n+Number(s.total),0))};});

 // Pareto / ABC.
 let running=0;const curve=productList.map((p,i)=>{running+=p.revenue;return {rank:i+1,share:totalLineRevenue>0?round(running/totalLineRevenue*100,1):0};});
 const reach=target=>{const hit=curve.find(c=>c.share>=target);return hit?hit.rank:productList.length;};
 const a=reach(80),b=reach(95);
 const pareto={products:productList.length,a,b:b-a,c:Math.max(0,productList.length-b),aShare:productList.length?round(a/productList.length*100,1):0,curve:curve.length>200?curve.filter((_,i)=>i%Math.ceil(curve.length/200)===0||i===curve.length-1):curve};

 // Market basket: products bought on the same ticket.
 const baskets=period.map(s=>[...new Set((itemsBySale.get(s.id)||[]).map(i=>normalize(i.product_name||productById.get(Number(i.product_id))?.name)).filter(n=>kindOf(n)!=='Abonos y pagos capturados'))]).filter(list=>list.length);
 const single=new Map(),pairs=new Map();for(const list of baskets){for(const n of list)single.set(n,(single.get(n)||0)+1);for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){const [x,y]=[list[i],list[j]].sort(),k=x+'\u0000'+y;pairs.set(k,(pairs.get(k)||0)+1);}}
 const N=baskets.length;
 const basket={tickets:N,multiItem:baskets.filter(l=>l.length>1).length,pairs:[...pairs].filter(([,n])=>n>=2).map(([k,n])=>{const [x,y]=k.split('\u0000');const cx=single.get(x),cy=single.get(y);return {a:x,b:y,together:n,confidence:round(n/Math.min(cx,cy)*100,0),lift:round(n*N/(cx*cy),1)};}).sort((p,q)=>q.together-p.together||q.lift-p.lift).slice(0,12)};

 // Customers: recency / frequency / money over the last 365 days.
 const yearAgo=addDays(today,-364),identified=new Map();
 for(const s of completed.filter(s=>s.customer_id!=null&&dateOf(s.created_at)>=yearAgo)){const c=identified.get(Number(s.customer_id))||{id:Number(s.customer_id),purchases:0,spent:0,last:'0000-00-00',first:'9999-99-99'};c.purchases++;c.spent+=Number(s.total);const d=dateOf(s.created_at);if(d>c.last)c.last=d;if(d<c.first)c.first=d;identified.set(c.id,c);}
 const segmentOf=c=>{const r=daysBetween(c.last,today);if(c.purchases>=3&&r<=30)return 'Frecuentes';if(c.purchases>=2&&r<=45)return 'Regresan';if(c.purchases===1&&r<=30)return 'Nuevas';if(c.purchases>=2)return 'En riesgo';return 'Sin volver';};
 const customerRows=[...identified.values()].map(c=>({...c,name:customers.get(c.id)||'Cliente '+c.id,spent:round(c.spent),recency:daysBetween(c.last,today),segment:segmentOf(c)}));
 const segments=['Frecuentes','Regresan','Nuevas','En riesgo','Sin volver'].map(name=>{const list=customerRows.filter(c=>c.segment===name);return {segment:name,customers:list.length,spent:round(list.reduce((n,c)=>n+c.spent,0))};});
 const periodCustomers=new Set(period.filter(s=>s.customer_id!=null).map(s=>Number(s.customer_id)));
 const returning=[...periodCustomers].filter(id=>{const c=identified.get(id);return c&&(c.purchases>=2);}).length;
 const customerStats={identifiedTickets:period.filter(s=>s.customer_id!=null).length,identifiedShare:period.length?round(period.filter(s=>s.customer_id!=null).length/period.length*100,0):0,customers:periodCustomers.size,returningShare:periodCustomers.size?round(returning/periodCustomers.size*100,0):0,segments,top:customerRows.sort((x,y)=>y.spent-x.spent).slice(0,8)};

 // Inventory signals from the catalog (informative only).
 const stockByProduct=new Map();for(const row of raw.stock)if(inBranch(row))stockByProduct.set(Number(row.product_id),(stockByProduct.get(Number(row.product_id))||0)+Number(row.stock));
 const window30=addDays(today,-29),history=Math.min(60,daysBetween(firstDay,today)+1),windowIdle=addDays(today,-(history-1));
 const sold30=new Map(),lastSold=new Map();
 for(const l of lines(completed))if(l.productId!=null){const d=dateOf(l.sale.created_at);if(d>=window30)sold30.set(l.productId,(sold30.get(l.productId)||0)+l.quantity);if(!lastSold.has(l.productId)||d>lastSold.get(l.productId))lastSold.set(l.productId,d);}
 const catalog=raw.products.filter(p=>kindOf(normalize(p.name))==='Productos').map(p=>{const id=Number(p.id),stock=stockByProduct.get(id)||0,velocity=(sold30.get(id)||0)/30;return {id,name:normalize(p.name),brand:p.brand?String(p.brand).trim().toUpperCase():'',price:Number(p.price)||0,stock,sold30:sold30.get(id)||0,velocity,cover:velocity>0?stock/velocity:null,lastSold:lastSold.get(id)||null};});
 const runningOut=catalog.filter(p=>p.velocity>0&&p.stock>0&&p.cover<=21).sort((x,y)=>x.cover-y.cover).slice(0,10).map(p=>({...p,cover:round(p.cover,0),velocity:round(p.velocity*7,1)}));
 const soldOut=catalog.filter(p=>p.stock<=0&&p.sold30>0).sort((x,y)=>y.sold30-x.sold30).slice(0,10);
 const idle=catalog.filter(p=>p.stock>0&&(!p.lastSold||p.lastSold<windowIdle));
 const negative=catalog.filter(p=>p.stock<0);
 const inventory={runningOut,soldOut,negative:{products:negative.length,units:negative.reduce((n,p)=>n+p.stock,0)},idle:{products:idle.length,units:idle.reduce((n,p)=>n+p.stock,0),value:round(idle.reduce((n,p)=>n+p.stock*p.price,0)),days:history,top:idle.sort((x,y)=>y.stock*y.price-x.stock*x.price).slice(0,8).map(p=>({name:p.name,brand:p.brand,stock:p.stock,value:round(p.stock*p.price)}))},stockValue:round(catalog.filter(p=>p.stock>0).reduce((n,p)=>n+p.stock*p.price,0))};

 // Sellers and payment methods.
 const sellerMap=new Map();for(const s of period){const k=Number(s.sold_by)||0,r=sellerMap.get(k)||{name:users.get(k)||'Sin registrar',tickets:0,net:0};r.tickets++;r.net+=Number(s.total);sellerMap.set(k,r);}
 const sellers=[...sellerMap.values()].map(r=>({...r,net:round(r.net),average:round(r.net/r.tickets)})).sort((x,y)=>y.net-x.net);
 const periodIds=new Set(period.map(s=>s.id)),methodMap=new Map();for(const p of raw.payments)if(periodIds.has(p.sale_id))methodMap.set(p.method,(methodMap.get(p.method)||0)+Number(p.amount));
 const methodTotal=[...methodMap.values()].reduce((n,v)=>n+v,0);
 const methods=[...methodMap].map(([method,amount])=>({method,amount:round(amount),share:methodTotal?round(amount/methodTotal*100,1):0})).sort((x,y)=>y.amount-x.amount);

 const receivables={layaways:raw.layaways.filter(l=>inBranch(l)&&l.status==='open'),credits:raw.credits.filter(c=>inBranch(c)&&c.status==='open')};
 const pending={layaways:receivables.layaways.length,layawayBalance:round(receivables.layaways.reduce((n,l)=>n+Number(l.balance),0)),credits:receivables.credits.length,creditBalance:round(receivables.credits.reduce((n,c)=>n+Number(c.balance),0))};

 // Plain-language findings, strongest signal first.
 const insights=[];const money=n=>'$'+Math.round(n).toLocaleString('es-MX');
 const bestCell=[...heatmap.cells].sort((x,y)=>y.net-x.net)[0];
 if(bestCell)insights.push({title:'Mejor momento para vender',text:`${WEEKDAYS[bestCell.weekday]} entre ${bestCell.hour}:00 y ${bestCell.hour+1}:00 h: ${bestCell.tickets} tickets por ${money(bestCell.net)} en el periodo.`});
 const peakHour=[...byHour].sort((x,y)=>y.tickets-x.tickets)[0],quietHour=[...byHour].filter(h=>h.tickets>0).sort((x,y)=>x.tickets-y.tickets)[0];
 if(peakHour&&period.length)insights.push({title:'Hora pico',text:`De ${peakHour.hour}:00 a ${peakHour.hour+1}:00 h entra el ${round(peakHour.tickets/period.length*100,0)}% de los tickets del periodo${quietHour&&quietHour!==peakHour?`; la hora más tranquila es de ${quietHour.hour}:00 a ${quietHour.hour+1}:00 h`:''}.`});
 const cheapStar=priceVolume.cheapPopular[0];if(cheapStar)insights.push({title:'Barato pero se vende mucho',text:`${cheapStar.name}: a ${money(cheapStar.price)} por pieza vendió ${cheapStar.units} piezas (${money(cheapStar.revenue)}). Ideal para tener siempre a la vista y en existencia.`});
 const premium=priceVolume.premiumMovers[0];if(premium)insights.push({title:'Caro y aun así se mueve',text:`${premium.name}: a ${money(premium.price)} por pieza vendió ${premium.units} piezas (${money(premium.revenue)}).`});
 const bestDay=[...weekdayTotals].sort((x,y)=>y.perDay-x.perDay)[0],worstDay=[...weekdayTotals].filter(d=>d.tickets>0).sort((x,y)=>x.perDay-y.perDay)[0];
 if(bestDay&&worstDay&&bestDay!==worstDay&&worstDay.perDay>0)insights.push({title:'Día más fuerte',text:`Un ${bestDay.weekday.toLowerCase()} vende en promedio ${money(bestDay.perDay)}, ${round(bestDay.perDay/worstDay.perDay,1)} veces lo de un ${worstDay.weekday.toLowerCase()} (${money(worstDay.perDay)}).`});
 const courses=mix.find(m=>m.kind==='Cursos y diplomados');if(courses&&totalLineRevenue>0)insights.push({title:'Peso de cursos y diplomados',text:`${round(courses.revenue/totalLineRevenue*100,0)}% del ingreso del periodo (${money(courses.revenue)}) viene de cursos, diplomados y colegiaturas.`});
 if(productList.length)insights.push({title:'Concentración de ventas',text:`${a} de ${productList.length} artículos (${pareto.aShare}%) generan el 80% del ingreso.`});
 if(basket.pairs[0])insights.push({title:'Se compran juntos',text:`${basket.pairs[0].a} y ${basket.pairs[0].b} aparecen juntos en ${basket.pairs[0].together} tickets${basket.pairs[0].lift>1?`, ${basket.pairs[0].lift} veces más de lo que daría el azar`:''}.`});
 if(capture.share>=20)insights.push({title:'Ventas capturadas a mano',text:`${capture.share}% de las líneas de producto se capturaron a mano, sin ligarse al catálogo (${money(capture.manualRevenue)}). Esas piezas no descuentan inventario.`});
 if(projection.lastMonth>0)insights.push({title:'Proyección del mes',text:`Al ritmo actual el mes cerraría en ${money(projection.projected)}, ${projection.projected>=projection.lastMonth?'arriba':'abajo'} del mes pasado (${money(projection.lastMonth)}).`});
 if(inventory.negative.products)insights.push({title:'Existencias negativas',text:`${inventory.negative.products} productos del catálogo tienen existencia negativa (${Math.abs(inventory.negative.units)} piezas faltantes): se vendieron sin haberse dado de alta. Conviene registrar sus entradas.`});
 if(inventory.idle.products)insights.push({title:'Dinero detenido en inventario',text:`${inventory.idle.products} productos con existencia no se han vendido en ${inventory.idle.days} días: ${inventory.idle.units} piezas, ${money(inventory.idle.value)} a precio de venta.`});

 return {generatedAt:today,period:{from,to:today,days:span,previousFrom:prevFrom,previousTo:prevTo,firstSale:firstDay,previousPartial:!all&&prevFrom<firstDay},kpis:{current,previous:before,cancelled:{count:cancelled.length,amount:round(cancelled.reduce((n,s)=>n+Number(s.total),0))},customers:customerStats.customers,returningShare:customerStats.returningShare},projection,daily,heatmap,weekdayTotals,byHour,priceVolume,products:productList.slice(0,15),mix,brands,capture,pareto,basket,customers:customerStats,inventory,sellers,methods,pending,insights,branches:raw.branches.filter(b=>b.active!==0).map(b=>({id:b.id,name:b.name}))};
}

module.exports={load,analyze};
