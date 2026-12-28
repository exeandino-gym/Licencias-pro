import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://exeandino-gym.github.io"]);
const headersFor = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "https://exeandino-gym.github.io",
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
});
const reply = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: headersFor(origin) });
const clean = (v: unknown, max = 40) => typeof v === "string" ? v.trim().slice(0, max) : "";

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: headersFor(origin) });
  if (req.method !== "POST") return reply({ error: "Método no permitido." }, 405, origin);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const secretKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
    if (!url || !publicKey || !secretKey) return reply({ error: "Configuración incompleta." }, 503, origin);

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token || token.length > 5000) return reply({ error: "Sesión requerida." }, 401, origin);

    const auth = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: authError } = await auth.auth.getUser(token);
    if (authError || !userData.user || !userData.user.email_confirmed_at) {
      return reply({ error: "Sesión inválida o vencida." }, 401, origin);
    }

    const db = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: admin, error: adminError } = await db.schema("private").from("admin_users")
      .select("user_id").eq("user_id", userData.user.id).maybeSingle();
    if (adminError || !admin) return reply({ error: "Cuenta sin permisos de administrador." }, 403, origin);

    const body = await req.json().catch(() => null);
    const action = clean(body?.action, 20);
    if (action === "history") {
      const { data, error } = await db.schema("private").from("backup_snapshots")
        .select("id,created_at,row_counts").order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return reply({ backups: data || [] }, 200, origin);
    }

    if (action === "download") {
      const { data: backupId, error: createError } = await db.schema("private").rpc("create_backup_snapshot");
      if (createError) throw createError;
      const { data, error } = await db.schema("private").from("backup_snapshots")
        .select("id,created_at,row_counts,snapshot").eq("id", backupId).single();
      if (error) throw error;
      return reply({ backup: data }, 200, origin);
    }

    return reply({ error: "Acción no reconocida." }, 400, origin);
  } catch (error) {
    console.error("admin-backup error:", error);
    return reply({ error: "No se pudo completar la copia de seguridad." }, 500, origin);
  }
});