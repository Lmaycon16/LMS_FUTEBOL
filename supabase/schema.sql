-- =====================================================================
-- FutPro Manager — esquema do banco (Supabase / PostgreSQL)
-- Execute no painel: SQL Editor → New query → cole tudo → Run.
-- É idempotente: pode rodar de novo sem perder dados.
-- Cada usuário (organizador) enxerga apenas os próprios dados (RLS).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Configurações do organizador ----------
create table if not exists public.settings (
    owner_id       uuid primary key default auth.uid() references auth.users (id) on delete cascade,
    match_duration integer       not null default 600 check (match_duration between 60 and 7200),
    match_cost     numeric(10,2) not null default 0   check (match_cost >= 0),
    team_size      integer       not null default 6   check (team_size between 2 and 11),
    team_a_name    text          not null default 'Verde'   check (char_length(team_a_name) between 1 and 40),
    team_b_name    text          not null default 'Amarelo' check (char_length(team_b_name) between 1 and 40),
    updated_at     timestamptz   not null default now()
);

-- ---------- Cadastro de jogadores ----------
create table if not exists public.players (
    id         uuid primary key default gen_random_uuid(),
    owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name       text not null check (char_length(btrim(name)) between 1 and 40),
    phone      text check (phone is null or char_length(phone) <= 20),
    active     boolean not null default true,
    created_at timestamptz not null default now(),
    unique (owner_id, id)
);
create unique index if not exists players_owner_name_key on public.players (owner_id, lower(name));

-- ---------- Partidas ----------
create table if not exists public.matches (
    id               uuid primary key default gen_random_uuid(),
    owner_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
    played_at        timestamptz not null default now(),
    score_a          integer not null default 0 check (score_a >= 0),
    score_b          integer not null default 0 check (score_b >= 0),
    winner           char(1) check (winner in ('A','B')),
    duration_seconds integer not null default 600,
    cost             numeric(10,2) not null default 0 check (cost >= 0),
    team_a_name      text not null default 'Verde',
    team_b_name      text not null default 'Amarelo',
    unique (owner_id, id)
);
create index if not exists matches_owner_played_idx on public.matches (owner_id, played_at desc);

create table if not exists public.match_players (
    match_id    uuid not null,
    player_id   uuid not null,
    owner_id    uuid not null default auth.uid(),
    team        char(1) not null check (team in ('A','B')),
    player_name text not null,
    primary key (match_id, player_id),
    foreign key (owner_id, match_id)  references public.matches (owner_id, id) on delete cascade,
    foreign key (owner_id, player_id) references public.players (owner_id, id) on delete restrict
);
create index if not exists match_players_player_idx on public.match_players (player_id);

-- ---------- Financeiro ----------
-- Cobrança: quanto o jogador deve (por partida ou avulsa, ex.: mensalidade, bola nova).
create table if not exists public.charges (
    id          uuid primary key default gen_random_uuid(),
    owner_id    uuid not null default auth.uid(),
    match_id    uuid,
    player_id   uuid not null,
    amount      numeric(10,2) not null check (amount >= 0),
    description text not null default 'Partida' check (char_length(description) <= 80),
    created_at  timestamptz not null default now(),
    foreign key (owner_id, match_id)  references public.matches (owner_id, id) on delete cascade,
    foreign key (owner_id, player_id) references public.players (owner_id, id) on delete restrict
);
create index if not exists charges_owner_player_idx on public.charges (owner_id, player_id);

-- Pagamento: quanto o jogador pagou. Saldo = soma(charges) - soma(payments).
create table if not exists public.payments (
    id        uuid primary key default gen_random_uuid(),
    owner_id  uuid not null default auth.uid(),
    player_id uuid not null,
    match_id  uuid,
    amount    numeric(10,2) not null check (amount > 0),
    method    text not null default 'pix' check (method in ('pix','dinheiro','cartao','outro')),
    note      text check (note is null or char_length(note) <= 120),
    paid_at   timestamptz not null default now(),
    foreign key (owner_id, player_id) references public.players (owner_id, id) on delete restrict,
    foreign key (owner_id, match_id)  references public.matches (owner_id, id) on delete set null (match_id)
);
create index if not exists payments_owner_player_idx on public.payments (owner_id, player_id);

-- ---------- Estado ao vivo (fila, times, placar, cronômetro) ----------
create table if not exists public.live_state (
    owner_id   uuid primary key default auth.uid() references auth.users (id) on delete cascade,
    state      jsonb not null,
    updated_at timestamptz not null default now()
);

-- ---------- Segurança: cada organizador só acessa o que é seu ----------
do $$
declare t text;
begin
    foreach t in array array['settings','players','matches','match_players','charges','payments','live_state'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('drop policy if exists "owner_all" on public.%I', t);
        execute format(
            'create policy "owner_all" on public.%I for all to authenticated
             using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t);
    end loop;
end $$;

-- ---------- Saldo por jogador (respeita RLS de quem consulta) ----------
create or replace view public.player_balances with (security_invoker = true) as
select p.id as player_id,
       p.owner_id,
       p.name,
       coalesce(c.total, 0)                        as charged,
       coalesce(pg.total, 0)                       as paid,
       coalesce(c.total, 0) - coalesce(pg.total, 0) as balance
from public.players p
left join (select player_id, sum(amount) total from public.charges  group by player_id) c  on c.player_id  = p.id
left join (select player_id, sum(amount) total from public.payments group by player_id) pg on pg.player_id = p.id;

-- ---------- Registrar partida (tudo ou nada) ----------
create or replace function public.record_match(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
    m    jsonb := payload -> 'match';
    v_id uuid  := (m ->> 'id')::uuid;
    uid  uuid  := auth.uid();
begin
    if uid is null then
        raise exception 'Usuário não autenticado';
    end if;

    insert into matches (id, owner_id, played_at, score_a, score_b, winner, duration_seconds, cost, team_a_name, team_b_name)
    values (v_id, uid,
            coalesce((m ->> 'played_at')::timestamptz, now()),
            (m ->> 'score_a')::int, (m ->> 'score_b')::int,
            nullif(m ->> 'winner', ''),
            (m ->> 'duration_seconds')::int,
            (m ->> 'cost')::numeric,
            m ->> 'team_a_name', m ->> 'team_b_name');

    insert into match_players (match_id, owner_id, player_id, team, player_name)
    select v_id, uid, (x ->> 'player_id')::uuid, x ->> 'team', x ->> 'player_name'
    from jsonb_array_elements(coalesce(payload -> 'participants', '[]'::jsonb)) x;

    insert into charges (id, owner_id, match_id, player_id, amount, description, created_at)
    select (x ->> 'id')::uuid, uid, v_id, (x ->> 'player_id')::uuid, (x ->> 'amount')::numeric,
           coalesce(x ->> 'description', 'Partida'), coalesce((x ->> 'created_at')::timestamptz, now())
    from jsonb_array_elements(coalesce(payload -> 'charges', '[]'::jsonb)) x;

    insert into payments (id, owner_id, player_id, match_id, amount, method, note, paid_at)
    select (x ->> 'id')::uuid, uid, (x ->> 'player_id')::uuid, v_id, (x ->> 'amount')::numeric,
           coalesce(x ->> 'method', 'pix'), x ->> 'note', coalesce((x ->> 'paid_at')::timestamptz, now())
    from jsonb_array_elements(coalesce(payload -> 'payments', '[]'::jsonb)) x;

    return v_id;
end $$;

grant execute on function public.record_match(jsonb) to authenticated;
revoke execute on function public.record_match(jsonb) from anon, public;

-- ---------- Permissões da API ----------
-- Projetos novos do Supabase não expõem tabelas automaticamente.
-- Só usuários logados acessam; as políticas RLS acima limitam cada um aos próprios dados.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
    public.settings, public.players, public.matches, public.match_players,
    public.charges, public.payments, public.live_state
    to authenticated;
grant select on public.player_balances to authenticated;
revoke all on
    public.settings, public.players, public.matches, public.match_players,
    public.charges, public.payments, public.live_state, public.player_balances
    from anon;
