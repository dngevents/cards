-- Gedenk-Karten: statt Werten überall ∞
alter table public.persons add column if not exists memorial boolean not null default false;
