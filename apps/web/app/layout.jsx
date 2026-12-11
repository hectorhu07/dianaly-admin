import './globals.css';
export const viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:'#f8f6f3'};
export const metadata={
 title:'DianaLy Admin',
 description:'Administración y punto de venta DianaLy',
 icons:{
  icon:[{url:'/favicon.ico?v=2',sizes:'any'},{url:'/dianaly-app-icon.png',type:'image/png',sizes:'512x512'}],
  apple:'/dianaly-app-icon.png',
 }
};
export default function RootLayout({children}){return <html lang="es-MX"><body>{children}</body></html>;}
