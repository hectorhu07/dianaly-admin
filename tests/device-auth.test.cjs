const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {payload,verifySyncRequestWithKey}=require('../apps/api/src/sync-device.cjs');
test('solo el equipo vinculado puede solicitar datos o enviar cambios',()=>{
 const pair=crypto.generateKeyPairSync('ed25519'),request={operation:'sync:apply',data:{changes:[{table:'products',key:[1]}]},serverId:'server',deviceId:'device',timestamp:String(Math.floor(Date.now()/1000)),requestKey:crypto.randomUUID()};
 request.signature=crypto.sign(null,Buffer.from(payload(request)),pair.privateKey).toString('base64');
 const verify=value=>verifySyncRequestWithKey(value,'device',pair.publicKey);
 assert.equal(verify(request),true);
 assert.equal(verify({...request,data:{changes:[]}}),false);
 assert.equal(verify({...request,deviceId:'other'}),false);
 assert.equal(verify({...request,timestamp:String(Math.floor(Date.now()/1000)-600)}),false);
 assert.equal(verify({...request,operation:'auth:login'}),false);
});
