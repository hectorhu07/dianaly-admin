'use client';
export default function ErrorPage({reset}){return <main style={{padding:40,fontFamily:'sans-serif'}}><h1>No se pudo cargar DianaLy</h1><p>Revisa la conexión y vuelve a intentarlo.</p><button onClick={reset}>Intentar de nuevo</button></main>;}
