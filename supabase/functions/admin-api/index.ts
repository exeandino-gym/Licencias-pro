import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://exeandino-gym.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:5500",
]);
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
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clean = (v: unknown, max = 250) => typeof v === "string" ? v.trim().slice(0, max) : "";

function makeCode(prefix: string) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const groups: string[] = [];
  for (let g = 0; g < 3; g++) {
    let part = "";
    while (part.length < 4) {
      const bytes = crypto.getRandomValues(new Uint8Array(8));
      for (const b of bytes) {
        if (b < 224) part += alphabet[b % alphabet.length];
        if (part.length === 4) break;
      }
    }
    groups.push(part);
  }
  return prefix + "-" + groups.join("-");
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: headersFor(origin) });
  if (req.method !== "POST") return reply({ error: "Método no permitido" }, 405, origin);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const secretKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
    if (!url || !publicKey || !secretKey) return reply({ error: "Configuración del servidor incompleta" }, 500, origin);

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token || token.length > 5000) return reply({ error: "Sesión requerida" }, 401, origin);

    const authClient = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user || !authData.user.email_confirmed_at) {
      return reply({ error: "Sesión inválida o vencida" }, 401, origin);
    }

    const db = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: adminRow, error: adminError } = await db.schema("private")
      .from("admin_users").select("user_id").eq("user_id", authData.user.id).maybeSingle();
    if (adminError || !adminRow) return reply({ error: "Cuenta sin permisos de administrador" }, 403, origin);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Solicitud no válida" }, 400, origin);
    const action = clean(body.action, 40);
    const actor = clean(authData.user.email, 200) || "admin";
    const log = async (actionName: string, entityType: string, entityId: string | null, details: Record<string, unknown> = {}) => {
      const { error } = await db.schema("private").from("audit_log").insert({
        actor, action: actionName, entity_type: entityType, entity_id: entityId, details,
      });
      if (error) console.error("audit insert failed", error.message);
    };

    if (action === "dashboard") {
      const [apps, customers, licenses, payments] = await Promise.all([
        db.schema("private").from("apps").select("*").order("created_at", { ascending: false }),
        db.schema("private").from("customers").select("*").order("created_at", { ascending: false }),
        db.schema("private").from("licenses").select("id,app_id,customer_id,code_hint,status,starts_at,expires_at,trial_ends_at,installation_paid,monthly_price,currency,grace_days,blocked_at,block_reason,created_at,updated_at").order("created_at", { ascending: false }),
        db.schema("private").from("payments").select("*").order("paid_at", { ascending: false }).limit(100),
      ]);
      for (const result of [apps, customers, licenses, payments]) if (result.error) throw result.error;
      return reply({ apps: apps.data, customers: customers.data, licenses: licenses.data, payments: payments.data }, 200, origin);
    }

    if (action === "create_app") {
      const app_key = clean(body.app_key, 20).toUpperCase();
      const name = clean(body.name, 100);
      if (!/^[A-Z0-9_-]{2,20}$/.test(app_key) || !name) return reply({ error: "Código y nombre de aplicación obligatorios" }, 400, origin);
      const { data, error } = await db.schema("private").from("apps")
        .insert({ app_key, name, description: clean(body.description, 500) || null, status: "active" }).select().single();
      if (error) throw error;
      await log("app_created", "app", data.id, { app_key, name });
      return reply({ app: data }, 200, origin);
    }

    if (action === "create_customer") {
      const customer_name = clean(body.customer_name, 120);
      if (!customer_name) return reply({ error: "El nombre del cliente es obligatorio" }, 400, origin);
      const email = clean(body.email, 254);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Correo no válido" }, 400, origin);
      const { data, error } = await db.schema("private").from("customers").insert({
        customer_name, contact_name: clean(body.contact_name, 120) || null,
        email: email || null, phone: clean(body.phone, 40) || null,
        notes: clean(body.notes, 1000) || null, status: "active",
      }).select().single();
      if (error) throw error;
      await log("customer_created", "customer", data.id, { customer_name });
      return reply({ customer: data }, 200, origin);
    }

    if (action === "create_license") {
      const app_id = clean(body.app_id, 36);
      const customer_id = clean(body.customer_id, 36);
      if (!uuidPattern.test(app_id) || !uuidPattern.test(customer_id)) return reply({ error: "Aplicación o cliente no válido" }, 400, origin);
      const [app, customer] = await Promise.all([
        db.schema("private").from("apps").select("id,app_key").eq("id", app_id).eq("status", "active").single(),
        db.schema("private").from("customers").select("id").eq("id", customer_id).eq("status", "active").single(),
      ]);
      if (app.error || customer.error) return reply({ error: "Aplicación o cliente no válido" }, 400, origin);
      const code = makeCode(app.data.app_key);
      const code_hash = await sha256(code);
      const trial = body.trial === true;
      const now = new Date();
      const trialEnd = trial ? new Date(now.getTime() + 7 * 86400000).toISOString() : null;
      const monthlyPrice = body.monthly_price === null || body.monthly_price === undefined || body.monthly_price === "" ? null : Number(body.monthly_price);
      if (monthlyPrice !== null && (!Number.isFinite(monthlyPrice) || monthlyPrice < 0 || monthlyPrice > 1000000000)) {
        return reply({ error: "Precio mensual no válido" }, 400, origin);
      }
      const { data, error } = await db.schema("private").from("licenses").insert({
        app_id, customer_id, code_hash, code_hint: code.slice(-4),
        status: trial ? "trial" : "pending", starts_at: now.toISOString(),
        trial_ends_at: trialEnd, expires_at: trialEnd,
        installation_paid: body.installation_paid === true,
        monthly_price: monthlyPrice, currency: "ARS", grace_days: 0,
      }).select("id,app_id,customer_id,code_hint,status,starts_at,expires_at,trial_ends_at,installation_paid,monthly_price,currency").single();
      if (error) throw error;
      await log("license_created", "license", data.id, { app_key: app.data.app_key, trial });
      return reply({ license: data, activation_code: code, show_once: true }, 200, origin);
    }

    if (action === "renew_license") {
      const id = clean(body.license_id, 36);
      const expiry = clean(body.expires_at, 40);
      if (!uuidPattern.test(id) || !/^\d{4}-\d{2}-\d{2}(T.*Z)?$/.test(expiry) || !Number.isFinite(Date.parse(expiry))) {
        return reply({ error: "Licencia o fecha de renovación no válida" }, 400, origin);
      }
      const expiryIso = new Date(expiry.length === 10 ? expiry + "T23:59:59.999Z" : expiry).toISOString();
      if (Date.parse(expiryIso) <= Date.now()) return reply({ error: "La fecha de vencimiento debe ser futura" }, 400, origin);
      const { data, error } = await db.schema("private").from("licenses").update({
        status: "active", starts_at: new Date().toISOString(), expires_at: expiryIso,
        trial_ends_at: null, blocked_at: null, block_reason: null, updated_at: new Date().toISOString(),
      }).eq("id", id).select("id,status,expires_at,blocked_at,block_reason").single();
      if (error) throw error;
      await log("license_renewed", "license", id, { expires_at: expiryIso });
      return reply({ license: data }, 200, origin);
    }

    if (action === "set_license_status") {
      const id = clean(body.license_id, 36);
      const status = clean(body.status, 20);
      if (!uuidPattern.test(id) || !["active", "blocked", "expired", "cancelled", "pending"].includes(status)) {
        return reply({ error: "Estado o licencia no válido" }, 400, origin);
      }
      const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
      if (status === "blocked") {
        patch.blocked_at = new Date().toISOString();
        patch.block_reason = clean(body.reason, 300) || "Bloqueada por el administrador";
      } else if (status === "active") {
        patch.blocked_at = null; patch.block_reason = null;
      }
      const { data, error } = await db.schema("private").from("licenses").update(patch)
        .eq("id", id).select("id,status,blocked_at,block_reason,expires_at").single();
      if (error) throw error;
      await log("license_status_changed", "license", id, { status, reason: clean(body.reason, 300) || null });
      return reply({ license: data }, 200, origin);
    }

    if (action === "record_payment") {
      const license_id = clean(body.license_id, 36);
      const amount = Number(body.amount);
      const payment_type = clean(body.payment_type, 20) || "subscription";
      if (!uuidPattern.test(license_id) || !Number.isFinite(amount) || amount <= 0 || amount > 1000000000 ||
          !["installation", "subscription", "renewal", "other"].includes(payment_type)) {
        return reply({ error: "Datos de pago no válidos" }, 400, origin);
      }

      const { data: currentLicense, error: licenseError } = await db.schema("private")
        .from("licenses").select("id,status,starts_at,expires_at,monthly_price")
        .eq("id", license_id).maybeSingle();
      if (licenseError || !currentLicense) return reply({ error: "No se encontró la licencia seleccionada" }, 404, origin);

      const now = new Date();
      let periodStart: string | null = null;
      let periodEnd: string | null = null;
      let licensePatch: Record<string, unknown> = { updated_at: now.toISOString() };

      if (payment_type === "subscription" || payment_type === "renewal") {
        const currentExpiry = currentLicense.expires_at ? Date.parse(currentLicense.expires_at) : NaN;
        const start = Number.isFinite(currentExpiry) && currentExpiry > now.getTime()
          ? new Date(currentExpiry) : now;
        const end = new Date(start);
        const day = end.getUTCDate();
        end.setUTCDate(1);
        end.setUTCMonth(end.getUTCMonth() + 1);
        const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
        end.setUTCDate(Math.min(day, lastDay));
        periodStart = start.toISOString().slice(0, 10);
        periodEnd = end.toISOString().slice(0, 10);
        licensePatch = {
          ...licensePatch,
          status: "active",
          starts_at: currentLicense.starts_at || now.toISOString(),
          expires_at: end.toISOString(),
          trial_ends_at: null,
          blocked_at: null,
          block_reason: null,
        };
      } else if (payment_type === "installation") {
        licensePatch = { ...licensePatch, installation_paid: true };
      }

      const { data, error } = await db.schema("private").from("payments").insert({
        license_id, amount, currency: "ARS", payment_type,
        payment_method: clean(body.payment_method, 40) || null,
        paid_at: body.paid_at && Number.isFinite(Date.parse(String(body.paid_at))) ? new Date(String(body.paid_at)).toISOString() : now.toISOString(),
        period_start: periodStart,
        period_end: periodEnd,
        notes: clean(body.notes, 500) || null,
      }).select().single();
      if (error) throw error;

      const { data: updatedLicense, error: updateError } = await db.schema("private").from("licenses")
        .update(licensePatch).eq("id", license_id)
        .select("id,status,expires_at,installation_paid,blocked_at,block_reason").single();
      if (updateError) {
        console.error("payment saved but license update failed", updateError.message);
        return reply({ error: "El pago se registró, pero no se pudo actualizar la licencia. Revisá el estado antes de volver a cargarlo.", payment_id: data.id }, 500, origin);
      }

      await log("payment_recorded", "payment", data.id, {
        license_id, amount, payment_type, period_start: periodStart, period_end: periodEnd,
      });
      if (payment_type === "subscription" || payment_type === "renewal") {
        await log("license_renewed_by_payment", "license", license_id, {
          payment_id: data.id, expires_at: updatedLicense.expires_at,
        });
      }
      return reply({ payment: data, license: updatedLicense }, 200, origin);
    }

    if (action === "audit_log") {
      const { data, error } = await db.schema("private").from("audit_log").select("*")
        .order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return reply({ audit_log: data }, 200, origin);
    }

    return reply({ error: "Acción no reconocida" }, 400, origin);
  } catch (error) {
    console.error("admin-api error:", error);
    return reply({ error: "No se pudo completar la operación. Revisá los datos e intentá nuevamente." }, 500, origin);
  }
});