# Estado de integración de sincronización — 2026-12-29

## Referencias verificadas

- Supabase project: `qjyczsqnyjesytqhhhwv`
- Edge Function `app-sync`: ACTIVE, versión desplegada 9.
- Repositorio de control: `exeandino-gym/Licencias-pro`
- Rama de trabajo: `central-sync-reliability-v1`
- Aplicación: `exeandino-gym/super-liga-pro`, rama `integracion-licencias-pro`, archivo `Torneos_Pro_V110.html`.

## Cambios realizados en esta rama

- Se sincronizó `supabase/functions/app-sync/index.ts` con el código de la función desplegada v9 en Supabase.
- No se desplegó ninguna función ni se modificó la base de datos activa.
- No se modificó `main`.

## Componentes existentes confirmados

- `sdk/licencias-pro-sync.js`: cliente genérico para `load` y `save`, con control optimista por `expected_version` y cola de guardado local en memoria.
- `app-sync` v9: valida licencia, carga/guarda un documento JSON por licencia, compara versiones y soporta el paquete multimedia.
- Supabase tiene `private.app_data` con PK por `license_id`; RLS habilitado y acceso de tabla limitado a `service_role`.
- El bucket `app-media-private` está creado. Al revisar el estado actual había 0 objetos.
- `private.app_data` tenía 0 filas en la revisión; esto no demuestra que la función no exista, sino que aún no se ha guardado una carga real desde la app.
- La función v9 elimina el objeto multimedia subido si la inserción/actualización de `app_data` falla de forma controlada. Un corte abrupto del proceso entre upload y commit aún podría dejar un objeto huérfano; no se ejecutó ninguna limpieza destructiva.

## Hallazgo de integración en Super Liga Pro V110

- La rama `integracion-licencias-pro` contiene un gate de licencia que lee `licencias.json` desde GitHub raw. En el archivo inspeccionado no se encontró llamada a `license-validate`, `app-sync`, ni importación de `licencias-pro-sync.js`.
- El estado deportivo se guarda por predio en claves de `localStorage` mediante `venueRegistry` y `storageKey`.
- Los medios se extraen del estado y se guardan en IndexedDB `torneos_pro_media_v49`, usando claves `venue_media_<id>` y `app_branding`.
- Por lo tanto, la sincronización central genérica aún no está conectada a los datos reales de Super Liga Pro V110.
- El SDK actual solo ofrece `load` y `save`; no integra directamente el modelo de predios ni el almacenamiento IndexedDB de la app.

## Próximo trabajo seguro

1. Crear un adaptador específico para Super Liga Pro que empaquete `venueRegistry`, todos los estados por predio y sus medios IndexedDB en un único payload por licencia.
2. En el primer inicio, cargar remoto y elegir explícitamente entre restaurar remoto o inicializar remoto desde datos locales cuando no exista versión remota. Nunca sobrescribir remoto automáticamente.
3. Implementar una cola persistente/reintentos y mostrar estado de sincronización; no descartar datos locales ante error o conflicto 409.
4. Resolver y documentar la ruta multimedia de extremo a extremo. La función v9 usa objetos versionados al guardar; sus acciones de URL firmada usan una ruta fija distinta y el SDK no las invoca. No asumir que esas rutas están integradas.
5. Añadir limpieza de huérfanos como tarea separada, con período de gracia y verificación de referencias; no borrar objetos durante pruebas.
6. Probar en una copia de prueba con dos dispositivos antes de publicar o activar en clientes.

## Restricciones de seguridad

- No tocar `main` ni publicar la rama experimental.
- No desplegar cambios en Supabase producción sin pruebas y aprobación explícita.
- No usar ni exponer claves `service_role` en el navegador.
- No borrar ni sobrescribir datos locales durante el bootstrap.
