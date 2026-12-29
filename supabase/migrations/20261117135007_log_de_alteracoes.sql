-- =====================================================================
-- LOG DE ALTERAÇÕES — quem alterou o quê e quando. Só o Administrador lê.
-- Ninguém grava direto: só os gatilhos do banco escrevem aqui.
-- =====================================================================
create table if not exists public.auditoria (
  id           bigint generated always as identity primary key,
  quando       timestamptz not null default now(),
  usuario      uuid,
  usuario_nome text not null default '',
  tabela       text not null,
  registro_id  text,
  registro     text not null default '',   -- nº do relatório, nome do usuário, item...
  acao         text not null check (acao in ('criou','alterou','excluiu')),
  mudancas     jsonb not null default '[]'::jsonb   -- [{campo, de, para}]
);
create index if not exists auditoria_quando on public.auditoria (quando desc);
create index if not exists auditoria_registro on public.auditoria (registro_id);
create index if not exists auditoria_usuario on public.auditoria (usuario);

alter table public.auditoria enable row level security;
drop policy if exists auditoria_ver on public.auditoria;
create policy auditoria_ver on public.auditoria for select to authenticated using (privado.eh_admin());
revoke insert, update, delete on public.auditoria from anon, authenticated;

-- Texto curto para o log (evita guardar textos enormes ou fotos)
create or replace function privado.curto(v jsonb)
returns jsonb language sql immutable as $$
  select case
    when v is null or v = 'null'::jsonb then null
    when jsonb_typeof(v) = 'string' then to_jsonb(left(v #>> '{}', 300))
    when jsonb_typeof(v) in ('array','object') and length(v::text) > 600 then to_jsonb(left(v::text, 600) || '…')
    else v end;
$$;

-- Diferença entre dois objetos JSON: [{campo, de, para}], com prefixo no nome
create or replace function privado.diferencas(antigo jsonb, novo jsonb, prefixo text, ignorar text[])
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'campo', prefixo || k,
           'de',  privado.curto(antigo -> k),
           'para', privado.curto(novo -> k)) order by k), '[]'::jsonb)
  from (select jsonb_object_keys(coalesce(antigo,'{}'::jsonb)) k
        union select jsonb_object_keys(coalesce(novo,'{}'::jsonb))) ks
  where not (k = any(ignorar))
    and (antigo -> k) is distinct from (novo -> k)
    and not (coalesce(antigo -> k, '""'::jsonb) in ('""'::jsonb, 'null'::jsonb, '[]'::jsonb)
         and coalesce(novo -> k, '""'::jsonb) in ('""'::jsonb, 'null'::jsonb, '[]'::jsonb));
$$;

create or replace function privado.registrar(tab text, rid text, rotulo text, acao text, mud jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.auditoria (usuario, usuario_nome, tabela, registro_id, registro, acao, mudancas)
  values (auth.uid(),
          coalesce((select nome from public.perfis where id = auth.uid()), case when auth.uid() is null then 'Sistema' else '' end),
          tab, rid, coalesce(rotulo, ''), acao, coalesce(mud, '[]'::jsonb));
end $$;

-- ── Relatórios: campo a campo, inclusive o conteúdo do formulário ──
create or replace function public.log_relatorios()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  mud jsonb;
  ign text[] := array['atualizado_em','atualizado_por','dados','resumo','sequencia','ano','criado_em','criado_por','id'];
begin
  if tg_op = 'INSERT' then
    perform privado.registrar('relatorios', new.id::text, new.numero, 'criou',
      jsonb_build_array(jsonb_build_object('campo','responsavel','de',null,'para',(select to_jsonb(nome) from perfis where id = new.responsavel))));
    return null;
  elsif tg_op = 'DELETE' then
    perform privado.registrar('relatorios', old.id::text, old.numero, 'excluiu', '[]'::jsonb);
    return null;
  end if;

  mud := privado.diferencas(to_jsonb(old) - 'responsavel', to_jsonb(new) - 'responsavel', '', ign)
      || privado.diferencas(old.dados -> 'campos', new.dados -> 'campos', 'campos.', array[]::text[])
      || privado.diferencas(old.dados - 'campos', new.dados - 'campos', '', array[]::text[]);
  if new.responsavel is distinct from old.responsavel then
    mud := mud || jsonb_build_array(jsonb_build_object('campo','responsavel',
      'de', (select to_jsonb(nome) from perfis where id = old.responsavel),
      'para', (select to_jsonb(nome) from perfis where id = new.responsavel)));
  end if;
  if jsonb_array_length(mud) > 0 then
    perform privado.registrar('relatorios', new.id::text, new.numero, 'alterou', mud);
  end if;
  return null;
end $$;
drop trigger if exists log_relatorios on public.relatorios;
create trigger log_relatorios after insert or update or delete on public.relatorios
  for each row execute function public.log_relatorios();

-- ── Usuários (cadastro, aprovação, papel, bloqueio) ──
create or replace function public.log_perfis()
returns trigger language plpgsql security definer set search_path = public as $$
declare mud jsonb;
begin
  if tg_op = 'INSERT' then
    perform privado.registrar('perfis', new.id::text, new.nome, 'criou',
      jsonb_build_array(jsonb_build_object('campo','email','de',null,'para',new.email),
                        jsonb_build_object('campo','papel','de',null,'para',new.papel),
                        jsonb_build_object('campo','situacao','de',null,'para',new.situacao)));
    return null;
  end if;
  mud := privado.diferencas(to_jsonb(old), to_jsonb(new), '', array['aprovado_em','aprovado_por','criado_em','id']);
  if jsonb_array_length(mud) > 0 then
    perform privado.registrar('perfis', new.id::text, new.nome, 'alterou', mud);
  end if;
  return null;
end $$;
drop trigger if exists log_perfis on public.perfis;
create trigger log_perfis after insert or update on public.perfis
  for each row execute function public.log_perfis();

-- ── Lista do Ishikawa e unidades ──
create or replace function public.log_cadastros()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  rot text; mud jsonb; ac text;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_table_name = 'ishikawa_itens' then
    rot := coalesce(n->>'texto', o->>'texto') || ' (' ||
           coalesce((select nome from ishikawa_grupos where id = coalesce(n->>'grupo_id', o->>'grupo_id')::uuid), '?') || ')';
  elsif tg_table_name = 'ishikawa_grupos' then
    rot := coalesce(n->>'nome', o->>'nome');
  else
    rot := coalesce(n->>'nome', o->>'nome');
  end if;
  if tg_op = 'INSERT' then ac := 'criou'; mud := privado.diferencas('{}'::jsonb, n, '', array['id','criado_em','grupo_id','ordem']);
  elsif tg_op = 'DELETE' then ac := 'excluiu'; mud := '[]'::jsonb;
  else
    mud := privado.diferencas(o, n, '', array['id','criado_em']);
    -- "remover" na tela = desativar
    if (o->>'ativo')::boolean and not coalesce((n->>'ativo')::boolean, true) then ac := 'excluiu'; mud := '[]'::jsonb;
    else ac := 'alterou'; end if;
  end if;
  if ac <> 'alterou' or jsonb_array_length(mud) > 0 then
    perform privado.registrar(tg_table_name, coalesce(n->>'id', o->>'id', n->>'sigla', o->>'sigla'), rot, ac, mud);
  end if;
  return null;
end $$;
drop trigger if exists log_ishikawa_grupos on public.ishikawa_grupos;
create trigger log_ishikawa_grupos after insert or update or delete on public.ishikawa_grupos
  for each row execute function public.log_cadastros();
drop trigger if exists log_ishikawa_itens on public.ishikawa_itens;
create trigger log_ishikawa_itens after insert or update or delete on public.ishikawa_itens
  for each row execute function public.log_cadastros();
drop trigger if exists log_unidades on public.unidades;
create trigger log_unidades after insert or update or delete on public.unidades
  for each row execute function public.log_cadastros();

revoke execute on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;
revoke execute on function privado.registrar(text, text, text, text, jsonb) from authenticated;
revoke execute on function public.log_relatorios() from public, anon, authenticated;
revoke execute on function public.log_perfis() from public, anon, authenticated;
revoke execute on function public.log_cadastros() from public, anon, authenticated;
