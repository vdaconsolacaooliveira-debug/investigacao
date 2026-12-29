create or replace function privado.curto(v jsonb)
returns jsonb language sql immutable as $$
  select case
    when v is null or v = 'null'::jsonb then null
    when jsonb_typeof(v) = 'string' then to_jsonb(left(v #>> '{}', 500))
    when jsonb_typeof(v) in ('array','object') and length(v::text) > 8000 then to_jsonb('(conteúdo grande alterado)'::text)
    else v end;
$$;
revoke execute on function privado.curto(jsonb) from public, anon;
grant execute on function privado.curto(jsonb) to authenticated;