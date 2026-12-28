import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Método no permitido" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
    if (!url || !key) return reply({ valid: false, message: "Servicio no disponible" }, 503);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ valid: false, status: "invalid", message: "Código no válido" }, 400);
    const app_key = typeof body.app_key === "string" ? body.app_key.trim().toUpperCase() : "";
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!/^[A-Z0-9_-]{2,20}$/.test(app_key) || code.length > 80 ||
        !new RegExp("^" + app_key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$").test(code)) {
      return reply({ valid: false, status: "invalid", message: "Código no válido" }, 400);
    }

    const code_hash = await sha256(code);
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.schema("private").from("licenses")
      .select("id,status,starts_at,expires_at,trial_ends_at,grace_days,apps!inner(app_key,status)")
      .eq("code_hash", code_hash).eq("apps.app_key", app_key).maybeSingle();

    if (error || !data || data.apps?.status !== "active") {
      return reply({ valid: false, status: "invalid", message: "Código no válido" });
    }

    const now = Date.now();
    const startsAt = data.starts_at ? Date.parse(data.starts_at) : null;
    if (startsAt !== null && startsAt > now) {
      return reply({ valid: false, status: "pending", message: "La licencia todavía no comenzó" });
    }
    if (["blocked", "cancelled", "pending"].includes(data.status)) {
      return reply({ valid: false, status: data.status, message: "Licencia no activa" });
    }

    const expiresAt = data.expires_at ? Date.parse(data.expires_at) : null;
    const graceDays = Math.max(0, Math.min(30, Number(data.grace_days) || 0));
    const validUntil = expiresAt === null ? null : expiresAt + graceDays * 86400000;
    if (data.status === "expired" || (validUntil !== null && now > validUntil)) {
      return reply({ valid: false, status: "expired", message: "Licencia vencida" });
    }

    return reply({
      valid: true,
      status: data.status,
      expires_at: data.expires_at,
      trial_ends_at: data.trial_ends_at,
      in_grace_period: expiresAt !== null && now > expiresAt,
    });
  } catch (error) {
    console.error("license-validate error:", error);
    return reply({ valid: false, message: "No se pudo validar la licencia" }, 500);
  }
});