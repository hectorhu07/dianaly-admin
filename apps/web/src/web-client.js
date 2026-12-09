import channels from './channels.json';
async function invoke(channel,data){
 const key=crypto.randomUUID();
 const response=await fetch('/api/rpc/'+encodeURIComponent(channel),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({data})});
 const payload=await response.json().catch(()=>({message:'El servidor no respondió correctamente.'}));
 if(!response.ok){const error=Object.assign(new Error(Array.isArray(payload.message)?payload.message.join('. '):payload.message||'No se pudo completar la operación.'),{status:response.status});if(response.status===401&&channel!=='auth:login')window.dispatchEvent(new Event('dianaly:session-expired'));throw error;}
 return payload.data;
}
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=value=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(value)||0);
function printDocument(body,{ticket=false,title='DianaLy Beauty Store'}={}){
 return new Promise((resolve,reject)=>{
  const frame=document.createElement('iframe');frame.title='Vista de impresión';frame.style.cssText='position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0';
  const timeout=setTimeout(()=>{frame.remove();reject(new Error('No se pudo abrir la impresión.'));},15000);
  frame.onload=()=>{clearTimeout(timeout);try{frame.contentWindow.focus();frame.contentWindow.print();resolve({success:true});setTimeout(()=>frame.remove(),60000);}catch(error){frame.remove();reject(error);}};
  frame.srcdoc=`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escape(title)}</title><style>body{font:12px Arial,sans-serif;color:#211a1b;margin:0;padding:16px}h1{font-size:18px}h2{font-size:15px}table{width:100%;border-collapse:collapse}th,td{padding:7px 3px;text-align:left;border-bottom:1px solid #ddd}td:last-child{text-align:right}small{display:block;margin-top:5px}header{text-align:center}p{line-height:1.5}.totals{margin-top:16px;border-top:1px dashed #999}.pair{display:flex;justify-content:space-between;gap:15px;margin:7px 0}.reason{border:1px solid;padding:8px}@page{size:${ticket?'80mm auto':'A4 landscape'};margin:${ticket?'3mm':'12mm'}}${ticket?'body{max-width:74mm;margin:auto;font-size:11px}':''}</style></head><body>${body}</body></html>`;
  document.body.appendChild(frame);
 });
}
const pair=(label,value)=>`<div class="pair"><span>${escape(label)}</span><b>${escape(value)}</b></div>`;
async function printReceipt(settings){
 const sale=await invoke('web:receipt',settings);
 const folio=sale.folio||`${sale.kind==='layaway'?'AP':'BR'}-${String(sale.id).padStart(4,'0')}`;
 const items=(sale.items||[]).map(item=>`<tr><td>${escape(item.quantity)} × ${escape(item.name||item.product_name)}</td><td>${money(item.subtotal??item.quantity*item.price)}</td></tr>`).join('');
 const payments=(sale.payments||[]).map(p=>pair(p.method,money(p.amount))).join('');
 const html=`<header><h1>DIANALY BEAUTY STORE</h1><p>${escape(sale.branch_name)}<br>${escape(sale.branch_address)}<br>${escape(sale.branch_phone)}</p><h2>${sale.kind==='layaway'?'APARTADO':'NOTA DE VENTA'}</h2></header>${pair('Folio',folio)}${pair('Fecha',sale.created_at)}${sale.customer_name?pair('Cliente',sale.customer_name):''}${sale.status==='cancelled'?'<p class="reason">CANCELADO<br>'+escape(sale.cancel_reason)+'</p>':''}<table><tbody>${items}</tbody></table><div class="totals">${pair('Total',money(sale.total))}${payments}${sale.credit_balance!=null?pair('Saldo pendiente',money(sale.credit_balance)):''}${sale.cash_received!=null?pair('Efectivo recibido',money(sale.cash_received)):''}${sale.change_amount!=null?pair('Cambio',money(sale.change_amount)):''}</div>${sale.credit_concept?'<p>'+escape(sale.credit_concept)+'</p>':''}${sale.comment?'<p>'+escape(sale.comment)+'</p>':''}<p style="text-align:center">Conserve este comprobante</p>`;
 return printDocument(html,{ticket:true,title:folio});
}
async function printPayment(kind,settings){
 const receipt=await invoke('web:payment-receipt',{kind,id:settings.paymentId});
 return printDocument(`<header><h1>DIANALY BEAUTY STORE</h1><h2>COMPROBANTE DE ABONO</h2></header>${pair('Folio',receipt.folio)}${pair('Fecha',receipt.created_at)}${pair('Cliente',receipt.customer_name)}${receipt.status==='cancelled'?'<p class="reason">ABONO CANCELADO<br>'+escape(receipt.cancel_reason)+'</p>':''}${receipt.parts.map(part=>pair(part.method,money(part.original_amount))).join('')}${pair('Total abonado',money(receipt.amount??receipt.total))}${pair('Saldo actual',money(receipt.account_balance))}<p>${escape(receipt.note)}</p>`,{ticket:true,title:receipt.folio});
}
const api=Object.fromEntries(Object.entries(channels).map(([name,channel])=>[name,data=>invoke(channel,data)]));
api.getRevision=()=>invoke('sync:state');
api.listPrinters=async()=>[{name:'browser',displayName:'Diálogo de impresión del navegador',isDefault:true}];
api.printReceipt=printReceipt;
api.printCreditPayment=settings=>printPayment('credit',settings);
api.printLayawayPayment=settings=>printPayment('layaway',settings);
api.saveExcelFile=async({fileName,data})=>{const blob=new Blob([new Uint8Array(data)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=String(fileName||'DianaLy.xlsx').split(/[\\/]/).pop();a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return true;};
api.saveReportPdf=async({title,period,columns,rows,footer})=>{await printDocument(`<h1>${escape(title)}</h1><p>${escape(period)}</p><table><thead><tr>${columns.map(c=>'<th>'+escape(c.label)+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+columns.map(c=>'<td>'+escape(row[c.key])+'</td>').join('')+'</tr>').join('')}</tbody>${footer?'<tfoot><tr>'+footer.map(v=>'<th>'+escape(v)+'</th>').join('')+'</tr></tfoot>':''}</table>`,{title});return true;};
if(typeof window!=='undefined')window.pos=api;
export {invoke};
