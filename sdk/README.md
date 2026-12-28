# Integración de sincronización Licencias Pro

El proyecto central ya dispone de la Edge Function `app-sync` y de la tabla privada `app_data`. Este SDK permite que cada aplicación licenciada guarde y recupere su documento de datos, aislado por licencia.

## Garantías y límites
- La aplicación usa solamente la clave pública/publishable de Supabase. Nunca incluir `service_role`, `secret` ni contraseñas administrativas en el navegador.
- El servidor valida el código y el estado de la licencia en cada carga y guardado.
- Cada licencia tiene su propio documento JSON.
- Los guardados usan control optimista de versiones. Si otro dispositivo guardó primero, el servidor devuelve HTTP 409; el SDK no pisa esos datos.
- La aplicación debe conservar su almacenamiento local si no hay conexión y avisar que la nube está pendiente.
- Las copias automáticas centrales incluyen también los documentos de `app_data`.
- Tamaño máximo actual del documento: 4 MB. Para fotos/archivos, usar Storage privado y guardar referencias en el documento.

## Incluir el SDK
Copiar `licencias-pro-sync.js` a la carpeta de la app y cargarlo como módulo:

```js
import { createLicenciasProSync } from "./licencias-pro-sync.js";

const cloudSync = createLicenciasProSync({
  supabaseUrl: "https://qjyczsqnyjesytqhhhwv.supabase.co",
  publishableKey: "CLAVE_PUBLICA_DE_SUPABASE",
  appKey: "CODIGO_DE_LA_APP",
  licenseCode: codigoDeActivacion
});
```

La clave pública puede estar en el cliente. La clave de licencia sí es privada para ese cliente y no debe publicarse ni registrarse en logs.

## Primera carga sin perder información
No reemplazar automáticamente los datos locales al iniciar:
1. Ejecutar `const remoto = await cloudSync.load()`.
2. Si `remoto.hasRemoteData` es verdadero, ofrecer recuperar `remoto.data`; no pisarla con un estado local vacío.
3. Si no hay datos remotos y la app ya tiene datos locales, subirlos una sola vez con `await cloudSync.save(datosLocales)`.
4. Si ambos están vacíos, iniciar normalmente.

## Guardado
Después de cada cambio importante, guardar el estado completo:

```js
try {
  await cloudSync.save(estadoCompleto);
  mostrarEstado("Sincronizado");
} catch (error) {
  if (error.conflict) {
    // No reintentar a ciegas. Cargar la versión remota y resolver el conflicto.
    mostrarAviso("Hay cambios guardados desde otro dispositivo. Recuperá la última versión.");
  } else {
    // No borrar el estado local. Reintentar al recuperar conexión.
    mostrarAviso("Datos guardados en este dispositivo; sincronización pendiente.");
  }
}
```

Para recuperar los datos remotos:
```js
const remoto = await cloudSync.load();
if (remoto.hasRemoteData) {
  // Validar/confirmar antes de reemplazar el estado local.
  usarDatosRemotos(remoto.data);
}
```

## Antes de vender una app
La integración no es automática por incluir el archivo. Hay que conectar el modelo de datos real y sus eventos de guardado. Probar en dos dispositivos: carga inicial, guardado, reapertura, conflicto concurrente, licencia bloqueada/vencida y recuperación desde copia. No anunciar sincronización hasta aprobar esas pruebas.
