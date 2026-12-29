# Estado de integración de sincronización — 2026-12-29

## Referencias verificadas

- Supabase project: `qjyczsqnyjesytqhhhwv`
- Edge Function `app-sync`: ACTIVE, versión desplegada 9.
- Repositorio de control: `exeandino-gym/Licencias-pro`
- Rama de trabajo: `central-sync-reliability-v1`
- Aplicación: `exeandino-gym/super-liga-pro`, rama `app-sync-integration-v1`.

## Componentes existentes confirmados

- `sdk/licencias-pro-sync.js`: cliente genérico para `load` y `save`, con control optimista por `expected_version` y cola de guardado.
- `sdk/super-liga-pro-cloud-sync.js`: adaptador específico de Super Liga Pro; reutiliza IndexedDB `torneos_pro_media_v49`, carga y restaura multimedia y detiene conflictos.
- `app-sync` v9 desplegada: valida licencia, carga/guarda un documento JSON por licencia, compara versiones y soporta paquetes multimedia.
- Supabase tiene `private.app_data` con PK por `license_id`; RLS habilitado y acceso de tabla limitado a `service_role`.
- El bucket `app-media-private` está creado.
- `private.app_data` tenía 0 filas al verificar; no se ha realizado una prueba real con dos dispositivos.

## Cambios preparados en esta rama

- Se sincronizó `supabase/functions/app-sync/index.ts` con el código desplegado v9 antes de modificarlo.
- El SDK genérico ahora devuelve el paquete multimedia al cargar y conserva el último paquete al guardar.
- `app-sync` sanitiza el campo reservado `__media_object` del payload enviado por el cliente.
- Después de confirmar un guardado nuevo en `app_data`, la función elimina el objeto multimedia anterior que ya no está referenciado. Si el guardado falla de forma controlada, elimina el objeto nuevo y conserva el anterior.
- La limpieza no cubre todavía una interrupción abrupta del proceso entre la subida del objeto nuevo y la actualización de la fila; ese caso requiere una tarea de recolección separada con verificación de referencias.

## Integración con Super Liga Pro

En el repositorio `super-liga-pro`, rama `app-sync-integration-v1`:
- `index.html` importa el adaptador específico ya existente y lo conecta al inicio y al guardado local de V110.
- El snapshot incluye el registro de predios, el estado de todos los predios, el predio activo, la configuración de marca y el paquete IndexedDB.
- El guardado remoto ocurre después del guardado local, con debounce y reintento al recuperar conexión.
- El primer inicio con datos remotos pide una elección explícita cuando hay que decidir entre la copia de la nube y la copia local.
- Los conflictos HTTP 409 detienen el guardado remoto automático; los datos locales permanecen intactos.
- La PWA incluye el adaptador en su caché y usa una versión nueva de caché.
- Se comprobó sintaxis estática del cargador, el HTML transformado y el adaptador. Esto no sustituye una prueba real en navegador.

## No realizado todavía

- No se desplegó ninguna función nueva en Supabase.
- No se modificó la base de datos activa.
- No se publicó ninguna rama experimental.
- No se modificó `main` ni la versión estable V107.
- No se realizó una prueba real de sincronización entre dos dispositivos.

## Próximas verificaciones antes de publicar

1. Probar la función modificada en un entorno de prueba con guardados que incluyan y excluyan multimedia.
2. Probar con una licencia de prueba en dos dispositivos: primer inicio, restauración, cambios sucesivos y conflicto HTTP 409.
3. Verificar todos los predios, logos, escudos y archivos multimedia.
4. Verificar reintentos sin conexión y que los datos locales permanezcan intactos.
5. Diseñar recolección de objetos huérfanos de interrupciones abruptas, con período de gracia y verificación de referencias.
6. Aprobar el despliegue de Supabase y la publicación de la rama solo después de esas pruebas.

## Restricciones de seguridad

- No tocar `main` ni publicar la rama experimental.
- No desplegar cambios en Supabase producción sin pruebas y aprobación explícita.
- No usar ni exponer claves `service_role` en el navegador.
- No borrar ni sobrescribir datos locales durante el bootstrap.
