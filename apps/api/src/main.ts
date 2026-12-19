import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module, Controller, Get, Post, Param, Body, Req, Res, HttpException, ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { PosService } from './pos.service';
const {verifySyncRequest}=require('./sync-device.cjs');
const {pool}=require('./database/mysql.cjs');
const {migrateSync}=require('./database/sync-migration.cjs');
const COOKIE='dianaly_session';
@Controller('api')
class PosController {
 constructor(private readonly service:PosService){}
 @Get('health') health(){return this.service.health();}
 @Get('sync/info') syncInfo(){return this.service.syncInfo();}
 @Post('desktop/:operation') async desktop(@Param('operation') operation:string,@Body() body:any,@Req() req:Request,@Res({passthrough:true}) res:Response){
  if(req.get('origin'))throw new ForbiddenException('Utiliza el acceso web para solicitudes del navegador.');
  const token=req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const serverId=req.get('x-dianaly-server');
  if(!serverId)throw new ForbiddenException('Falta identificar el servidor vinculado.');
  const signed=['sync:snapshot','sync:apply'].includes(operation)&&verifySyncRequest({operation,data:body?.data,serverId,deviceId:req.get('x-dianaly-device'),timestamp:req.get('x-dianaly-timestamp'),signature:req.get('x-dianaly-signature'),requestKey:req.get('idempotency-key')});
  const response=await this.service.invoke(operation,body?.data,token,req.get('idempotency-key'),serverId,{deviceId:req.get('x-dianaly-device')||''},signed);
  res.setHeader('Cache-Control','no-store');
  return {data:response.result,...(response.sessionToken?{sessionToken:response.sessionToken}:{})};
 }
 @Post('rpc/:operation') async invoke(@Param('operation') operation:string,@Body() body:any,@Req() req:Request,@Res({passthrough:true}) res:Response){
  const origin=req.get('origin');
  if(origin&&origin!==process.env.PUBLIC_ORIGIN)throw new ForbiddenException('Origen no autorizado.');
  const response=await this.service.invoke(operation,body?.data,req.cookies?.[COOKIE],req.get('idempotency-key'));
  if(response.sessionToken)res.cookie(COOKIE,response.sessionToken,{httpOnly:true,secure:process.env.COOKIE_SECURE==='true',sameSite:'strict',maxAge:8*60*60*1000,path:'/'});
  if(operation==='auth:logout')res.clearCookie(COOKIE,{path:'/'});
  res.setHeader('Cache-Control','no-store');
  return {data:response.result};
 }
}
@Module({controllers:[PosController],providers:[PosService]})
class AppModule{}
async function bootstrap(){
 if(!process.env.DB_NAME||!process.env.PUBLIC_ORIGIN)throw new Error('Configura DB_NAME y PUBLIC_ORIGIN.');
 await migrateSync(pool);
 await require('./database/recovery.cjs').migrateRecovery(pool);
 try{await require('./database/sync-activity.cjs').migrateSyncActivity(pool);}catch(error:any){console.warn('Sin tablas de actividad de sincronización:',error?.message||error);}
 const app=await NestFactory.create(AppModule,{bodyParser:false});
 const express=require('express');
 app.use(helmet());app.use(cookieParser());app.use(express.json({limit:'8mb'}));
 // Bounded login attempts; keys expire and are capped to avoid unbounded memory.
 const attempts=new Map<string,{count:number,expires:number}>();
 app.use((req:Request,res:Response,next:()=>void)=>{
  if(!['/api/rpc/auth:login','/api/desktop/auth:login'].includes(decodeURIComponent(req.path)))return next();
  const now=Date.now();for(const [key,value] of attempts)if(value.expires<now)attempts.delete(key);
  const key=(req.ip||'unknown')+':'+String(req.body?.data?.username||'').slice(0,64).toLowerCase();
  if(attempts.size>10000)return res.status(429).json({message:'Intenta de nuevo más tarde.'});
  const entry=attempts.get(key)||{count:0,expires:now+15*60*1000};entry.count++;attempts.set(key,entry);
  if(entry.count>20)return res.status(429).json({message:'Demasiados intentos. Espera 15 minutos.'});next();
 });
 app.enableShutdownHooks();
 await app.listen(Number(process.env.API_PORT||process.env.PORT||3001),process.env.API_HOST||'0.0.0.0');
}
bootstrap();
