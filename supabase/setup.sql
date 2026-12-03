-- =============================================================================
-- Bolão Mega-Sena — estrutura do banco no Supabase
--
-- Como usar: no painel do Supabase, abra "SQL Editor" → "New query", cole TODO
-- este arquivo e clique em "Run". Depois rode, numa nova query, o comando que
-- cria o administrador (veja o final deste arquivo / README).
--
-- Segurança: as tabelas ficam bloqueadas (RLS ativo e sem políticas). O site só
-- consegue fazer o que as funções abaixo permitem:
--   * qualquer pessoa: registrar aposta e ver a lista pública (sem contatos);
--   * administrador (usuário/senha guardados com hash bcrypt): relatório
--     completo com contatos e exclusão de apostas.
-- Pode ser executado mais de uma vez sem perder as apostas.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tabelas
create table if not exists public.apostas (
  id         uuid primary key default gen_random_uuid(),
  apostador  text not null check (char_length(apostador) between 2 and 80),
  contato    text not null default '' check (char_length(contato) <= 80),
  jogos      jsonb not null,
  criado_em  timestamptz not null default now()
);

create table if not exists public.admins (
  usuario     text primary key,
  senha_hash  text not null
);

create table if not exists public.admin_sessoes (
  token      text primary key,
  usuario    text not null references public.admins(usuario) on delete cascade,
  expira_em  timestamptz not null
);

alter table public.apostas       enable row level security;
alter table public.admins        enable row level security;
alter table public.admin_sessoes enable row level security;

revoke all on public.apostas, public.admins, public.admin_sessoes from anon, authenticated;

-- ---------------------------------------------------------------- público
create or replace function public.registrar_aposta(p_apostador text, p_contato text, p_jogos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nome    text := btrim(regexp_replace(coalesce(p_apostador, ''), '[[:cntrl:]]', ' ', 'g'));
  v_contato text := btrim(regexp_replace(coalesce(p_contato, ''), '[[:cntrl:]]', ' ', 'g'));
  v_jogo    jsonb;
  v_nums    int[];
  v_jogos   jsonb := '[]'::jsonb;
  v_linha   public.apostas;
begin
  if char_length(v_nome) < 2 then
    raise exception 'Informe o nome do apostador.';
  end if;
  v_nome := left(v_nome, 80);
  v_contato := left(v_contato, 80);

  if p_jogos is null or jsonb_typeof(p_jogos) <> 'array' or jsonb_array_length(p_jogos) = 0 then
    raise exception 'Adicione pelo menos um jogo de 6 números.';
  end if;
  if jsonb_array_length(p_jogos) > 50 then
    raise exception 'Máximo de 50 jogos por aposta.';
  end if;

  for v_jogo in select value from jsonb_array_elements(p_jogos) loop
    if jsonb_typeof(v_jogo) <> 'array' or jsonb_array_length(v_jogo) <> 6
       or exists (
         select 1 from jsonb_array_elements(v_jogo) e
         where jsonb_typeof(e) <> 'number'
            or (e #>> '{}')::numeric <> trunc((e #>> '{}')::numeric)
            or (e #>> '{}')::numeric not between 1 and 60
       ) then
      raise exception 'Cada jogo deve ter 6 números diferentes entre 1 e 60.';
    end if;
    select array_agg(distinct (e #>> '{}')::int order by (e #>> '{}')::int)
      into v_nums from jsonb_array_elements(v_jogo) e;
    if cardinality(v_nums) <> 6 then
      raise exception 'Cada jogo deve ter 6 números diferentes entre 1 e 60.';
    end if;
    v_jogos := v_jogos || jsonb_build_array(to_jsonb(v_nums));
  end loop;

  insert into public.apostas (apostador, contato, jogos)
  values (v_nome, v_contato, v_jogos)
  returning * into v_linha;

  return jsonb_build_object('id', v_linha.id, 'apostador', v_linha.apostador,
                            'jogos', v_linha.jogos, 'criadoEm', v_linha.criado_em);
end;
$$;

create or replace function public.listar_apostas()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'apostador', a.apostador, 'jogos', a.jogos, 'criadoEm', a.criado_em)
         order by a.criado_em), '[]'::jsonb)
  from public.apostas a;
$$;

-- ---------------------------------------------------------------- administrador
create or replace function public.definir_admin(p_usuario text, p_senha text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.admins (usuario, senha_hash)
  values (p_usuario, extensions.crypt(p_senha, extensions.gen_salt('bf', 10)))
  on conflict (usuario) do update set senha_hash = excluded.senha_hash;
  delete from public.admin_sessoes where usuario = p_usuario;
$$;

create or replace function public.admin_login(p_usuario text, p_senha text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  delete from public.admin_sessoes where expira_em < now();
  if not exists (
    select 1 from public.admins
    where usuario = p_usuario and senha_hash = extensions.crypt(p_senha, senha_hash)
  ) then
    perform pg_sleep(0.7); -- dificulta tentativa e erro
    raise exception 'Usuário ou senha inválidos.';
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.admin_sessoes (token, usuario, expira_em)
  values (v_token, p_usuario, now() + interval '8 hours');
  return v_token;
end;
$$;

create or replace function public.admin_sessao(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admin_sessoes where token = p_token and expira_em > now());
$$;

create or replace function public.admin_logout(p_token text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.admin_sessoes where token = p_token;
$$;

create or replace function public.admin_listar_apostas(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.admin_sessao(p_token) then
    raise exception 'Sessão expirada. Faça login novamente.' using errcode = '28000';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', a.id, 'apostador', a.apostador, 'contato', a.contato,
             'jogos', a.jogos, 'criadoEm', a.criado_em)
           order by a.criado_em), '[]'::jsonb)
    from public.apostas a
  );
end;
$$;

create or replace function public.admin_excluir_aposta(p_token text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_sessao(p_token) then
    raise exception 'Sessão expirada. Faça login novamente.' using errcode = '28000';
  end if;
  delete from public.apostas where id = p_id;
  if not found then
    raise exception 'Aposta não encontrada.';
  end if;
end;
$$;

-- ---------------------------------------------------------------- permissões
revoke all on function public.registrar_aposta(text, text, jsonb)   from public, anon, authenticated;
revoke all on function public.listar_apostas()                      from public, anon, authenticated;
revoke all on function public.definir_admin(text, text)             from public, anon, authenticated;
revoke all on function public.admin_login(text, text)               from public, anon, authenticated;
revoke all on function public.admin_sessao(text)                    from public, anon, authenticated;
revoke all on function public.admin_logout(text)                    from public, anon, authenticated;
revoke all on function public.admin_listar_apostas(text)            from public, anon, authenticated;
revoke all on function public.admin_excluir_aposta(text, uuid)      from public, anon, authenticated;

grant execute on function public.registrar_aposta(text, text, jsonb)  to anon, authenticated;
grant execute on function public.listar_apostas()                     to anon, authenticated;
grant execute on function public.admin_login(text, text)              to anon, authenticated;
grant execute on function public.admin_sessao(text)                   to anon, authenticated;
grant execute on function public.admin_logout(text)                   to anon, authenticated;
grant execute on function public.admin_listar_apostas(text)           to anon, authenticated;
grant execute on function public.admin_excluir_aposta(text, uuid)     to anon, authenticated;
-- definir_admin NÃO é liberada para o site: só roda pelo SQL Editor do Supabase.

-- =============================================================================
-- Depois de rodar o arquivo acima, crie o administrador numa nova query
-- (troque pelos dados desejados — NÃO salve a senha neste arquivo, o repositório é público):
--
--   select public.definir_admin('SEU_USUARIO', 'SUA_SENHA');
--
-- O mesmo comando serve para trocar a senha depois.
-- =============================================================================
