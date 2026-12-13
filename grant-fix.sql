grant usage on schema public to anon, authenticated;
grant select on public.rounds to anon, authenticated;
grant insert, update, delete on public.rounds to authenticated;
grant insert on public.applications to anon;
grant select, insert, update, delete on public.applications to authenticated;
grant select, insert, update, delete on public.votes to authenticated;
grant select, insert, update, delete on public.interests to authenticated;
