import React,{useEffect,useMemo,useState} from 'react';
import {Sparkles,TrendingUp,TrendingDown,Table2,ChartColumn,Clock,ShoppingBasket,Users as UsersIcon,PackageX,Coins} from 'lucide-react';

const PERIODS=[[7,'7 días'],[30,'30 días'],[90,'90 días'],[365,'1 año'],['all','Todo']];
const SHORT_DAYS={Lunes:'Lun',Martes:'Mar','Miércoles':'Mié',Jueves:'Jue',Viernes:'Vie','Sábado':'Sáb',Domingo:'Dom'};
const int=n=>Math.round(Number(n)||0).toLocaleString('es-MX');
const dayLabel=(day,opts={day:'numeric',month:'short'})=>new Date(day+'T12:00:00').toLocaleDateString('es-MX',opts);
const hourLabel=h=>`${h}:00`;
const title=s=>String(s||'').toLowerCase().replace(/(^|\s)\S/g,c=>c.toUpperCase());

// One floating tooltip for the page; charts call show() with plain text rows.
function useTip(){
 const [tip,setTip]=useState(null);
 const show=(event,rows)=>setTip({x:event.clientX,y:event.clientY,rows});
 const node=tip&&<div className="viz-tip" style={{left:Math.min(tip.x+14,window.innerWidth-240),top:tip.y+14}} role="status">{tip.rows.map((r,i)=><div key={i} className={i===0?'viz-tip-title':''}>{r}</div>)}</div>;
 return [node,show,()=>setTip(null)];
}

function Card({title:heading,subtitle,icon:Icon,table,children,className=''}){
 const [asTable,setAsTable]=useState(false);
 return <div className={'panel viz-card '+className}>
  <div className="viz-head"><div>{Icon&&<span className="viz-icon"><Icon size={15}/></span>}<h2>{heading}</h2>{subtitle&&<p>{subtitle}</p>}</div>
   {table&&<button className="viz-toggle" onClick={()=>setAsTable(v=>!v)} aria-pressed={asTable} title={asTable?'Ver gráfica':'Ver tabla'}>{asTable?<ChartColumn size={14}/>:<Table2 size={14}/>}{asTable?'Gráfica':'Tabla'}</button>}</div>
  {asTable&&table?<div className="viz-table-wrap">{table}</div>:children}
 </div>;
}
const Table=({head,rows})=><table className="viz-table"><thead><tr>{head.map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>)}</tbody></table>;

function Delta({now,before,label='vs periodo anterior',invert=false,partial}){
 if(before==null&&!partial)return null;
 if(partial)return <span className="viz-delta neutral">Sin periodo anterior completo</span>;
 if(!before)return <span className="viz-delta neutral">Sin datos previos</span>;
 const change=(now-before)/Math.abs(before)*100,up=change>=0,good=invert?!up:up;
 return <span className={'viz-delta '+(Math.abs(change)<0.5?'neutral':good?'good':'bad')}>{up?<TrendingUp size={12}/>:<TrendingDown size={12}/>}{up?'+':''}{change.toFixed(1)}% {label}</span>;
}

// Horizontal bar list: label left, bar, value right. Values are in text ink, the bar carries the magnitude.
function BarList({items,value,label,format,note,show,hide,max}){
 const top=max??Math.max(1,...items.map(value));
 return <div className="bar-list">{items.map((item,i)=>{const v=value(item);return <div className={'bar-row'+(item.other?' other':'')} key={i} onMouseMove={e=>show(e,[label(item),format(v),...(note?[note(item)]:[])])} onMouseLeave={hide}>
  <span className="bar-label" title={label(item)}>{label(item)}</span><span className="bar-track"><i style={{width:Math.max(1.5,v/top*100)+'%'}}/></span><b>{format(v)}</b></div>;})}</div>;
}

function DailyChart({daily,money,show,hide}){
 const W=1000,H=230,P={l:58,r:12,t:12,b:28};
 const max=Math.max(1,...daily.map(d=>Math.max(d.net,d.average7)));
 const step=niceStep(max/4),top=Math.ceil(max/step)*step;
 const x=i=>P.l+(i+0.5)*(W-P.l-P.r)/daily.length,y=v=>P.t+(1-Math.max(0,v)/top)*(H-P.t-P.b);
 const bw=Math.max(2,(W-P.l-P.r)/daily.length-2);
 const ticks=[];for(let v=0;v<=top+1e-6;v+=step)ticks.push(v);
 const every=Math.ceil(daily.length/10);
 const [hover,setHover]=useState(null);
 const line=daily.map((d,i)=>`${i?'L':'M'}${x(i).toFixed(1)},${y(d.average7).toFixed(1)}`).join('');
 return <div className="viz-svg-wrap"><svg viewBox={`0 0 ${W} ${H}`} className="viz-svg" onMouseLeave={()=>{setHover(null);hide();}}>
  {ticks.map(v=><g key={v}><line x1={P.l} x2={W-P.r} y1={y(v)} y2={y(v)} className={v?'vz-grid':'vz-axis'}/><text x={P.l-8} y={y(v)+4} textAnchor="end" className="vz-tick">{v>=1000?'$'+(v/1000)+'k':'$'+v}</text></g>)}
  {daily.map((d,i)=>d.net>0&&<rect key={d.day} x={x(i)-bw/2} y={y(d.net)} width={bw} height={Math.max(0,y(0)-y(d.net))} rx={Math.min(3,bw/2)} className={'vz-bar'+(hover===i?' vz-hot':'')}/>)}
  <path d={line} className="vz-avg-line"/>
  {hover!=null&&<line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H-P.b} className="vz-crosshair"/>}
  {daily.map((d,i)=>i%every===0&&<text key={'l'+d.day} x={x(i)} y={H-8} textAnchor="middle" className="vz-tick">{dayLabel(d.day)}</text>)}
  {daily.map((d,i)=><rect key={'h'+d.day} x={x(i)-(W-P.l-P.r)/daily.length/2} y={P.t} width={(W-P.l-P.r)/daily.length} height={H-P.t-P.b} fill="transparent"
   onMouseMove={e=>{setHover(i);show(e,[dayLabel(d.day,{weekday:'long',day:'numeric',month:'long'}),'Venta neta: '+money(d.net),'Promedio 7 días: '+money(d.average7),d.tickets+' tickets']);}}/>)}
 </svg>
 <div className="viz-legend"><span><i className="sw bar-sw"/>Venta neta del día</span><span><i className="sw line-sw"/>Promedio de 7 días</span></div></div>;
}
function niceStep(raw){const p=10**Math.floor(Math.log10(raw||1)),n=raw/p;return (n<=1?1:n<=2?2:n<=5?5:10)*p;}

const RAMP=['#f7e6ea','#efc9d2','#e3a6b6','#d4839a','#c4607b','#a3485f','#7c3346'];
function Heatmap({heatmap,money,show,hide}){
 const cell=new Map(heatmap.cells.map(c=>[c.weekday+':'+c.hour,c]));
 const max=Math.max(1,...heatmap.cells.map(c=>c.tickets));
 const color=n=>n?RAMP[Math.min(RAMP.length-1,Math.floor(n/max*(RAMP.length-0.001)))]:'#f6f3f1';
 if(!heatmap.hours.length)return <p className="viz-empty">Sin ventas en el periodo.</p>;
 return <div><div className="heat" style={{gridTemplateColumns:`44px repeat(${heatmap.hours.length},minmax(26px,1fr))`}}>
  <span/>{heatmap.hours.map(h=><span key={h} className="heat-hour">{h}</span>)}
  {heatmap.weekdays.map(w=><React.Fragment key={w.index}><span className="heat-day">{SHORT_DAYS[w.name]}</span>
   {heatmap.hours.map(h=>{const c=cell.get(w.index+':'+h),n=c?.tickets||0;return <span key={h} className="heat-cell" style={{background:color(n)}} onMouseMove={e=>show(e,[`${w.name} · ${hourLabel(h)} a ${hourLabel(h+1)}`,n?`${n} tickets`:'Sin ventas',...(n?['Venta: '+money(c.net)]:[])])} onMouseLeave={hide}>{n>=max*0.6?<em>{n}</em>:null}</span>;})}
  </React.Fragment>)}</div>
  <div className="heat-scale"><span>Menos tickets</span>{RAMP.map(c=><i key={c} style={{background:c}}/>)}<span>Más tickets</span></div></div>;
}

// Price vs units sold, both on log scales so a $15 brush and a $1,200 palette fit on one chart.
function PriceVolume({data,money,show,hide}){
 const W=1000,H=330,P={l:52,r:16,t:16,b:40};
 const pts=data.points;if(!pts.length)return <p className="viz-empty">Sin productos vendidos en el periodo.</p>;
 const minP=Math.max(1,Math.min(...pts.map(p=>p.price))),maxP=Math.max(...pts.map(p=>p.price)),maxU=Math.max(2,...pts.map(p=>p.units));
 const lx=v=>Math.log10(Math.max(v,1)),x=v=>P.l+(lx(v)-lx(minP*0.8))/(lx(maxP*1.25)-lx(minP*0.8))*(W-P.l-P.r);
 const y=v=>H-P.b-(Math.log10(v)/Math.log10(maxU*1.3))*(H-P.t-P.b);
 const priceTicks=[10,20,50,100,200,500,1000,2000,5000].filter(v=>v>=minP*0.8&&v<=maxP*1.25);
 const unitTicks=[1,2,5,10,20,50,100,200,500].filter(v=>v<=maxU*1.3);
 const mx=x(data.medianPrice),my=y(Math.max(1,data.medianUnits)+0.5);
 const labelled=new Set([...data.cheapPopular.slice(0,3),...data.premiumMovers.slice(0,3)].map(p=>p.name));
 return <div className="viz-svg-wrap"><svg viewBox={`0 0 ${W} ${H}`} className="viz-svg">
  <rect x={P.l} y={P.t} width={mx-P.l} height={my-P.t} className="vz-quad-hot"/>
  {unitTicks.map(v=><g key={'u'+v}><line x1={P.l} x2={W-P.r} y1={y(v)} y2={y(v)} className="vz-grid"/><text x={P.l-8} y={y(v)+4} textAnchor="end" className="vz-tick">{v}</text></g>)}
  {priceTicks.map(v=><g key={'p'+v}><line x1={x(v)} x2={x(v)} y1={P.t} y2={H-P.b} className="vz-grid"/><text x={x(v)} y={H-P.b+16} textAnchor="middle" className="vz-tick">${v}</text></g>)}
  <line x1={mx} x2={mx} y1={P.t} y2={H-P.b} className="vz-median"/><line x1={P.l} x2={W-P.r} y1={my} y2={my} className="vz-median"/>
  <text x={P.l+8} y={P.t+16} className="vz-quad-label">Baratos que se venden mucho</text>
  <text x={W-P.r-8} y={P.t+16} textAnchor="end" className="vz-quad-label">Caros que se venden bien</text>
  <text x={P.l+8} y={H-P.b-8} className="vz-quad-label vz-soft">Baratos de poca salida</text>
  <text x={W-P.r-8} y={H-P.b-8} textAnchor="end" className="vz-quad-label vz-soft">Caros de poca salida</text>
  <text x={(P.l+W-P.r)/2} y={H-6} textAnchor="middle" className="vz-axis-title">Precio promedio por pieza (escala logarítmica)</text>
  <text transform={`translate(14,${(P.t+H-P.b)/2}) rotate(-90)`} textAnchor="middle" className="vz-axis-title">Piezas vendidas</text>
  {pts.map((p,i)=>{const jitter=((i*37)%11-5)*0.012;return <circle key={p.name} cx={x(p.price)} cy={y(p.units*(1+jitter))} r={labelled.has(p.name)?6:4.5} className={'vz-dot'+(p.price<=data.medianPrice&&p.units>data.medianUnits?' vz-cheap':p.price>data.medianPrice&&p.units>data.medianUnits?' vz-premium':'')}
   onMouseMove={e=>show(e,[title(p.name),`${money(p.price)} por pieza`,`${p.units} piezas · ${p.tickets} tickets`,'Ingreso: '+money(p.revenue)])} onMouseLeave={hide}/>;})}
  {(()=>{const placed=[];return pts.filter(p=>labelled.has(p.name)).sort((p,q)=>q.units-p.units).map(p=>{const text=title(p.name).slice(0,24),w=text.length*4.6+6,right=x(p.price)>W*0.72,x0=right?x(p.price)-10-w:x(p.price)+8,y0=y(p.units)-7;
   if(placed.some(r=>x0<r.x+r.w&&x0+w>r.x&&y0<r.y+11&&y0+11>r.y))return null;placed.push({x:x0,y:y0,w});
   return <text key={'t'+p.name} x={right?x(p.price)-10:x(p.price)+10} y={y(p.units)+3} textAnchor={right?'end':'start'} className="vz-dot-label">{text}</text>;});})()}
 </svg>
 <div className="viz-legend"><span><i className="sw dot-sw vz-cheap"/>Baratos que se venden mucho</span><span><i className="sw dot-sw vz-premium"/>Caros que se venden bien</span><span><i className="sw dot-sw"/>Resto</span><span className="viz-legend-note">Líneas punteadas: precio mediano {money(data.medianPrice)} y venta mediana de {data.medianUnits} {data.medianUnits===1?'pieza':'piezas'}</span></div></div>;
}

function Pareto({pareto,show,hide}){
 const W=500,H=200,P={l:40,r:10,t:10,b:28},n=pareto.products||1;
 const x=r=>P.l+(r/n)*(W-P.l-P.r),y=s=>P.t+(1-s/100)*(H-P.t-P.b);
 const path=[[0,0],...pareto.curve.map(c=>[c.rank,c.share])].map(([r,s],i)=>`${i?'L':'M'}${x(r).toFixed(1)},${y(s).toFixed(1)}`).join('');
 return <svg viewBox={`0 0 ${W} ${H}`} className="viz-svg">
  {[0,25,50,80,100].map(v=><g key={v}><line x1={P.l} x2={W-P.r} y1={y(v)} y2={y(v)} className={v===80?'vz-median':'vz-grid'}/><text x={P.l-6} y={y(v)+4} textAnchor="end" className="vz-tick">{v}%</text></g>)}
  <line x1={x(pareto.a)} x2={x(pareto.a)} y1={P.t} y2={H-P.b} className="vz-median"/>
  <path d={path} className="vz-avg-line vz-rose"/>
  <circle cx={x(pareto.a)} cy={y(80)} r={5} className="vz-dot vz-cheap" onMouseMove={e=>show(e,['Grupo A',`${pareto.a} artículos = 80% del ingreso`])} onMouseLeave={hide}/>
  <text x={x(pareto.a)+8} y={y(80)+16} className="vz-dot-label">{pareto.a} artículos → 80%</text>
  <text x={(P.l+W-P.r)/2} y={H-6} textAnchor="middle" className="vz-axis-title">Artículos ordenados del que más vende al que menos</text>
 </svg>;
}

export default function Analytics({money,branches=[]}){
 const [days,setDays]=useState(30),[branchId,setBranchId]=useState('all'),[data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const [tip,show,hide]=useTip();
 useEffect(()=>{let live=true;setLoading(true);setError('');window.pos.getAnalytics({days,branchId}).then(v=>{if(live){setData(v);}}).catch(e=>{if(live)setError(e.message||'No se pudo calcular el análisis.');}).finally(()=>live&&setLoading(false));return()=>{live=false;};},[days,branchId]);
 const branchList=data?.branches||branches;
 const k=data?.kpis,partial=data?.period.previousPartial;
 const peak=useMemo(()=>data?[...data.byHour].sort((a,b)=>b.tickets-a.tickets)[0]:null,[data]);
 return <section className="content analytics">
  <div className="page-title"><div><span className="eyebrow">DIANALY BEAUTY STORE · INTELIGENCIA DE VENTAS</span><h1>Análisis</h1><p>Patrones de compra calculados con las ventas registradas. Solo lectura: esta página no modifica ventas ni inventario.</p></div></div>
  <div className="viz-filters">
   <div className="segmented" role="group" aria-label="Periodo">{PERIODS.map(([v,l])=><button key={v} className={days===v?'active':''} onClick={()=>setDays(v)}>{l}</button>)}</div>
   <label className="viz-select">Sucursal<select value={branchId} onChange={e=>setBranchId(e.target.value)}><option value="all">Todas</option>{branchList.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
   {data&&<span className="viz-range">{dayLabel(data.period.from,{day:'numeric',month:'long',year:'numeric'})} – {dayLabel(data.period.to,{day:'numeric',month:'long',year:'numeric'})}{loading?' · actualizando…':''}</span>}
  </div>
  {error&&<div className="form-error" role="alert">{error}</div>}
  {!data&&!error&&<div className="panel"><p>Calculando…</p></div>}
  {data&&<div className={loading?'viz-loading':''}>
   <div className="insight-grid">{data.insights.slice(0,8).map((i,n)=><article className="insight" key={n}><span><Sparkles size={13}/>{i.title}</span><p>{i.text}</p></article>)}</div>

   <div className="kpi-grid">
    <div className="stat-card kpi"><small>Venta neta</small><strong>{money(k.current.net)}</strong><Delta now={k.current.net} before={k.previous?.net} partial={partial}/><span className="stat-note">Ventas menos devoluciones ({money(k.current.refunds)})</span></div>
    <div className="stat-card kpi"><small>Tickets</small><strong>{int(k.current.tickets)}</strong><Delta now={k.current.tickets} before={k.previous?.tickets} partial={partial}/><span className="stat-note">{k.cancelled.count} cancelados por {money(k.cancelled.amount)}</span></div>
    <div className="stat-card kpi"><small>Ticket promedio</small><strong>{money(k.current.average)}</strong><Delta now={k.current.average} before={k.previous?.average} partial={partial}/><span className="stat-note">{k.current.piecesPerTicket} piezas por ticket</span></div>
    <div className="stat-card kpi"><small>Descuentos otorgados</small><strong>{money(k.current.discount)}</strong><Delta now={k.current.discount} before={k.previous?.discount} invert partial={partial}/><span className="stat-note">{k.current.discountShare}% del precio de lista</span></div>
    <div className="stat-card kpi"><small>Proyección de {new Date(data.projection.month+'-15T12:00:00').toLocaleDateString('es-MX',{month:'long'})}</small><strong>{money(data.projection.projected)}</strong><Delta now={data.projection.projected} before={data.projection.lastMonth||null} label="vs mes pasado"/><span className="stat-note">Llevamos {money(data.projection.monthToDate)} en {data.projection.elapsed} de {data.projection.monthDays} días · mes pasado {money(data.projection.lastMonth)}</span></div>
   </div>

   <Card title="Ventas por día" subtitle="Cada barra es un día; la línea suaviza los altibajos con el promedio de los últimos 7 días." table={<Table head={['Día','Venta neta','Tickets','Promedio 7 días']} rows={[...data.daily].reverse().map(d=>[dayLabel(d.day,{weekday:'short',day:'numeric',month:'short'}),money(d.net),d.tickets,money(d.average7)])}/>}>
    <DailyChart daily={data.daily} money={money} show={show} hide={hide}/>
   </Card>

   <div className="viz-row two">
    <Card icon={Clock} title="¿Cuándo compran?" subtitle={peak?.tickets?`Tickets por día y hora. La hora con más movimiento es de ${hourLabel(peak.hour)} a ${hourLabel(peak.hour+1)}.`:'Tickets por día y hora.'} table={<Table head={['Día','Hora','Tickets','Venta']} rows={[...data.heatmap.cells].sort((a,b)=>b.tickets-a.tickets).map(c=>[data.heatmap.weekdays.find(w=>w.index===c.weekday).name,`${hourLabel(c.hour)}–${hourLabel(c.hour+1)}`,c.tickets,money(c.net)])}/>}>
     <Heatmap heatmap={data.heatmap} money={money} show={show} hide={hide}/>
    </Card>
    <Card title="Venta promedio por día de la semana" subtitle="Lo que vende un día típico; corrige que algunos días aparezcan más veces en el periodo." table={<Table head={['Día','Promedio por día','Total','Tickets']} rows={data.weekdayTotals.map(d=>[d.weekday,money(d.perDay),money(d.net),d.tickets])}/>}>
     <BarList items={data.weekdayTotals} value={d=>d.perDay} label={d=>d.weekday} format={money} note={d=>`${d.tickets} tickets · total ${money(d.net)}`} show={show} hide={hide}/>
     <h3 className="viz-sub">Tickets por hora</h3>
     <div className="hour-bars">{data.byHour.map(h=>{const max=Math.max(1,...data.byHour.map(x=>x.tickets));return <div key={h.hour} className="hour-bar" onMouseMove={e=>show(e,[`${hourLabel(h.hour)} a ${hourLabel(h.hour+1)}`,`${h.tickets} tickets`,'Venta: '+money(h.net)])} onMouseLeave={hide}><i style={{height:Math.max(2,h.tickets/max*100)+'%'}}/><span>{h.hour}</span></div>;})}</div>
    </Card>
   </div>

   <Card icon={Coins} title="Precio contra volumen" subtitle="Cada punto es un producto. Arriba a la izquierda: lo barato que más sale, ideal para la caja y para tener siempre en existencia. Arriba a la derecha: lo caro que aun así se vende." table={<Table head={['Producto','Precio por pieza','Piezas','Ingreso','Grupo']} rows={data.priceVolume.points.map(p=>[title(p.name),money(p.price),p.units,money(p.revenue),p.quadrant])}/>}>
    <PriceVolume data={data.priceVolume} money={money} show={show} hide={hide}/>
    <div className="viz-row two tight">
     <div><h3 className="viz-sub">Baratos que se venden mucho</h3><Table head={['Producto','Precio','Piezas']} rows={data.priceVolume.cheapPopular.map(p=>[title(p.name),money(p.price),p.units])}/></div>
     <div><h3 className="viz-sub">Caros que se venden bien</h3><Table head={['Producto','Precio','Piezas']} rows={data.priceVolume.premiumMovers.map(p=>[title(p.name),money(p.price),p.units])}/></div>
    </div>
    <div className="quad-summary">{data.priceVolume.quadrants.map(q=><div key={q.quadrant}><small>{q.quadrant}</small><b>{q.products} productos</b><span>{int(q.units)} piezas · {money(q.revenue)}</span></div>)}</div>
   </Card>

   <div className="viz-row two">
    <Card title="Lo que más ingreso deja" subtitle="Productos, cursos y diplomados del periodo; el descuento general del ticket ya está repartido." table={<Table head={['Artículo','Tipo','Ingreso','Piezas','Tickets']} rows={data.products.map(p=>[title(p.name),p.kind,money(p.revenue),p.units,p.tickets])}/>}>
     <BarList items={data.products.slice(0,10)} value={p=>p.revenue} label={p=>title(p.name)} format={money} note={p=>`${p.units} piezas · ${p.kind}`} show={show} hide={hide}/>
    </Card>
    <Card title="Marcas" subtitle="Ingreso por marca de producto (sin cursos)." table={<Table head={['Marca','Ingreso']} rows={data.brands.map(b=>[title(b.brand),money(b.revenue)])}/>}>
     <BarList items={data.brands} value={b=>b.revenue} label={b=>title(b.brand)} format={money} show={show} hide={hide}/>
     <h3 className="viz-sub">De dónde viene el ingreso</h3>
     <BarList items={data.mix} value={m=>m.revenue} label={m=>m.kind} format={money} note={m=>`${int(m.units)} piezas`} show={show} hide={hide}/>
    </Card>
   </div>

   <div className="viz-row two">
    <Card icon={ShoppingBasket} title="Se compran juntos" subtitle={`${int(data.basket.multiItem)} de ${int(data.basket.tickets)} tickets llevan más de un artículo. «Veces el azar» indica qué tan fuerte es la relación: 1 = casualidad.`} >
     {data.basket.pairs.length?<Table head={['Artículos','Juntos','Veces el azar']} rows={data.basket.pairs.map(p=>[<span className="pair">{title(p.a)}<em>+</em>{title(p.b)}</span>,`${p.together} tickets`,p.lift+'×'])}/>:<p className="viz-empty">Aún no hay combinaciones repetidas en el periodo.</p>}
    </Card>
    <Card title="Concentración del ingreso" subtitle={`${data.pareto.a} artículos (A) hacen el 80% del ingreso, ${data.pareto.b} más (B) llevan al 95%, y ${data.pareto.c} (C) aportan el último 5%.`}>
     <Pareto pareto={data.pareto} show={show} hide={hide}/>
    </Card>
   </div>

   <div className="viz-row two">
    <Card icon={UsersIcon} title="Clientas" subtitle={`${data.customers.identifiedShare}% de los tickets del periodo tienen clienta asignada; de esas clientas, ${data.customers.returningShare}% ya había comprado antes. Últimos 12 meses.`} table={<Table head={['Clientas','Grupo','Compraron']} rows={data.customers.segments.map(s=>[s.customers,s.segment,money(s.spent)])}/>}>
     <BarList items={data.customers.segments} value={s=>s.customers} label={s=>s.segment} format={v=>int(v)} note={s=>'Compraron '+money(s.spent)} show={show} hide={hide}/>
     <p className="viz-foot">Frecuentes: 3 o más compras y la última hace 30 días o menos. Regresan: 2 o más en 45 días. En riesgo: compraban y ya no vuelven.</p>
     <h3 className="viz-sub">Clientas que más compran</h3>
     <Table head={['Clienta','Compras','Total','Última']} rows={data.customers.top.map(c=>[title(c.name),c.purchases,money(c.spent),c.recency?`hace ${c.recency} d`:'hoy'])}/>
    </Card>
    <Card title="Vendedoras y formas de pago" table={<Table head={['Vendedora','Tickets','Venta','Ticket promedio']} rows={data.sellers.map(s=>[s.name,s.tickets,money(s.net),money(s.average)])}/>}>
     <BarList items={data.sellers} value={s=>s.net} label={s=>s.name} format={money} note={s=>`${s.tickets} tickets · promedio ${money(s.average)}`} show={show} hide={hide}/>
     <h3 className="viz-sub">Cómo pagan</h3>
     <BarList items={data.methods} value={m=>m.amount} label={m=>m.method} format={m=>money(m)} note={m=>m.share+'% de lo cobrado'} show={show} hide={hide}/>
     <div className="pending-row"><div><small>Apartados abiertos</small><b>{data.pending.layaways}</b><span>Por cobrar {money(data.pending.layawayBalance)}</span></div><div><small>Talones de pago abiertos</small><b>{data.pending.credits}</b><span>Por cobrar {money(data.pending.creditBalance)}</span></div></div>
    </Card>
   </div>

   <Card icon={PackageX} title="Señales de inventario" subtitle="Calculado con lo vendido en los últimos 30 días. Solo informa; no cambia existencias.">
    <div className="viz-row three tight">
     <div><h3 className="viz-sub">Se van a agotar</h3><p className="viz-foot">Al ritmo actual alcanzan para 3 semanas o menos.</p>{data.inventory.runningOut.length?<Table head={['Producto','Quedan','Alcanza']} rows={data.inventory.runningOut.map(p=>[title(p.name),p.stock,`~${p.cover} días`])}/>:<p className="viz-empty">Nada en riesgo.</p>}</div>
     <div><h3 className="viz-sub">Se venden, pero el sistema dice 0 o menos</h3><p className="viz-foot">{data.inventory.negative.products} productos con existencia negativa en total: se vendieron sin registrar su entrada.</p>{data.inventory.soldOut.length?<Table head={['Producto','Existencia','Vendidas 30 d']} rows={data.inventory.soldOut.map(p=>[title(p.name),p.stock,p.sold30])}/>:<p className="viz-empty">Sin casos.</p>}</div>
     <div><h3 className="viz-sub">Dinero detenido</h3><p className="viz-foot">{int(data.inventory.idle.products)} productos ({int(data.inventory.idle.units)} piezas) sin una sola venta en {data.inventory.idle.days} días: {money(data.inventory.idle.value)} a precio de venta, de {money(data.inventory.stockValue)} en existencia.</p><Table head={['Producto','Piezas','Valor']} rows={data.inventory.idle.top.map(p=>[title(p.name),p.stock,money(p.value)])}/></div>
    </div>
   </Card>
   <p className="viz-foot center">Calculado el {dayLabel(data.generatedAt,{day:'numeric',month:'long',year:'numeric'})} con ventas completadas desde {dayLabel(data.period.firstSale,{day:'numeric',month:'long',year:'numeric'})}. Las devoluciones se restan el día en que se hicieron.</p>
  </div>}
  {tip}
 </section>;
}
