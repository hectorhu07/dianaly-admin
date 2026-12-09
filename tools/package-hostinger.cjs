const fs=require('node:fs'),path=require('node:path'),os=require('node:os');const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),release=path.join(root,'release');fs.mkdirSync(release,{recursive:true});
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'dianaly-hostinger-'));
try{
 const web=path.join(temp,'web'),api=path.join(temp,'api');fs.mkdirSync(web);fs.mkdirSync(api);
 for(const name of ['app','src','public','package.json','next.config.mjs','.env.example'])fs.cpSync(path.join(root,'apps/web',name),path.join(web,name),{recursive:true});
 for(const name of ['src','dist','tsconfig.json','package.json'])fs.cpSync(path.join(root,'apps/api',name),path.join(api,name),{recursive:true});
 const apiPackage=JSON.parse(fs.readFileSync(path.join(api,'package.json')));delete apiPackage.scripts.dev;apiPackage.scripts['db:migrate']='node tools/migrate.cjs';fs.writeFileSync(path.join(api,'package.json'),JSON.stringify(apiPackage,null,2));
 fs.mkdirSync(path.join(api,'database'));fs.copyFileSync(path.join(root,'database/schema.sql'),path.join(api,'database/schema.sql'));fs.mkdirSync(path.join(api,'tools'));
 fs.writeFileSync(path.join(api,'tools/migrate.cjs'),fs.readFileSync(path.join(root,'tools/migrate.cjs'),'utf8').replaceAll("../apps/api/src/database/","../dist/database/"));
 fs.writeFileSync(path.join(api,'.env.example'),fs.readFileSync(path.join(root,'.env.example'),'utf8').replace('API_PORT=3001\n','').replace('API_HOST=127.0.0.1','API_HOST=0.0.0.0').replace('http://127.0.0.1:3000','https://pos.tudominio.com').replace('COOKIE_SECURE=false','COOKIE_SECURE=true'));
 for(const [name,dir] of [['web',web],['api',api]]){
  execFileSync('npm',['install','--package-lock-only','--ignore-scripts'],{cwd:dir,stdio:'pipe'});
  const packageName=name==='web'?'dianaly-admin-hostinger.zip':'dianaly-api-hostinger.zip';
  const zip=path.join(release,packageName);if(fs.existsSync(zip))fs.unlinkSync(zip);execFileSync('/usr/bin/zip',['-qr',zip,'.'],{cwd:dir});console.log('Preparado:',path.basename(zip));
 }
 const source=path.join(release,'dianaly-admin-codigo.zip');if(fs.existsSync(source))fs.unlinkSync(source);
 execFileSync('/usr/bin/zip',['-qr',source,'.','-x','node_modules/*','*/node_modules/*','*/.next/*','*/dist/*','release/*','.local/*','.env','*/.env','*/.env.local','*.log','.DS_Store'],{cwd:root});
 console.log('Preparado: dianaly-admin-codigo.zip. Sin credenciales ni datos reales.');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
