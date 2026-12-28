# Integración de sincronización Licencias Pro

Cada aplicación licenciada puede guardar un documento JSON en la nube, vinculado a su licencia. Así, al iniciar sesión con el mismo código en otro celular o computadora, recupera los mismos datos.

## Seguridad
- Usar únicamente la clave pública (publishable/anon) del proyecto.
- Nunca colocar la clave `service_role` ni una secret key dentro de una app.
- La licencia se valida en el servidor antes de leer o guardar datos.
- El servidor guarda un documento independiente por licencia.
- Los guardados usan control de versión: si otro dispositivo guardó primero, devuelve conflicto HTTP 409 para evitar pisar datos.

## Uso
Importá `licencias-pro-sync.js` en la aplicación:

```js
import { createLicenciasProSync } from "./licencias-pro-sync.js";

const sync = createLicenciasProSync({
  supabaseUrl: "https://TU-PROYECTO.supabase.co",
  publishableKey: "TU_CLAVE_PUBLICA",
  appKey: "SLP",
  licenseCode: codigoDeActivacion
});

// Al iniciar la aplicación:
const cloud = await sync.load();
// Cargar cloud.data en el estado de la aplicación.
// Si todavía no existe una copia, cloud.data será {}.

// Cuando el usuario guarda cambios:
await sync.save(estadoCompletoDeLaAplicacion);
```

La primera carga devuelve versión 0 cuando todavía no existe una copia. Después de guardar, el SDK conserva la versión nueva en memoria. Si se produce un conflicto 409, primero hay que volver a llamar a `load()`, resolver la diferencia y luego guardar.

## Límite
El documento JSON tiene un máximo de 900 KB. Para aplicaciones con archivos, fotos o grandes volúmenes de datos se debe usar un bucket privado de Storage y guardar aquí solamente los metadatos y referencias.
