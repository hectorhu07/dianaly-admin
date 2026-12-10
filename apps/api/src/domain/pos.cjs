const {issueFolio,nextPreview}=require('../database/folios.cjs');
async function nextBusinessId(table){
  if(!['sales','layaways'].includes(table))throw new Error('Tabla inválida.');
  if(context.getStore()?.origin==='web'){
    const minimum=Number((await rows('SELECT MIN(id) minimum FROM `'+table+'`'))[0]?.minimum)||0;
    return Math.min(0,minimum)-1;
  }
  const id=Number((await rows('SELECT next_value value FROM folio_sequence WHERE id=1'))[0]?.value);
  await run('UPDATE folio_sequence SET next_value=next_value+1 WHERE id=1');
  return id;
}

// Port of the Dianaly POS business rules. MySQL + request-scoped authentication.
const {
  rows,
  run,
  context,
  asyncMap,
  asyncFilter,
  asyncFind,
  asyncSome,
  asyncEvery,
  asyncForEach,
  asyncReduce
} = require('../database/mysql.cjs');
const crypto = require('node:crypto');
async function nextMovementFolio(branchId) { return issueFolio(branchId); }

async function defaultBranchId() {
  return (await rows('SELECT id FROM branches WHERE is_default=1 AND active=1 ORDER BY id LIMIT 1'))[0]?.id || (await rows('SELECT id FROM branches WHERE active=1 ORDER BY id LIMIT 1'))[0]?.id || 1;
}
async function updateProductStockTotal(productId) {
  await run('UPDATE products SET stock=COALESCE((SELECT SUM(stock) FROM branch_stock WHERE product_id=?),0) WHERE id=?', [Number(productId), Number(productId)]);
}
async function recordMovement({
  branchId,
  productId,
  name,
  type,
  quantity,
  before,
  after,
  note,
  saleId,
  userId
}) {
  await run('INSERT INTO stock_movements(branch_id,product_id,product_name,movement_type,quantity,stock_before,stock_after,note,sale_id,user_id) VALUES(?,?,?,?,?,?,?,?,?,?)', [branchId, productId || null, name, type, quantity, before, after, note || null, saleId || null, userId || null]);
}
function passwordParts(password, salt = crypto.randomBytes(16).toString('hex')) {
  return {
    salt,
    hash: crypto.scryptSync(password, salt, 64).toString('hex')
  };
}
function publicUser(user) {
  return user && {
    id: user.id,
    username: user.username,
    name: user.display_name,
    role: user.role,
    branchId: user.branch_id || null
  };
}
async function scopedBranchId(user, requested) {
  return user.role === 'admin' ? Number(requested) || (await defaultBranchId()) : Number(user.branchId) || (await defaultBranchId());
}
const PAYMENT_METHODS = ['Efectivo', 'Tarjeta', 'Tarjeta de regalo', 'Transferencia', 'Talón de pagos'];
function requireUser() {
  if (!requestContext().user) throw new Error('Inicia sesión para continuar.');
  return requestContext().user;
}
function requireAdmin() {
  const user = requireUser();
  if (user.role !== 'admin') throw new Error('Esta acción requiere permisos de administrador.');
  return user;
}
async function createUser(username, name, password, role, branchId) {
  const cleanUsername = String(username || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) throw new Error('El usuario debe tener de 3 a 32 caracteres: letras, números, punto, guion o guion bajo.');
  if (cleanName.length < 2) throw new Error('Escribe el nombre de la persona.');
  if (String(password || '').length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
  if (!['admin', 'vendedor'].includes(role)) throw new Error('Selecciona un rol válido.');
  const branch = (await rows('SELECT id FROM branches WHERE id=? AND active=1', [Number(branchId)]))[0];
  if (!branch) throw new Error('Asigna una sucursal activa al usuario.');
  const {
    salt,
    hash
  } = passwordParts(String(password));
  await run('INSERT INTO users(username,display_name,password_salt,password_hash,role,active,branch_id) VALUES(?,?,?,?,?,1,?)', [cleanUsername, cleanName, salt, hash, role, branch.id]);
  save();
  return true;
}
function ledgerRange(branch, from, to) {
  const clauses = ['cl.branch_id=?'],
    params = [branch];
  if (from) {
    clauses.push('date(cl.created_at)>=date(?)');
    params.push(from);
  }
  if (to) {
    clauses.push('date(cl.created_at)<=date(?)');
    params.push(to);
  }
  return {
    where: clauses.join(' AND '),
    params
  };
}
async function cashCut(branch, from, to) {
  const {
    where,
    params
  } = ledgerRange(branch, from, to);
  const byMethod = await rows(`SELECT method, ROUND(SUM(amount),2) total, COUNT(*) transactions,
    ROUND(SUM(CASE WHEN amount>0 THEN amount ELSE 0 END),2) received,
    ROUND(SUM(CASE WHEN amount<0 THEN -amount ELSE 0 END),2) refunded
    FROM cash_ledger cl WHERE ${where} GROUP BY method ORDER BY method`, params);
  return {
    byMethod,
    total: Math.round(byMethod.reduce((s, r) => s + r.total, 0) * 100) / 100,
    transactions: byMethod.reduce((s, r) => s + r.transactions, 0)
  };
}
async function cashCutMovements(user, {
  branchId,
  method,
  from,
  to,
  activity = 'all'
} = {}) {
  const branch = await scopedBranchId(user, branchId),
    range = ledgerRange(branch, from, to);
  if (!String(method || '').trim()) throw new Error('Selecciona un método de pago.');
  if (!['all', 'active', 'inactive'].includes(activity)) throw new Error('Selecciona un filtro de movimientos válido.');
  const entries = await rows(`SELECT cl.*,COALESCE(c.name,'Venta de mostrador') customer_name,
      COALESCE(cl.folio,cl.reference_folio) operation_key
    FROM cash_ledger cl LEFT JOIN customers c ON c.id=cl.customer_id
    WHERE ${range.where} AND cl.method=? ORDER BY cl.created_at DESC,cl.entry_id`, [...range.params, String(method)]);
  const groups = new Map();
  for (const entry of entries) {
    let group = groups.get(entry.operation_key);
    if (!group) {
      group = {
        key: entry.operation_key,
        original: null,
        fallback: entry,
        received: 0,
        refunded: 0,
        reasons: new Set(),
        inactive: false,
        cancelled: false
      };
      groups.set(entry.operation_key, group);
    }
    const cents = Math.round(entry.amount * 100);
    if (cents > 0) {
      group.received += cents;
      if (!group.original || entry.created_at < group.original.created_at) group.original = entry;
    } else {
      group.refunded -= cents;
      if (entry.description) group.reasons.add(entry.description);
    }
    group.inactive ||= entry.status !== 'completed' || cents < 0;
    group.cancelled ||= entry.status === 'cancelled';
  }
  const movements = [...groups.values()].map(group => {
    const entry = group.original || group.fallback;
    const net = group.received - group.refunded;
    const status = group.cancelled ? 'cancelled' : group.refunded > 0 ? net > 0 ? 'partial_return' : 'returned' : entry.status;
    return {
      ...entry,
      entry_id: group.key,
      amount: net / 100,
      received: group.received / 100,
      refunded: group.refunded / 100,
      reason: [...group.reasons].filter(reason => reason !== entry.description).join(' · '),
      status,
      activity: group.inactive ? 'inactive' : 'active'
    };
  }).filter(row => activity === 'all' || row.activity === activity).sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)) || left.entry_id.localeCompare(right.entry_id));
  return {
    movements,
    total: movements.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100
  };
}
async function refundAllocation(sale, item, alreadyReturned, quantity) {
  // Round cumulative boundaries so the last unit receives any residual cent.
  const base = (await rows('SELECT SUM(quantity*price) total,SUM(CASE WHEN id<? THEN quantity*price ELSE 0 END) prior FROM sale_items WHERE sale_id=?', [item.id, sale.id]))[0];
  if (!base.total) return 0;
  const centsAt = n => Math.round((Number(base.prior) + item.price * n) * sale.total * 100 / base.total);
  const remaining = Math.max(0, sale.total - (await returnedValue(sale.id)));
  return Math.max(0, Math.min(remaining, (centsAt(alreadyReturned + quantity) - centsAt(alreadyReturned)) / 100));
}
async function linkedItems(field, accountId) {
  return await rows(`SELECT si.product_id,si.product_name name,si.quantity,si.price,si.quantity*si.price subtotal
    FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.${field}=? AND s.status='completed'
    ORDER BY s.id,si.id`, [accountId]);
}
async function transaction(action) {
  return await action();
}
async function linkedAccount(sale) {
  if (sale.credit_account_id) return (await rows('SELECT id,original_amount total,balance,status FROM credit_accounts WHERE id=?', [sale.credit_account_id]))[0];
  if (sale.layaway_id) return (await rows('SELECT id,total,balance,status FROM layaways WHERE id=?', [sale.layaway_id]))[0];
  return null;
}
async function linkedTender(sale) {
  const table = sale.credit_account_id ? 'credit_payment_entries' : 'layaway_payment_entries';
  return Number((await rows('SELECT COALESCE(SUM(amount),0) amount FROM ' + table + ' WHERE sale_id=?', [sale.id]))[0].amount);
}
function refundPlan(payments, amount, method) {
  if (method !== 'original') {
    if (!PAYMENT_METHODS.includes(method)) throw new Error('Selecciona el método de devolución.');
    return amount > 0 ? [{
      method,
      amount
    }] : [];
  }
  const grouped = new Map();
  for (const payment of payments) {
    if (Number(payment.amount) > 0) grouped.set(payment.method, (grouped.get(payment.method) || 0) + Math.round(payment.amount * 100));
  }
  const total = [...grouped.values()].reduce((sum, cents) => sum + cents, 0),
    refundCents = Math.round(amount * 100);
  if (refundCents > 0 && total === 0) throw new Error('No se encontraron los métodos originales del cobro. Selecciona cómo devolver el importe.');
  let allocated = 0,
    cumulative = 0;
  return [...grouped].map(([paymentMethod, cents]) => {
    cumulative += cents;
    const boundary = Math.round(cumulative * refundCents / total);
    const entry = {
      method: paymentMethod,
      amount: (boundary - allocated) / 100
    };
    allocated = boundary;
    return entry;
  }).filter(entry => entry.amount > 0);
}
async function accountPaymentMethods(kind, id) {
  const credit = kind === 'credit',
    table = credit ? 'credit_payment_entries' : 'layaway_payment_entries';
  const key = credit ? 'account_id' : 'layaway_id';
  const saleClause = credit ? '(s.credit_account_id=? OR s.id=(SELECT sale_id FROM credit_accounts WHERE id=?))' : 's.layaway_id=?';
  return await rows(`SELECT method,SUM(amount) amount FROM (
    SELECT method,amount FROM ${table} WHERE ${key}=? AND amount>0
    UNION ALL SELECT r.method,-r.amount FROM sales_returns r JOIN sales s ON s.id=r.sale_id
      WHERE s.status='completed' AND ${saleClause}
    ) account_methods GROUP BY method`, credit ? [id, id, id] : [id, id]);
}
async function originalSalePayments(sale) {
  const credit = (await rows('SELECT id FROM credit_accounts WHERE sale_id=?', [sale.id]))[0];
  if (credit || sale.credit_account_id) return await accountPaymentMethods('credit', credit?.id || sale.credit_account_id);
  if (sale.layaway_id) return await accountPaymentMethods('layaway', sale.layaway_id);
  return await rows('SELECT method,amount FROM sale_payments WHERE sale_id=?', [sale.id]);
}
async function cancelAccountPayments(kind, id, amount, method, reason, user) {
  const credit = kind === 'credit',
    entry = credit ? 'credit_payment_entries' : 'layaway_payment_entries';
  const table = credit ? 'credit_payments' : 'layaway_payments',
    key = credit ? 'account_id' : 'layaway_id';
  const parts = await rows('SELECT * FROM ' + entry + ' WHERE ' + key + '=? AND amount>0 ORDER BY id', [id]);
  const branch = (await rows('SELECT branch_id FROM ' + (credit ? 'credit_accounts' : 'layaways') + ' WHERE id=?', [id]))[0].branch_id;
  const refunds = refundPlan(await accountPaymentMethods(kind, id), amount, method);
  for (const refund of refunds) {
    const eligible = method === 'original' ? parts.filter(part => part.method === refund.method) : parts;
    const total = eligible.reduce((sum, part) => sum + Math.round(part.amount * 100), 0);
    if (!total) throw new Error('No se encontraron los pagos que corresponden a la devolución.');
    let cumulative = 0,
      allocated = 0;
    for (const part of eligible) {
      cumulative += Math.round(part.amount * 100);
      const boundary = Math.round(cumulative * Math.round(refund.amount * 100) / total);
      const value = (boundary - allocated) / 100;
      allocated = boundary;
      if (value > 0) await run('INSERT INTO payment_refunds(credit_payment_id,layaway_payment_id,branch_id,amount,method,reason,user_id) VALUES(?,?,?,?,?,?,?)', [credit ? part.id : null, credit ? null : part.id, branch, value, refund.method, reason, user.id]);
    }
  }
  for (const part of parts) await run("UPDATE " + table + " SET cancelled_at=datetime('now','localtime'),cancel_reason=?,cancelled_by=? WHERE id=?", [reason, user.id, part.id]);
}
async function refundDue(sale) {
  const linked = await linkedAccount(sale);
  if (linked) return Math.max(await linkedTender(sale), Math.round((sale.total - linked.balance) * 100) / 100);
  const credit = (await rows('SELECT original_amount-balance paid FROM credit_accounts WHERE sale_id=?', [sale.id]))[0];
  return credit ? Math.max(0, Math.round(credit.paid * 100) / 100) : (await rows('SELECT COALESCE(SUM(amount),0) paid FROM sale_payments WHERE sale_id=?', [sale.id]))[0].paid;
}
async function returnedValue(saleId) {
  return (await rows('SELECT ROUND(COALESCE(SUM(ri.quantity*ri.unit_amount),0),2) amount FROM sales_return_items ri JOIN sales_returns r ON r.id=ri.return_id WHERE r.sale_id=?', [saleId]))[0].amount;
}
async function setLinkedAmounts(sale, total, balance) {
  const next = Math.max(0, Math.round(balance * 100) / 100),
    status = next === 0 ? 'paid' : 'open';
  if (sale.credit_account_id) await run("UPDATE credit_accounts SET original_amount=ROUND(?,2),balance=?,status=?,status_manual=0,closed_at=CASE WHEN ?='paid' THEN datetime('now','localtime') END WHERE id=?", [total, next, status, status, sale.credit_account_id]);else await run('UPDATE layaways SET total=ROUND(?,2),balance=?,status=? WHERE id=?', [total, next, status, sale.layaway_id]);
}
async function reverseLinkedCharge(sale, allowRefund) {
  const account = await linkedAccount(sale);
  if (!account) return;
  if (!['paid', 'open'].includes(account.status)) throw new Error('La cuenta está cerrada. Administra este movimiento desde la cuenta.');
  const charge = sale.total - (await returnedValue(sale.id));
  const refunds = (await rows('SELECT COALESCE(SUM(amount),0) amount FROM sales_returns WHERE sale_id=?', [sale.id]))[0].amount;
  const balance = Math.round((account.balance + (await linkedTender(sale)) - charge - (allowRefund ? 0 : refunds)) * 100) / 100;
  if (balance < 0 && !allowRefund) throw new Error('Hay abonos posteriores que cubren este cargo. Cancela la venta para registrar la devolución correspondiente.');
  await setLinkedAmounts(sale, account.total - charge, balance);
}
async function restoreItems(branchId, items, saleId, reason, userId) {
  for (const item of items) {
    if (item.product_id == null || item.quantity <= 0) continue;
    const before = Number((await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [branchId, item.product_id]))[0]?.stock || 0);
    const after = before + item.quantity;
    await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [branchId, item.product_id, after]);
    await updateProductStockTotal(item.product_id);
    await recordMovement({
      branchId,
      productId: item.product_id,
      name: item.name,
      type: 'cancelacion',
      quantity: item.quantity,
      before,
      after,
      note: reason,
      saleId,
      userId
    });
  }
}
async function saleStockItems(id) {
  return await rows(`SELECT product_id,product_name name,quantity-COALESCE((SELECT SUM(ri.quantity) FROM sales_return_items ri WHERE ri.sale_item_id=si.id),0) quantity FROM sale_items si WHERE sale_id=?`, [id]);
}
async function markSaleCancelled(sale, reason, userId) {
  if (sale.status !== 'completed') return;
  await restoreItems(sale.branch_id, await saleStockItems(sale.id), sale.id, reason, userId);
  await run("UPDATE sales SET status='cancelled',cancel_reason=?,cancelled_at=datetime('now','localtime'),cancelled_by=? WHERE id=?", [reason, userId, sale.id]);
}
async function deleteSaleRows(sale) {
  if (sale.status === 'completed') await restoreItems(sale.branch_id, await saleStockItems(sale.id), null, 'Eliminación de venta BR-' + sale.id, requireUser().id);
  for (const table of ['credit_payments', 'layaway_payments', 'stock_movements']) await run('DELETE FROM ' + table + ' WHERE sale_id=?', [sale.id]);
  await run('DELETE FROM sales_return_items WHERE return_id IN (SELECT id FROM sales_returns WHERE sale_id=?)', [sale.id]);
  for (const table of ['sales_returns', 'sale_payments', 'sale_items']) await run('DELETE FROM ' + table + ' WHERE sale_id=?', [sale.id]);
  await run('DELETE FROM sales WHERE id=?', [sale.id]);
}
async function deleteCredit(id) {
  const ca = (await rows('SELECT * FROM credit_accounts WHERE id=?', [id]))[0];
  if (!ca) throw new Error('No se encontró el crédito.');
  await run('DELETE FROM credit_payments WHERE account_id=?', [id]);
  for (const s of await rows('SELECT * FROM sales WHERE credit_account_id=?', [id])) await deleteSaleRows(s);
  await run('DELETE FROM credit_accounts WHERE id=?', [id]);
  await deleteSaleRows((await rows('SELECT * FROM sales WHERE id=?', [ca.sale_id]))[0]);
}
async function saleDisplayStatus(sale) {
  if (sale.status === 'cancelled') return 'cancelled';
  const quantities = (await rows(`SELECT COALESCE(SUM(si.quantity),0) quantity,
    COALESCE(SUM(MIN(si.quantity,COALESCE((SELECT SUM(ri.quantity) FROM sales_return_items ri WHERE ri.sale_item_id=si.id),0))),0) returned
    FROM sale_items si WHERE si.sale_id=?`, [sale.id]))[0];
  if (quantities.returned > 0) return quantities.returned >= quantities.quantity ? 'returned' : 'partial_return';
  return sale.status;
}
async function presentSaleReceipt(sale, items, payments) {
  sale = {
    ...sale,
    display_status: await saleDisplayStatus(sale)
  };
  if ((sale.credit_account_id || sale.layaway_id) && !items.length && payments.length) {
    const total = Math.round(payments.reduce((sum, p) => sum + Number(p.amount), 0) * 100) / 100;
    return {
      ...sale,
      kind: 'payment',
      folio: payments[0].folio,
      total,
      subtotal: total,
      discount: 0,
      credit_total: null,
      items: payments.map((p, index) => ({
        id: 'payment-' + index,
        name: p.note || 'Abono a la cuenta',
        sku: null,
        quantity: 1,
        price: p.amount,
        subtotal: p.amount
      })),
      payments
    };
  }
  return {
    ...sale,
    folio: sale.folio || 'BR-' + String(sale.id).padStart(4, '0'),
    items,
    payments
  };
}
async function layawayReceipt(id, user) {
  const record = (await rows(`SELECT l.*,c.name customer_name,b.name branch_name,b.address branch_address,b.phone branch_phone
    FROM layaways l JOIN customers c ON c.id=l.customer_id JOIN branches b ON b.id=l.branch_id
    WHERE l.id=? AND (?=1 OR l.branch_id=?)`, [Number(id), user.role === 'admin' ? 1 : 0, await scopedBranchId(user)]))[0];
  if (!record) throw new Error('No se encontró el apartado.');
  const items = [...(await rows('SELECT id,product_id,name,quantity,price,quantity*price subtotal FROM layaway_items WHERE layaway_id=? ORDER BY id', [record.id])), ...(await linkedItems('layaway_id', record.id))];
  const payments = await rows('SELECT method,amount,folio FROM layaway_payment_entries WHERE layaway_id=? AND amount>0 ORDER BY id', [record.id]);
  const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0);
  return {
    ...record,
    kind: 'layaway',
    folio: record.folio || 'AP-' + String(record.id).padStart(4, '0'),
    items,
    payments,
    discount: Math.max(0, Math.round((subtotal - record.total) * 100) / 100),
    subtotal,
    credit_balance: record.balance,
    cash_received: null,
    change_amount: null,
    cashier: '',
    payment: [...new Set(payments.map(p => p.method))].join(' + ') || 'Sin abono'
  };
}
async function paymentInfo(kind, id, user) {
  if (!['credit', 'layaway'].includes(kind)) throw new Error('Tipo de abono inválido.');
  const credit = kind === 'credit';
  const entry = credit ? 'credit_payment_entries' : 'layaway_payment_entries';
  const account = credit ? 'credit_accounts' : 'layaways';
  const key = credit ? 'account_id' : 'layaway_id';
  const p = (await rows(`SELECT p.*,a.branch_id,a.customer_id,a.balance account_balance,a.status account_status,c.name customer_name
    FROM ${entry} p JOIN ${account} a ON a.id=p.${key} LEFT JOIN customers c ON c.id=a.customer_id
    WHERE p.id=? AND (?=1 OR a.branch_id=?)`, [Number(id), user.role === 'admin' ? 1 : 0, await scopedBranchId(user)]))[0];
  if (!p) throw new Error('No se encontró el abono.');
  const parts = await rows('SELECT * FROM ' + entry + ' WHERE ' + key + '=? AND folio=? ORDER BY id', [credit ? p.account_id : p.layaway_id, p.folio]);
  const active = parts.filter(part => !part.cancelled_at);
  const methods = [...new Set(active.map(part => part.method))];
  return {
    ...p,
    kind: 'payment',
    account_kind: kind,
    parts,
    total: Math.round(parts.reduce((sum, part) => sum + part.original_amount, 0) * 100) / 100,
    refund_due: Math.round(active.reduce((sum, part) => sum + part.original_amount, 0) * 100) / 100,
    method: methods.length === 1 ? methods[0] : 'original',
    status: active.length ? 'completed' : 'cancelled',
    cancelled_at: active.length ? null : p.cancelled_at
  };
}
async function listSales(filters = {}, user = requireUser()) {
  const params = [],
    conditions = [];
  const branch = user.role === 'admin' ? Number(filters.branchId) : await scopedBranchId(user);
  if (branch) {
    conditions.push('branch_id=?');
    params.push(branch);
  }
  if (filters.from) {
    conditions.push('date(created_at)>=date(?)');
    params.push(filters.from);
  }
  if (filters.to) {
    conditions.push('date(created_at)<=date(?)');
    params.push(filters.to);
  }
  if (PAYMENT_METHODS.includes(filters.payment)) {
    conditions.push("instr(','||method_keys||',', ','||?||',')>0");
    params.push(filters.payment);
  }
  if (['completed', 'cancelled'].includes(filters.status)) {
    conditions.push("kind IN ('sale','payment') AND status=?");
    if (filters.status === 'completed') conditions.push("NOT has_any_return");
    params.push(filters.status);
  } else if (filters.status === 'returned') {
    conditions.push("kind='sale' AND status='completed' AND has_any_return AND returnable_units=0");
  } else if (filters.status === 'partial_return') {
    conditions.push("kind='sale' AND status='completed' AND has_any_return AND returnable_units>0");
  } else if (['layaway_open', 'layaway_paid', 'layaway_delivered', 'layaway_cancelled'].includes(filters.status)) {
    conditions.push("kind='layaway' AND status=?");
    params.push(filters.status.substring(8));
  }
  const term = String(filters.query || '').trim();
  if (term) {
    conditions.push("(instr(lower(folio||' '||customer_name||' '||items_detail||' '||search_codes),lower(?))>0 OR EXISTS(SELECT 1 FROM folio_aliases alias WHERE ((alias.operation_id=m.id AND alias.operation_kind=m.kind) OR (m.kind='payment' AND alias.operation_kind='sale' AND alias.operation_id=m.sale_id)) AND instr(lower(alias.old_folio),lower(?))>0))");
    params.push(term, term);
  }
  const history = await rows(`WITH sale_lines AS (
      SELECT si.sale_id,SUM(si.quantity) units,SUM(si.quantity-COALESCE((SELECT SUM(ri.quantity) FROM sales_return_items ri WHERE ri.sale_item_id=si.id),0)) returnable_units,
        GROUP_CONCAT(COALESCE(si.product_name,p.name,'Producto')||' x'||si.quantity,'; ') detail,
        GROUP_CONCAT(COALESCE(si.product_sku,'')||' '||COALESCE(p.barcode,'')||' '||COALESCE(p.source_code,''),' ') codes
      FROM sale_items si LEFT JOIN products p ON p.id=si.product_id GROUP BY si.sale_id
    ), lay_lines AS (
      SELECT li.layaway_id,SUM(li.quantity) units,GROUP_CONCAT(li.name||' x'||li.quantity,'; ') detail,
        GROUP_CONCAT(COALESCE(p.sku,'')||' '||COALESCE(p.barcode,'')||' '||COALESCE(p.source_code,''),' ') codes
      FROM layaway_items li LEFT JOIN products p ON p.id=li.product_id GROUP BY li.layaway_id
    ), tenders AS (
      SELECT sp.sale_id,GROUP_CONCAT(DISTINCT sp.method) methods,SUM(sp.amount) amount,GROUP_CONCAT(sp.folio,' ') folios
      FROM (
        SELECT sale_id,method,amount,folio FROM sale_payments
        UNION ALL SELECT cp.sale_id,cp.method,cp.amount,cp.folio FROM credit_payment_entries cp JOIN sales sx ON sx.id=cp.sale_id WHERE sx.credit_account_id IS NOT NULL AND cp.amount>0
        UNION ALL SELECT lp.sale_id,lp.method,lp.amount,lp.folio FROM layaway_payment_entries lp JOIN sales sx ON sx.id=lp.sale_id WHERE sx.layaway_id IS NOT NULL AND lp.amount>0
      ) sp GROUP BY sp.sale_id
    ), movements AS (
      SELECT 'sale' kind,s.id,COALESCE(s.folio,printf('BR-%04d',s.id)) folio,s.created_at,s.branch_id,s.customer_id,s.status,s.total,
        COALESCE(t.amount,0) gross_received_amount,
        CASE WHEN s.credit_account_id IS NOT NULL OR s.layaway_id IS NOT NULL THEN replace(s.payment,' + ',',') ELSE COALESCE(t.methods,s.payment) END method_keys,
        COALESCE(sl.units,0) units,COALESCE(sl.returnable_units,0) returnable_units,COALESCE(sl.detail,'') items_detail,
        COALESCE(sl.codes,'')||' '||COALESCE(t.folios,'') search_codes,COALESCE(s.customer_name,c.name,'') customer_name,
        COALESCE(u.display_name,'') cashier,s.cancel_reason,s.discount,s.cash_received,s.change_amount,
        (ca.id IS NOT NULL OR s.credit_account_id IS NOT NULL) has_credit,s.layaway_id,
        EXISTS(SELECT 1 FROM sales_returns r WHERE r.sale_id=s.id) has_any_return,NULL account_kind,NULL account_id,s.id sale_id
      FROM sales s LEFT JOIN sale_lines sl ON sl.sale_id=s.id LEFT JOIN credit_accounts ca ON ca.sale_id=s.id
        LEFT JOIN tenders t ON t.sale_id=s.id LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.sold_by
      WHERE sl.sale_id IS NOT NULL OR (s.credit_account_id IS NULL AND s.layaway_id IS NULL)
      UNION ALL
      SELECT 'layaway',l.id,COALESCE(l.folio,printf('AP-%04d',l.id)),l.created_at,l.branch_id,l.customer_id,l.status,l.total,COALESCE((SELECT SUM(lp.amount) FROM layaway_payment_entries lp JOIN layaway_payments original ON original.id=lp.id WHERE lp.layaway_id=l.id AND original.initial_payment=1),0),
        COALESCE((SELECT GROUP_CONCAT(DISTINCT lp.method) FROM layaway_payment_entries lp WHERE lp.layaway_id=l.id),''),
        COALESCE(ll.units,0),0,COALESCE(ll.detail,''),COALESCE(ll.codes,''),COALESCE(c.name,''),'',NULL,0,NULL,NULL,0,l.id,0,NULL,l.id,NULL
      FROM layaways l LEFT JOIN lay_lines ll ON ll.layaway_id=l.id LEFT JOIN customers c ON c.id=l.customer_id
      UNION ALL
      SELECT 'payment',cp.id,cp.folio,cp.created_at,ca.branch_id,ca.customer_id,CASE WHEN cp.cancelled_at IS NOT NULL THEN 'cancelled' ELSE 'completed' END,cp.original_amount,cp.original_amount,cp.method,
        0,0,COALESCE(cp.note,'Abono de crédito'),printf('BR-%04d',ca.sale_id),COALESCE(c.name,''),COALESCE(u.display_name,cp.user_name,''),cp.cancel_reason,0,NULL,NULL,0,NULL,0,'credit',ca.id,cp.sale_id
      FROM credit_payment_entries cp JOIN credit_accounts ca ON ca.id=cp.account_id LEFT JOIN customers c ON c.id=ca.customer_id LEFT JOIN users u ON u.id=cp.user_id
      WHERE (cp.sale_id IS NULL OR cp.sale_id<>ca.sale_id) AND (cp.sale_id IS NULL OR NOT EXISTS(SELECT 1 FROM sales sx JOIN sale_items si ON si.sale_id=sx.id WHERE sx.id=cp.sale_id AND sx.credit_account_id IS NOT NULL))
      UNION ALL
      SELECT 'payment',lp.id,lp.folio,lp.created_at,l.branch_id,l.customer_id,CASE WHEN lp.cancelled_at IS NOT NULL THEN 'cancelled' ELSE 'completed' END,lp.original_amount,lp.original_amount,lp.method,
        0,0,COALESCE(lp.note,'Abono de apartado'),COALESCE(l.folio,printf('AP-%04d',l.id)),COALESCE(c.name,''),COALESCE(u.display_name,''),lp.cancel_reason,0,NULL,NULL,0,l.id,0,'layaway',l.id,lp.sale_id
      FROM layaway_payment_entries lp JOIN layaways l ON l.id=lp.layaway_id LEFT JOIN customers c ON c.id=l.customer_id LEFT JOIN users u ON u.id=lp.user_id
      WHERE lp.id NOT IN (SELECT id FROM layaway_payments WHERE initial_payment=1) AND (lp.sale_id IS NULL OR NOT EXISTS(SELECT 1 FROM sale_items si WHERE si.sale_id=lp.sale_id))
    )
    SELECT m.*,
      CASE WHEN status='cancelled' THEN 0 WHEN kind='sale' THEN MAX(0,ROUND(gross_received_amount-COALESCE((SELECT SUM(amount) FROM sales_returns r WHERE r.sale_id=m.id),0),2)) ELSE gross_received_amount END received_amount,
      CASE WHEN status='cancelled' THEN 'cancelled' WHEN kind='sale' AND has_any_return AND returnable_units=0 THEN 'returned' WHEN kind='sale' AND has_any_return THEN 'partial_return' ELSE status END display_status,
      COALESCE((SELECT name FROM branches WHERE id=m.branch_id),'') branch_name,replace(method_keys,',',' + ') payment_methods,
      CASE WHEN kind='layaway' THEN (SELECT balance FROM layaways WHERE id=m.id) END balance,
      CASE WHEN kind='sale' THEN COALESCE((SELECT id FROM credit_payment_entries WHERE sale_id=m.id AND amount>0 LIMIT 1),(SELECT id FROM layaway_payment_entries WHERE sale_id=m.id AND amount>0 LIMIT 1)) WHEN kind='layaway' THEN (SELECT lp.id FROM layaway_payment_entries lp JOIN layaway_payments original ON original.id=lp.id WHERE lp.layaway_id=m.id AND original.initial_payment=1 AND lp.amount>0 LIMIT 1) END payment_id,
      CASE WHEN kind='sale' AND (EXISTS(SELECT 1 FROM sales sx WHERE sx.id=m.id AND sx.credit_account_id IS NOT NULL) OR EXISTS(SELECT 1 FROM credit_accounts root WHERE root.sale_id=m.id)) THEN 'credit' ELSE 'layaway' END payment_kind,
      (kind='sale' AND EXISTS(SELECT 1 FROM credit_accounts root WHERE root.sale_id=m.id)) root_credit, (has_any_return AND returnable_units=0) has_return,(kind='sale' AND status='completed' AND NOT has_any_return) can_cancel
    FROM movements m ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}
    ORDER BY created_at DESC,CAST(substr(folio,4) AS INTEGER) DESC,id DESC`, params);
  return history;
}
function initHandlers() {
  ipcMain.handle('auth:login', async (_e, {
    username,
    password
  }) => {
    const user = (await rows('SELECT * FROM users WHERE username=? AND active=1', [String(username || '').trim().toLowerCase()]))[0];
    if (!user) throw new Error('Usuario o contraseña incorrectos.');
    const given = crypto.scryptSync(String(password || ''), user.password_salt, 64);
    if (!crypto.timingSafeEqual(given, Buffer.from(user.password_hash, 'hex'))) throw new Error('Usuario o contraseña incorrectos.');
    requestContext().user = publicUser(user);
    return requestContext().user;
  });
  ipcMain.handle('auth:session', () => requestContext().user);
  ipcMain.handle('auth:logout', () => {
    requestContext().user = null;
    return true;
  });
  ipcMain.handle('branches:list', async () => {
    requireUser();
    return await rows('SELECT * FROM branches ORDER BY is_default DESC,name');
  });
  ipcMain.handle('branches:create', async (_e, b) => {
    requireAdmin();
    const name = String(b.name || '').trim();
    if (name.length < 2) throw new Error('Escribe el nombre de la sucursal.');
    await run('INSERT INTO branches(name,address,phone,active,is_default) VALUES(?,?,?,1,0)', [name, String(b.address || '').trim(), String(b.phone || '').trim()]);
    const id = (await rows('SELECT last_insert_rowid() id'))[0].id;
    await run('INSERT INTO branch_stock(branch_id,product_id,stock) SELECT ?,id,0 FROM products', [id]);
    save();
    return true;
  });
  ipcMain.handle('branches:update', async (_e, b) => {
    requireAdmin();
    const name = String(b.name || '').trim();
    if (name.length < 2) throw new Error('Escribe el nombre de la sucursal.');
    if (!b.active && Number(b.id) === (await defaultBranchId())) throw new Error('La sucursal principal debe permanecer activa.');
    if (!b.active && (await rows('SELECT id FROM branches WHERE active=1')).length <= 1) throw new Error('Debe permanecer al menos una sucursal activa.');
    await run('UPDATE branches SET name=?,address=?,phone=?,active=? WHERE id=?', [name, String(b.address || '').trim(), String(b.phone || '').trim(), b.active ? 1 : 0, Number(b.id)]);
    save();
    return true;
  });
  ipcMain.handle('customers:list', async () => {
    requireUser();
    return await rows('SELECT * FROM customers WHERE active=1 ORDER BY name');
  });
  ipcMain.handle('customers:create', async (_e, c) => {
    requireUser();
    const name = String(c.name || '').trim();
    if (name.length < 2) throw new Error('Escribe el nombre del cliente.');
    await run('INSERT INTO customers(name,phone,email,notes,active,is_student) VALUES(?,?,?,?,1,?)', [name, String(c.phone || '').trim(), String(c.email || '').trim(), String(c.notes || '').trim(), c.isStudent ? 1 : 0]);
    const id = (await rows('SELECT last_insert_rowid() id'))[0].id;
    save();
    return {
      id,
      name
    };
  });
  ipcMain.handle('customers:student:set', async (_e, {
    id,
    isStudent
  }) => {
    requireUser();
    if (!(await rows('SELECT id FROM customers WHERE id=? AND active=1', [Number(id)])).length) throw new Error('No se encontró la clienta.');
    await run('UPDATE customers SET is_student=? WHERE id=?', [isStudent ? 1 : 0, Number(id)]);
    save();
    return true;
  });
  ipcMain.handle('products:clear', async () => {
    requireAdmin();
    const count = (await rows('SELECT COUNT(*) total FROM products'))[0]?.total || 0;
    await run('BEGIN');
    try {
      await run(`UPDATE sale_items SET product_name=COALESCE(product_name,(SELECT name FROM products WHERE products.id=sale_items.product_id),'Producto'),product_sku=COALESCE(product_sku,(SELECT sku FROM products WHERE products.id=sale_items.product_id))`);
      await run(`UPDATE sales_return_items SET product_name=COALESCE(product_name,(SELECT name FROM products WHERE products.id=sales_return_items.product_id),'Producto')`);
      await run('UPDATE sale_items SET product_id=NULL');
      await run('UPDATE layaway_items SET product_id=NULL');
      await run('UPDATE sales_return_items SET product_id=NULL');
      await run('UPDATE stock_movements SET product_id=NULL');
      await run('DELETE FROM branch_stock');
      await run('DELETE FROM products');
      await run('COMMIT');
      save();
      return {
        deleted: Number(count)
      };
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  ipcMain.handle('database:reset', async (_event, data) => {
    requireAdmin();
    if (data?.confirmation !== 'BORRAR TODO') throw new Error('Escribe BORRAR TODO para confirmar.');
    // The caller owns the transaction. Keep users and schema migrations, and
    // re-create the branch required by users.branch_id before committing.
    await run('SET FOREIGN_KEY_CHECKS=0');
    try {
      for (const table of require('../database/replication.cjs').tables) {
        if (table.name !== 'users' && table.name !== 'branches') await run('DELETE FROM `'+table.name+'`');
      }
      for (const table of ['folio_issues','folio_terminals','folio_series','web_sessions','web_operations']) await run('DELETE FROM `'+table+'`');
      await run('DELETE FROM branches');
      await run("INSERT INTO branches(id,name,address,phone,active,is_default) VALUES(1,'Sucursal principal','','',1,1)");
      await run('UPDATE users SET branch_id=1');
      await run('UPDATE folio_sequence SET next_value=1 WHERE id=1');
      await run("INSERT INTO folio_series(series_key,branch_id,next_value) VALUES('BR',1,1)");
      await run("INSERT INTO folio_series(series_key,branch_id,next_value) VALUES('WEB',NULL,1)");
      const serverId=crypto.randomUUID();
      await run('UPDATE web_sync_state SET reset_epoch=reset_epoch+1,server_id=? WHERE id=1',[serverId]);
      const epoch=(await rows('SELECT reset_epoch FROM web_sync_state WHERE id=1'))[0].reset_epoch;
      return {resetEpoch:Number(epoch),serverId};
    } finally {
      await run('SET FOREIGN_KEY_CHECKS=1');
    }
  });
  ipcMain.handle('products:list', async (_e, branchId) => {
    const user = requireUser();
    if (branchId === 'all') {
      requireAdmin();
      return await rows('SELECT p.id,p.name,p.category,p.sku,p.price,COALESCE((SELECT SUM(bs.stock) FROM branch_stock bs WHERE bs.product_id=p.id),0) stock,p.low_stock,p.color,p.brand,p.tone,p.tone_code,p.barcode,p.source_code,p.unit_measure,p.discount_percent,1 in_branch FROM products p ORDER BY p.name,p.tone');
    }
    const branch = await scopedBranchId(user, branchId);
    return await rows('SELECT p.id,p.name,p.category,p.sku,p.price,COALESCE(bs.stock,0) stock,p.low_stock,p.color,p.brand,p.tone,p.tone_code,p.barcode,p.source_code,p.unit_measure,p.discount_percent,CASE WHEN COALESCE(bs.stock,0)<>0 OR EXISTS(SELECT 1 FROM stock_movements m WHERE m.branch_id=? AND m.product_id=p.id) THEN 1 ELSE 0 END in_branch FROM products p LEFT JOIN branch_stock bs ON bs.product_id=p.id AND bs.branch_id=? ORDER BY p.name,p.tone', [branch, branch]);
  });
  ipcMain.handle('products:import', async (_e, payload) => {
    const user = requireAdmin(),
      branch = await scopedBranchId(user, payload?.branchId),
      items = payload?.rows;
    if (!Array.isArray(items) || !items.length) throw new Error('El archivo no contiene productos para importar.');
    let created = 0,
      updated = 0;
    await run('BEGIN');
    try {
      for (const row of items) {
        const name = String(row.name || '').trim(),
          sku = String(row.sku || '').trim(),
          brand = String(row.brand || '').trim(),
          barcode = String(row.barcode || '').trim(),
          unit = String(row.unit_measure || '').trim(),
          price = String(row.price ?? '').trim() === '' ? null : Number(row.price);
        if (!name) continue;
        if (price !== null && (!Number.isFinite(price) || price < 0)) throw new Error('Precio inválido para ' + name + '.');
        let product = sku ? (await rows('SELECT id,stock FROM products WHERE sku=?', [sku]))[0] : null;
        if (!product && barcode) product = (await rows('SELECT id,stock FROM products WHERE barcode=?', [barcode]))[0];
        if (product) {
          await run('UPDATE products SET name=?,brand=COALESCE(?,brand),barcode=COALESCE(?,barcode),unit_measure=COALESCE(?,unit_measure),price=COALESCE(?,price) WHERE id=?', [name, brand || null, barcode || null, unit || null, price, product.id]);
          updated++;
        } else {
          if (price === null) throw new Error('Falta el precio de ' + name + '.');
          await run('INSERT INTO products(name,category,sku,price,stock,low_stock,color,brand,barcode,unit_measure) VALUES(?,?,?,?,0,5,?,?,?,?)', [name, 'Maquillaje', sku || null, price, '#e8b7ad', brand || null, barcode || null, unit || 'PZA']);
          const id = (await rows('SELECT last_insert_rowid() id'))[0].id;
          await run('INSERT OR IGNORE INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,0)', [branch, id]);
          created++;
        }
      }
      await run('COMMIT');
      save();
      return {
        created,
        updated
      };
    } catch (err) {
      await run('ROLLBACK');
      throw err;
    }
  });
  ipcMain.handle('products:add', async (_e, p) => {
    const user = requireAdmin();
    const branch = await scopedBranchId(user, p.branchId),
      stock = Math.trunc(Number(p.stock) || 0);
    await run('INSERT INTO products(name,category,sku,price,stock,low_stock,color,brand,tone,tone_code,barcode,source_code,unit_measure,discount_percent) VALUES(?,?,?,?,0,?,?,?,?,?,?,?,?,?)', [p.name, p.category, p.sku || null, Number(p.price), Number(p.low_stock || 5), p.color || '#e8b7ad', p.brand || null, p.tone || null, p.tone_code || null, p.barcode || null, p.source_code || null, String(p.unit_measure || 'pzas.').trim(), Math.min(100, Math.max(0, Number(p.discount_percent) || 0))]);
    const id = (await rows('SELECT last_insert_rowid() id'))[0].id;
    await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?)', [branch, id, stock]);
    await updateProductStockTotal(id);
    if (stock !== 0) await recordMovement({
      branchId: branch,
      productId: id,
      name: p.name,
      type: 'entrada',
      quantity: stock,
      before: 0,
      after: stock,
      note: 'Existencia inicial',
      userId: user.id
    });
    save();
    return true;
  });
  ipcMain.handle('stock:receive', async (_e, {
    productId,
    branchId,
    quantity,
    note = ''
  }) => {
    const user = requireAdmin(),
      branch = await scopedBranchId(user, branchId),
      product = (await rows('SELECT id,name FROM products WHERE id=?', [Number(productId)]))[0],
      qty = Number(quantity),
      cleanNote = String(note || '').trim().slice(0, 180);
    if (!product) throw new Error('Selecciona un producto válido.');
    if (!Number.isInteger(qty) || qty < 1) throw new Error('La cantidad debe ser un entero mayor que cero.');
    const before = Number((await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [branch, product.id]))[0]?.stock || 0),
      after = before + qty;
    await run('BEGIN');
    try {
      await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [branch, product.id, after]);
      await updateProductStockTotal(product.id);
      await recordMovement({
        branchId: branch,
        productId: product.id,
        name: product.name,
        type: 'entrada',
        quantity: qty,
        before,
        after,
        note: cleanNote || 'Entrada de inventario',
        userId: user.id
      });
      await run('COMMIT');
      save();
      return {
        stock: after
      };
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  ipcMain.handle('products:update', async (_e, p) => {
    const user = requireAdmin();
    const id = Number(p.id),
      branch = await scopedBranchId(user, p.branchId),
      old = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [branch, id]))[0];
    const before = old?.stock || 0,
      stock = Math.trunc(Number(p.stock) || 0);
    await run('UPDATE products SET name=?,category=?,sku=?,price=?,low_stock=?,brand=?,tone=?,tone_code=?,barcode=?,source_code=?,unit_measure=?,discount_percent=? WHERE id=?', [p.name, p.category, p.sku || null, Number(p.price), Number(p.low_stock || 5), p.brand || null, p.tone || null, p.tone_code || null, p.barcode || null, p.source_code || null, String(p.unit_measure || 'pzas.').trim(), Math.min(100, Math.max(0, Number(p.discount_percent) || 0)), id]);
    await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [branch, id, stock]);
    await updateProductStockTotal(id);
    if (before !== stock) await recordMovement({
      branchId: branch,
      productId: id,
      name: p.name,
      type: 'ajuste',
      quantity: stock - before,
      before,
      after: stock,
      note: 'Ajuste de inventario',
      userId: user.id
    });
    save();
    return true;
  });
  ipcMain.handle('sales:create', async (_e, {
    items,
    payment,
    payments,
    creditEnabled = false,
    cashReceived,
    discount = 0,
    branchId,
    customerId,
    comment = '',
    creditConcept = ''
  }) => {
    const user = requireUser(),
      cleanComment = String(comment || '').trim(),
      cleanCreditConcept = String(creditConcept || '').trim().slice(0, 180),
      explicitCredit = Boolean(creditEnabled),
      creditMode = explicitCredit;
    if (cleanComment.length > 500) throw new Error('El comentario no puede superar 500 caracteres.');
    if (!Array.isArray(items) || !items.length) throw new Error('Agrega al menos un producto.');
    const branch = (await rows('SELECT id FROM branches WHERE id=? AND active=1', [await scopedBranchId(user, branchId)]))[0];
    if (!branch) throw new Error('Selecciona una sucursal activa.');
    const customer = customerId ? (await rows('SELECT id,name,is_student FROM customers WHERE id=? AND active=1', [Number(customerId)]))[0] : null;
    if (customerId && !customer) throw new Error('El cliente seleccionado no está disponible.');
    await run('BEGIN');
    try {
      let subtotal = 0,
        lineDiscountTotal = 0;
      const prepared = [];
      for (const item of items) {
        const quantity = Number(item.quantity);
        if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Revisa las cantidades de la venta.');
        if (item.custom) {
          const name = String(item.name || '').trim(),
            price = Number(item.price),
            unitDiscount = Math.round(Number(item.unitDiscount || 0) * 100) / 100;
          if (name.length < 2 || !Number.isFinite(price) || price < 0 || !Number.isFinite(unitDiscount) || unitDiscount < 0 || unitDiscount > price) throw new Error('Revisa el nombre y precio del producto manual.');
          prepared.push({
            custom: true,
            name,
            sku: null,
            price: Math.round((price - unitDiscount) * 100) / 100,
            quantity
          });
          subtotal += price * quantity;
          lineDiscountTotal += unitDiscount * quantity;
        } else {
          const product = (await rows('SELECT * FROM products WHERE id=?', [Number(item.id)]))[0];
          if (!product) throw new Error('No se encontró un producto de la venta.');
          let price = Math.round(Number(product.price) * (1 - (Number(product.discount_percent) || 0) / 100) * 100) / 100;
          if ((requestContext().terminalSale || creditMode || Number(product.price) === 0) && item.price !== undefined) {
            price = Number(item.price);
            if (!Number.isFinite(price) || price < 0) throw new Error('El precio del artículo debe ser cero o mayor.');
          }
          const unitDiscount = Math.round(Number(item.unitDiscount || 0) * 100) / 100;
          if (!Number.isFinite(unitDiscount) || unitDiscount < 0 || unitDiscount > price) throw new Error('El descuento por unidad no es válido.');
          prepared.push({
            custom: false,
            id: product.id,
            name: product.name,
            sku: product.sku,
            price: Math.round((price - unitDiscount) * 100) / 100,
            quantity
          });
          subtotal += price * quantity;
          lineDiscountTotal += unitDiscount * quantity;
        }
      }
      const discountAmount = Math.round((Number(discount) + lineDiscountTotal) * 100) / 100;
      if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount > subtotal) throw new Error('El descuento debe estar entre cero y el subtotal.');
      const total = Math.round((subtotal - discountAmount) * 100) / 100;
      const hasCredit = creditMode,
        isFreeSale = total === 0 && subtotal > 0 && discountAmount >= subtotal - 0.009;
      const paymentRows = Array.isArray(payments) && payments.length ? payments.map(p => ({
        method: String(p.method || ''),
        amount: Math.round(Number(p.amount) * 100) / 100
      })) : [{
        method: String(payment || ''),
        amount: total
      }];
      if (paymentRows.some(p => !PAYMENT_METHODS.includes(p.method) || !Number.isFinite(p.amount) || p.amount < 0 || p.amount === 0 && !hasCredit && !isFreeSale)) throw new Error('Revisa las formas de pago y sus importes.');
      const paid = Math.round(paymentRows.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
      if (paymentRows.some(p => !Number.isFinite(p.amount) || p.amount < 0 || p.amount === 0 && !hasCredit && !isFreeSale)) throw new Error('Revisa los importes de pago.');
      if (explicitCredit ? paid > total + 0.009 : Math.abs(paid - total) > 0.009) throw new Error(explicitCredit ? 'El abono inicial no puede superar el total.' : 'La suma de los métodos debe ser igual al total.');
      const chargeTotal = total,
        receivedRows = paymentRows;
      if (explicitCredit && !customer) throw new Error('Selecciona un cliente para registrar un talón de pagos.');
      if (explicitCredit && !customer.is_student) throw new Error('Solo las alumnas pueden comprar a crédito. Marca a la clienta como alumna desde Clientes.');
      const cashAmount = paymentRows.filter(p => p.method === 'Efectivo').reduce((sum, p) => sum + p.amount, 0),
        received = cashAmount > 0 ? Number(cashReceived) : null;
      if (cashAmount > 0 && (!Number.isFinite(received) || received < cashAmount)) throw new Error('El efectivo recibido no cubre el importe pagado en efectivo.');
      const change = cashAmount > 0 ? Math.round((received - cashAmount) * 100) / 100 : 0,
        methods = [...new Set(paymentRows.map(p => p.method))],
        paymentLabel = hasCredit && paid === 0 ? 'Crédito' : methods.length === 1 ? methods[0] : 'Pago dividido';
      const saleFolio=await issueFolio(typeof branch==='object'?branch.id:branch);
      const saleId = await nextBusinessId('sales');
      await run('INSERT INTO sales(id,total,payment,discount,status,cash_received,change_amount,sold_by,branch_id,customer_id,customer_name,comment,credit_concept) VALUES(?,?,?,?,\'completed\',?,?,?,?,?,?,?,?)', [saleId, chargeTotal, paymentLabel, discountAmount, received, change, user.id, branch.id, customer?.id || null, customer?.name || null, cleanComment || null, creditMode ? cleanCreditConcept || null : null]);
      await run('UPDATE sales SET folio=? WHERE id=?',[saleFolio,saleId]);
      for (const p of receivedRows) if (p.amount > 0) await run('INSERT INTO sale_payments(sale_id,method,amount,folio) VALUES(?,?,?,?)', [saleId, p.method, p.amount, saleFolio]);
      if (hasCredit) {
        const accountTotal = chargeTotal,
          accountBalance = Math.max(0, Math.round((chargeTotal - paid) * 100) / 100);
        await run('INSERT INTO credit_accounts(sale_id,customer_id,branch_id,original_amount,balance,status) VALUES(?,?,?,?,?,?)', [saleId, customer.id, branch.id, accountTotal, accountBalance, accountBalance === 0 ? 'paid' : 'open']);
        const accountId = (await rows('SELECT last_insert_rowid() id'))[0].id;
        for (const p of receivedRows) if (p.amount > 0) await run('INSERT INTO credit_payments(account_id,amount,method,user_id,note,folio,sale_id) VALUES(?,?,?,?,?,?,?)', [accountId, p.amount, p.method, user.id, 'Abono inicial', saleFolio, saleId]);
      }
      for (const item of prepared) {
        await run('INSERT INTO sale_items(sale_id,product_id,product_name,product_sku,quantity,price) VALUES(?,?,?,?,?,?)', [saleId, item.custom ? null : item.id, item.name, item.sku, item.quantity, item.price]);
        if (!item.custom) {
          const current = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [branch.id, item.id]))[0]?.stock || 0,
            after = current - item.quantity;
          await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [branch.id, item.id, after]);
          await updateProductStockTotal(item.id);
          await recordMovement({
            branchId: branch.id,
            productId: item.id,
            name: item.name,
            type: 'venta',
            quantity: -item.quantity,
            before: current,
            after,
            note: 'Venta BR-' + String(saleId).padStart(4, '0'),
            saleId,
            userId: user.id
          });
        }
      }
      await run('COMMIT');
      save();
      return {
        id: saleId,
        total: chargeTotal
      };
    } catch (e) {
      await run('ROLLBACK');
      throw e;
    }
  });
  ipcMain.handle('pos:account:checkout', async (_e, {
    account,
    items,
    branchId,
    cashReceived,
    paymentMethod = 'Efectivo',
    discount = 0,
    comment = '',
    customerId
  }) => {
    const user = requireUser(),
      branch = await scopedBranchId(user, branchId),
      kind = String(account?.kind || ''),
      id = Number(account?.id);
    if (!['credit', 'layaway'].includes(kind) || !id) throw new Error('Selecciona un crédito o apartado activo.');
    if (!Array.isArray(items) || !items.length) throw new Error('Agrega al menos un producto.');
    const record = kind === 'credit' ? (await rows("SELECT ca.id,ca.customer_id,ca.branch_id,ca.balance,ca.original_amount,ca.status,s.status sale_status,COALESCE(c.name,s.customer_name,'Cliente') customer_name FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id LEFT JOIN customers c ON c.id=ca.customer_id WHERE ca.id=? AND ca.branch_id=?", [id, branch]))[0] : (await rows("SELECT l.id,l.customer_id,l.branch_id,l.balance,l.total original_amount,l.status,COALESCE(c.name,'Cliente') customer_name FROM layaways l LEFT JOIN customers c ON c.id=l.customer_id WHERE l.id=? AND l.branch_id=?", [id, branch]))[0];
    if (!record || Number(customerId) !== Number(record.customer_id) || record.status !== 'open' || kind === 'credit' && record.sale_status !== 'completed') throw new Error('El crédito o apartado ya no está abierto.');
    const prepared = [];
    let charge = 0,
      paymentAmount = 0,
      paymentLabel = '';
    for (const entry of items) {
      const product = entry.custom ? {
          id: null,
          name: String(entry.name || 'Producto manual').trim(),
          sku: null
        } : (await rows('SELECT id,name,sku FROM products WHERE id=?', [Number(entry.id)]))[0],
        quantity = Number(entry.quantity),
        price = Math.round(Number(entry.price) * 100) / 100;
      if (!product || !product.name || !Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(price) || price < 0) throw new Error('Revisa los productos seleccionados.');
      const name = product.name.toLocaleLowerCase('es-MX').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (name.includes('abono') || name.includes('pago colegiatura')) {
        paymentAmount += price * quantity;
        paymentLabel += (paymentLabel ? ', ' : '') + `${quantity} x ${product.name}`;
      } else {
        prepared.push({
          ...product,
          quantity,
          price
        });
        charge += price * quantity;
      }
    }
    const adjustment = Math.round(Number(discount) * 100) / 100;
    if (!Number.isFinite(adjustment) || adjustment < 0 || adjustment > charge + 0.001) throw new Error('El descuento supera el valor de los productos.');
    charge = Math.round((charge - adjustment) * 100) / 100;
    paymentAmount = Math.round(paymentAmount * 100) / 100;
    const nextBalance = Math.round((Number(record.balance) + charge - paymentAmount) * 100) / 100;
    if (paymentAmount > Number(record.balance) + charge + 0.009) throw new Error(`El abono no puede superar el saldo pendiente (${moneyReceipt(Number(record.balance) + charge)}).`);
    if (!prepared.length && paymentAmount <= 0) throw new Error('El importe del abono debe ser mayor a cero.');
    const cleanPaymentMethod = String(paymentMethod || '');
    if (paymentAmount > 0 && !PAYMENT_METHODS.includes(cleanPaymentMethod)) throw new Error('Selecciona un método válido para el abono.');
    const received = paymentAmount > 0 && cleanPaymentMethod === 'Efectivo' ? Number(cashReceived) : null;
    if (paymentAmount > 0 && cleanPaymentMethod === 'Efectivo' && (!Number.isFinite(received) || received < paymentAmount)) throw new Error('El efectivo recibido debe cubrir el importe del abono.');
    const change = received !== null ? Math.round((received - paymentAmount) * 100) / 100 : 0;
    await run('BEGIN');
    try {
      const saleFolio=await issueFolio(typeof branch==='object'?branch.id:branch);
      const saleId = await nextBusinessId('sales');
      const label = charge > 0 ? paymentAmount > 0 ? `Talón de pagos + ${cleanPaymentMethod}` : 'Talón de pagos' : paymentAmount > 0 ? cleanPaymentMethod : kind === 'credit' ? 'Abono a crédito' : 'Abono a apartado',
        note = paymentAmount > 0 ? `Abono por ${cleanPaymentMethod}: ${paymentLabel}` : null;
      await run('INSERT INTO sales(id,total,payment,status,cash_received,change_amount,sold_by,branch_id,customer_id,customer_name,comment,credit_account_id,layaway_id) VALUES(?,?,?,\'completed\',?,?,?,?,?,?,?,?,?)', [saleId, charge, label, paymentAmount > 0 ? received : null, change, user.id, branch, record.customer_id, record.customer_name, [note, String(comment || '').trim()].filter(Boolean).join('\n') || null, kind === 'credit' ? id : null, kind === 'layaway' ? id : null]);
      await run('UPDATE sales SET discount=?,balance_after=?,folio=? WHERE id=?', [adjustment, nextBalance,saleFolio, saleId]);
      for (const item of prepared) {
        const current = item.id === null ? null : Number((await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [branch, item.id]))[0]?.stock || 0),
          after = current === null ? null : current - item.quantity;
        await run('INSERT INTO sale_items(sale_id,product_id,product_name,product_sku,quantity,price) VALUES(?,?,?,?,?,?)', [saleId, item.id, item.name, item.sku, item.quantity, item.price]);
        if (item.id !== null) {
          await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [branch, item.id, after]);
          await updateProductStockTotal(item.id);
          await recordMovement({
            branchId: branch,
            productId: item.id,
            name: item.name,
            type: 'venta',
            quantity: -item.quantity,
            before: current,
            after,
            note: `Producto agregado a ${kind === 'credit' ? 'crédito' : 'apartado'} BR-${String(saleId).padStart(4, '0')}`,
            saleId,
            userId: user.id
          });
        }
      }
      if (kind === 'credit') {
        await run('UPDATE credit_accounts SET original_amount=original_amount+?,balance=?,status=?,status_manual=0,closed_at=? WHERE id=?', [charge, Math.max(0, nextBalance), nextBalance <= 0.009 ? 'paid' : 'open', nextBalance <= 0.009 ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null, id]);
        if (paymentAmount > 0) await run('INSERT INTO credit_payments(account_id,amount,method,user_id,note,user_name,folio,sale_id) VALUES(?,?,?,?,?,?,?,?)', [id, paymentAmount, cleanPaymentMethod, user.id, note, user.display_name || user.username, saleFolio, saleId]);
      } else {
        await run('UPDATE layaways SET total=total+?,balance=?,status=? WHERE id=?', [charge, Math.max(0, nextBalance), nextBalance <= 0.009 ? 'paid' : 'open', id]);
        if (paymentAmount > 0) await run('INSERT INTO layaway_payments(layaway_id,amount,method,user_id,note,folio,sale_id) VALUES(?,?,?,?,?,?,?)', [id, paymentAmount, cleanPaymentMethod, user.id, note, saleFolio, saleId]);
      }
      await run('COMMIT');
      save();
      return {
        id: saleId,
        total: charge,
        balance: Math.max(0, nextBalance),
        kind,
        accountId: id
      };
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  ipcMain.handle('admin:credit:delete', async (_e, id) => {
    requireAdmin();
    return await transaction(async () => {
      await deleteCredit(Number(id));
      return true;
    });
  });
  ipcMain.handle('admin:sale:delete', async (_e, id) => {
    requireAdmin();
    return await transaction(async () => {
      const sale = (await rows('SELECT * FROM sales WHERE id=?', [Number(id)]))[0];
      if (!sale) throw new Error('No se encontró la venta.');
      const root = (await rows('SELECT id FROM credit_accounts WHERE sale_id=?', [sale.id]))[0];
      if (root) await deleteCredit(root.id);else {
        if (sale.status === 'completed') await reverseLinkedCharge(sale, false);
        await deleteSaleRows(sale);
      }
      return true;
    });
  });
  ipcMain.handle('admin:layaway:delete', async (_e, id) => {
    const user = requireAdmin();
    return await transaction(async () => {
      const l = (await rows('SELECT * FROM layaways WHERE id=?', [Number(id)]))[0];
      if (!l) throw new Error('No se encontró el apartado.');
      if (l.status !== 'cancelled') await restoreItems(l.branch_id, await rows('SELECT * FROM layaway_items WHERE layaway_id=?', [l.id]), null, 'Eliminación de apartado AP-' + l.id, user.id);
      await run('DELETE FROM layaway_payments WHERE layaway_id=?', [l.id]);
      for (const s of await rows('SELECT * FROM sales WHERE layaway_id=?', [l.id])) await deleteSaleRows(s);
      await run('DELETE FROM layaway_refunds WHERE layaway_id=?', [l.id]);
      await run('DELETE FROM layaway_items WHERE layaway_id=?', [l.id]);
      await run('DELETE FROM layaways WHERE id=?', [l.id]);
      return true;
    });
  });
  ipcMain.handle('admin:payment:delete', async (_e, {
    kind,
    id
  }) => {
    requireAdmin();
    if (!['credit', 'layaway'].includes(kind)) throw new Error('Tipo de abono inválido.');
    return await transaction(async () => {
      const credit = kind === 'credit',
        table = credit ? 'credit_payments' : 'layaway_payments';
      const p = (await rows('SELECT * FROM ' + table + ' WHERE id=?', [Number(id)]))[0];
      if (!p) throw new Error('No se encontró el abono.');
      const accountTable = credit ? 'credit_accounts' : 'layaways',
        accountId = credit ? p.account_id : p.layaway_id;
      const account = (await rows('SELECT * FROM ' + accountTable + ' WHERE id=?', [accountId]))[0];
      const sale = p.sale_id ? (await rows('SELECT * FROM sales WHERE id=?', [p.sale_id]))[0] : null;
      if (p.cancelled_at || account.status === 'cancelled' || account.status === 'delivered' || sale?.status === 'cancelled') throw new Error('El abono pertenece a una operación cerrada. Para eliminar también su devolución o entrega, elimina el registro completo de la cuenta.');
      await run('DELETE FROM ' + table + ' WHERE id=?', [p.id]);
      await run("UPDATE " + accountTable + " SET balance=ROUND(balance+?,2),status='open'" + (credit ? ",status_manual=0,closed_at=NULL" : "") + " WHERE id=?", [p.amount, accountId]);
      if (sale && credit && sale.id === account.sale_id) {
        await run('DELETE FROM sale_payments WHERE id=(SELECT id FROM sale_payments WHERE sale_id=? AND method=? AND amount=? ORDER BY id LIMIT 1)', [sale.id, p.method, p.amount]);
        const labels = (await rows('SELECT DISTINCT method FROM sale_payments WHERE sale_id=?', [sale.id])).map(r => r.method);
        await run('UPDATE sales SET payment=?,cash_received=CASE WHEN ? THEN NULL ELSE cash_received END,change_amount=CASE WHEN ? THEN 0 ELSE change_amount END WHERE id=?', [labels.join(' + ') || 'Crédito', p.method === 'Efectivo' ? 1 : 0, p.method === 'Efectivo' ? 1 : 0, sale.id]);
      } else if (sale) {
        if (!(await saleStockItems(sale.id)).length) await deleteSaleRows(sale);else await run("UPDATE sales SET payment='Talón de pagos',cash_received=NULL,change_amount=0,comment=?,balance_after=ROUND(balance_after+?,2) WHERE id=?", [String(sale.comment || '').split('\n').filter(line => line !== p.note).join('\n') || null, p.amount, sale.id]);
      }
      return true;
    });
  });
  ipcMain.handle('payments:detail', async (_e, {
    kind,
    id
  }) => await paymentInfo(kind, id, requireUser()));
  ipcMain.handle('payments:cancel', async (_e, {
    kind,
    id,
    reason,
    refundMethod = 'original'
  }) => {
    const user = requireUser(),
      cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) throw new Error('Escribe un motivo de al menos 5 caracteres.');
    if (refundMethod !== 'original' && !PAYMENT_METHODS.includes(refundMethod)) throw new Error('Selecciona el método de devolución.');
    return await transaction(async () => {
      const p = await paymentInfo(kind, id, user);
      if (p.cancelled_at) throw new Error('Este abono ya está cancelado.');
      const credit = kind === 'credit',
        table = credit ? 'credit_payments' : 'layaway_payments';
      const accountTable = credit ? 'credit_accounts' : 'layaways',
        accountId = credit ? p.account_id : p.layaway_id;
      const parts = p.parts.filter(part => !part.cancelled_at);
      for (const part of parts) {
        await run("UPDATE " + table + " SET cancelled_at=datetime('now','localtime'),cancel_reason=?,cancelled_by=? WHERE id=?", [cleanReason, user.id, part.id]);
        await run('INSERT INTO payment_refunds(credit_payment_id,layaway_payment_id,branch_id,amount,method,reason,user_id) VALUES(?,?,?,?,?,?,?)', [credit ? part.id : null, credit ? null : part.id, p.branch_id, part.original_amount, refundMethod === 'original' ? part.method : refundMethod, cleanReason, user.id]);
      }
      await run("UPDATE " + accountTable + " SET balance=ROUND(balance+?,2),status='open'" + (credit ? ",status_manual=0,closed_at=NULL" : "") + " WHERE id=?", [p.refund_due, accountId]);
      const sale = p.sale_id ? (await rows('SELECT * FROM sales WHERE id=?', [p.sale_id]))[0] : null;
      if (sale) {
        const rootCredit = credit && (await rows('SELECT id FROM credit_accounts WHERE id=? AND sale_id=?', [accountId, sale.id])).length;
        if (rootCredit) {
          for (const part of parts) await run('DELETE FROM sale_payments WHERE id=(SELECT id FROM sale_payments WHERE sale_id=? AND method=? AND amount=? ORDER BY id LIMIT 1)', [sale.id, part.method, part.original_amount]);
          const methods = (await rows('SELECT DISTINCT method FROM credit_payment_entries WHERE sale_id=? AND amount>0', [sale.id])).map(row => row.method);
          await run('UPDATE sales SET payment=?,cash_received=NULL,change_amount=0 WHERE id=?', [methods.join(' + ') || 'Crédito', sale.id]);
        } else if (!(await saleStockItems(sale.id)).length) {
          await run("UPDATE sales SET status='cancelled',cancel_reason=?,cancelled_at=datetime('now','localtime'),cancelled_by=? WHERE id=?", [cleanReason, user.id, sale.id]);
        } else {
          await run("UPDATE sales SET payment='Talón de pagos',cash_received=NULL,change_amount=0,balance_after=ROUND(balance_after+?,2) WHERE id=?", [p.refund_due, sale.id]);
        }
      }
      return true;
    });
  });
  ipcMain.handle('sales:cancel', async (_e, {
    id,
    reason,
    refundMethod = 'original'
  }) => {
    const user = requireUser(),
      cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) throw new Error('Escribe un motivo de al menos 5 caracteres.');
    return await transaction(async () => {
      const sale = (await rows('SELECT * FROM sales WHERE id=? AND (?=1 OR branch_id=?)', [Number(id), user.role === 'admin' ? 1 : 0, await scopedBranchId(user)]))[0];
      if (!sale || sale.status !== 'completed') throw new Error('La venta no está disponible para cancelar.');
      if ((await rows('SELECT id FROM sales_returns WHERE sale_id=?', [sale.id])).length) throw new Error('Esta venta ya tiene una devolución.');
      const amount = await refundDue(sale);
      const ca = (await rows('SELECT id FROM credit_accounts WHERE sale_id=?', [sale.id]))[0];
      if (ca) await cancelAccountPayments('credit', ca.id, amount, refundMethod, cleanReason, user);else for (const refund of refundPlan(await originalSalePayments(sale), amount, refundMethod)) {
        await run('INSERT INTO sales_returns(sale_id,branch_id,amount,method,reason,user_id) VALUES(?,?,?,?,?,?)', [sale.id, sale.branch_id, refund.amount, refund.method, 'Devolución por cancelación de venta: ' + cleanReason, user.id]);
      }
      if (ca) {
        for (const child of await rows('SELECT * FROM sales WHERE credit_account_id=?', [ca.id])) await markSaleCancelled(child, cleanReason, user.id);
        await run("UPDATE credit_accounts SET status='cancelled',balance=0,closed_at=datetime('now','localtime') WHERE id=?", [ca.id]);
      } else await reverseLinkedCharge(sale, true);
      await markSaleCancelled(sale, cleanReason, user.id);
      return true;
    });
  });
  ipcMain.handle('returns:create', async (_e, {
    saleId,
    saleItemId,
    quantity,
    reason,
    method
  }) => {
    const user = requireUser(),
      cleanReason = String(reason || '').trim(),
      cleanMethod = String(method || ''),
      qty = Number(quantity);
    if (cleanReason.length < 4) throw new Error('Escribe el motivo de la devolución.');
    if (!['Efectivo', 'Tarjeta', 'Tarjeta de regalo', 'Transferencia', 'Talón de pagos'].includes(cleanMethod)) throw new Error('Selecciona el método para devolver el dinero.');
    if (!Number.isInteger(qty) || qty < 1) throw new Error('Selecciona una cantidad válida.');
    const sale = (await rows('SELECT s.*,EXISTS(SELECT 1 FROM credit_accounts ca WHERE ca.sale_id=s.id) has_credit FROM sales s WHERE s.id=? AND (?=1 OR s.branch_id=?)', [Number(saleId), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!sale) throw new Error('No se encontró la venta.');
    if (sale.status !== 'completed') throw new Error('Solo se pueden devolver ventas completadas.');
    if (sale.has_credit) throw new Error('Administra el crédito original desde Colegiaturas.');
    const account = await linkedAccount(sale);
    if (account && !['paid', 'open'].includes(account.status)) throw new Error('La cuenta ya está cerrada.');
    const item = (await rows("SELECT si.id,si.product_id,COALESCE(si.product_name,p.name,'Producto') product_name,si.quantity,si.price FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.id=? AND si.sale_id=?", [Number(saleItemId), sale.id]))[0];
    if (!item) throw new Error('Selecciona un producto de esta venta.');
    const returned = (await rows('SELECT COALESCE(SUM(quantity),0) quantity FROM sales_return_items WHERE sale_item_id=?', [item.id]))[0].quantity,
      remaining = Number(item.quantity) - Number(returned);
    if (qty > remaining) throw new Error(`Solo quedan ${remaining} unidades disponibles para devolver.`);
    const allocation = await refundAllocation(sale, item, returned, qty),
      amount = account ? Math.max(0, Math.round((allocation - account.balance) * 100) / 100) : allocation,
      unitAmount = allocation / qty;
    await run('BEGIN');
    try {
      if (account) await setLinkedAmounts(sale, account.total - allocation, account.balance - allocation);
      await run('INSERT INTO sales_returns(sale_id,branch_id,amount,method,reason,user_id) VALUES(?,?,?,?,?,?)', [sale.id, sale.branch_id, amount, cleanMethod, cleanReason, user.id]);
      const returnId = (await rows('SELECT last_insert_rowid() id'))[0].id;
      await run('INSERT INTO sales_return_items(return_id,sale_item_id,product_id,product_name,quantity,unit_amount) VALUES(?,?,?,?,?,?)', [returnId, item.id, item.product_id, item.product_name, qty, unitAmount]);
      if (item.product_id !== null) {
        const current = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [sale.branch_id, item.product_id]))[0]?.stock || 0,
          after = current + qty;
        await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [sale.branch_id, item.product_id, after]);
        await updateProductStockTotal(item.product_id);
        await recordMovement({
          branchId: sale.branch_id,
          productId: item.product_id,
          name: item.product_name,
          type: 'devolucion',
          quantity: qty,
          before: current,
          after,
          note: 'Devolución parcial BR-' + String(sale.id).padStart(4, '0'),
          saleId: sale.id,
          userId: user.id
        });
      }
      await run('COMMIT');
      save();
      return {
        id: returnId,
        amount
      };
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  ipcMain.handle('returns:list', async (_e, {
    branchId
  } = {}) => {
    const user = requireUser(),
      clauses = ['1=1'],
      params = [];
    if (user.role !== 'admin') {
      clauses.push('r.branch_id=?');
      params.push(user.branchId || (await defaultBranchId()));
    } else if (branchId) {
      clauses.push('r.branch_id=?');
      params.push(Number(branchId));
    }
    const query = "SELECT r.*,s.folio sale_folio,s.customer_name,COALESCE(u.display_name,'') user_name,COALESCE((SELECT GROUP_CONCAT(ri.quantity||' x '||ri.product_name,', ') FROM sales_return_items ri WHERE ri.return_id=r.id),'') items_detail FROM sales_returns r JOIN sales s ON s.id=r.sale_id LEFT JOIN users u ON u.id=r.user_id WHERE " + clauses.join(' AND ') + " ORDER BY r.created_at DESC,r.id DESC";
    return await rows(query, params);
  });
  ipcMain.handle('reports:dataset', async (_e, {
    branchId,
    from,
    to
  } = {}) => {
    const user = requireAdmin(),
      branch = await scopedBranchId(user, branchId),
      salesConditions = ['s.status=\'completed\'', 's.branch_id=?'],
      salesParams = [branch];
    if (from) {
      salesConditions.push('date(s.created_at)>=date(?)');
      salesParams.push(from);
    }
    if (to) {
      salesConditions.push('date(s.created_at)<=date(?)');
      salesParams.push(to);
    }
    const salesWhere = salesConditions.join(' AND '),
      productRows = await rows('SELECT COALESCE(p.source_code,p.sku,si.product_sku,\'\') code,COALESCE(si.product_name,p.name,\'Producto\') product,COALESCE(p.brand,\'\') brand,SUM(si.quantity) quantity,COALESCE(p.unit_measure,\'pzas.\') unit_measure,CASE WHEN SUM(si.quantity)=0 THEN 0 ELSE SUM(si.quantity*si.price)/SUM(si.quantity) END unit_price,SUM(si.quantity*si.price) total FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN products p ON p.id=si.product_id WHERE ' + salesWhere + ' GROUP BY COALESCE(p.id,si.id),COALESCE(si.product_name,p.name,\'Producto\'),COALESCE(p.unit_measure,\'pzas.\') ORDER BY product', salesParams);
    const refundConditions = ['r.branch_id=?'],
      refundParams = [branch];
    if (from) {
      refundConditions.push('date(r.created_at)>=date(?)');
      refundParams.push(from);
    }
    if (to) {
      refundConditions.push('date(r.created_at)<=date(?)');
      refundParams.push(to);
    }
    const returnRows = await rows('SELECT COALESCE(p.source_code,p.sku,si.product_sku,\'\') code,COALESCE(ri.product_name,p.name,\'Producto\') product,ri.quantity,ri.unit_amount price,ri.quantity*ri.unit_amount total,r.reason,date(r.created_at) date FROM sales_return_items ri JOIN sales_returns r ON r.id=ri.return_id JOIN sale_items si ON si.id=ri.sale_item_id LEFT JOIN products p ON p.id=ri.product_id WHERE ' + refundConditions.join(' AND ') + ' ORDER BY r.created_at DESC,r.id DESC', refundParams);
    const cancelledConditions = ["s.status='cancelled'", 's.branch_id=?'],
      cancelledParams = [branch];
    if (from) {
      cancelledConditions.push('date(s.cancelled_at)>=date(?)');
      cancelledParams.push(from);
    }
    if (to) {
      cancelledConditions.push('date(s.cancelled_at)<=date(?)');
      cancelledParams.push(to);
    }
    const cancelledRows = await rows("SELECT COALESCE(s.folio,printf('BR-%04d',s.id)) code,'Venta cancelada' product,0 quantity,NULL price,s.total total,COALESCE(s.cancel_reason,'') reason,date(s.cancelled_at) date FROM sales s WHERE " + cancelledConditions.join(' AND ') + ' ORDER BY s.cancelled_at DESC,s.id DESC', cancelledParams);
    const returnAndCancelledRows = [
      ...returnRows.map(row => ({ ...row, movement: 'Devolución' })),
      ...cancelledRows.map(row => ({ ...row, movement: 'Cancelación' }))
    ].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const range = ledgerRange(branch, from, to);
    const payments = await rows(`SELECT COALESCE(c.name,'Venta de mostrador') customer,cl.method,date(cl.created_at) date,cl.amount
      FROM cash_ledger cl LEFT JOIN customers c ON c.id=cl.customer_id WHERE ${range.where}`, range.params);
    const methodNames = PAYMENT_METHODS;
    const customerMap = new Map(),
      dateMap = new Map();
    for (const entry of payments) {
      const method = methodNames.includes(entry.method) ? entry.method : entry.method;
      const customer = customerMap.get(entry.customer) || {
        customer: entry.customer
      };
      customer[method] = (Number(customer[method]) || 0) + Number(entry.amount);
      customerMap.set(entry.customer, customer);
      const day = dateMap.get(entry.date) || {
        date: entry.date
      };
      day[method] = (Number(day[method]) || 0) + Number(entry.amount);
      dateMap.set(entry.date, day);
    }
    const studentBalances = await rows('SELECT c.id customer_id,c.name alumna,COUNT(ca.id) credit_count,COALESCE(SUM(ca.original_amount),0) original_amount,COALESCE(SUM(ca.balance),0) balance,COALESCE(SUM(ca.original_amount-ca.balance),0) paid FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id JOIN customers c ON c.id=ca.customer_id WHERE ca.branch_id=? AND ca.status=\'open\' AND s.status=\'completed\' AND ca.balance>0 GROUP BY c.id,c.name ORDER BY balance DESC,c.name', [branch]);
    const paymentTotal = payments.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const customerRows = [...customerMap.values()].map(row => ({
      ...row,
      total: methodNames.reduce((sum, method) => sum + (Number(row[method]) || 0), 0)
    })).sort((a, b) => a.customer.localeCompare(b.customer, 'es'));
    const paymentByDate = [...dateMap.values()].map(row => ({
      ...row,
      total: methodNames.reduce((sum, method) => sum + (Number(row[method]) || 0), 0)
    })).sort((a, b) => a.date.localeCompare(b.date));
    const dailyRows = await rows('SELECT date(s.created_at) date,SUM(s.total) total FROM sales s WHERE ' + salesWhere + ' GROUP BY date(s.created_at) ORDER BY date(s.created_at)', salesParams);
    const movementConditions = ['m.branch_id=?'],
      movementParams = [branch];
    if (from) {
      movementConditions.push('date(m.created_at)>=date(?)');
      movementParams.push(from);
    }
    if (to) {
      movementConditions.push('date(m.created_at)<=date(?)');
      movementParams.push(to);
    }
    const warehouse = await rows('SELECT m.id,date(m.created_at) date,COALESCE(p.source_code,p.sku,(SELECT sx.product_sku FROM sale_items sx WHERE sx.sale_id=m.sale_id AND sx.product_id=m.product_id LIMIT 1),\'\') code,m.product_name product,m.movement_type type,m.quantity,COALESCE(p.unit_measure,\'pzas.\') unit_measure,m.stock_before,m.stock_after,b.name branch_name,COALESCE(u.display_name,\'\') user_name,COALESCE(m.note,\'\') note FROM stock_movements m LEFT JOIN products p ON p.id=m.product_id JOIN branches b ON b.id=m.branch_id LEFT JOIN users u ON u.id=m.user_id WHERE ' + movementConditions.join(' AND ') + ' ORDER BY m.created_at DESC,m.id DESC', movementParams);
    return {
      methods: methodNames,
      products: productRows,
      customers: customerRows,
      studentBalances,
      payments: paymentByDate,
      returns: returnRows,
      returnAndCancelled: returnAndCancelledRows,
      daily: dailyRows,
      warehouse,
      totals: {
        productsQuantity: productRows.reduce((sum, row) => sum + Number(row.quantity), 0),
        productsTotal: productRows.reduce((sum, row) => sum + Number(row.total), 0),
        payments: paymentTotal,
        returnsQuantity: returnRows.reduce((sum, row) => sum + Number(row.quantity), 0),
        returnsTotal: returnRows.reduce((sum, row) => sum + Number(row.total), 0),
        daily: dailyRows.reduce((sum, row) => sum + Number(row.total), 0)
      }
    };
  });
  ipcMain.handle('reports:get', async (_e, {
    branchId,
    from,
    to
  } = {}) => {
    const user = requireAdmin(),
      branch = await scopedBranchId(user, branchId),
      conditions = ['s.status=\'completed\'', 's.branch_id=?'],
      params = [branch];
    if (from) {
      conditions.push('date(s.created_at)>=date(?)');
      params.push(from);
    }
    if (to) {
      conditions.push('date(s.created_at)<=date(?)');
      params.push(to);
    }
    const where = conditions.join(' AND '),
      summary = (await rows('SELECT COALESCE(SUM(s.total),0) total,COUNT(*) transactions,COALESCE(SUM(s.discount),0) discounts,COALESCE(SUM((SELECT SUM(si.quantity) FROM sale_items si WHERE si.sale_id=s.id)),0) units FROM sales s WHERE ' + where, params))[0];
    const refundConditions = ['r.branch_id=?'],
      refundParams = [branch];
    if (from) {
      refundConditions.push('date(r.created_at)>=date(?)');
      refundParams.push(from);
    }
    if (to) {
      refundConditions.push('date(r.created_at)<=date(?)');
      refundParams.push(to);
    }
    const returned = (await rows('SELECT COALESCE(SUM(amount),0) total,COUNT(*) count FROM sales_returns r WHERE ' + refundConditions.join(' AND '), refundParams))[0];
    const cut = await cashCut(branch, from, to);
    return {
      ...summary,
      returned: returned.total,
      refundCount: returned.count,
      net: cut.total,
      byMethod: cut.byMethod
    };
  });
  ipcMain.handle('sales:detail', async (_e, id) => {
    const user = requireUser();
    const sale = (await rows('SELECT s.id,s.folio,s.total,s.payment,s.discount,s.created_at,s.status,s.cancel_reason,s.cancelled_at,s.cash_received,s.change_amount,s.sold_by,s.customer_id,s.comment,s.credit_concept,COALESCE(s.balance_after,(SELECT balance FROM layaways l WHERE l.id=s.layaway_id),(SELECT balance FROM credit_accounts ca WHERE ca.id=COALESCE(s.credit_account_id,(SELECT ca2.id FROM credit_accounts ca2 WHERE ca2.sale_id=s.id LIMIT 1)))) credit_balance,(SELECT original_amount FROM credit_accounts ca WHERE ca.id=COALESCE(s.credit_account_id,(SELECT ca2.id FROM credit_accounts ca2 WHERE ca2.sale_id=s.id LIMIT 1))) credit_total,(SELECT COALESCE(SUM(cp.amount),0) FROM credit_payment_entries cp WHERE cp.account_id=COALESCE(s.credit_account_id,(SELECT ca.id FROM credit_accounts ca WHERE ca.sale_id=s.id LIMIT 1))) credit_paid,EXISTS(SELECT 1 FROM credit_accounts ca WHERE ca.id=COALESCE(s.credit_account_id,(SELECT ca2.id FROM credit_accounts ca2 WHERE ca2.sale_id=s.id LIMIT 1))) has_credit,s.credit_account_id,s.layaway_id,COALESCE(s.customer_name,c.name) customer_name,b.name branch_name,u.display_name cashier FROM sales s LEFT JOIN users u ON u.id=s.sold_by LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN branches b ON b.id=s.branch_id WHERE s.id=? AND (?=1 OR s.branch_id=?)', [Number(id), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!sale) return null;
    const items = await rows('SELECT si.id,si.product_id,COALESCE(si.product_name,p.name) name,COALESCE(si.product_sku,p.sku) sku,si.quantity,si.price,si.quantity*si.price subtotal,COALESCE((SELECT SUM(sri.quantity) FROM sales_return_items sri WHERE sri.sale_item_id=si.id),0) returned_quantity FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.sale_id=?', [Number(id)]);
    const payments = sale.credit_account_id ? await rows('SELECT method,amount,folio,note FROM credit_payment_entries WHERE sale_id=? ORDER BY id', [Number(id)]) : sale.layaway_id ? await rows('SELECT method,amount,folio,note FROM layaway_payment_entries WHERE sale_id=? ORDER BY id', [Number(id)]) : sale.has_credit ? await rows("SELECT method,amount,folio FROM credit_payment_entries cp JOIN credit_accounts ca ON ca.id=cp.account_id WHERE ca.sale_id=? AND cp.sale_id=ca.sale_id ORDER BY cp.id", [Number(id)]) : await rows('SELECT method,amount,folio FROM sale_payments WHERE sale_id=? ORDER BY id', [Number(id)]);
    return {
      ...(await presentSaleReceipt(sale, items, payments)),
      account_balance: (await linkedAccount(sale))?.balance,
      refund_remaining: Math.max(0, sale.total - (await returnedValue(sale.id))),
      refund_due: await refundDue(sale)
    };
  });
  ipcMain.handle('credits:list', async (_e, {
    query = '',
    branchId
  } = {}) => {
    const user = requireUser(),
      clauses = [`ca.status IN ('open','paid')`],
      params = [];
    if (user.role !== 'admin') {
      clauses.push('ca.branch_id=?');
      params.push(user.branchId || (await defaultBranchId()));
    } else if (branchId) {
      clauses.push('ca.branch_id=?');
      params.push(Number(branchId));
    }
    const term = String(query || '').trim();
    if (term) {
      clauses.push('(c.name LIKE ? OR COALESCE(c.phone,\'\') LIKE ? OR COALESCE(s.folio,printf(\'BR-%04d\',s.id)) LIKE ?)');
      params.push('%' + term + '%', '%' + term + '%', '%' + term + '%');
    }
    return await rows('SELECT ca.id,ca.sale_id,s.folio sale_folio,ca.customer_id,ca.branch_id,ca.original_amount,ca.balance,ca.status,ca.created_at,COALESCE(c.name,s.customer_name,\'Cliente\') customer_name,COALESCE(c.phone,\'\') phone,COALESCE(b.name,\'\') branch_name FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id LEFT JOIN customers c ON c.id=ca.customer_id LEFT JOIN branches b ON b.id=ca.branch_id WHERE ' + clauses.join(' AND ') + ' ORDER BY (ca.balance>0) DESC,ca.created_at DESC,ca.id DESC', params);
  });
  ipcMain.handle('credits:detail', async (_e, id) => {
    const user = requireUser(),
      account = (await rows('SELECT ca.*,s.folio sale_folio,COALESCE(c.name,s.customer_name,\'Cliente\') customer_name,COALESCE(c.phone,\'\') phone,COALESCE(b.name,\'\') branch_name,s.created_at sale_date,s.status sale_status FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id LEFT JOIN customers c ON c.id=ca.customer_id LEFT JOIN branches b ON b.id=ca.branch_id WHERE ca.id=? AND (?=1 OR ca.branch_id=?)', [Number(id), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!account) return null;
    const items = await rows('SELECT COALESCE(si.product_name,p.name,\'Producto\') name,si.quantity,si.price,si.quantity*si.price subtotal FROM sale_items si LEFT JOIN products p ON p.id=si.product_id WHERE si.sale_id=?', [account.sale_id]);
    const payments = await rows('SELECT cp.id,cp.original_amount amount,cp.method,cp.note,cp.folio,cp.created_at,cp.cancelled_at,cp.cancel_reason,COALESCE(u.display_name,cp.user_name,\'\') user_name FROM credit_payment_entries cp LEFT JOIN users u ON u.id=cp.user_id WHERE cp.account_id=? ORDER BY cp.id', [account.id]);
    return {
      ...account,
      items: [...items, ...(await linkedItems('credit_account_id', account.id))],
      payments
    };
  });
  ipcMain.handle('credits:status:set', async (_e, {
    accountId,
    status
  }) => {
    const user = requireUser(),
      next = String(status || ''),
      account = (await rows('SELECT ca.*,s.status sale_status FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id WHERE ca.id=? AND (?=1 OR ca.branch_id=?)', [Number(accountId), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!account) throw new Error('No se encontró el talón de pagos.');
    if (account.sale_status !== 'completed') throw new Error('No se puede cambiar el estado de un talón cancelado.');
    if (!['open', 'paid'].includes(next)) throw new Error('Selecciona un estado válido.');
    if (next === 'paid' && Number(account.balance) > 0.009) throw new Error('Registra todos los abonos antes de liquidar el talón.');
    await run('UPDATE credit_accounts SET status=?,status_manual=?,closed_at=? WHERE id=?', [next, next === 'paid' ? 1 : 0, next === 'paid' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null, account.id]);
    save();
    return true;
  });
  ipcMain.handle('credits:payment:add', async (_e, {
    accountId,
    amount,
    method,
    note = ''
  }) => {
    const user = requireUser(),
      cleanMethod = String(method || ''),
      value = Math.round(Number(amount) * 100) / 100;
    if (!['Efectivo', 'Tarjeta', 'Tarjeta de regalo', 'Transferencia', 'Talón de pagos'].includes(cleanMethod)) throw new Error('Selecciona un método de pago válido para el abono.');
    if (!Number.isFinite(value) || value <= 0) throw new Error('El abono debe ser mayor que cero.');
    const account = (await rows('SELECT ca.*,s.status sale_status FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id WHERE ca.id=? AND (?=1 OR ca.branch_id=?)', [Number(accountId), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!account) throw new Error('No se encontró el talón de pagos.');
    if (account.status !== 'open' || account.sale_status !== 'completed') throw new Error('Este talón ya está liquidado o la venta está cancelada.');
    if (value > Number(account.balance) + 0.009) throw new Error('El abono no puede superar el saldo pendiente.');
    const paymentUser = (await rows('SELECT display_name FROM users WHERE username=? AND active=1', [user.username]))[0];
    if (!paymentUser) throw new Error('No se encontró una cuenta activa para registrar este abono. Cierra sesión e inicia sesión de nuevo.');
    await run('BEGIN');
    try {
      const balance = Math.max(0, Math.round((Number(account.balance) - value) * 100) / 100);
      await run('INSERT INTO credit_payments(account_id,amount,method,user_id,note,user_name,folio) VALUES(?,?,?,?,?,?,?)', [account.id, value, cleanMethod, null, String(note || '').trim() || null, paymentUser.display_name, await nextMovementFolio(account.branch_id)]);
      await run('UPDATE credit_accounts SET balance=?,status=\'open\',status_manual=0,closed_at=NULL WHERE id=?', [balance, account.id]);
      if (balance === 0) await run("UPDATE credit_accounts SET status='paid',closed_at=datetime('now','localtime') WHERE id=?", [account.id]);
      await run('COMMIT');
      save();
      return true;
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  ipcMain.handle('credits:products:add', async (_e, {
    accountId,
    items
  }) => {
    const user = requireUser(),
      account = (await rows('SELECT ca.*,s.status sale_status FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id WHERE ca.id=? AND (?=1 OR ca.branch_id=?)', [Number(accountId), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!account) throw new Error('No se encontró el crédito.');
    if (account.status === 'cancelled' || account.sale_status !== 'completed') throw new Error('No se pueden agregar productos a un crédito cancelado.');
    if (!Array.isArray(items) || !items.length) throw new Error('Selecciona al menos un producto.');
    await run('BEGIN');
    try {
      let added = 0;
      for (const entry of items) {
        const product = (await rows('SELECT * FROM products WHERE id=?', [Number(entry.id)]))[0],
          quantity = Number(entry.quantity),
          price = entry.price === undefined ? Math.round(Number(product?.price || 0) * (1 - (Number(product?.discount_percent) || 0) / 100) * 100) / 100 : Number(entry.price);
        if (!product) throw new Error('No se encontró el producto.');
        if (!Number.isInteger(quantity) || quantity < 1) throw new Error('La cantidad debe ser un entero positivo.');
        if (!Number.isFinite(price) || price < 0) throw new Error('Escribe un precio válido.');
        const current = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [account.branch_id, product.id]))[0]?.stock || 0,
          after = current - quantity;
        await run('INSERT INTO sale_items(sale_id,product_id,product_name,product_sku,quantity,price) VALUES(?,?,?,?,?,?)', [account.sale_id, product.id, product.name, product.sku, quantity, price]);
        await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [account.branch_id, product.id, after]);
        await updateProductStockTotal(product.id);
        await recordMovement({
          branchId: account.branch_id,
          productId: product.id,
          name: product.name,
          type: 'venta',
          quantity: -quantity,
          before: current,
          after,
          note: 'Producto agregado al crédito BR-' + String(account.sale_id).padStart(4, '0'),
          saleId: account.sale_id,
          userId: user.id
        });
        added += Math.round(price * quantity * 100) / 100;
      }
      await run('UPDATE sales SET total=total+? WHERE id=?', [added, account.sale_id]);
      await run('UPDATE credit_accounts SET original_amount=original_amount+?,balance=balance+?,status=\'open\',status_manual=0,closed_at=NULL WHERE id=?', [added, added, account.id]);
      await run('COMMIT');
      save();
      return true;
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  ipcMain.handle('layaways:list', async (_e, {
    query = '',
    branchId
  } = {}) => {
    const user = requireUser(),
      clauses = [],
      params = [];
    if (user.role !== 'admin') {
      clauses.push('l.branch_id=?');
      params.push(user.branchId || (await defaultBranchId()));
    } else if (branchId) {
      clauses.push('l.branch_id=?');
      params.push(Number(branchId));
    }
    if (String(query || '').trim()) {
      clauses.push("(c.name LIKE ? OR COALESCE(c.phone,'') LIKE ? OR COALESCE(l.folio,CAST(l.id AS TEXT)) LIKE ?)");
      const q = '%' + String(query).trim() + '%';
      params.push(q, q, q);
    }
    return await rows('SELECT l.*,c.name customer_name,c.phone,b.name branch_name,(SELECT COALESCE(SUM(quantity),0) FROM layaway_items WHERE layaway_id=l.id) units FROM layaways l JOIN customers c ON c.id=l.customer_id JOIN branches b ON b.id=l.branch_id ' + (clauses.length ? 'WHERE ' + clauses.join(' AND ') : '') + ' ORDER BY l.id DESC', params);
  });
  ipcMain.handle('layaways:receipt', async (_e, id) => await layawayReceipt(id, requireUser()));
  ipcMain.handle('layaways:detail', async (_e, id) => {
    const user = requireUser(),
      l = (await rows('SELECT l.*,c.name customer_name,c.phone,b.name branch_name FROM layaways l JOIN customers c ON c.id=l.customer_id JOIN branches b ON b.id=l.branch_id WHERE l.id=? AND (?=1 OR l.branch_id=?)', [Number(id), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!l) return null;
    l.items = await rows('SELECT * FROM layaway_items WHERE layaway_id=?', [l.id]);
    l.items.push(...(await linkedItems('layaway_id', l.id)));
    l.payments = await rows('SELECT lp.*,lp.original_amount amount,u.display_name user_name FROM layaway_payment_entries lp LEFT JOIN users u ON u.id=lp.user_id WHERE lp.layaway_id=? ORDER BY lp.id', [l.id]);
    l.refunds = await rows(`SELECT lr.id,lr.layaway_id,lr.amount,lr.method,lr.reason,lr.created_at,u.display_name user_name FROM layaway_refunds lr LEFT JOIN users u ON u.id=lr.user_id WHERE lr.layaway_id=?
    UNION ALL SELECT 'payment-'||pr.id,lp.layaway_id,pr.amount,pr.method,pr.reason,pr.created_at,u.display_name FROM payment_refunds pr JOIN layaway_payments lp ON lp.id=pr.layaway_payment_id LEFT JOIN users u ON u.id=pr.user_id WHERE lp.layaway_id=? ORDER BY 6`, [l.id, l.id]);
    return l;
  });
  ipcMain.handle('layaways:create', async (_e, {
    customerId,
    branchId,
    items,
    total: totalOverride,
    initialAmount = 0,
    method = 'Efectivo',
    dueDate,
    initialNote = ''
  }) => {
    const user = requireUser(),
      branch = await scopedBranchId(user, branchId),
      customer = (await rows('SELECT id,name FROM customers WHERE id=? AND active=1', [Number(customerId)]))[0];
    if (!customer) throw new Error('Selecciona un cliente para el apartado.');
    if (!Array.isArray(items) || !items.length) throw new Error('Agrega productos al apartado.');
    const clean = await asyncMap(items, async i => {
      const product = (await rows('SELECT id,name,sku FROM products WHERE id=?', [Number(i.id)]))[0],
        qty = Number(i.quantity),
        price = Number(i.price);
      if (!product || !Number.isInteger(qty) || qty < 1 || !Number.isFinite(price) || price < 0) throw new Error('Revisa los productos del apartado.');
      return {
        ...product,
        qty,
        price
      };
    });
    const itemsTotal = Math.round(clean.reduce((a, i) => a + i.qty * i.price, 0) * 100) / 100,
      total = totalOverride === undefined ? itemsTotal : Math.round(Number(totalOverride) * 100) / 100;
    if (!Number.isFinite(total) || total < 0 || total > itemsTotal) throw new Error('El total del apartado no es válido.');
    const paid = Math.round(Number(initialAmount) * 100) / 100;
    if (!Number.isFinite(paid) || paid < 0 || paid > total) throw new Error('El abono inicial debe estar entre cero y el total.');
    if (paid > 0 && !['Efectivo', 'Tarjeta', 'Tarjeta de regalo', 'Transferencia', 'Talón de pagos'].includes(method)) throw new Error('Selecciona un método de pago válido.');
    await run('BEGIN');
    try {
      const layawayFolio=await issueFolio(branch);
      const id = await nextBusinessId('layaways');
      await run('INSERT INTO layaways(id,customer_id,branch_id,total,balance,status,due_date) VALUES(?,?,?,?,?,?,?)', [id, customer.id, branch, total, Math.round((total - paid) * 100) / 100, paid === total ? 'paid' : 'open', /^\d{4}-\d{2}-\d{2}$/.test(String(dueDate || '')) ? dueDate : null]);
      await run('UPDATE layaways SET folio=? WHERE id=?',[layawayFolio,id]);
      for (const i of clean) {
        const stock = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [branch, i.id]))[0]?.stock || 0;
        await run('INSERT INTO layaway_items(layaway_id,product_id,name,quantity,price) VALUES(?,?,?,?,?)', [id, i.id, i.name, i.qty, i.price]);
        await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [branch, i.id, stock - i.qty]);
        await updateProductStockTotal(i.id);
        await recordMovement({
          branchId: branch,
          productId: i.id,
          name: i.name,
          type: 'apartado',
          quantity: -i.qty,
          before: stock,
          after: stock - i.qty,
          note: 'Apartado AP-' + String(id).padStart(4, '0'),
          userId: user.id
        });
      }
      if (paid > 0) await run('INSERT INTO layaway_payments(layaway_id,amount,method,user_id,note,folio,initial_payment) VALUES(?,?,?,?,?,?,1)', [id, paid, method, user.id, String(initialNote || '').trim() || null, layawayFolio]);
      await run('COMMIT');
      save();
      return {
        id
      };
    } catch (e) {
      await run('ROLLBACK');
      throw e;
    }
  });
  ipcMain.handle('layaways:products:add', async (_e, {
    id,
    items
  }) => {
    const user = requireUser(),
      layaway = (await rows('SELECT * FROM layaways WHERE id=? AND (?=1 OR branch_id=?)', [Number(id), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!layaway) throw new Error('No se encontró el apartado.');
    if (layaway.status !== 'open') throw new Error('Solo se pueden agregar productos a un apartado pendiente.');
    if (!Array.isArray(items) || !items.length) throw new Error('Agrega productos desde la orden del punto de venta.');
    await run('BEGIN');
    try {
      let added = 0;
      for (const entry of items) {
        const product = (await rows('SELECT * FROM products WHERE id=?', [Number(entry.id)]))[0],
          quantity = Number(entry.quantity),
          price = Number(entry.price);
        if (!product) throw new Error('Los productos manuales no se pueden agregar a un apartado.');
        if (!Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(price) || price < 0) throw new Error('Revisa los productos del apartado.');
        const current = Number((await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [layaway.branch_id, product.id]))[0]?.stock || 0),
          after = current - quantity;
        await run('INSERT INTO layaway_items(layaway_id,product_id,name,quantity,price) VALUES(?,?,?,?,?)', [layaway.id, product.id, product.name, quantity, price]);
        await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [layaway.branch_id, product.id, after]);
        await updateProductStockTotal(product.id);
        await recordMovement({
          branchId: layaway.branch_id,
          productId: product.id,
          name: product.name,
          type: 'apartado',
          quantity: -quantity,
          before: current,
          after,
          note: 'Producto agregado al apartado AP-' + String(layaway.id).padStart(4, '0'),
          userId: user.id
        });
        added += quantity * price;
      }
      await run('UPDATE layaways SET total=total+?,balance=balance+? WHERE id=?', [added, added, layaway.id]);
      await run('COMMIT');
      save();
      return true;
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
  });
  ipcMain.handle('layaways:payment:add', async (_e, {
    id,
    amount,
    method,
    note = ''
  }) => {
    const user = requireUser(),
      l = (await rows('SELECT * FROM layaways WHERE id=? AND (?=1 OR branch_id=?)', [Number(id), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0],
      value = Math.round(Number(amount) * 100) / 100;
    if (!l) throw new Error('No se encontró el apartado.');
    if (l.status !== 'open') throw new Error('Este apartado ya está liquidado o cerrado.');
    if (!Number.isFinite(value) || value <= 0 || value > Number(l.balance) + 0.009) throw new Error('El abono debe ser mayor a cero y no superar el saldo.');
    if (!['Efectivo', 'Tarjeta', 'Tarjeta de regalo', 'Transferencia', 'Talón de pagos'].includes(method)) throw new Error('Selecciona un método válido.');
    await run('BEGIN');
    try {
      await run('INSERT INTO layaway_payments(layaway_id,amount,method,user_id,note,folio) VALUES(?,?,?,?,?,?)', [l.id, value, method, user.id, String(note || '').trim() || null, await nextMovementFolio(l.branch_id)]);
      const balance = Math.max(0, Math.round((Number(l.balance) - value) * 100) / 100);
      await run('UPDATE layaways SET balance=?,status=? WHERE id=?', [balance, balance === 0 ? 'paid' : 'open', l.id]);
      await run('COMMIT');
      save();
      return true;
    } catch (e) {
      await run('ROLLBACK');
      throw e;
    }
  });
  ipcMain.handle('layaways:status:set', async (_e, {
    id,
    status,
    refundMethod = 'original',
    reason = ''
  }) => {
    const user = requireUser(),
      l = (await rows('SELECT * FROM layaways WHERE id=? AND (?=1 OR branch_id=?)', [Number(id), user.role === 'admin' ? 1 : 0, user.branchId || (await defaultBranchId())]))[0];
    if (!l) throw new Error('No se encontró el apartado.');
    if (!['open', 'paid', 'delivered', 'cancelled'].includes(status)) throw new Error('Estado no válido.');
    if (status === 'paid' && Number(l.balance) > 0) throw new Error('Registra el saldo restante antes de liquidar.');
    if (status === 'delivered' && Number(l.balance) > 0) throw new Error('Liquida el apartado antes de marcarlo entregado.');
    if (status === 'cancelled' && !['open', 'paid'].includes(l.status)) throw new Error('Solo se pueden cancelar apartados pendientes.');
    const cleanReason = String(reason || '').trim();
    if (status === 'cancelled' && cleanReason.length < 5) throw new Error('Escribe un motivo de al menos 5 caracteres.');
    const paid = Math.max(0, Math.round((l.total - l.balance) * 100) / 100);
    if (status === 'cancelled' && paid > 0 && refundMethod !== 'original' && !PAYMENT_METHODS.includes(refundMethod)) throw new Error('Selecciona un método para devolver los abonos.');
    await run('BEGIN');
    try {
      if (status === 'cancelled') {
        await cancelAccountPayments('layaway', l.id, paid, refundMethod, cleanReason, user);
        for (const child of await rows('SELECT * FROM sales WHERE layaway_id=?', [l.id])) await markSaleCancelled(child, cleanReason, user.id);
        for (const item of await rows('SELECT product_id,name,quantity FROM layaway_items WHERE layaway_id=?', [l.id])) {
          if (item.product_id === null) continue;
          const current = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [l.branch_id, item.product_id]))[0]?.stock || 0,
            after = current + Number(item.quantity);
          await run('UPDATE branch_stock SET stock=? WHERE branch_id=? AND product_id=?', [after, l.branch_id, item.product_id]);
          await updateProductStockTotal(item.product_id);
          await recordMovement({
            branchId: l.branch_id,
            productId: item.product_id,
            name: item.name,
            type: 'cancelacion apartado',
            quantity: item.quantity,
            before: current,
            after,
            note: 'Cancelación AP-' + String(l.id).padStart(4, '0'),
            userId: user.id
          });
        }
      }
      await run("UPDATE layaways SET status=?,balance=CASE WHEN ?='cancelled' THEN 0 ELSE balance END,cancelled_at=CASE WHEN ?='cancelled' THEN datetime('now','localtime') ELSE cancelled_at END,cancel_reason=CASE WHEN ?='cancelled' THEN ? ELSE cancel_reason END,cancelled_by=CASE WHEN ?='cancelled' THEN ? ELSE cancelled_by END WHERE id=?", [status, status, status, status, cleanReason, status, user.id, l.id]);
      await run('COMMIT');
      save();
      return true;
    } catch (e) {
      await run('ROLLBACK');
      throw e;
    }
  });
  ipcMain.handle('sales:list', async (_e, filters = {}) => await listSales(filters, requireUser()));
  ipcMain.handle('sales:cut:movements', async (_e, filters) => await cashCutMovements(requireUser(), filters));
  ipcMain.handle('sales:cut', async (_e, {
    branchId,
    from,
    to
  }) => await cashCut(await scopedBranchId(requireUser(), branchId), from, to));
  ipcMain.handle('customers:history', async (_e, id) => {
    const user = requireUser(),
      clauses = ['s.customer_id=?'],
      params = [Number(id)];
    if (user.role !== 'admin') {
      clauses.push('s.branch_id=?');
      params.push(user.branchId || (await defaultBranchId()));
    }
    return await rows('SELECT s.id,s.folio,s.total,s.payment,s.created_at,s.status,s.cancel_reason FROM sales s WHERE ' + clauses.join(' AND ') + ' ORDER BY s.created_at DESC,s.id DESC', params);
  });
  ipcMain.handle('dashboard:get', async (_e, branchId) => {
    const user = requireUser();
    const branch = await scopedBranchId(user, branchId);
    const day = (await rows("SELECT date('now','localtime') value"))[0].value,
      cut = await cashCut(branch, day, day),
      today = {
        total: cut.total,
        count: cut.transactions
      };
    const unitsSold = (await rows("SELECT COALESCE(SUM(si.quantity),0) units FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE date(s.created_at)=date('now','localtime') AND s.status='completed' AND s.branch_id=?", [branch]))[0].units;
    const low = (await rows('SELECT COUNT(*) count FROM products p JOIN branch_stock bs ON bs.product_id=p.id WHERE bs.branch_id=? AND bs.stock<=p.low_stock', [branch]))[0].count;
    const recent = (await listSales({
      branchId: branch,
      from: day,
      to: day
    }, user)).slice(0, 20);
    const week = await rows("SELECT date(created_at) date,ROUND(SUM(amount),2) total FROM cash_ledger WHERE date(created_at)>=DATE_SUB(CURRENT_DATE(), INTERVAL 6 DAY) AND date(created_at)<=CURRENT_DATE() AND branch_id=? GROUP BY date(created_at) ORDER BY date(created_at)", [branch]);
    const topProducts = await rows("SELECT COALESCE(si.product_name,p.name,'Producto') name,ROUND(SUM(si.quantity*si.price),2) amount FROM sale_items si JOIN sales s ON s.id=si.sale_id LEFT JOIN products p ON p.id=si.product_id WHERE date(s.created_at)>=DATE_SUB(CURRENT_DATE(), INTERVAL 6 DAY) AND s.status='completed' AND s.branch_id=? GROUP BY COALESCE(si.product_name,p.name,'Producto') ORDER BY amount DESC LIMIT 4", [branch]);
    const pendingCustomers = await rows("SELECT customer_name name,SUM(balance) balance,COUNT(*) count FROM (SELECT COALESCE(c.name,s.customer_name,'Cliente') customer_name,ca.balance balance FROM credit_accounts ca JOIN sales s ON s.id=ca.sale_id LEFT JOIN customers c ON c.id=ca.customer_id WHERE ca.status='open' AND s.status='completed' AND ca.branch_id=? UNION ALL SELECT c.name customer_name,l.balance balance FROM layaways l JOIN customers c ON c.id=l.customer_id WHERE l.status='open' AND l.branch_id=?) pending_accounts GROUP BY customer_name ORDER BY balance DESC LIMIT 6", [branch, branch]);
    return {
      nextFolio: await nextPreview(),
      today,
      unitsSold,
      low,
      recent,
      week,
      topProducts,
      pendingCustomers
    };
  });
  ipcMain.handle('stock:transfer', async (_e, {
    productId,
    fromBranchId,
    toBranchId,
    quantity
  }) => {
    const user = requireAdmin(),
      from = await scopedBranchId(user, fromBranchId),
      to = Number(toBranchId),
      product = (await rows('SELECT id,name FROM products WHERE id=?', [Number(productId)]))[0],
      qty = Number(quantity);
    if (!product) throw new Error('Selecciona un producto válido.');
    if (!Number.isInteger(qty) || qty < 1) throw new Error('La cantidad debe ser un entero mayor que cero.');
    if (from === to) throw new Error('Selecciona una sucursal de destino diferente.');
    if (!(await rows('SELECT id FROM branches WHERE id=? AND active=1', [to])).length) throw new Error('La sucursal de destino no está activa.');
    const available = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [from, product.id]))[0]?.stock || 0;
    if (available < qty) throw new Error(`Solo hay ${available} unidades disponibles en la sucursal de origen.`);
    await run('BEGIN');
    try {
      const destinationStock = (await rows('SELECT stock FROM branch_stock WHERE branch_id=? AND product_id=?', [to, product.id]))[0]?.stock || 0;
      const sourceAfter = available - qty,
        destinationAfter = destinationStock + qty;
      await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [from, product.id, sourceAfter]);
      await run('INSERT INTO branch_stock(branch_id,product_id,stock) VALUES(?,?,?) ON CONFLICT(branch_id,product_id) DO UPDATE SET stock=excluded.stock', [to, product.id, destinationAfter]);
      await updateProductStockTotal(product.id);
      const fromName = (await rows('SELECT name FROM branches WHERE id=?', [from]))[0]?.name || 'Sucursal';
      const toName = (await rows('SELECT name FROM branches WHERE id=?', [to]))[0]?.name || 'Sucursal';
      await recordMovement({
        branchId: from,
        productId: product.id,
        name: product.name,
        type: 'traspaso salida',
        quantity: -qty,
        before: available,
        after: sourceAfter,
        note: `Traspaso a ${toName}`,
        userId: user.id
      });
      await recordMovement({
        branchId: to,
        productId: product.id,
        name: product.name,
        type: 'traspaso entrada',
        quantity: qty,
        before: destinationStock,
        after: destinationAfter,
        note: `Traspaso desde ${fromName}`,
        userId: user.id
      });
      await run('COMMIT');
      save();
      return {
        from: sourceAfter,
        to: destinationAfter
      };
    } catch (e) {
      await run('ROLLBACK');
      throw e;
    }
  });
  ipcMain.handle('movements:list', async (_e, branchId) => {
    const user = requireUser();
    const params = [];
    let where = '';
    if (user.role !== 'admin' || branchId) {
      where = 'WHERE m.branch_id=?';
      params.push(user.role === 'admin' ? Number(branchId) : user.branchId || (await defaultBranchId()));
    }
    return await rows('SELECT m.*,COALESCE(p.unit_measure,\'pzas.\') unit_measure,b.name branch_name,u.display_name user_name FROM stock_movements m LEFT JOIN products p ON p.id=m.product_id JOIN branches b ON b.id=m.branch_id LEFT JOIN users u ON u.id=m.user_id ' + where + ' ORDER BY m.id DESC LIMIT 1000', params);
  });
  ipcMain.handle('users:list', async () => {
    requireAdmin();
    return await rows('SELECT u.id,u.username,u.display_name,u.role,u.active,u.created_at,u.branch_id,b.name branch_name FROM users u LEFT JOIN branches b ON b.id=u.branch_id ORDER BY u.display_name');
  });
  ipcMain.handle('users:create', async (_e, u) => {
    requireAdmin();
    return await createUser(u.username, u.name, u.password, u.role, u.branchId);
  });
  ipcMain.handle('users:update', async (_e, u) => {
    requireAdmin();
    const id = Number(u.id),
      name = String(u.name || '').trim(),
      username = String(u.username || '').trim().toLowerCase(),
      role = String(u.role || '');
    if (name.length < 2) throw new Error('Escribe el nombre de la persona.');
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new Error('El usuario debe tener de 3 a 32 caracteres válidos.');
    if ((await rows('SELECT id FROM users WHERE username=? AND id<>?', [username, id])).length) throw new Error('Ese nombre de usuario ya existe.');
    if (!['admin', 'vendedor'].includes(role)) throw new Error('Selecciona un rol válido.');
    const branch = (await rows('SELECT id FROM branches WHERE id=? AND active=1', [Number(u.branchId)]))[0];
    if (!branch) throw new Error('Asigna una sucursal activa al usuario.');
    if (u.password && String(u.password).length < 8) throw new Error('La nueva contraseña debe tener al menos 8 caracteres.');
    if ((!u.active || role !== 'admin') && !(await rows("SELECT id FROM users WHERE active=1 AND role='admin' AND id<>?", [id])).length) throw new Error('Conserva al menos una administradora activa.');
    await run('UPDATE users SET display_name=?,username=?,role=?,branch_id=?,active=? WHERE id=?', [name, username, role, branch.id, u.active ? 1 : 0, id]);
    if (u.password) {
      const {
        salt,
        hash
      } = passwordParts(String(u.password));
      await run('UPDATE users SET password_salt=?,password_hash=? WHERE id=?', [salt, hash, id]);
    }
    if (requestContext().user?.id === id) {
      const refreshed = (await rows('SELECT * FROM users WHERE id=?', [id]))[0];
      requestContext().user = refreshed.active ? publicUser(refreshed) : null;
    }
    save();
    return true;
  });
}
const handlers = new Map();
const ipcMain = {
  handle: (name, handler) => handlers.set(name, handler)
};
function save() {}
function requestContext() {
  return context.getStore();
}
async function webReceipt({saleId,kind='sale'}) {
  const receipt=kind==='layaway'?await layawayReceipt(saleId,requireUser()):await handlers.get('sales:detail')({},saleId);
  if(!receipt)return null;
  const branch=(await rows('SELECT address,phone FROM branches WHERE id=(SELECT branch_id FROM '+(kind==='layaway'?'layaways':'sales')+' WHERE id=?)',[Number(saleId)]))[0];
  return {...receipt,branch_address:branch?.address||'',branch_phone:branch?.phone||''};
}
async function webPayment({kind,id}) {
  const receipt=await paymentInfo(kind,id,requireUser());
  const account=await handlers.get(kind==='credit'?'credits:detail':'layaways:detail')({},kind==='credit'?receipt.account_id:receipt.layaway_id);
  const payments=account.payments.filter(p=>Number(p.id)<=Number(id)&&!p.cancelled_at);
  const paid=payments.reduce((sum,p)=>sum+Number(p.amount),0);
  const branch=(await rows('SELECT * FROM branches WHERE id=?',[account.branch_id]))[0];
  return {...receipt,amount:receipt.total,method:receipt.parts.map(p=>p.method).filter((p,i,a)=>a.indexOf(p)===i).join(' + '),items:account.items,sale_id:account.sale_id,
    total:kind==='credit'?account.original_amount:account.total,original_amount:account.original_amount,paid_to_date:paid,
    reference_folio:account.sale_folio||account.folio,payment_number:payments.length,balance_after:Math.max(0,Number(kind==='credit'?account.original_amount:account.total)-paid),
    branch_name:branch?.name||'',branch_address:branch?.address||'',branch_phone:branch?.phone||''};
}
initHandlers();
handlers.set('web:receipt', async (_e, p) => await webReceipt(p));
handlers.set('web:payment-receipt', async (_e, p) => await webPayment(p));
module.exports = {
  handlers,
  createUser,
  publicUser
};
