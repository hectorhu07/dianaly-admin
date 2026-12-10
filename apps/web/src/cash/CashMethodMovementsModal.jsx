import SortableTable from '../components/SortableTable.jsx';
import React, {useEffect, useState} from 'react';
import {X} from 'lucide-react';

const money = value => new Intl.NumberFormat('es-MX', {style:'currency',currency:'MXN'}).format(Number(value)||0);
const date = value => value ? new Date(value+'T12:00:00').toLocaleDateString('es-MX') : 'Sin límite';
const kinds = {sale:'Venta',credit:'Abono crédito',layaway:'Abono apartado',layaway_initial:'Apartado',refund:'Devolución'};
const statuses = {completed:'Activo',cancelled:'Cancelado',returned:'Devuelto',partial_return:'Devolución parcial'};

export default function CashMethodMovementsModal({method,branchId,from,to,close}) {
  const [activity,setActivity]=useState('all');
  const [result,setResult]=useState({key:null,data:null,error:'',loading:true});
  const key=JSON.stringify([method,branchId,from,to,activity]);

  useEffect(()=>{
    let current=true;
    setResult({key,data:null,error:'',loading:true});
    window.pos.getCashCutMovements({method,branchId,from,to,activity}).then(data=>{
      if(current)setResult({key,data,error:'',loading:false});
    }).catch(error=>{
      if(current)setResult({key,data:null,error:error.message||'No se pudieron cargar los movimientos.',loading:false});
    });
    return ()=>{current=false};
  },[key,method,branchId,from,to,activity]);

  const loading=result.key!==key||result.loading;
  const data=result.key===key?result.data:null;
  return <div className="modal-backdrop" onMouseDown={event=>event.target===event.currentTarget&&close()}>
    <section className="product-modal cash-method-modal" role="dialog" aria-modal="true" aria-labelledby="cash-method-title">
      <div className="modal-head">
        <div><h2 id="cash-method-title">Movimientos · {method}</h2><p>{date(from)} — {date(to)}</p></div>
        <button type="button" className="icon-btn" onClick={close} aria-label="Cerrar"><X size={18}/></button>
      </div>
      <div className="cash-movement-filters">
        <label>Movimientos<select value={activity} onChange={event=>setActivity(event.target.value)}>
          <option value="all">Todos</option><option value="active">Activos</option><option value="inactive">Inactivos</option>
        </select></label>
        <small>Los inactivos incluyen devoluciones y cancelaciones.</small>
      </div>
      <div className="table-wrap cash-movement-table" aria-busy={loading}>
        <SortableTable>
          <thead><tr><th>FOLIO</th><th>FECHA</th><th>CLIENTE</th><th>MOVIMIENTO</th><th>CONCEPTO / MOTIVO</th><th>COBRADO</th><th>DEVUELTO</th><th>NETO</th><th>ESTADO</th></tr></thead>
          <tbody>
            {data?.movements.map(row=><tr key={row.entry_id}>
              <td className="sku">{row.folio||row.reference_folio}</td>
              <td>{new Date(row.created_at.replace(' ','T')).toLocaleString('es-MX',{dateStyle:'short',timeStyle:'short'})}</td>
              <td>{row.customer_name}</td>
              <td><span className={`transaction-type-pill ${row.kind==='sale'?'sale':['refund','layaway_initial'].includes(row.kind)?'layaway':'payment'}`}>{kinds[row.kind]}</span></td>
              <td className="cash-movement-description">{row.description}{row.reason&&<small className="cash-reference">{row.reason}</small>}</td>
              <td>{money(row.received)}</td><td className={row.refunded>0?'cash-outgoing':''}>{money(row.refunded)}</td><td className={row.amount<0?'cash-outgoing':''}>{money(row.amount)}</td>
              <td><span className={`status ${row.status==='cancelled'?'status-cancelled':row.activity==='inactive'?'low':'good'}`}><i/>{statuses[row.status]||row.status}</span></td>
            </tr>)}
            {!data?.movements.length&&<tr><td colSpan="9" className="empty-table" role="status">
              {loading?'Cargando movimientos…':result.error||'No hay movimientos con estos filtros.'}
            </td></tr>}
          </tbody>
        </SortableTable>
      </div>
      <div className="modal-actions cash-movement-footer">
        {data&&<span>{data.movements.length} operaciones · Neto mostrado <b>{money(data.total)}</b></span>}
        <button type="button" className="outline-btn" onClick={close}>Cerrar</button>
      </div>
    </section>
  </div>;
}
