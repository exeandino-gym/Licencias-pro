import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://exeandino-gym.github.io",
  "https://licencias-pro.vercel.app",
  "https://licencias-pro-licencias-pro.vercel.app",
  "https://licencias-pro-git-central-sync-reliability-v1-licencias-pro.vercel.app",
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
const clean = (v: unknown, max = 250) => typeof v === "string" ? v.trim().slice(0, max) : "";

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: headersFor(origin) });
  if (req.method !== "POST") return reply({ error: "Método no permitido" }, 405, origin);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const secretKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
    const accessToken = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
    const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
    if (!url || !publicKey || !secretKey) return reply({ error: "Configuración del servidor incompleta" }, 500, origin);
    if (!accessToken || !phoneNumberId) return reply({ error: "Falta configurar el token o el identificador del número de WhatsApp en los secretos del proyecto" }, 503, origin);

    const authHeader = req.headers.get("Authorization") || "";
    const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!jwt || jwt.length > 5000) return reply({ error: "Sesión requerida" }, 401, origin);

    const authClient = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(jwt);
    if (authError || !authData.user || !authData.user.email_confirmed_at) {
      return reply({ error: "Sesión inválida o vencida" }, 401, origin);
    }

    const db = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: adminRow, error: adminError } = await db.schema("private")
      .from("admin_users").select("user_id").eq("user_id", authData.user.id).maybeSingle();
    if (adminError || !adminRow) return reply({ error: "Cuenta sin permisos de administrador" }, 403, origin);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Solicitud no válida" }, 400, origin);
    if (clean(body.action, 40) !== "send_template") return reply({ error: "Acción no reconocida" }, 400, origin);

    const to = clean(body.to, 24).replace(/[+\s()-]/g, "");
    const templateName = clean(body.template_name, 100);
    const language = clean(body.language, 12) || "en_US";
    if (!/^\d{8,15}$/.test(to)) return reply({ error: "Ingresá el teléfono de destino con código de país, solo números" }, 400, origin);
    if (!/^[a-z0-9_]{2,100}$/.test(templateName)) return reply({ error: "Nombre de plantilla no válido" }, 400, origin);
    if (!/^[a-z]{2}_[A-Z]{2}$/.test(language)) return reply({ error: "Idioma no válido" }, 400, origin);

    const metaResponse = await fetch(`https://graph.facebook.com/v27.0/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template: { name: templateName, language: { code: language } },
      }),
    });
    const metaData = await metaResponse.json().catch(() => ({}));
    if (!metaResponse.ok) {
      const metaMessage = clean(metaData?.error?.message, 300) || "Meta no aceptó el envío";
      const providerError = metaData?.error || {};
      // Diagnóstico acotado: nunca registrar tokens, cabeceras ni el teléfono destinatario.
      console.error("WhatsApp Cloud API error", JSON.stringify({
        status: metaResponse.status,
        code: providerError.code ?? null,
        error_subcode: providerError.error_subcode ?? null,
        type: clean(providerError.type, 80),
        message: metaMessage,
        fbtrace_id: clean(providerError.fbtrace_id, 120),
      }));
      return reply({
        error: metaMessage,
        provider_status: metaResponse.status,
        provider_code: providerError.code ?? null,
        provider_subcode: providerError.error_subcode ?? null,
        provider_type: clean(providerError.type, 80),
        fbtrace_id: clean(providerError.fbtrace_id, 120),
      }, 502, origin);
    }

    return reply({
      success: true,
      message: "Meta aceptó el mensaje para su envío.",
      message_id: metaData?.messages?.[0]?.id || null,
      recipient: to,
    }, 200, origin);
  } catch (error) {
    console.error("whatsapp-send error", error);
    return reply({ error: "No se pudo enviar el mensaje. Revisá la configuración e intentá nuevamente." }, 500, origin);
  }
});