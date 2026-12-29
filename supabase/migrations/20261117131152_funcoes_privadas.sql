create schema if not exists privado;
revoke all on schema privado from public, anon;
grant usage on schema privado to authenticated;

create or replace function privado.eh_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis
                 where id = auth.uid() and papel = 'admin' and situacao = 'ativo');
$$;

create or replace function privado.eh_ativo()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis
                 where id = auth.uid() and situacao = 'ativo');
$$;

create or replace function privado.pode_mexer_relatorio(pasta text)
returns boolean language sql stable security definer set search_path = public as $$
  select privado.eh_ativo() and exists (
    select 1 from public.relatorios r
    where r.id::text = pasta
      and (r.criado_por = auth.uid() or privado.eh_admin())
  );
$$;

revoke execute on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;

-- perfis
drop policy if exists perfis_ver on public.perfis;
create policy perfis_ver on public.perfis for select to authenticated
  using (id = (select auth.uid()) or privado.eh_admin());
drop policy if exists perfis_editar on public.perfis;
create policy perfis_editar on public.perfis for update to authenticated
  using (id = (select auth.uid()) or privado.eh_admin())
  with check (id = (select auth.uid()) or privado.eh_admin());

-- unidades
drop policy if exists unidades_ver on public.unidades;
create policy unidades_ver on public.unidades for select to authenticated using (true);
drop policy if exists unidades_admin on public.unidades;
create policy unidades_admin on public.unidades for insert to authenticated with check (privado.eh_admin());
drop policy if exists unidades_admin_upd on public.unidades;
create policy unidades_admin_upd on public.unidades for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());

-- relatorios
drop policy if exists rel_ver on public.relatorios;
create policy rel_ver on public.relatorios for select to authenticated
  using (privado.eh_ativo() and (criado_por = (select auth.uid()) or privado.eh_admin()));
drop policy if exists rel_criar on public.relatorios;
create policy rel_criar on public.relatorios for insert to authenticated
  with check (privado.eh_ativo() and criado_por = (select auth.uid()));
drop policy if exists rel_editar on public.relatorios;
create policy rel_editar on public.relatorios for update to authenticated
  using (privado.eh_ativo() and (criado_por = (select auth.uid()) or privado.eh_admin()))
  with check (privado.eh_ativo() and (criado_por = (select auth.uid()) or privado.eh_admin()));
drop policy if exists rel_excluir on public.relatorios;
create policy rel_excluir on public.relatorios for delete to authenticated
  using (privado.eh_admin());

-- fotos
drop policy if exists fotos_ver on storage.objects;
create policy fotos_ver on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and privado.pode_mexer_relatorio((storage.foldername(name))[1]));
drop policy if exists fotos_enviar on storage.objects;
create policy fotos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and privado.pode_mexer_relatorio((storage.foldername(name))[1]));
drop policy if exists fotos_apagar on storage.objects;
create policy fotos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and privado.pode_mexer_relatorio((storage.foldername(name))[1]));

-- proteger_perfil passa a usar a função privada
create or replace function public.proteger_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not privado.eh_admin() then
    if new.papel is distinct from old.papel
       or new.situacao is distinct from old.situacao
       or new.email is distinct from old.email then
      raise exception 'Somente o Administrador pode alterar papel ou situação.';
    end if;
  else
    if old.id = auth.uid() and (new.papel <> 'admin' or new.situacao <> 'ativo') then
      raise exception 'Você não pode remover o seu próprio acesso de Administrador.';
    end if;
    if new.situacao = 'ativo' and old.situacao <> 'ativo' then
      new.aprovado_em := now();
      new.aprovado_por := auth.uid();
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.proteger_perfil() from public, anon, authenticated;

drop function if exists public.pode_mexer_relatorio(text);
drop function if exists public.eh_admin();
drop function if exists public.eh_ativo();

-- Contadores: só o sistema mexe (acesso direto negado)
revoke all on public.contadores from anon, authenticated;
