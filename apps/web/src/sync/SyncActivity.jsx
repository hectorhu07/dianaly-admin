import React,{useEffect,useState} from 'react';

const parse=value=>value?new Date(String(value).replace(' ','T')):null;
const dayLabel=value=>{const date=parse(value.length===10?value+'T12:00:00':value);return date?date.toLocaleDateString('es-MX',{weekday:'long',day:'numeric',month:'short'}):'—';};
const dateTime=value=>{const date=parse(value);return date?date.toLocaleString('es-MX',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'—';};
function ago(value,now){
 const date=parse(value),reference=parse(now)||new Date();if(!date)return 'nunca';
 const minutes=Math.max(0,Math.round((reference-date)/60000));
 if(minutes<2)return 'hace un momento';if(minutes<60)return `hace ${minutes} min`;
 const hours=Math.round(minutes/60);if(hours<24)return `hace ${hours} h`;
 const days=Math.round(hours/24);return days===1?'hace 1 día':`hace ${days} días`;
}
const kinds={sale:'Venta',layaway:'Apartado',payment:'Abono'};

export default function SyncActivity({money}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[editing,setEditing]=useState(null),[name,setName]=useState(''),[saving,setSaving]=useState(false);
 const load=()=>window.pos.getSyncActivity().then(value=>{setData(value);setError('');}).catch(e=>setError(e.message||'No se pudo consultar la sincronización.'));
 useEffect(()=>{load();const timer=setInterval(load,30000);return()=>clearInterval(timer);},[]);
 const names=Object.fromEntries((data?.devices||[]).map(d=>[d.device_id,d.name||'Caja sin nombre ('+d.device_id.slice(0,8)+')']));
 async function save(deviceId){setSaving(true);try{await window.pos.renameSyncDevice({deviceId,name});setEditing(null);await load();}catch(e){setError(e.message||'No se pudo guardar el nombre.');}finally{setSaving(false);}}
 return <section className="content sync-activity">
  <div className="page-title"><div><span className="eyebrow">DIANALY BEAUTY STORE · CAJAS</span><h1>Sincronización</h1><p>Qué caja está al día, qué ventas llegaron después de su fecha y qué folios se ajustaron al sincronizar.</p></div><button className="outline-btn" onClick={load}>Actualizar</button></div>
  {error&&<div className="form-error" role="alert">{error}</div>}
  {!data&&!error&&<div className="panel"><p>Cargando…</p></div>}
  {data&&<>
   <div className="panel inventory-panel"><div className="panel-heading"><div><h2>Cajas</h2><p>Una caja sin conexión sigue vendiendo; lo que venda aparece aquí hasta que vuelva a conectarse.</p></div></div>
    <div className="sync-devices">{data.devices.map(d=>{const stale=!d.last_contact_at||(parse(data.now)-parse(d.last_contact_at))>6*3600000;return <div className={'sync-device'+(stale?' sync-device-stale':'')} key={d.device_id}>
     <div className="sync-device-name">{editing===d.device_id?<form onSubmit={e=>{e.preventDefault();save(d.device_id);}}><input autoFocus value={name} maxLength={80} onChange={e=>setName(e.target.value)} aria-label="Nombre de la caja"/><button className="pink-btn" disabled={saving}>Guardar</button><button type="button" className="outline-btn" onClick={()=>setEditing(null)}>Cancelar</button></form>:<><b>{names[d.device_id]}</b><button className="link-btn" onClick={()=>{setEditing(d.device_id);setName(d.name||'');}}>{d.name?'Cambiar nombre':'Ponerle nombre'}</button></>}</div>
     <div><span className={'sync-dot '+(stale?'sync-dot-offline':'sync-dot-online')}/> Última conexión: <b>{ago(d.last_contact_at,data.now)}</b>{d.last_contact_at&&<small> · {dateTime(d.last_contact_at)}</small>}</div>
     <div>Último envío de movimientos: <b>{d.last_upload_at?dateTime(d.last_upload_at):'ninguno registrado'}</b></div>
     {stale&&d.last_contact_at&&<p className="sync-hint">Lleva más de 6 horas sin conectarse. Si vendió en ese tiempo, esas ventas y su inventario todavía no se ven en la web.</p>}
    </div>;})}</div>
   </div>

   <div className="panel inventory-panel"><div className="panel-heading"><div><h2>Ventas que llegaron tarde</h2><p>Operaciones hechas sin conexión que se subieron en un día posterior. Conservan su fecha real, así que cambian los cortes y reportes de ese día.</p></div></div>
    {data.late.length?<div className="table-wrap"><table className="sync-table"><thead><tr><th>Llegó</th><th>Caja</th><th>Fecha de las operaciones</th><th>Ventas</th><th>Abonos</th></tr></thead><tbody>{data.late.map(row=><tr key={row.device_id+row.sale_day+row.received_day}><td>{dateTime(row.received_at)}</td><td>{names[row.device_id]||row.device_id.slice(0,8)}</td><td><b>{dayLabel(row.sale_day)}</b></td><td>{Number(row.sales)>0?<>{row.sales} · <b>{money(row.sales_total)}</b></>:'—'}</td><td>{Number(row.payments)>0?<>{row.payments} · <b>{money(row.payments_total)}</b></>:'—'}</td></tr>)}</tbody></table></div>:<p className="sync-empty">En los últimos 60 días todo llegó el mismo día en que se registró.</p>}
   </div>

   <div className="panel inventory-panel"><div className="panel-heading"><div><h2>Folios ajustados</h2><p>Otra caja ya había usado estos folios. El ticket impreso conserva el folio original; búscalo aquí o en Ventas para encontrar el folio nuevo.</p></div></div>
    {data.renumbered.length?<div className="table-wrap"><table className="sync-table"><thead><tr><th>Caja</th><th>Operación</th><th>Folio impreso</th><th>Folio nuevo</th><th>Fecha</th><th>Importe</th><th>Ajustado</th></tr></thead><tbody>{data.renumbered.map(row=><tr key={row.kind+row.operation_id+row.old_folio}><td>{names[row.device_id]||row.device_id.slice(0,8)}</td><td>{kinds[row.kind]||row.kind}{row.status==='cancelled'&&<small> (cancelada)</small>}</td><td className="sku">{row.old_folio}</td><td className="sku"><b>{row.new_folio}</b></td><td>{dateTime(row.occurred_at)}</td><td>{money(row.amount)}</td><td>{dateTime(row.received_at)}</td></tr>)}</tbody></table></div>:<p className="sync-empty">Ningún folio se ha ajustado en los últimos 60 días.</p>}
   </div>
  </>}
 </section>;
}
