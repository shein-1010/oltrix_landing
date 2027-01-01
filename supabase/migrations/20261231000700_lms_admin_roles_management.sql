-- ============================================================================
-- Oltrix Education LMS - 07: admin role management (/admin/admins/)
--   * Admins can list every admin, add an existing registered account to
--     admin_roles (matched by email in public.profiles) and remove admins.
--   * Non-admins still only see their own admin_roles row (LMS.isAdmin).
--   * An admin cannot remove their own access, so at least one admin always
--     remains and an admin can never lock themselves out.
--   * Bootstraps shehin287@gmail.com as an administrator when that account
--     exists (new installations: add admins from /admin/admins/ or SQL).
-- ============================================================================

grant insert, delete on table public.admin_roles to authenticated;

create policy "admin_roles_select_admin"
  on public.admin_roles for select
  to authenticated
  using ((select public.is_admin()));

create policy "admin_roles_insert_admin"
  on public.admin_roles for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "admin_roles_delete_admin"
  on public.admin_roles for delete
  to authenticated
  using ((select public.is_admin()));

create or replace function public.prevent_self_admin_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- auth.uid() is null for service-role / SQL-editor maintenance, which is allowed.
  if auth.uid() is not null and old.user_id = auth.uid() then
    raise exception 'You cannot remove your own administrator access.' using errcode = '42501';
  end if;
  return old;
end;
$$;

revoke all on function public.prevent_self_admin_delete() from public;

drop trigger if exists admin_roles_prevent_self_delete on public.admin_roles;
create trigger admin_roles_prevent_self_delete
  before delete on public.admin_roles
  for each row execute function public.prevent_self_admin_delete();

-- Bootstrap the initial administrator account.
insert into public.admin_roles (user_id)
select id from auth.users where lower(email) = lower('shehin287@gmail.com')
on conflict (user_id) do nothing;
