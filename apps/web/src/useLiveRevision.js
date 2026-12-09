import {useEffect,useState} from 'react';
export default function useLiveRevision(user){
 const [tick,setTick]=useState(0);
 useEffect(()=>{if(!user||!window.pos?.getRevision)return;let alive=true,last=null,busy=false;
  const changed=()=>{if(alive)setTick(value=>value+1);};
  const poll=async()=>{if(busy||document.visibilityState==='hidden')return;busy=true;try{const info=await window.pos.getRevision(),key=info.server_id+':'+info.revision;if(last!==null&&last!==key)changed();last=key;}catch{}finally{busy=false;}};
  window.addEventListener('dianaly:data-changed',changed);window.addEventListener('focus',poll);poll();
  const timer=window.pos.onSyncStatus?null:setInterval(poll,5000);
  return ()=>{alive=false;if(timer)clearInterval(timer);window.removeEventListener('focus',poll);window.removeEventListener('dianaly:data-changed',changed);};
 },[user?.id]);
 return tick;
}
