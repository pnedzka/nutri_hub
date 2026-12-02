-- Contracts → edycja kontraktu na każdym etapie, także po podpisie (2.12.2026, decyzja właściciela).
-- Uruchamia właściciel w SQL Editorze projektu nutri-central-db (blbcudymvackpudywdyy), po contracts_api.sql.
-- Można uruchomić ponownie. Niczego nie usuwa.
--
-- Zasady:
--   * kontrakt można zmienić na każdym etapie poza anulowanym (admin_review, signature, board, signed, client_signed,
--     returned); kto może, sprawdza serwer Intranetu (autor, administracja kontraktów, podpisujący);
--   * każda zmiana zeruje akceptację, zatwierdzenie, podpis i skan klienta (także zmiana autora, decyzja z 2.12.2026);
--   * zmiana przez autora (handlowiec albo osoba, która utworzyła kontrakt za niego): kontrakt od razu wraca do
--     administracji (admin_review), obieg od początku;
--   * zmiana przez kogoś innego: kontrakt wraca do autora (returned, komentarz = co zmieniono), autor go sprawdza
--     i wysyła ponownie, a wtedy obieg startuje od nowa;
--   * numer zamówienia enova zostaje (podpowiedź przy ponownej akceptacji), wpis w historii z treścią i poprzednimi
--     podpisami (snapshot._previous).

create or replace function contracts_api.edit_contract(p_id text, p_data jsonb, p_meta jsonb, p_actor jsonb,
  p_by_author boolean, p_comment text default null)
returns jsonb language plpgsql volatile security definer set search_path = contracts, public as $$
declare
  v_row contracts.contracts;
  v_from text;
  v_to text;
  v_money jsonb;
  v_comment text := nullif(left(trim(coalesce(p_comment, '')), 1000), '');
  v_previous jsonb;
begin
  select * into v_row from contracts.contracts where id = p_id for update;
  if not found then raise exception 'Contract % does not exist.', p_id using errcode = 'P0001'; end if;
  if v_row.status = 'cancelled' then raise exception 'A cancelled contract cannot be edited.' using errcode = 'P0001'; end if;
  v_from := v_row.status;
  v_to := case when p_by_author then 'admin_review' else 'returned' end;
  v_previous := jsonb_strip_nulls(jsonb_build_object('status', v_from, 'acceptedBy', v_row.accepted_by, 'approvedBy', v_row.approved_by,
    'signedBy', v_row.signed_by, 'clientScan', v_row.client_scan));
  v_money := contracts_api.money(p_meta->>'currency', (p_meta->>'amountNet')::numeric, v_row.submission_date);
  update contracts.contracts set data = p_data, status = v_to, version = version + 1,
    company_id = nullif(p_meta->>'companyId', '')::bigint, company_name = p_meta->>'companyName', currency = p_meta->>'currency',
    amount_net = (p_meta->>'amountNet')::numeric, fx_eur_per_unit = (v_money->>'rate')::numeric, amount_eur = (v_money->>'eur')::numeric,
    board_required = (v_money->>'board')::boolean, factoring = coalesce((p_meta->>'factoring')::boolean, false),
    accepted_by = null, approved_by = null, signed_by = null, client_scan = null,
    return_comment = case when p_by_author then null
      else coalesce(v_comment, 'Changed by ' || coalesce(p_actor->>'name', p_actor->>'email') || '. Check the contract and send it again.') end,
    updated_at = now()
  where id = p_id returning * into v_row;
  insert into contracts.events (contract_id, actor_email, actor_name, action, from_status, to_status, comment, snapshot)
  values (p_id, lower(p_actor->>'email'), p_actor->>'name', case when p_by_author then 'edited' else 'edited_returned' end,
    v_from, v_to, v_comment, p_data || jsonb_build_object('_previous', v_previous));
  return contracts_api.row_json(v_row);
end $$;

revoke all on function contracts_api.edit_contract(text, jsonb, jsonb, jsonb, boolean, text) from public, anon, authenticated;
grant execute on function contracts_api.edit_contract(text, jsonb, jsonb, jsonb, boolean, text) to service_role;

-- Data API od razu zna nową funkcję.
notify pgrst, 'reload schema';
