revoke execute on function public.criar_empresa(text, text), public.lista_empresas(), public.meu_acesso(),
  public.escolher_empresa(uuid), public.senha_trocada(), public.pode_gerenciar(uuid),
  public.adicionar_membro(uuid, uuid, text) from public, anon;
grant execute on function public.criar_empresa(text, text), public.lista_empresas(), public.meu_acesso(),
  public.escolher_empresa(uuid), public.senha_trocada(), public.pode_gerenciar(uuid),
  public.adicionar_membro(uuid, uuid, text) to authenticated;
revoke execute on function public.log_membros(), public.proteger_membro() from public, anon, authenticated;