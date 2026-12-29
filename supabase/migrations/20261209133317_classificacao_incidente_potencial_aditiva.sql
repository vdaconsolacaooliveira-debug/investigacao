-- Acrescenta Incidente Alto / Baixo Potencial; "incidente" continua aceito só para os registros antigos
alter table public.relatorios drop constraint relatorios_classificacao_check;
alter table public.relatorios add constraint relatorios_classificacao_check
  check (classificacao in ('grave','leve','incidente_alto','incidente_baixo','incidente'));