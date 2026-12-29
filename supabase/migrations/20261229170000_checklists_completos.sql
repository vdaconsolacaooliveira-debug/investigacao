-- Checklists completos: tipo de resposta, opções, obrigatório, foto, seção e referência da norma.
-- Os itens que já existem ficam como estão: conformidade, não obrigatórios e com foto opcional.
alter table public.checklist_itens
  add column secao text not null default '',
  add column tipo_resposta text not null default 'conformidade'
    check (tipo_resposta in ('conformidade', 'texto', 'numero', 'data', 'escolha_unica', 'multipla_escolha', 'foto')),
  add column opcoes jsonb not null default '[]' check (jsonb_typeof(opcoes) = 'array'),
  add column obrigatorio boolean not null default false,
  add column foto text not null default 'nao' check (foto in ('nao', 'se_nao_conforme', 'sempre')),
  add column referencia text not null default '',
  add constraint checklist_itens_opcoes_escolha
    check (tipo_resposta not in ('escolha_unica', 'multipla_escolha') or jsonb_array_length(opcoes) >= 2);

-- Empresa nova recebe também os campos novos
create or replace function privado.copiar_padrao(origem uuid, destino uuid) returns void
language plpgsql security definer set search_path = public as $f$
declare r record; novo uuid;
begin
  perform set_config('sst.sem_log', '1', true);
  for r in select * from public.checklist_modelos where empresa_id = origem loop
    insert into public.checklist_modelos (empresa_id, nr, titulo, descricao, ordem, ativo)
    values (destino, r.nr, r.titulo, r.descricao, r.ordem, r.ativo) returning id into novo;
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
