import React,{useState} from 'react';
import {AlertTriangle,Trash2,X} from 'lucide-react';

export default function ResetDatabase({onReset}){
 const [open,setOpen]=useState(false),[confirmation,setConfirmation]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function submit(event){
  event.preventDefault();
  if(confirmation!=='BORRAR TODO'||busy)return;
  setBusy(true);setError('');
  try{await onReset({confirmation});window.location.reload();}
  catch(cause){setError(cause.message||'No se pudo limpiar la base de datos.');setBusy(false);}
 }
 function close(){if(busy)return;setOpen(false);setConfirmation('');setError('');}
 return <>
  <section className="panel database-reset-panel">
   <div className="database-reset-icon"><AlertTriangle size={20}/></div>
   <div><h2>Limpiar base de datos</h2><p>Elimina productos, inventario, ventas, clientes, créditos, apartados, movimientos y sucursales. Conserva las cuentas de usuario y las asigna a una nueva sucursal principal.</p><small>La limpieza se aplicará al servidor y a los POS actualizados cuando se conecten. Se necesita conexión para iniciar esta acción.</small></div>
   <button type="button" className="database-reset-button" onClick={()=>setOpen(true)}><Trash2 size={16}/>Limpiar datos</button>
  </section>
  {open&&<div className="modal-backdrop" onMouseDown={event=>event.target===event.currentTarget&&close()}><form className="product-modal database-reset-modal" onSubmit={submit}>
   <div className="modal-head"><div><span className="eyebrow">ACCIÓN IRREVERSIBLE</span><h2>Limpiar toda la base de datos</h2></div><button type="button" className="icon-btn" onClick={close} disabled={busy} aria-label="Cerrar"><X size={18}/></button></div>
   <p>Se borrarán los datos de operación de todas las sucursales. Las cuentas de usuario y sus contraseñas se conservarán. Todos los usuarios quedarán asignados a la nueva sucursal principal.</p>
   <label>Escribe <strong>BORRAR TODO</strong> para confirmar<input autoFocus value={confirmation} onChange={event=>setConfirmation(event.target.value)} autoComplete="off"/></label>
   {error&&<div className="form-error" role="alert">{error}</div>}
   <div className="modal-actions"><button type="button" className="outline-btn" onClick={close} disabled={busy}>Cancelar</button><button type="submit" className="database-reset-button" disabled={confirmation!=='BORRAR TODO'||busy}><Trash2 size={15}/>{busy?'Limpiando…':'Limpiar definitivamente'}</button></div>
  </form></div>}
 </>;
}
