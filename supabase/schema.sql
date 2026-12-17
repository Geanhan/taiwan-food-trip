-- 台灣味旅行：Supabase Auth + Postgres schema
-- 在 Supabase Dashboard > SQL Editor 執行；可重複執行。
-- 前端只能使用 anon/publishable key，資料權限由 RLS 控制。
-- 絕對不要把 service_role key 放進前端。

create extension if not exists pgcrypto;

-- =========================================================
-- Tables
-- =========================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  role text not null default 'user' check (role in ('admin', 'user')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create table if not exists public.food_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_name text,
  title text not null check (char_length(title) between 1 and 80),
  place text not null check (char_length(place) between 1 and 60),
  content text not null check (char_length(content) between 1 and 1000),
  rating int not null check (rating between 1 and 5),
  tags text[] not null default '{}',
  image_url text check (image_url is null or image_url ~ '^https://'),
  created_at timestamptz not null default now()
);

create table if not exists public.itineraries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  days int not null check (days between 1 and 14),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  is_public boolean not null default false,
  share_slug text unique check (share_slug is null or share_slug ~ '^[a-z0-9][a-z0-9-]{2,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_role_status_idx on public.profiles(role, status);
create index if not exists profiles_created_at_idx on public.profiles(created_at desc);
create index if not exists food_posts_created_at_idx on public.food_posts(created_at desc);
create index if not exists food_posts_author_id_idx on public.food_posts(author_id);
create index if not exists itineraries_owner_id_idx on public.itineraries(owner_id);
create index if not exists itineraries_public_slug_idx on public.itineraries(share_slug) where is_public = true;
create index if not exists itineraries_updated_at_idx on public.itineraries(updated_at desc);

-- =========================================================
-- Helper functions (security definer，避免 profiles RLS 遞迴)
-- =========================================================
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and status = 'active'
  );
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and status = 'active'
  );
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.is_active_user() from public;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.is_active_user() to anon, authenticated;

-- =========================================================
-- Triggers
-- =========================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, role, status, created_at, last_seen_at)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(coalesce(new.email, '使用者'), '@', 1)),
    'user',
    'active',
    now(),
    now()
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 一般使用者只能改 display_name / last_seen_at，不能自行升級或改狀態。
  if auth.uid() is not null and not public.is_admin() then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.role is distinct from old.role
       or new.status is distinct from old.status
       or new.created_at is distinct from old.created_at then
      raise exception '一般使用者不能修改 role、status、email 或建立日期';
    end if;
  end if;

  -- 管理員不能降級或停用自己。
  if auth.uid() = old.id
     and old.role = 'admin'
     and old.status = 'active'
     and (new.role <> 'admin' or new.status <> 'active') then
    raise exception '不能降級或停用目前登入的管理員';
  end if;

  -- 必須保留至少一位啟用中的管理員（service role / SQL Editor 以 auth.uid() is null 操作時亦受保護）。
  if old.role = 'admin'
     and old.status = 'active'
     and (new.role <> 'admin' or new.status <> 'active')
     and (select count(*) from public.profiles where role = 'admin' and status = 'active') <= 1 then
    raise exception '必須保留至少一位啟用中的管理員';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profile_fields_trigger on public.profiles;
create trigger protect_profile_fields_trigger
  before update on public.profiles
  for each row execute function public.protect_profile_fields();

create or replace function public.touch_itinerary_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists touch_itinerary_updated_at_trigger on public.itineraries;
create trigger touch_itinerary_updated_at_trigger
  before update on public.itineraries
  for each row execute function public.touch_itinerary_updated_at();

-- 補建 schema 執行前已存在的 Auth 使用者 profile。
insert into public.profiles (id, email, display_name, role, status, created_at, last_seen_at)
select
  u.id,
  coalesce(u.email, ''),
  coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), split_part(coalesce(u.email, '使用者'), '@', 1)),
  'user',
  'active',
  coalesce(u.created_at, now()),
  now()
from auth.users u
on conflict (id) do nothing;

-- =========================================================
-- RLS + Data API grants
-- =========================================================
alter table public.profiles enable row level security;
alter table public.food_posts enable row level security;
alter table public.itineraries enable row level security;

grant usage on schema public to anon, authenticated;

-- profiles：不開放 anon；authenticated 可讀寫，但 RLS 限制本人/admin。
revoke all on table public.profiles from anon;
grant select, insert, update on table public.profiles to authenticated;

-- food_posts：公開閱讀；登入且啟用者可新增；作者/admin 可修改刪除。
grant select on table public.food_posts to anon;
grant select, insert, update, delete on table public.food_posts to authenticated;

-- itineraries：公開行程可匿名閱讀；私人行程僅 owner/admin。
grant select on table public.itineraries to anon;
grant select, insert, update, delete on table public.itineraries to authenticated;

-- profiles policies
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid() and email = coalesce(auth.jwt() ->> 'email', '') and role = 'user' and status = 'active');

drop policy if exists profiles_update_own_or_admin on public.profiles;
create policy profiles_update_own_or_admin
  on public.profiles for update
  to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- food_posts policies
drop policy if exists food_posts_select_public on public.food_posts;
create policy food_posts_select_public
  on public.food_posts for select
  to anon, authenticated
  using (true);

drop policy if exists food_posts_insert_own_active on public.food_posts;
create policy food_posts_insert_own_active
  on public.food_posts for insert
  to authenticated
  with check (author_id = auth.uid() and public.is_active_user());

drop policy if exists food_posts_update_own_or_admin on public.food_posts;
create policy food_posts_update_own_or_admin
  on public.food_posts for update
  to authenticated
  using (author_id = auth.uid() or public.is_admin())
  with check (author_id = auth.uid() or public.is_admin());

drop policy if exists food_posts_delete_own_or_admin on public.food_posts;
create policy food_posts_delete_own_or_admin
  on public.food_posts for delete
  to authenticated
  using (author_id = auth.uid() or public.is_admin());

-- itineraries policies
drop policy if exists itineraries_select_public_own_or_admin on public.itineraries;
create policy itineraries_select_public_own_or_admin
  on public.itineraries for select
  to anon, authenticated
  using (is_public = true or owner_id = auth.uid() or public.is_admin());

drop policy if exists itineraries_insert_own_active on public.itineraries;
create policy itineraries_insert_own_active
  on public.itineraries for insert
  to authenticated
  with check (owner_id = auth.uid() and public.is_active_user());

drop policy if exists itineraries_update_own_or_admin on public.itineraries;
create policy itineraries_update_own_or_admin
  on public.itineraries for update
  to authenticated
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists itineraries_delete_own_or_admin on public.itineraries;
create policy itineraries_delete_own_or_admin
  on public.itineraries for delete
  to authenticated
  using (owner_id = auth.uid() or public.is_admin());

-- =========================================================
-- 建立第一位管理員（先在網站註冊帳號，再把 email 改成你的並取消註解執行）
-- =========================================================
-- update public.profiles
-- set role = 'admin', status = 'active'
-- where email = 'your-email@example.com';
