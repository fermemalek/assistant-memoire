-- Assistant Mémoire — table partagée pour la synchronisation PC <-> Mobile
-- À exécuter dans Supabase : SQL Editor > New query > Run

create table if not exists public.assistant_items (
  id          text primary key,
  kind        text not null check (kind in ('tache', 'remarque')),
  payload     jsonb,
  deleted     boolean not null default false,
  device_id   text not null default '',
  updated_at  timestamptz not null default now()
);

create index if not exists assistant_items_updated_at_idx
  on public.assistant_items (updated_at);

alter table public.assistant_items enable row level security;

-- ATTENTION : cette politique autorise toute personne possédant l'URL et la clé Anon
-- à lire/écrire la table. Pour un usage personnel, gardez ces deux valeurs secrètes.
drop policy if exists "assistant_items_anon_all" on public.assistant_items;
create policy "assistant_items_anon_all"
  on public.assistant_items
  for all
  to anon
  using (true)
  with check (true);
