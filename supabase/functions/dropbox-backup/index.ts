import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ROOT = "/Licencias Pro/Respaldos/Panel Maestro";
const APP_ROOT = "/Licencias Pro/Respaldos/Aplicaciones";
const allowedOrigins = new Set([
  "https://exeandino-gym.github.io",
  "https://licencias-pro.vercel.app",
  "https://licencias-pro-licencias-pro.vercel.app",
  "https://licencias-pro-git-central-sync-reliability-v1-licencias-pro.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:5500",
]);
const headers = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "https://exeandino-gym.github.io",
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
});
const reply = (data: unknown, status=200, origin: string|null=null) =>
  new Response(JSON.stringify(data), {status, headers: headers(origin)});
const clean = (v: unknown, max=160) => typeof v === "string" ? v.trim().slice(0,max) : "";

async function getDropboxToken() {
  const appKey = Deno.env.get("DROPBOX_APP_KEY");
  const appSecret = Deno.env.get("DROPBOX_APP_SECRET");
  const refresh = Deno.env.get("DROPBOX_REFRESH_TOKEN");
  if (!appKey || !appSecret || !refresh) throw new Error("Faltan secretos de Dropbox en Supabase.");
  const form = new URLSearchParams({grant_type:"refresh_token",refresh_token:refresh,client_id:appKey,client_secret:appSecret});
  const res = await fetch("https://api.dropbox.com/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:form});
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    console.error("Dropbox refresh failed",data.error || res.status);
    throw new Error("Dropbox rechazó la renovación del acceso. Revisá la autorización.");
  }
  return data.access_token as string;
}
async function dropboxCall(token:string, endpoint:string, args:unknown) {
  const res = await fetch("https://api.dropboxapi.com/2/"+endpoint,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(args)});
  const data=await res.json().catch(()=>({}));
  if(!res.ok) { console.error("Dropbox API error",endpoint,data.error_summary||res.status); throw new Error("Dropbox no pudo completar la operación solicitada.");}
  return data;
}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("Origin");
 if(req.method==="OPTIONS") return new Response("ok",{headers:headers(origin)});
 if(req.method!=="POST") return reply({error:"Método no permitido."},405,origin);
 try {
  const raw=await req.text();
  if(new TextEncoder().encode(raw).length>7_000_000) return reply({error:"La solicitud supera el límite permitido."},413,origin);
  const body=JSON.parse(raw);
  const url=Deno.env.get("SUPABASE_URL");
  const publicKey=Deno.env.get("SUPABASE_ANON_KEY")||Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const secretKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||Deno.env.get("SUPABASE_SECRET_KEY");
  if(!url||!publicKey||!secretKey) return reply({error:"Configuración incompleta en Supabase."},503,origin);
  const db=createClient(url,secretKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const action=clean(body.action,30);
  const schedulerSecret=req.headers.get("x-internal-backup-secret")||"";
  const {data:schedulerAuthorized,error:schedulerError}=await db.schema("private").rpc("verify_dropbox_backup_scheduler",{p_secret:schedulerSecret});
  const scheduledUpload=schedulerAuthorized===true && !schedulerError && action==="upload";
  let userData:any=null;
  if(!scheduledUpload) {
    const authHeader=req.headers.get("Authorization")||"";
    const jwt=authHeader.startsWith("Bearer ")?authHeader.slice(7):"";
    if(!jwt||jwt.length>5000) return reply({error:"Sesión requerida."},401,origin);
    const auth=createClient(url,publicKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:verifiedUser,error:authError}=await auth.auth.getUser(jwt);
    if(authError||!verifiedUser.user||!verifiedUser.user.email_confirmed_at) return reply({error:"Sesión inválida o vencida."},401,origin);
    userData=verifiedUser;
    const {data:admin,error:adminError}=await db.schema("private").from("admin_users").select("user_id").eq("user_id",userData.user.id).maybeSingle();
    if(adminError||!admin) return reply({error:"Cuenta sin permisos de administrador."},403,origin);
  }
  const token=await getDropboxToken();

  if(action==="upload") {
    const {data:id,error:createError}=await db.schema("private").rpc("create_backup_snapshot");
    if(createError) throw createError;
    const {data:backup,error:readError}=await db.schema("private").from("backup_snapshots").select("id,created_at,row_counts,snapshot").eq("id",id).single();
    if(readError) throw readError;
    const filename="licencias-pro-"+new Date(backup.created_at).toISOString().replace(/[:.]/g,"-")+"-"+backup.id+".json";
    const file={product:"Licencias Pro",format_version:1,id:backup.id,created_at:backup.created_at,row_counts:backup.row_counts,snapshot:backup.snapshot};
    const content=JSON.stringify(file);
    const up=await fetch("https://content.dropboxapi.com/2/files/upload",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/octet-stream","Dropbox-API-Arg":JSON.stringify({path:ROOT+"/"+filename,mode:"add",autorename:false,mute:true})},body:content});
    const upData=await up.json().catch(()=>({}));
    if(!up.ok){console.error("Dropbox upload failed",upData.error_summary||up.status);throw new Error("No se pudo subir la copia a Dropbox.");}
    const appRoot=APP_ROOT;
    const appRows=Array.isArray(backup.snapshot?.app_data)?backup.snapshot.app_data:[];
    const mediaPaths=[...new Set(appRows.map((row:any)=>row?.payload?.__media_object).filter((path:any)=>typeof path==="string"&&/^[0-9a-f-]{36}\/media-v[0-9]+-[0-9a-f-]+\.json$/i.test(path)))];
    const mediaObjects=[];
    for(const path of mediaPaths){
      const {data:blob,error:downloadError}=await db.storage.from("app-media-private").download(path);
      if(downloadError) throw new Error("La copia administrativa se guardó, pero no se pudo incluir un archivo multimedia de las aplicaciones.");
      const mediaText=await blob.text();
      if(new TextEncoder().encode(mediaText).length>20_000_000) throw new Error("Un archivo multimedia supera el límite de respaldo.");
      const parsed=JSON.parse(mediaText);
      if(!Array.isArray(parsed)) throw new Error("Se encontró un archivo multimedia remoto inválido.");
      mediaObjects.push({path,content:parsed});
    }
    const appFile={product:"Licencias Pro Aplicaciones",format_version:1,id:backup.id,created_at:backup.created_at,app_data:appRows,media_objects:mediaObjects};
    const appContent=JSON.stringify(appFile);
    if(new TextEncoder().encode(appContent).length>140_000_000) throw new Error("El respaldo de aplicaciones supera el límite de Dropbox.");
    const appUp=await fetch("https://content.dropboxapi.com/2/files/upload",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/octet-stream","Dropbox-API-Arg":JSON.stringify({path:appRoot+"/"+filename,mode:"add",autorename:false,mute:true})},body:appContent});
    const appUpData=await appUp.json().catch(()=>({}));
    if(!appUp.ok){console.error("Dropbox applications backup failed",appUpData.error_summary||appUp.status);throw new Error("La copia del Panel Maestro se guardó, pero falló la copia de Aplicaciones.");}
    return reply({success:true,path:upData.path_display||ROOT+"/"+filename,applications_path:appUpData.path_display||appRoot+"/"+filename,created_at:backup.created_at,row_counts:backup.row_counts,app_data_rows:appRows.length,media_objects:mediaObjects.length},200,origin);
  }
  if(action==="list") {
    const result=await dropboxCall(token,"files/list_folder",{path:ROOT,recursive:false,include_deleted:false});
    return reply({files:(result.entries||[]).filter((x:any)=>x[".tag"]==="file").map((x:any)=>({name:x.name,path:x.path_display,size:x.size,server_modified:x.server_modified})),has_more:result.has_more},200,origin);
  }
  if(action==="list-applications") {
    const result=await dropboxCall(token,"files/list_folder",{path:APP_ROOT,recursive:false,include_deleted:false});
    return reply({files:(result.entries||[]).filter((x:any)=>x[".tag"]==="file"&&x.name.endsWith(".json")).map((x:any)=>({name:x.name,path:x.path_display,size:x.size,server_modified:x.server_modified})),has_more:result.has_more},200,origin);
  }
  if(action==="restore-applications") {
    if(body.confirmation!=="RESTAURAR") return reply({error:"Para confirmar, escribí RESTAURAR."},400,origin);
    const path=clean(body.path,500);
    if(!path.startsWith(APP_ROOT+"/")||!path.endsWith(".json")) return reply({error:"La ruta de respaldo de aplicaciones no es válida."},400,origin);
    const res=await fetch("https://content.dropboxapi.com/2/files/download",{method:"POST",headers:{Authorization:"Bearer "+token,"Dropbox-API-Arg":JSON.stringify({path})}});
    if(!res.ok){console.error("Dropbox applications download failed",res.status);throw new Error("No se pudo descargar la copia de aplicaciones.");}
    const length=Number(res.headers.get("Content-Length")||0);
    if(length>140_000_000) return reply({error:"El respaldo supera el límite permitido."},413,origin);
    const rawFile=await res.text();
    if(new TextEncoder().encode(rawFile).length>140_000_000) return reply({error:"El respaldo supera el límite permitido."},413,origin);
    const file=JSON.parse(rawFile);
    if(file?.product!=="Licencias Pro Aplicaciones"||file?.format_version!==1||!Array.isArray(file.app_data)||!Array.isArray(file.media_objects)) return reply({error:"El archivo no es una copia válida de Aplicaciones."},400,origin);
    if(file.app_data.length>10000||file.media_objects.length>10000) return reply({error:"El respaldo contiene demasiados elementos."},400,origin);
    const mediaByPath=new Map<string,unknown>();
    let mediaBytes=0;
    for(const item of file.media_objects){
      if(!item||typeof item.path!=="string"||!/^[0-9a-f-]{36}\/media-v[0-9]+-[0-9a-f-]+\.json$/i.test(item.path)||!Array.isArray(item.content)||mediaByPath.has(item.path)) return reply({error:"El respaldo contiene un archivo multimedia inválido."},400,origin);
      const bytes=new TextEncoder().encode(JSON.stringify(item.content)).length;
      mediaBytes+=bytes;
      if(bytes>20_000_000||mediaBytes>130_000_000) return reply({error:"El contenido multimedia supera el límite permitido."},413,origin);
      mediaByPath.set(item.path,item.content);
    }
    for(const row of file.app_data){
      if(!row||typeof row!=="object"||typeof row.license_id!=="string"||!row.payload||typeof row.payload!=="object"||!Number.isInteger(Number(row.version))||!row.updated_at) return reply({error:"El respaldo contiene datos de aplicación inválidos."},400,origin);
      const pointer=row.payload.__media_object;
      if(pointer!==undefined&&(!mediaByPath.has(pointer))) return reply({error:"Falta un archivo multimedia requerido por los datos de la aplicación."},400,origin);
    }
    const {data:safetyId,error:safetyError}=await db.schema("private").rpc("create_backup_snapshot");
    if(safetyError) throw safetyError;
    for(const [mediaPath,content] of mediaByPath){
      const {error:mediaError}=await db.storage.from("app-media-private").upload(mediaPath,new Blob([JSON.stringify(content)],{type:"application/json"}),{upsert:true,contentType:"application/json"});
      if(mediaError) throw new Error("No se pudo recuperar un archivo multimedia. Los datos actuales de aplicaciones siguen sin reemplazarse.");
    }
    const {data:restored,error:restoreError}=await db.schema("private").rpc("restore_app_data_snapshot",{p_app_data:file.app_data});
    if(restoreError) throw restoreError;
    await db.schema("private").from("audit_log").insert({actor:clean(userData.user.email,200)||"admin",action:"applications_backup_restored_from_dropbox",entity_type:"app_data",entity_id:String(file.id||path),details:{safety_backup_id:safetyId,app_data_rows:file.app_data.length,media_objects:mediaByPath.size}});
    return reply({success:true,safety_backup_id:safetyId,restored,media_objects:mediaByPath.size},200,origin);
  }
  if(action==="restore") {
    if(body.confirmation!=="RESTAURAR") return reply({error:"Para confirmar, escribí RESTAURAR."},400,origin);
    const path=clean(body.path,500);
    if(!path.startsWith(ROOT+"/")||!path.endsWith(".json")) return reply({error:"La ruta de respaldo no es válida."},400,origin);
    const res=await fetch("https://content.dropboxapi.com/2/files/download",{method:"POST",headers:{Authorization:"Bearer "+token,"Dropbox-API-Arg":JSON.stringify({path})}});
    if(!res.ok){console.error("Dropbox download failed",res.status);throw new Error("No se pudo descargar el respaldo desde Dropbox.");}
    const file=await res.json();
    const snapshot=file?.snapshot;
    if(file?.product!=="Licencias Pro"||!snapshot||!Array.isArray(snapshot.apps)||!Array.isArray(snapshot.customers)||!Array.isArray(snapshot.licenses)||!Array.isArray(snapshot.payments)||!Array.isArray(snapshot.audit_log)) return reply({error:"El archivo no es un respaldo válido de Licencias Pro."},400,origin);
    const {data:safetyId,error:safetyError}=await db.schema("private").rpc("create_backup_snapshot");
    if(safetyError) throw safetyError;
    const {data:restored,error:restoreError}=await db.schema("private").rpc("restore_backup_snapshot",{p_snapshot:snapshot});
    if(restoreError) throw restoreError;
    await db.schema("private").from("audit_log").insert({actor:clean(userData.user.email,200)||"admin",action:"backup_restored_from_dropbox",entity_type:"backup",entity_id:String(file.id||path),details:{safety_backup_id:safetyId,restored_counts:restored}});
    return reply({success:true,safety_backup_id:safetyId,restored_counts:restored},200,origin);
  }
  return reply({error:"Acción no reconocida."},400,origin);
 } catch(error) {
  console.error("dropbox-backup error",error);
  return reply({error:error instanceof Error?error.message:"No se pudo completar la operación de Dropbox."},500,origin);
 }
});