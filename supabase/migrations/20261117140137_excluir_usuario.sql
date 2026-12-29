-- Quem criou pode ficar vazio se o usuário for excluído (o nome fica no histórico)
alter table public.relatorios alter column criado_por drop not null;

-- O travamento do relatório deixa a exclusão de usuário ajustar autor/responsável
create or replace function public.travar_relatorio()
returns trigger language plpgsql security definer set search_path = public as $$
declare excluindo boolean := coalesce(current_setting('sst.excluindo_usuario', true), '') = '1';
begin
  new.id         := old.id;
  new.tipo       := old.tipo;
  new.numero     := old.numero;
  new.sequencia  := old.sequencia;
  new.ano        := old.ano;
  new.unidade    := old.unidade;
  new.criado_em  := old.criado_em;
  if not excluindo then new.criado_por := old.criado_por; end if;

  if old.tipo = 'niat' then
    new.niat_id := null;
  elsif old.niat_id is not null then
    new.niat_id := old.niat_id;
  elsif new.niat_id is not null then
    if privado.validar_pai(new.niat_id) <> old.unidade then
      raise exception 'A NIAT escolhida é de outra unidade.';
    end if;
  end if;

  if new.responsavel is distinct from old.responsavel then
    if not privado.eh_admin() then
      new.responsavel := old.responsavel;
    else
      perform privado.validar_responsavel(new.responsavel);
    end if;
  end if;

  if excluindo then
    new.atualizado_em := old.atualizado_em;
  else
    new.atualizado_por := auth.uid();
    new.atualizado_em  := now();
  end if;
  return new;
end $$;
revoke execute on function public.travar_relatorio() from public, anon, authenticated;

-- Exclusão de usuário (só Administrador)
create or replace function public.excluir_usuario(alvo uuid, novo_responsavel uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  p public.perfis%rowtype;
  qtd int;
begin
  if not privado.eh_admin() then raise exception 'Somente o Administrador pode excluir usuários.'; end if;
  if alvo = auth.uid() then raise exception 'Você não pode excluir o seu próprio usuário.'; end if;
  select * into p from public.perfis where id = alvo;
  if not found then raise exception 'Usuário não encontrado.'; end if;

  select count(*) into qtd from public.relatorios where responsavel = alvo;
  if qtd > 0 then
    if novo_responsavel is null then
      raise exception 'Este usuário é responsável por % relatório(s). Escolha quem vai assumir.', qtd;
    end if;
    if novo_responsavel = alvo then raise exception 'Escolha outro usuário para assumir os relatórios.'; end if;
    perform privado.validar_responsavel(novo_responsavel);
  end if;

  perform set_config('sst.excluindo_usuario', '1', true);
  update public.relatorios set responsavel = novo_responsavel where responsavel = alvo;
  update public.relatorios set criado_por = null where criado_por = alvo;
  update public.relatorios set atualizado_por = null where atualizado_por = alvo;
  update public.perfis set aprovado_por = null where aprovado_por = alvo;
  perform set_config('sst.excluindo_usuario', '', true);

  perform privado.registrar('perfis', alvo::text, p.nome, 'excluiu',
    jsonb_build_array(
      jsonb_build_object('campo','email','de',p.email,'para',null),
      jsonb_build_object('campo','papel','de',p.papel,'para',null))
    || case when qtd > 0 then jsonb_build_array(jsonb_build_object('campo','relatorios_transferidos',
         'de', qtd, 'para', (select nome from public.perfis where id = novo_responsavel))) else '[]'::jsonb end);

  delete from auth.users where id = alvo;
  return p.nome;
end $$;
revoke execute on function public.excluir_usuario(uuid, uuid) from public, anon;
grant execute on function public.excluir_usuario(uuid, uuid) to authenticated;
