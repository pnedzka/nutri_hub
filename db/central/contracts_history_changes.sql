-- Contracts → historia pokazuje, co zmieniono w kontrakcie (2.12.2026, prośba właściciela).
-- contracts_api.get oddaje przy wpisach historii z nową treścią kontraktu (utworzenie, poprawka, edycja) zapisaną
-- treść (snapshot, bez _previous); Intranet porównuje kolejne wersje i pokazuje „Show changes”.
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy). Można uruchomić ponownie.

create or replace function contracts_api.get(p_id text)
returns jsonb language sql stable security definer set search_path = contracts, public as $$
  select contracts_api.row_json(c) || jsonb_build_object('events', coalesce((
    select jsonb_agg(jsonb_build_object('at', e.at, 'actorEmail', e.actor_email, 'actorName', e.actor_name, 'action', e.action,
      'fromStatus', e.from_status, 'toStatus', e.to_status, 'comment', e.comment)
      || case when e.action in ('created', 'corrected', 'edited', 'edited_returned') and e.snapshot is not null
           then jsonb_build_object('snapshot', e.snapshot - '_previous') else '{}'::jsonb end
      order by e.at)
    from contracts.events e where e.contract_id = c.id), '[]'::jsonb))
  from contracts.contracts c where c.id = p_id;
$$;

revoke all on function contracts_api.get(text) from public, anon, authenticated;
grant execute on function contracts_api.get(text) to service_role;

notify pgrst, 'reload schema';
