-- Tesorería | Esquema inicial
-- Ejecutar en Supabase SQL Editor con el usuario postgres del proyecto.
create extension if not exists pgcrypto;

create type public.member_role as enum ('owner','admin','treasurer','viewer');
create type public.movement_kind as enum ('INCOME','EXPENSE','TRANSFER','OPENING');
create type public.movement_status as enum ('POSTED','VOID');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  created_at timestamptz not null default now()
);
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) between 2 and 120),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null default 'treasurer',
  created_at timestamptz not null default now(),
  primary key(organization_id,user_id)
);
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  institution text,
  last_four text,
  active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique(id,organization_id)
);
create table public.funds (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  description text,
  active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique(id,organization_id)
);
create table public.contributors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  email text,
  active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique(id,organization_id)
);
create table public.movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind public.movement_kind not null,
  description text not null,
  amount numeric(14,2) not null check(amount > 0),
  movement_date date not null,
  recipient text,
  contributor_id uuid,
  contributor_name text,
  status public.movement_status not null default 'POSTED',
  created_by uuid not null default auth.uid() references auth.users(id),
  void_reason text,
  voided_by uuid references auth.users(id),
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  unique(id,organization_id),
  foreign key(contributor_id,organization_id) references public.contributors(id,organization_id),
  check(kind <> 'EXPENSE' or (recipient is not null and length(trim(recipient))>0))
);
create table public.movement_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  movement_id uuid not null,
  fund_id uuid not null,
  account_id uuid not null,
  signed_amount numeric(14,2) not null check(signed_amount <> 0),
  created_at timestamptz not null default now(),
  foreign key(movement_id,organization_id) references public.movements(id,organization_id) on delete cascade,
  foreign key(fund_id,organization_id) references public.funds(id,organization_id),
  foreign key(account_id,organization_id) references public.accounts(id,organization_id)
);
create table public.movement_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  movement_id uuid not null,
  storage_path text not null unique,
  file_name text not null,
  mime_type text,
  size_bytes bigint,
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key(movement_id,organization_id) references public.movements(id,organization_id) on delete cascade
);
create table public.reconciliations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  account_id uuid not null,
  cutoff_date date not null,
  expected_balance numeric(14,2) not null,
  reported_balance numeric(14,2) not null,
  difference numeric(14,2) generated always as (reported_balance-expected_balance) stored,
  notes text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key(account_id,organization_id) references public.accounts(id,organization_id)
);
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null default auth.uid() references auth.users(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index on public.movements(organization_id,movement_date desc);
create index on public.movement_allocations(movement_id);
create index on public.movement_allocations(account_id,fund_id);
create index on public.reconciliations(organization_id,cutoff_date desc);

create or replace function public.is_org_member(p_org uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from organization_members where organization_id=p_org and user_id=auth.uid()) $$;
create or replace function public.my_org_id()
returns uuid language sql stable security definer set search_path=public
as $$ select organization_id from organization_members where user_id=auth.uid() order by created_at limit 1 $$;
create or replace function public.can_manage(p_org uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from organization_members where organization_id=p_org and user_id=auth.uid() and role in ('owner','admin','treasurer')) $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public
as $$
declare v_org uuid; v_name text;
begin
  insert into profiles(id,full_name) values(new.id,coalesce(new.raw_user_meta_data->>'full_name',split_part(new.email,'@',1))) on conflict(id) do nothing;
  v_name := nullif(trim(new.raw_user_meta_data->>'organization_name'),'');
  if v_name is not null then
    insert into organizations(name,created_by) values(v_name,new.id) returning id into v_org;
    insert into organization_members(organization_id,user_id,role) values(v_org,new.id,'owner');
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created_tesoreria on auth.users;
create trigger on_auth_user_created_tesoreria after insert on auth.users for each row execute procedure public.handle_new_user();

create or replace function public.create_organization(p_name text)
returns uuid language plpgsql security definer set search_path=public
as $$ declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
 if exists(select 1 from organization_members where user_id=auth.uid()) then raise exception 'Ya perteneces a una organización'; end if;
 insert into organizations(name,created_by) values(trim(p_name),auth.uid()) returning id into v_id;
 insert into organization_members(organization_id,user_id,role) values(v_id,auth.uid(),'owner');
 return v_id;
end $$;

create or replace function public.create_fund(p_name text,p_description text default null)
returns uuid language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id(); v_id uuid;
begin if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 insert into funds(organization_id,name,description) values(v_org,trim(p_name),p_description) returning id into v_id; return v_id; end $$;
create or replace function public.create_account(p_name text,p_institution text default null,p_last_four text default null)
returns uuid language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id(); v_id uuid;
begin if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 insert into accounts(organization_id,name,institution,last_four) values(v_org,trim(p_name),p_institution,p_last_four) returning id into v_id; return v_id; end $$;
create or replace function public.create_contributor(p_name text,p_email text default null)
returns uuid language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id(); v_id uuid;
begin if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 insert into contributors(organization_id,name,email) values(v_org,trim(p_name),p_email) returning id into v_id; return v_id; end $$;

create or replace function public.create_movement(
 p_kind public.movement_kind,p_description text,p_amount numeric,p_movement_date date,
 p_recipient text default null,p_contributor_id uuid default null,p_allocations jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path=public
as $$
declare v_org uuid:=my_org_id(); v_id uuid:=gen_random_uuid(); v_sum numeric:=0; v_count int:=0; a jsonb; v_alloc numeric;
begin
 if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 if p_amount<=0 or length(trim(p_description))=0 then raise exception 'Monto y descripción son obligatorios'; end if;
 if p_kind='EXPENSE' and nullif(trim(p_recipient),'') is null then raise exception 'El gasto requiere destinatario'; end if;
 if jsonb_typeof(p_allocations)<>'array' or jsonb_array_length(p_allocations)=0 then raise exception 'Agrega al menos una asignación'; end if;
 insert into movements(id,organization_id,kind,description,amount,movement_date,recipient,contributor_id)
 values(v_id,v_org,p_kind,trim(p_description),p_amount,p_movement_date,nullif(trim(p_recipient),''),p_contributor_id);
 for a in select * from jsonb_array_elements(p_allocations) loop
   v_alloc := (a->>'amount')::numeric;
   if v_alloc<=0 then raise exception 'Las asignaciones deben ser positivas'; end if;
   insert into movement_allocations(organization_id,movement_id,fund_id,account_id,signed_amount)
   values(v_org,v_id,(a->>'fund_id')::uuid,(a->>'account_id')::uuid,
     case when p_kind='EXPENSE' then -v_alloc else v_alloc end);
   v_sum:=v_sum+v_alloc; v_count:=v_count+1;
 end loop;
 if abs(v_sum-p_amount)>0.005 then raise exception 'Las asignaciones (%) deben sumar el monto total (%)',v_sum,p_amount; end if;
 if p_kind='TRANSFER' then raise exception 'Para traslados usa la función create_transfer con origen y destino'; end if;
 insert into audit_logs(organization_id,action,entity_type,entity_id,details)
 values(v_org,'CREATE','movement',v_id,jsonb_build_object('kind',p_kind,'allocations',v_count));
 return v_id;
end $$;

create or replace function public.create_transfer(p_description text,p_amount numeric,p_movement_date date,p_from_fund uuid,p_from_account uuid,p_to_fund uuid,p_to_account uuid)
returns uuid language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id(); v_id uuid:=gen_random_uuid();
begin
 if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 if p_amount<=0 or p_from_account=p_to_account and p_from_fund=p_to_fund then raise exception 'Traslado inválido'; end if;
 insert into movements(id,organization_id,kind,description,amount,movement_date) values(v_id,v_org,'TRANSFER',trim(p_description),p_amount,p_movement_date);
 insert into movement_allocations(organization_id,movement_id,fund_id,account_id,signed_amount) values
 (v_org,v_id,p_from_fund,p_from_account,-p_amount),(v_org,v_id,p_to_fund,p_to_account,p_amount);
 insert into audit_logs(organization_id,action,entity_type,entity_id,details) values(v_org,'CREATE','transfer',v_id,'{}');
 return v_id;
end $$;

create or replace function public.create_reconciliation(p_account_id uuid,p_cutoff_date date,p_reported_balance numeric,p_notes text default null)
returns uuid language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id(); v_expected numeric; v_id uuid;
begin
 if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 if not exists(select 1 from accounts where id=p_account_id and organization_id=v_org) then raise exception 'Cuenta inválida'; end if;
 select coalesce(sum(ma.signed_amount),0) into v_expected
 from movement_allocations ma join movements m on m.id=ma.movement_id
 where ma.account_id=p_account_id and ma.organization_id=v_org and m.status='POSTED' and m.movement_date<=p_cutoff_date;
 insert into reconciliations(organization_id,account_id,cutoff_date,expected_balance,reported_balance,notes)
 values(v_org,p_account_id,p_cutoff_date,v_expected,p_reported_balance,p_notes) returning id into v_id;
 insert into audit_logs(organization_id,action,entity_type,entity_id,details) values(v_org,'CREATE','reconciliation',v_id,jsonb_build_object('expected',v_expected,'reported',p_reported_balance));
 return v_id;
end $$;

create or replace function public.register_movement_attachment(p_movement_id uuid,p_path text,p_file_name text,p_mime_type text,p_size bigint)
returns uuid language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id(); v_id uuid;
begin
 if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 if not exists(select 1 from movements where id=p_movement_id and organization_id=v_org) then raise exception 'Movimiento inválido'; end if;
 if split_part(p_path,'/',1)<>p_movement_id::text then raise exception 'Ruta de archivo inválida'; end if;
 insert into movement_attachments(organization_id,movement_id,storage_path,file_name,mime_type,size_bytes)
 values(v_org,p_movement_id,p_path,p_file_name,p_mime_type,p_size) returning id into v_id; return v_id;
end $$;

create or replace function public.void_movement(p_movement_id uuid,p_reason text)
returns void language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id();
begin
 if v_org is null or not can_manage(v_org) then raise exception 'Sin permisos'; end if;
 if length(trim(coalesce(p_reason,'')))<4 then raise exception 'Explica el motivo de anulación'; end if;
 update movements set status='VOID',void_reason=trim(p_reason),voided_by=auth.uid(),voided_at=now()
 where id=p_movement_id and organization_id=v_org and status='POSTED';
 if not found then raise exception 'Movimiento no encontrado o ya anulado'; end if;
 insert into audit_logs(organization_id,action,entity_type,entity_id,details)
 values(v_org,'VOID','movement',p_movement_id,jsonb_build_object('reason',p_reason));
end $$;

create or replace function public.rename_organization(p_name text)
returns void language plpgsql security definer set search_path=public
as $$ declare v_org uuid:=my_org_id();
begin if v_org is null or not exists(select 1 from organization_members where organization_id=v_org and user_id=auth.uid() and role in ('owner','admin')) then raise exception 'Solo administración puede cambiar el nombre'; end if;
 update organizations set name=trim(p_name) where id=v_org; end $$;

-- RLS
alter table profiles enable row level security;
alter table organizations enable row level security;
alter table organization_members enable row level security;
alter table accounts enable row level security;
alter table funds enable row level security;
alter table contributors enable row level security;
alter table movements enable row level security;
alter table movement_allocations enable row level security;
alter table movement_attachments enable row level security;
alter table reconciliations enable row level security;
alter table audit_logs enable row level security;

create policy "profile self read" on profiles for select using(id=auth.uid());
create policy "profile self update" on profiles for update using(id=auth.uid()) with check(id=auth.uid());
create policy "org members read" on organizations for select using(is_org_member(id));
create policy "members read" on organization_members for select using(is_org_member(organization_id));
create policy "accounts read" on accounts for select using(is_org_member(organization_id));
create policy "accounts update" on accounts for update using(can_manage(organization_id)) with check(can_manage(organization_id));
create policy "funds read" on funds for select using(is_org_member(organization_id));
create policy "funds update" on funds for update using(can_manage(organization_id)) with check(can_manage(organization_id));
create policy "contributors read" on contributors for select using(is_org_member(organization_id));
create policy "movements read" on movements for select using(is_org_member(organization_id));
create policy "allocations read" on movement_allocations for select using(is_org_member(organization_id));
create policy "attachments read" on movement_attachments for select using(is_org_member(organization_id));
create policy "reconciliations read" on reconciliations for select using(is_org_member(organization_id));
create policy "audit read" on audit_logs for select using(is_org_member(organization_id));

-- RPCs above are SECURITY DEFINER; restrict direct execution to authenticated users.
revoke all on function public.create_organization(text) from public;
revoke all on function public.create_fund(text,text) from public;
revoke all on function public.create_account(text,text,text) from public;
revoke all on function public.create_contributor(text,text) from public;
revoke all on function public.create_movement(public.movement_kind,text,numeric,date,text,uuid,jsonb) from public;
revoke all on function public.create_transfer(text,numeric,date,uuid,uuid,uuid,uuid) from public;
revoke all on function public.create_reconciliation(uuid,date,numeric,text) from public;
revoke all on function public.register_movement_attachment(uuid,text,text,text,bigint) from public;
revoke all on function public.void_movement(uuid,text) from public;
revoke all on function public.rename_organization(text) from public;
grant execute on all functions in schema public to authenticated;
grant select,update on public.profiles to authenticated;
grant select on public.organizations,public.organization_members,public.accounts,public.funds,public.contributors,public.movements,public.movement_allocations,public.movement_attachments,public.reconciliations,public.audit_logs to authenticated;
grant update(active) on public.accounts,public.funds to authenticated;

-- Private storage bucket. File paths start with movement UUID.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('movement-proofs','movement-proofs',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict(id) do nothing;
create policy "org members upload proof" on storage.objects for insert to authenticated
with check(bucket_id='movement-proofs' and exists(
 select 1 from public.movements m where m.id::text=split_part(name,'/',1) and public.is_org_member(m.organization_id)
));
create policy "org members read proof" on storage.objects for select to authenticated
using(bucket_id='movement-proofs' and exists(
 select 1 from public.movements m where m.id::text=split_part(name,'/',1) and public.is_org_member(m.organization_id)
));
