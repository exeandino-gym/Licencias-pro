import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
const clean = (value: unknown, max = 200) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Método no permitido" }, 405);

  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > 4_500_000) {
      return reply({ error: "Los datos superan el tamaño máximo permitido (4.5 MB)." }, 413);
    }
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return reply({ error: "Solicitud no válida." }, 400);
    }

    const app_key = clean(body.app_key, 20).toUpperCase();
    const code = clean(body.code, 80).toUpperCase();
    const action = clean(body.action, 20);
    if (!/^[A-Z0-9_-]{2,20}$/.test(app_key) ||
        !new RegExp("^" + app_key + "-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$").test(code)) {
      return reply({ error: "Credenciales de licencia no válidas." }, 401);
    }
    if (!["load", "save"].includes(action)) {
      return reply({ error: "Acción no reconocida." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
    if (!url || !key) return reply({ error: "Servicio temporalmente no disponible." }, 503);

    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const code_hash = await sha256(code);
    const { data: license, error: licenseError } = await db.schema("private")
      .from("licenses")
      .select("id,status,starts_at,expires_at,grace_days,apps!inner(app_key,status)")
      .eq("code_hash", code_hash)
      .eq("apps.app_key", app_key)
      .maybeSingle();

    if (licenseError || !license || license.apps?.status !== "active") {
      return reply({ error: "Licencia no válida para esta aplicación." }, 401);
    }

    const now = Date.now();
    if (license.starts_at && Date.parse(license.starts_at) > now) {
      return reply({ error: "La licencia todavía no comenzó." }, 403);
    }
    if (!["active", "trial"].includes(license.status)) {
      return reply({ error: "La licencia no está activa.", status: license.status }, 403);
    }
    const expiry = license.expires_at ? Date.parse(license.expires_at) : null;
    const grace = Math.max(0, Math.min(30, Number(license.grace_days) || 0));
    if (license.status === "expired" || (expiry !== null && now > expiry + grace * 86400000)) {
      return reply({ error: "La licencia venció.", status: "expired" }, 403);
    }

    if (action === "load") {
      const { data, error } = await db.schema("private").from("app_data")
        .select("payload,version,updated_at")
        .eq("license_id", license.id)
        .maybeSingle();
      if (error) throw error;
      return reply({
        success: true,
        payload: data?.payload ?? {},
        version: data?.version ?? 0,
        updated_at: data?.updated_at ?? null,
      });
    }

    const payload = body.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return reply({ error: "Los datos de la aplicación deben ser un objeto JSON." }, 400);
    }
    const payloadText = JSON.stringify(payload);
    if (new TextEncoder().encode(payloadText).length > 4_000_000) {
      return reply({ error: "Los datos de la aplicación superan el límite de 4 MB." }, 413);
    }
    const expected = body.expected_version;
    if (!Number.isSafeInteger(expected) || expected < 0) {
      return reply({ error: "Falta una versión válida para evitar sobrescribir datos recientes." }, 400);
    }

    const { data: current, error: readError } = await db.schema("private").from("app_data")
      .select("version").eq("license_id", license.id).maybeSingle();
    if (readError) throw readError;

    if (!current) {
      if (expected !== 0) return reply({ error: "Los datos cambiaron en otro dispositivo. Volvé a sincronizar.", conflict: true, latest_version: 0 }, 409);
      const { data, error } = await db.schema("private").from("app_data")
        .insert({ license_id: license.id, payload, version: 1, updated_at: new Date().toISOString() })
        .select("version,updated_at").single();
      if (error?.code === "23505") return reply({ error: "Otro dispositivo guardó datos primero. Volvé a sincronizar.", conflict: true }, 409);
      if (error) throw error;
      return reply({ success: true, version: data.version, updated_at: data.updated_at });
    }

    if (current.version !== expected) {
      return reply({ error: "Hay cambios más recientes en otro dispositivo. Cargalos antes de guardar.", conflict: true, latest_version: current.version }, 409);
    }
    const { data, error } = await db.schema("private").from("app_data")
      .update({ payload, version: expected + 1, updated_at: new Date().toISOString() })
      .eq("license_id", license.id).eq("version", expected)
      .select("version,updated_at").maybeSingle();
    if (error) throw error;
    if (!data) return reply({ error: "Otro dispositivo guardó primero. Volvé a sincronizar.", conflict: true }, 409);
    return reply({ success: true, version: data.version, updated_at: data.updated_at });
  } catch (error) {
    console.error("app-sync error:", error);
    return reply({ error: "No se pudo sincronizar. Intentá nuevamente." }, 500);
  }
});