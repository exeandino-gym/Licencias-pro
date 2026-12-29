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
    if (new TextEncoder().encode(raw).length > 26_000_000) {
      return reply({ error: "Los datos superan el tamaño máximo permitido (26 MB)." }, 413);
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
    if (!["load", "save", "media-upload-url", "media-download-url"].includes(action)) {
      return reply({ error: "Acción no reconocida." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
    if (!url || !key) return reply({ error: "Servicio temporalmente no disponible." }, 503);

    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const cleanupUploadedMedia = async (path: string | null) => {
      if (!path) return;
      try {
        const { error } = await db.storage.from("app-media-private").remove([path]);
        if (error) console.error("app-sync media cleanup failed");
      } catch {
        console.error("app-sync media cleanup failed");
      }
    };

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

    const mediaPath = license.id + "/super-liga-media-v1.json";
    if (action === "media-upload-url") {
      const { data, error } = await db.storage.from("app-media-private")
        .createSignedUploadUrl(mediaPath, { upsert: true });
      if (error) throw error;
      return reply({ success: true, signed_url: data.signedUrl, token: data.token, path: mediaPath });
    }
    if (action === "media-download-url") {
      const { data, error } = await db.storage.from("app-media-private")
        .createSignedUrl(mediaPath, 300);
      if (error) {
        if (String(error.message || "").toLowerCase().includes("not found")) {
          return reply({ success: true, exists: false });
        }
        throw error;
      }
      return reply({ success: true, exists: true, signed_url: data.signedUrl });
    }

    if (action === "load") {
      const { data, error } = await db.schema("private").from("app_data")
        .select("payload,version,updated_at")
        .eq("license_id", license.id)
        .maybeSingle();
      if (error) throw error;
      const storedPayload = data?.payload ?? {};
      const mediaObject = typeof storedPayload.__media_object === "string" ? storedPayload.__media_object : null;
      const payload = { ...storedPayload };
      delete payload.__media_object;
      let media = [];
      if (mediaObject) {
        const { data: mediaFile, error: mediaError } = await db.storage.from("app-media-private").download(mediaObject);
        if (mediaError) throw mediaError;
        const mediaText = await mediaFile.text();
        media = JSON.parse(mediaText);
        if (!Array.isArray(media)) throw new Error("Archivo multimedia remoto inválido");
      }
      return reply({
        success: true,
        payload,
        media,
        version: data?.version ?? 0,
        updated_at: data?.updated_at ?? null,
      });
    }

    const payload = body.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return reply({ error: "Los datos de la aplicación deben ser un objeto JSON." }, 400);
    }
    // The media pointer is server-managed; never accept one from the client payload.
    const cleanPayload = { ...payload };
    delete cleanPayload.__media_object;
    const media = body.media ?? [];
    if (!Array.isArray(media)) return reply({ error: "El paquete multimedia no es válido." }, 400);
    const mediaText = JSON.stringify(media);
    if (new TextEncoder().encode(mediaText).length > 20_000_000) {
      return reply({ error: "Los archivos multimedia superan el límite de 20 MB." }, 413);
    }
    const payloadText = JSON.stringify(cleanPayload);
    if (new TextEncoder().encode(payloadText).length > 3_500_000) {
      return reply({ error: "Los datos del torneo superan el límite seguro de 3,5 MB." }, 413);
    }
    const expected = body.expected_version;
    if (!Number.isSafeInteger(expected) || expected < 0) {
      return reply({ error: "Falta una versión válida para evitar sobrescribir datos recientes." }, 400);
    }

    const { data: current, error: readError } = await db.schema("private").from("app_data")
      .select("version,payload").eq("license_id", license.id).maybeSingle();
    if (readError) throw readError;

    if (!current) {
      if (expected !== 0) return reply({ error: "Los datos cambiaron en otro dispositivo. Volvé a sincronizar.", conflict: true, latest_version: 0 }, 409);
      const mediaObject = media.length ? license.id + "/media-v" + (expected + 1) + "-" + crypto.randomUUID() + ".json" : null;
      if (mediaObject) {
        const { error: mediaError } = await db.storage.from("app-media-private").upload(mediaObject, new Blob([mediaText], { type: "application/json" }), { contentType: "application/json", upsert: false });
        if (mediaError) throw mediaError;
      }
      const storedPayload = mediaObject ? { ...cleanPayload, __media_object: mediaObject } : cleanPayload;
      const { data, error } = await db.schema("private").from("app_data")
        .insert({ license_id: license.id, payload: storedPayload, version: 1, updated_at: new Date().toISOString() })
        .select("version,updated_at").single();
      if (error?.code === "23505") {
        await cleanupUploadedMedia(mediaObject);
        return reply({ error: "Otro dispositivo guardó datos primero. Volvé a sincronizar.", conflict: true }, 409);
      }
      if (error) {
        await cleanupUploadedMedia(mediaObject);
        throw error;
      }
      return reply({ success: true, version: data.version, updated_at: data.updated_at });
    }

    if (current.version !== expected) {
      return reply({ error: "Hay cambios más recientes en otro dispositivo. Cargalos antes de guardar.", conflict: true, latest_version: current.version }, 409);
    }
    const mediaObject = media.length ? license.id + "/media-v" + (expected + 1) + "-" + crypto.randomUUID() + ".json" : null;
    if (mediaObject) {
      const { error: mediaError } = await db.storage.from("app-media-private").upload(mediaObject, new Blob([mediaText], { type: "application/json" }), { contentType: "application/json", upsert: false });
      if (mediaError) throw mediaError;
    }
    const storedPayload = mediaObject ? { ...payload, __media_object: mediaObject } : payload;
    const { data, error } = await db.schema("private").from("app_data")
      .update({ payload: storedPayload, version: expected + 1, updated_at: new Date().toISOString() })
      .eq("license_id", license.id).eq("version", expected)
      .select("version,updated_at").maybeSingle();
    if (error) {
      await cleanupUploadedMedia(mediaObject);
      throw error;
    }
    if (!data) {
      await cleanupUploadedMedia(mediaObject);
      return reply({ error: "Otro dispositivo guardó primero. Volvé a sincronizar.", conflict: true }, 409);
    }
    const previousMediaObject = typeof current.payload?.__media_object === "string" &&
      current.payload.__media_object.startsWith(license.id + "/")
      ? current.payload.__media_object : null;
    if (previousMediaObject && previousMediaObject !== mediaObject) {
      // The database now points at the new snapshot; the previous object is no longer live.
      await cleanupUploadedMedia(previousMediaObject);
    }
    return reply({ success: true, version: data.version, updated_at: data.updated_at });
  } catch (error) {
    console.error("app-sync error:", error);
    return reply({ error: "No se pudo sincronizar. Intentá nuevamente." }, 500);
  }
});