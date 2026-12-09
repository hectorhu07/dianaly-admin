import { BadRequestException } from '@nestjs/common';
const methods=new Set(['Efectivo','Tarjeta','Tarjeta de regalo','Transferencia','Talón de pagos']);
export function validateInput(operation:string,data:any){
 const fail=(message:string):never=>{throw new BadRequestException(message)};
 if(data!==undefined&&data!==null&&typeof data==='object'&&!Array.isArray(data)){
  const scan=(value:any,depth=0)=>{if(depth>12)fail('Datos demasiado anidados.');if(typeof value==='string'&&value.length>20000)fail('Texto demasiado largo.');if(typeof value==='number'&&!Number.isFinite(value))fail('Número no válido.');if(Array.isArray(value)){if(value.length>10000)fail('Demasiados registros.');value.forEach(v=>scan(v,depth+1));}else if(value&&typeof value==='object'){for(const [key,v] of Object.entries(value)){if(['__proto__','constructor','prototype'].includes(key))fail('Campo no válido.');scan(v,depth+1);}}};scan(data);
 }
 if(['products:add','products:update'].includes(operation)){
  if(!data||typeof data.name!=='string'||data.name.trim().length<2||data.name.length>255)fail('Escribe el nombre del producto.');
  if(!Number.isFinite(Number(data.price))||Number(data.price)<0)fail('El precio debe ser cero o mayor.');
  if(!Number.isInteger(Number(data.stock))||Math.abs(Number(data.stock))>10000000)fail('Revisa las existencias.');
 }
 if(data?.method&&!methods.has(data.method)&&data.method!=='original'&&operation!=='sales:cut:movements')fail('Método de pago no válido.');
 for(const field of ['from','to','dueDate'])if(data?.[field]&&!/^\d{4}-\d{2}-\d{2}$/.test(data[field]))fail('Fecha no válida.');
 if(data?.items&&(!Array.isArray(data.items)||data.items.length>1000))fail('Revisa los productos de la operación.');
}
