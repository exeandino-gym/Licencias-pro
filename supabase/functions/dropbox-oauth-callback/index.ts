import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const redirectUri="https://qjyczsqnyjesytqhhhwv.supabase.co/functions/v1/dropbox-oauth-callback";
Deno.serve(async(req:Request)=>{
 if(req.method!=="GET")return new Response("Método no permitido.",{status:405});
 const u=new URL(req.url); if(u.searchParams.get("error"))return new Response("Dropbox canceló la autorización.",{status:400});
 const code=u.searchParams.get("code")||"",state=u.searchParams.get("state")||"";
 if(!code||!/^[a-f0-9]{32}$/.test(state))return new Response("Código o estado inválido.",{status:400});
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||Deno.env.get("SUPABASE_SECRET_KEY"),app=Deno.env.get("DROPBOX_APP_KEY"),secret=Deno.env.get("DROPBOX_APP_SECRET");
 if(!url||!key||!app||!secret)return new Response("Falta configuración en Supabase.",{status:503});
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:row,error}=await db.schema("private").from("dropbox_oauth_states").select("expires_at,consumed_at").eq("state",state).maybeSingle();
 if(error||!row||row.consumed_at||new Date(row.expires_at).getTime()<Date.now())return new Response("Enlace vencido o ya utilizado.",{status:400});
 const {error:consume}=await db.schema("private").from("dropbox_oauth_states").update({consumed_at:new Date().toISOString()}).eq("state",state).is("consumed_at",null);
 if(consume)return new Response("No se pudo validar el estado.",{status:500});
 const form=new URLSearchParams({code,grant_type:"authorization_code",client_id:app,client_secret:secret,redirect_uri:redirectUri});
 const res=await fetch("https://api.dropboxapi.com/oauth2/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:form});
 const data=await res.json();
 if(!res.ok||!data.refresh_token){console.error("Dropbox OAuth exchange failed",data.error||res.status);return new Response("Dropbox no pudo completar la autorización.",{status:502});}
 const token=String(data.refresh_token);
 return new Response("AUTORIZACIÓN COMPLETADA\n\nCOPIÁ SOLO EL TOKEN ENTRE ESTAS DOS LÍNEAS:\n"+token+"\nFIN DEL TOKEN",{status:200,headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store, max-age=0","Referrer-Policy":"no-referrer"}});
});