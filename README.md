# Tesorería

Aplicación web móvil para llevar el control de dinero custodiado por una persona, con movimientos, distribución por fondos, comprobantes y conciliación contra el saldo informado por la persona custodio.

**No es una aplicación bancaria:** no consulta saldos bancarios, no inicia SINPE ni transferencias, y no sustituye los comprobantes o estados de cuenta oficiales.

## Stack

- React + TypeScript + Vite
- Supabase Auth, PostgreSQL, Row Level Security y Storage privado
- Despliegue frontend: Vercel (u otro hosting estático)

## Requisitos

- Node.js 20.19+ o 22.12+
- npm
- Proyecto de Supabase

## Instalación local

```bash
npm install
cp .env.example .env
```

En Windows PowerShell, copia el archivo así:

```powershell
Copy-Item .env.example .env
```

En `.env` agrega:
- `VITE_SUPABASE_URL`: Project URL del panel de Supabase.
- `VITE_SUPABASE_ANON_KEY`: publishable key o anon public key.

**No uses `service_role` en el frontend.** Esa clave omite RLS y debe permanecer exclusivamente en un entorno de servidor seguro.

## Configurar la base de datos

1. En Supabase abre **SQL Editor**.
2. Ejecuta completo `supabase/migrations/0001_initial_schema.sql`.
3. En Authentication → URL Configuration configura el Site URL de desarrollo (`http://localhost:5173`) y los Redirect URLs necesarios.
4. Habilita confirmación de correo o desactívala temporalmente solo en un proyecto de pruebas controlado.
5. Reinicia la app si cambiaste `.env`.

El trigger de Auth crea el perfil y, si la persona se registró con nombre de organización, también crea la organización y la agrega como owner. La pantalla de registro solicita esos datos. Si tu proyecto ya tenía usuarios creados antes de aplicar la migración, crea la organización desde la función `create_organization` después de iniciar sesión (RPC autenticada).

```bash
npm run dev
```

Abre `http://localhost:5173`.

## Probar desde el teléfono con ngrok

En una terminal ejecuta `npm run dev -- --host 0.0.0.0`. En otra terminal:

```bash
ngrok http 5173
```

Abre en el teléfono la URL HTTPS que proporciona ngrok. Agrega esa URL temporal a Supabase → Authentication → URL Configuration → Redirect URLs si el flujo de autenticación lo requiere. Usa datos de prueba. No expongas Postgres ni el panel de Supabase mediante ngrok.

## Funcionalidades incluidas

- Registro e inicio/cierre de sesión de Supabase Auth.
- Organización compartida con roles de miembro en la base de datos.
- Catálogos de fondos, cuentas de custodia y aportantes.
- Libro de movimientos: ingreso, gasto y saldo inicial, con distribución del monto entre una o varias combinaciones de fondo/cuenta.
- Carga opcional de comprobante en Storage privado.
- Conciliación por cuenta y fecha: saldo esperado vs. saldo reportado, diferencia e historial.
- Anulación lógica de movimientos con motivo y auditoría.
- Diseño adaptable a móvil.

## Importante: alcance de esta versión

Esta entrega es una **base funcional inicial para pruebas**, no una certificación de producción. Antes de usar dinero real o datos sensibles:
- Revisa la migración con alguien con experiencia en Supabase/PostgreSQL y ejecuta pruebas de seguridad RLS.
- La pantalla de movimientos permite distribuciones de ingreso/gasto/saldo inicial. El traslado entre cuentas/fondos se expone en la base mediante `create_transfer`, pero todavía no tiene formulario visual dedicado.
- La invitación y administración de otros miembros se hace desde Supabase Auth y la tabla `organization_members`; esta versión no incluye un panel de invitaciones dentro de la app. No compartas contraseñas. Un owner/admin debe asignar a la persona invitada como miembro.
- El historial de conciliaciones es de solo lectura desde la interfaz; cada registro conserva el esperado y reportado calculados al guardar.
- El acceso a comprobantes se restringe al bucket privado y a miembros de la organización. La interfaz sube comprobantes, pero la vista/descarga con URL firmada se debe completar antes de considerar terminado el circuito documental.
- La versión actual muestra un saldo neto global sumando movimientos; para el control operativo, usa la conciliación por cuenta y el detalle de asignaciones. El desglose de saldo por fondo/cuenta y los reportes exportables quedan para una siguiente iteración.
- La función de invitación segura debe implementarse con Edge Function o desde el panel de Supabase; nunca se debe colocar `service_role` en el navegador.

## Agregar una segunda persona tesorera (configuración inicial)

1. Invita su correo desde Authentication → Users → Invite user.
2. Una vez que acepte y exista en `auth.users`, desde SQL Editor (como administrador del proyecto) ejecuta, sustituyendo los valores:

```sql
insert into public.organization_members(organization_id,user_id,role)
select o.id, u.id, 'treasurer'
from public.organizations o
join auth.users u on u.email = 'correo-de-la-persona@ejemplo.com'
where o.name = 'Nombre de tu organización'
on conflict do nothing;
```

La persona inicia sesión con su propia cuenta; no comparte sesión ni contraseña con otros tesoreros. Ambos ven los mismos registros de la organización. Ajusta el nombre de organización o añade una condición por ID si existen varias organizaciones.

## Modelo de datos

- `accounts`: dónde se custodia físicamente el dinero (cuenta bancaria u otro medio).
- `funds`: propósito o destino contable del dinero.
- `movement_allocations`: asigna importes firmados a combinaciones fondo/cuenta. Por eso varios fondos pueden compartir una cuenta.
- `contributors`: catálogo de aportantes; cada movimiento de ingreso puede relacionarse con una persona.
- `reconciliations`: fotografía histórica del saldo esperado y el saldo reportado a una fecha de corte. No modifica el libro.
- `audit_logs`: eventos de creación y anulación.

## Build

```bash
npm run typecheck
npm run build
```

Configura las variables de entorno de producción en Vercel y agrega el dominio final a Supabase Auth URL Configuration.
