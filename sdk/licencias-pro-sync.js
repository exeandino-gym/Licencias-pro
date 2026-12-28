/**
 * Licencias Pro - sincronización de datos en la nube.
 * Integra aplicaciones web/PWA con el almacenamiento central por licencia.
 * Nunca incluir una service_role/secret key en aplicaciones cliente.
 */
export function createLicenciasProSync({ supabaseUrl, publishableKey, appKey, licenseCode }) {
  if (!supabaseUrl || !publishableKey || !appKey || !licenseCode) {
    throw new Error("Falta configurar la conexión o la licencia.");
  }
  const endpoint = supabaseUrl.replace(/\/$/, "") + "/functions/v1/app-sync";
  let version = 0;

  async function request(action, extra = {}) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": publishableKey
      },
      body: JSON.stringify({ action, app_key: appKey, code: licenseCode, ...extra })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || "No se pudo sincronizar.");
      error.status = response.status;
      error.conflict = result.conflict === true;
      error.latestVersion = result.latest_version ?? null;
      throw error;
    }
    return result;
  }

  return {
    async load() {
      const result = await request("load");
      version = Number(result.version) || 0;
      return { data: result.payload || {}, version, updatedAt: result.updated_at || null };
    },
    async save(data) {
      const result = await request("save", { payload: data, expected_version: version });
      version = result.version;
      return { version, updatedAt: result.updated_at || null };
    },
    getVersion() { return version; }
  };
}
