'use client';
import dynamic from 'next/dynamic';
const Pos=dynamic(()=>import('../src/Pos'),{ssr:false,loading:()=> <main style={{padding:40,fontFamily:'sans-serif'}}>Cargando DianaLy…</main>});
export default function Page(){return <Pos/>;}
