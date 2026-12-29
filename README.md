# Licencias Pro — Panel Maestro

Sistema central de administración de aplicaciones, clientes, licencias, pagos, validación y sincronización de datos.

## Publicación y ramas
- El proyecto GitHub Pages se publica desde la rama `panel-maestro-v2`.
- `index.html` redirige al Panel Maestro V2 en `panel-v2/`.
- Antes de reemplazar el panel se conserva una rama de respaldo.

## Arquitectura Supabase
- Proyecto: **Super Liga Pro - Panel Maestro**.
- Región: `sa-east-1`.
- Esquema de negocio: `private`.
- El acceso a las tablas privadas se realiza desde Edge Functions con la clave de servidor almacenada como secreto del proyecto. Nunca incluir esa clave en HTML, JavaScript cliente o GitHub.
- Las tablas privadas tienen RLS habilitado y no tienen políticas para `anon` ni `authenticated`; el acceso de aplicación se realiza por funciones del servidor.

## Base de datos
Para reconstruir un proyecto Supabase nuevo:
1. Crear el proyecto y configurar el esquema `private` como esquema expuesto en Data API, si se utilizará PostgREST desde las funciones.
2. Ejecutar `supabase/schema-baseline.sql` una sola vez en el proyecto nuevo.
3. Aplicar en orden ascendente todas las migraciones de `supabase/migrations/`.
4. En Data API → Configuración → Funciones expuestas, habilitar únicamente `private.create_backup_snapshot` y `private.restore_backup_snapshot`. Sus permisos SQL dejan el uso restringido a `service_role`.
5. Crear el usuario administrador en Supabase Auth y registrar su UUID en `private.admin_users`.

**No ejecutar el baseline sobre el proyecto activo:** las tablas originales ya existen. El baseline es una referencia reproducible para nuevos entornos.

## Edge Functions
| Función | JWT | Uso |
|---|---:|---|
| `admin-api` | Sí | Panel: aplicaciones, clientes, licencias, pagos, renovaciones, bloqueos y auditoría. |
| `admin-backup` | Sí | Historial, descarga y restauración protegida de copias. |
| `license-validate` | No | Validación pública de códigos de activación. |
| `app-sync` | No | Sincronización versionada de datos por licencia. El código de licencia se valida en el servidor. |
| `whatsapp-send` | Sí | Envíos de WhatsApp desde el panel. |
| `whatsapp-webhook` | No | Recepción de eventos de WhatsApp. |
| `dropbox-backup` | Sí | Guardado, listado y restauración de copias externas en Dropbox; verifica sesión y rol administrador. |
| `dropbox-oauth-callback` | No | Intercambio de autorización OAuth de Dropbox por refresh token de un solo uso.

El código fuente desplegado de las funciones está guardado en `supabase/functions/`. Los secretos y tokens se administran únicamente en Supabase.

## Sincronización de aplicaciones
- `private.app_data` guarda un documento JSON por licencia.
- Cada aplicación usa su propio `app_key`; los datos de licencias diferentes quedan separados.
- El control de versión evita sobrescrituras silenciosas entre dispositivos.
- El SDK reutilizable está en `sdk/licencias-pro-sync.js`.
- El documento sincronizado admite hasta 4 MB. Para bibliotecas grandes de archivos debe integrarse Supabase Storage.

## Copias y recuperación
- Supabase ejecuta una copia lógica diaria interna a las 04:30 UTC, con retención de 30 snapshots en la base.
- El Panel Maestro permite descargar un JSON para guardarlo fuera del proyecto.
- El panel también permite restaurar ese JSON; antes de restaurar genera una copia de seguridad de seguridad y conserva `admin_users`.
- La restauración reemplaza aplicaciones, clientes, licencias, pagos, auditoría y datos sincronizados. Requiere confirmación explícita.

Las copias dentro de la misma base no sustituyen una copia externa. `dropbox-backup` permite crear y listar respaldos en `/Licencias Pro/Respaldos/Panel Maestro`, además de restaurarlos con confirmación explícita y snapshot de seguridad previo. La autorización usa OAuth con refresh token almacenado como secreto de Supabase; nunca debe guardarse en GitHub ni en el navegador. El respaldo externo se inicia desde el Panel Maestro; la automatización diaria externa todavía requiere configurar y probar un disparador independiente. La copia interna diaria de Supabase sigue activa.

## Pendiente de seguridad del proyecto
El asesor de Supabase informa que **Leaked Password Protection** está deshabilitado. Activarlo desde Authentication → Settings → Password Security cuando se tenga acceso al Dashboard.
