// One-time migration aid. The generated domain is committed and edited independently.
const fs=require('node:fs');
const parser=require('@babel/parser');const traverse=require('@babel/traverse').default;
const generate=require('@babel/generator').default;const t=require('@babel/types');
const source=fs.readFileSync(process.argv[2]||'../maquillaje-pos/electron/main.cjs','utf8');
const ast=parser.parse(source);
const excluded=new Set(['initDb','createWindow','save','rows','run','hasColumn','ensureColumn','runPrinterCommand','sendRawReceipt','buildEscPosReceipt','buildEscPosCreditPaymentReceipt','buildEscPosLayawayPaymentReceipt','receiptAscii','receiptWrap','moneyReceipt']);
ast.program.body=ast.program.body.filter(n=>t.isFunctionDeclaration(n)?!excluded.has(n.id.name):t.isVariableDeclaration(n)?n.declarations.every(d=>t.isIdentifier(d.id)&&['crypto','PAYMENT_METHODS'].includes(d.id.name)):false);
// Remove Electron-only transport and printers. Browser equivalents use safe receipt DTOs.
traverse(ast,{CallExpression(p){if(t.isMemberExpression(p.node.callee)&&t.isIdentifier(p.node.callee.object,{name:'ipcMain'})&&t.isIdentifier(p.node.callee.property,{name:'handle'})){
 const channel=p.node.arguments[0].value;
 if(/^(printer|printers|files):/.test(channel)||channel==='reports:pdf')p.parentPath.remove();
}},Identifier(p){if(p.node.name==='activeUser'&&p.isReferencedIdentifier())p.replaceWith(t.memberExpression(t.callExpression(t.identifier('requestContext'),[]),t.identifier('user')));},AssignmentExpression(p){if(t.isIdentifier(p.node.left,{name:'activeUser'}))p.node.left=t.memberExpression(t.callExpression(t.identifier('requestContext'),[]),t.identifier('user'));}});
// Defaults cannot await. User is synchronously scoped to the HTTP request.
// Transactions are owned by the request service, not individual nested helpers.
traverse(ast,{FunctionDeclaration(p){if(p.node.id.name==='transaction'){
 p.node.async=true;p.node.body=t.blockStatement([t.returnStatement(t.awaitExpression(t.callExpression(t.identifier('action'),[])))]);
}}});
const extra=parser.parse(`
const handlers=new Map();
const ipcMain={handle:(name,handler)=>handlers.set(name,handler)};
function save() {}
function requestContext(){return context.getStore();}
function webReceipt({saleId,kind='sale'}){return kind==='layaway'?layawayReceipt(saleId,requireUser()):handlers.get('sales:detail')({},saleId);}
function webPayment({kind,id}){return paymentInfo(kind,id,requireUser());}
initHandlers();
handlers.set('web:receipt',(_e,p)=>webReceipt(p));
handlers.set('web:payment-receipt',(_e,p)=>webPayment(p));
module.exports={handlers,createUser,publicUser};
`).program.body;
ast.program.body.unshift(...parser.parse(`const {rows,run,context,asyncMap,asyncFilter,asyncFind,asyncSome,asyncEvery,asyncForEach,asyncReduce}=require('../database/mysql.cjs');`).program.body);
ast.program.body.push(...extra);
const asyncNames=new Set(['rows','run','transaction']);
let changed=true;
function getFunctionName(p){if(p.node.id)return p.node.id.name;if(p.parentPath.isVariableDeclarator()&&t.isIdentifier(p.parentPath.node.id))return p.parentPath.node.id.name;return null;}
while(changed){changed=false;
 traverse(ast,{CallExpression(p){
   let dependent=t.isIdentifier(p.node.callee)&&asyncNames.has(p.node.callee.name);
   if(t.isIdentifier(p.node.callee)){const binding=p.scope.getBinding(p.node.callee.name);if(binding){const path=binding.path;dependent ||= path.isFunctionDeclaration()?path.node.async:path.isVariableDeclarator()&&path.get('init').isFunction()&&path.node.init.async;}}
   if(t.isMemberExpression(p.node.callee)&&['map','filter','find','some','every','forEach','reduce'].includes(p.node.callee.property.name))dependent ||= p.node.arguments.some(a=>t.isFunction(a)&&a.async);
   if(!dependent)return;
   const fn=p.getFunctionParent();if(!fn)return;
   if(!fn.node.async){fn.node.async=true;changed=true;}
   const name=getFunctionName(fn);if(name&&!asyncNames.has(name)){asyncNames.add(name);changed=true;}
 }});
}
traverse(ast,{CallExpression:{exit(p){
 let mustAwait=t.isIdentifier(p.node.callee)&&asyncNames.has(p.node.callee.name);
 if(t.isIdentifier(p.node.callee)){const binding=p.scope.getBinding(p.node.callee.name);if(binding){const b=binding.path;mustAwait ||= b.isFunctionDeclaration()?b.node.async:b.isVariableDeclarator()&&b.get('init').isFunction()&&b.node.init.async;}}
 if(t.isMemberExpression(p.node.callee)&&p.node.arguments.some(a=>t.isFunction(a)&&a.async)){
  const method=p.node.callee.property.name;
  if(['map','filter','find','some','every','forEach','reduce'].includes(method)){
   p.node.arguments.unshift(p.node.callee.object);p.node.callee=t.identifier('async'+method[0].toUpperCase()+method.slice(1));mustAwait=true;
  }
 }
 if(mustAwait&&!p.parentPath.isAwaitExpression()){p.replaceWith(t.awaitExpression(p.node));p.skip();}
}}});
// Folios are reserved under the shared transaction lock; all callers await the result.
const output=generate(ast,{comments:true,compact:false}).code;
fs.writeFileSync('apps/api/src/domain/pos.cjs','// Port of the Dianaly POS business rules. MySQL + request-scoped authentication.\n'+output+'\n');
console.log('Ported domain, async helpers:',[...asyncNames].join(', '));
