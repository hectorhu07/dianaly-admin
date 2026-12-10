const crypto=require('node:crypto');
const {deviceId:allowedId,publicKey}=require('./sync-device.json');
function payload({operation,data,serverId,deviceId,timestamp,requestKey}){
 return ['POST',operation,serverId,deviceId,timestamp,requestKey||'',JSON.stringify(data??null)].join('\n');
}
function verifySyncRequestWithKey(request,expectedId,key){
 const {operation,deviceId,timestamp,signature}=request;
 if(!['sync:snapshot','sync:apply','database:reset'].includes(operation)||deviceId!==expectedId||typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))return false;
 try{return crypto.verify(null,Buffer.from(payload(request)),key,Buffer.from(signature,'base64'));}catch{return false;}
}
const verifySyncRequest=request=>verifySyncRequestWithKey(request,allowedId,publicKey);
module.exports={payload,verifySyncRequest,verifySyncRequestWithKey};
