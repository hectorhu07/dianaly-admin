async function migrateRecovery(db){
 await db.query(`CREATE TABLE IF NOT EXISTS recovery_confirmations (
  account_table VARCHAR(32) NOT NULL,account_id INT NOT NULL,previous_json LONGTEXT NOT NULL,
  confirmed_total DECIMAL(14,2) NOT NULL,confirmed_balance DECIMAL(14,2) NOT NULL,
  note TEXT NOT NULL,confirmed_by INT NOT NULL,confirmed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(account_table,account_id)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}
async function confirmAccount(rows,run,user,data={}){
 if(user?.role!=='admin')throw new Error('Esta acción requiere permisos de administrador.');
 const {kind,id,total,balance,note,confirmed}=data;
 if(!['credit','layaway'].includes(kind)||!Number.isInteger(id)||id===0||confirmed!==true)throw new Error('Confirma que revisaste el saldo de esta cuenta.');
 if(typeof total!=='number'||typeof balance!=='number'||!Number.isFinite(total)||!Number.isFinite(balance)||total<0||total>100000000||balance<0||balance>total)throw new Error('El saldo debe estar entre cero y el total de la cuenta.');
 const explanation=String(note||'').trim();if(explanation.length<5||explanation.length>2000)throw new Error('Indica cómo confirmaste el saldo (5 a 2000 caracteres).');
 const table=kind==='credit'?'credit_accounts':'layaways',column=kind==='credit'?'original_amount':'total';
 const account=(await rows('SELECT * FROM '+table+' WHERE id=? FOR UPDATE',[id]))[0];
 if(!account||account.status!=='recovery_pending')throw new Error('La cuenta ya fue revisada o no está pendiente de revisión.');
 if(kind==='credit'&&(await rows('SELECT status FROM sales WHERE id=? FOR UPDATE',[account.sale_id]))[0]?.status!=='completed')throw new Error('La venta original está cancelada. No se puede reactivar este crédito.');
 const cleanTotal=Math.round(total*100)/100,cleanBalance=Math.round(balance*100)/100;
 await run('INSERT INTO recovery_confirmations(account_table,account_id,previous_json,confirmed_total,confirmed_balance,note,confirmed_by) VALUES(?,?,?,?,?,?,?)',[table,id,JSON.stringify(account),cleanTotal,cleanBalance,explanation,user.id]);
 await run('UPDATE '+table+' SET '+column+'=?,balance=?,status=? WHERE id=?',[cleanTotal,cleanBalance,cleanBalance===0?'paid':'open',id]);
 return {id,status:cleanBalance===0?'paid':'open'};
}
async function guardPendingAccount(rows,operation,data){
 let table,id;
 if(['credits:status:set','credits:payment:add','credits:products:add'].includes(operation)){table='credit_accounts';id=data?.accountId;}
 if(['layaways:status:set','layaways:payment:add','layaways:products:add'].includes(operation)){table='layaways';id=data?.id;}
 if(operation==='pos:account:checkout'){table=data?.account?.kind==='credit'?'credit_accounts':'layaways';id=data?.account?.id;}
 if(operation==='admin:credit:delete'){table='credit_accounts';id=data;}
 if(operation==='admin:layaway:delete'){table='layaways';id=data;}
 if(table&&Number.isInteger(Number(id))){const account=(await rows('SELECT status FROM '+table+' WHERE id=? FOR UPDATE',[Number(id)]))[0];if(account?.status==='recovery_pending')throw new Error('Confirma el saldo recuperado antes de registrar abonos o modificar esta cuenta.');}
}
module.exports={migrateRecovery,confirmAccount,guardPendingAccount};
