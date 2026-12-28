import { createLicenciasProSync } from "./licencias-pro-sync.js";

let serverVersion = 0;
let serverPayload = {};
globalThis.fetch = async (_url, options) => {
  const body = JSON.parse(options.body);
  if (body.action === "load") {
    return new Response(JSON.stringify({
      payload: serverPayload,
      version: serverVersion,
      updated_at: null
    }), { status: 200 });
  }
  if (body.expected_version !== serverVersion) {
    return new Response(JSON.stringify({
      error: "Hay cambios más recientes en otro dispositivo.",
      conflict: true,
      latest_version: serverVersion
    }), { status: 409 });
  }
  serverPayload = body.payload;
  serverVersion += 1;
  return new Response(JSON.stringify({
    version: serverVersion,
    updated_at: "2026-12-28T00:00:00Z"
  }), { status: 200 });
};

const sync = createLicenciasProSync({
  supabaseUrl: "https://qjyczsqnyjesytqhhhwv.supabase.co",
  publishableKey: "sb_publishable_test_key",
  appKey: "SLP",
  licenseCode: "SLP-ABCD-EFGH-JKLM"
});

const initial = await sync.load();
if (initial.hasRemoteData || initial.version !== 0) {
  throw new Error("La primera carga vacía no devolvió versión 0.");
}
const saved = await sync.save({ clientes: [{ id: 1 }] });
if (saved.version !== 1) throw new Error("No incrementó la versión al guardar.");

// Simula que otro dispositivo guardó primero.
serverVersion = 2;
let conflictDetected = false;
try {
  await sync.save({ clientes: [{ id: 2 }] });
} catch (error) {
  conflictDetected = error.conflict === true && error.status === 409;
}
if (!conflictDetected) throw new Error("No se detectó el conflicto entre dispositivos.");

console.log("OK: carga inicial, guardado versionado y protección contra sobrescritura.");
