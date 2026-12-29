-- Prevenção: separa os checklists de NR dos de combate a incêndio.
-- codigo identifica o checklist que veio da biblioteca (dados/checklists-padrao.json) e evita incluir duas vezes.
alter table public.checklist_modelos
  add column grupo text not null default 'nr' constraint checklist_modelos_grupo check (grupo in ('nr', 'incendio')),
  add column codigo text not null default '',
  add column aplicacao text not null default '';
create unique index checklist_modelos_codigo on public.checklist_modelos (empresa_id, codigo) where codigo <> '';
alter table public.inspecoes
  add column grupo text not null default 'nr' constraint inspecoes_grupo check (grupo in ('nr', 'incendio'));

-- Empresa nova recebe também os campos novos
create or replace function privado.copiar_padrao(origem uuid, destino uuid) returns void
language plpgsql security definer set search_path = public as $f$
declare r record; novo uuid;
begin
  perform set_config('sst.sem_log', '1', true);
  for r in select * from public.checklist_modelos where empresa_id = origem loop
    insert into public.checklist_modelos (empresa_id, nr, titulo, descricao, ordem, ativo, grupo, codigo, aplicacao)
    values (destino, r.nr, r.titulo, r.descricao, r.ordem, r.ativo, r.grupo, r.codigo, r.aplicacao) returning id into novo;
    insert into public.checklist_itens (empresa_id, modelo_id, texto, ordem, ativo, secao, tipo_resposta, opcoes, obrigatorio, foto, referencia)
    select destino, novo, texto, ordem, ativo, secao, tipo_resposta, opcoes, obrigatorio, foto, referencia
      from public.checklist_itens where modelo_id = r.id;
  end loop;
  for r in select * from public.ishikawa_grupos where empresa_id = origem loop
    insert into public.ishikawa_grupos (empresa_id, chave, nome, icone, ordem, ativo)
    values (destino, r.chave, r.nome, r.icone, r.ordem, r.ativo) returning id into novo;
    insert into public.ishikawa_itens (empresa_id, grupo_id, texto, ordem, ativo)
    select destino, novo, texto, ordem, ativo from public.ishikawa_itens where grupo_id = r.id;
  end loop;
  insert into public.opcoes_lista (empresa_id, lista, texto, ordem, ativo)
  select destino, lista, texto, ordem, ativo from public.opcoes_lista where empresa_id = origem;
  perform set_config('sst.sem_log', '', true);
end $f$;
