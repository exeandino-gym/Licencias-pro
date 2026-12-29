/**
 * Licencias Pro - sincronización central de datos por licencia.
 * Cliente web/PWA. Nunca incluir service_role ni secret keys aquí.
 */
export function createLicenciasProSync({ supabaseUrl, publishableKey, appKey, licenseCode }) {
  const base = String(supabaseUrl || "").replace(/\/+$/, "");
  const key = String(publishableKey || "").trim();
  const app = String(appKey || "").trim().toUpperCase();
  const code = String(licenseCode || "").trim().toUpperCase();

  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(base)) {
    throw new TypeError("La URL de Supabase no es válida.");
  }
  if (!key) throw new TypeError("Falta la clave pública de Supabase.");
  if (!/^[A-Z0-9_-]{2,20}$/.test(app)) throw new TypeError("El código de aplicación no es válido.");
  if (!new RegExp("^" + app + "-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$").test(code)) {
    throw new TypeError("El código de licencia no tiene un formato válido.");
  }

  const endpoint = base + "/functions/v1/app-sync";
  let version = null;
  let updatedAt = null;
  let mediaSnapshot = [];
  let saveQueue = Promise.resolve();

  async function request(action, extra = {}) {
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "apikey": key },
        body: JSON.stringify({ action, app_key: app, code, ...extra })
      });
    } catch (_) {
      const error = new Error("Sin conexión. Los datos locales deben conservarse; intentá sincronizar nuevamente.");
      error.status = 0;
      error.conflict = false;
      throw error;
    }

    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.error) {
      const error = new Error(result.error || "No se pudo sincronizar.");
      error.status = response.status;
      error.conflict = response.status === 409 || result.conflict === true;
      error.latestVersion = result.latest_version ?? null;
      throw error;
    }
    return result;
  }

  async function load() {
    const result = await request("load");
    version = Number.isSafeInteger(result.version) ? result.version : 0;
    updatedAt = result.updated_at || null;
    const data = result.payload && typeof result.payload === "object" && !Array.isArray(result.payload)
      ? result.payload : {};
    mediaSnapshot = Array.isArray(result.media) ? result.media : [];
    return { data, media: mediaSnapshot, version, updatedAt, hasRemoteData: version > 0 };
  }

  function save(data, media) {
    const operation = saveQueue.then(async () => {
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new TypeError("Los datos a sincronizar deben ser un objeto JSON.");
      }
      if (version === null) await load();
      const outgoingMedia = media === undefined ? mediaSnapshot : media;
      if (!Array.isArray(outgoingMedia)) {
        throw new TypeError("El paquete multimedia debe ser una lista.");
      }
      const result = await request("save", { payload: data, media: outgoingMedia, expected_version: version });
      version = Number(result.version);
      updatedAt = result.updated_at || null;
      mediaSnapshot = outgoingMedia;
      return { version, updatedAt };
    });
    saveQueue = operation.catch(() => {});
    return operation;
  }

  return Object.freeze({
    load,
    save,
    getVersion: () => version,
    getUpdatedAt: () => updatedAt
  });
}
