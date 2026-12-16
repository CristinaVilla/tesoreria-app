-- =========================================================
-- 0004_public_summary_links.sql
-- Enlaces públicos de solo lectura para el Resumen
-- =========================================================

create table if not exists public.public_summary_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  token_hash bytea not null unique,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index if not exists idx_public_summary_links_organization
  on public.public_summary_links (organization_id);

alter table public.public_summary_links enable row level security;

-- No se permite consultar ni modificar esta tabla directamente.
revoke all on public.public_summary_links from anon, authenticated;


-- ---------------------------------------------------------
-- Crear o renovar el enlace público.
-- Solo owner y admin pueden hacerlo.
-- Devuelve el token original una sola vez.
-- ---------------------------------------------------------

create or replace function public.create_public_summary_link()
returns text
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_org_id uuid;
  v_role public.member_role;
  v_token text;
begin
  v_org_id := public.my_org_id();

  if v_org_id is null then
    raise exception 'No se encontró una organización.';
  end if;

  select om.role
    into v_role
  from public.organization_members om
  where om.organization_id = v_org_id
    and om.user_id = auth.uid()
  limit 1;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'No tienes permisos para administrar el enlace público.';
  end if;

  -- Invalidar enlaces anteriores de la organización.
  update public.public_summary_links
  set revoked_at = now()
  where organization_id = v_org_id
    and revoked_at is null;

  -- Token aleatorio de 256 bits.
  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.public_summary_links (
    organization_id,
    token_hash,
    created_by
  )
  values (
    v_org_id,
    digest(v_token, 'sha256'),
    auth.uid()
  );

  return v_token;
end;
$$;


-- ---------------------------------------------------------
-- Consultar si existe un enlace activo.
-- Nunca devuelve el token.
-- ---------------------------------------------------------

create or replace function public.get_public_summary_link_status()
returns table (
  has_active_link boolean,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_role public.member_role;
begin
  v_org_id := public.my_org_id();

  select om.role
    into v_role
  from public.organization_members om
  where om.organization_id = v_org_id
    and om.user_id = auth.uid()
  limit 1;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'No tienes permisos para consultar el enlace público.';
  end if;

  return query
  select
    true,
    l.created_at
  from public.public_summary_links l
  where l.organization_id = v_org_id
    and l.revoked_at is null
  order by l.created_at desc
  limit 1;

  if not found then
    return query select false, null::timestamptz;
  end if;
end;
$$;


-- ---------------------------------------------------------
-- Revocar el enlace público activo.
-- Solo owner y admin pueden hacerlo.
-- ---------------------------------------------------------

create or replace function public.revoke_public_summary_link()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_role public.member_role;
begin
  v_org_id := public.my_org_id();

  select om.role
    into v_role
  from public.organization_members om
  where om.organization_id = v_org_id
    and om.user_id = auth.uid()
  limit 1;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'No tienes permisos para revocar el enlace público.';
  end if;

  update public.public_summary_links
  set revoked_at = now()
  where organization_id = v_org_id
    and revoked_at is null;
end;
$$;


-- ---------------------------------------------------------
-- Obtener los datos públicos del Resumen.
-- No devuelve comprobantes, correos, usuarios ni datos
-- privados de las cuentas.
-- ---------------------------------------------------------

create or replace function public.get_public_summary(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_org_id uuid;
  v_result jsonb;
begin
  if p_token is null or length(p_token) < 32 then
    return null;
  end if;

  select l.organization_id
    into v_org_id
  from public.public_summary_links l
  where l.token_hash = digest(p_token, 'sha256')
    and l.revoked_at is null
  limit 1;

  if v_org_id is null then
    return null;
  end if;

  select jsonb_build_object(
    'organization_name', o.name,

    'funds', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'name', f.name
        )
        order by f.name
      )
      from public.funds f
      where f.organization_id = v_org_id
        and f.active = true
    ), '[]'::jsonb),

    'movements', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'kind', m.kind,
          'description', m.description,
          'amount', m.amount,
          'movement_date', m.movement_date,
          'recipient', m.recipient,
          'contributor_name', m.contributor_name,
          'status', m.status,
          'void_reason', m.void_reason,

          'movement_allocations', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', ma.id,
                'fund_id', ma.fund_id,
                'account_id', ma.account_id,
                'signed_amount', ma.signed_amount,
                'funds', jsonb_build_object(
                  'name', f2.name
                ),
                'accounts', jsonb_build_object(
                  'name', a.name,
                  'institution', a.institution
                )
              )
            )
            from public.movement_allocations ma
            left join public.funds f2
              on f2.id = ma.fund_id
            left join public.accounts a
              on a.id = ma.account_id
            where ma.movement_id = m.id
              and ma.organization_id = v_org_id
          ), '[]'::jsonb)
        )
        order by m.movement_date desc, m.created_at desc
      )
      from public.movements m
      where m.organization_id = v_org_id
    ), '[]'::jsonb)
  )
  into v_result
  from public.organizations o
  where o.id = v_org_id;

  return v_result;
end;
$$;


-- ---------------------------------------------------------
-- Permisos de ejecución
-- ---------------------------------------------------------

revoke all on function public.create_public_summary_link() from public, anon;
revoke all on function public.get_public_summary_link_status() from public, anon;
revoke all on function public.revoke_public_summary_link() from public, anon;
revoke all on function public.get_public_summary(text) from public;

grant execute on function public.create_public_summary_link() to authenticated;
grant execute on function public.get_public_summary_link_status() to authenticated;
grant execute on function public.revoke_public_summary_link() to authenticated;

grant execute on function public.get_public_summary(text) to anon, authenticated;