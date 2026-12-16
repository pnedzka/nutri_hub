-- Status prawny towaru, część 5: wyszukiwarka dowolnego składnika (zakładka Check) i nowe źródła (16.12.2026)
-- Uruchomić w SQL Editorze nutri-central-db (blbcudymvackpudywdyy) po regulatory_api.sql. Można uruchomić ponownie.
-- Decyzja Pawła 16.12.2026: moduł działa niezależnie, traderzy sprawdzają w nim dowolny składnik po nazwie, kodzie itd.;
-- do źródeł dochodzą polska lista zakazów MZ i cały załącznik III rozporządzenia 1925/2006.
--
-- Źródła (pobrane 16.12.2026):
--  * Zał. III rozp. (WE) 1925/2006, wersja skonsolidowana 26.11.2025 (EUR-Lex CELEX 02006R1925-20251126):
--    część A (zakazane), B (ograniczone), C (pod obserwacją UE). Tłuszczów trans (część B) nie dodajemy: to nie surowiec.
--  * Rozp. MZ z 13.03.2024 w sprawie substancji wzbogacających (Dz.U. 2024 poz. 420), załącznik pkt 1–10,
--    pkt 11 (ziele glistnika) dodany rozp. MZ z 16.03.2026 (Dz.U. 2026 poz. 371), w mocy od 3.04.2026.

-- 1. Nowe źródła, synonimy do wyszukiwania i link do aktu
alter table core.reg_items drop constraint if exists reg_items_source_check;
alter table core.reg_items add constraint reg_items_source_check
  check (source in ('eu_catalogue','eu_union_list','manual','eu_annex3','pl_national'));
alter table core.reg_items add column if not exists aliases text[] not null default '{}';
alter table core.reg_items add column if not exists url text;

-- 2. Załącznik III 1925/2006 (dotychczasowe wpisy 'manual' przechodzą na 'eu_annex3', id zostają)
update core.reg_items set source = 'eu_annex3' where source = 'manual'
  and source_code in ('EGCG','HAD','MONACOLIN','YOHIMBE','EPHEDRA');

insert into core.reg_items as t (source, source_code, substance, part, status, scope_note, legal_basis, aliases, url) values
  ('eu_annex3','EPHEDRA','Ephedra herb and its preparations (Ephedra species)','','forbidden',
   'Prohibited in food (Annex III Part A)','Reg. (EC) 1925/2006 Annex III Part A, added by Reg. (EU) 2015/403',
   '{ephedra,efedra,"ma huang",ephedrine,efedryna}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','YOHIMBE','Yohimbe bark and its preparations (Pausinystalia yohimbe)','bark','forbidden',
   'Prohibited in food (Annex III Part A)','Reg. (EC) 1925/2006 Annex III Part A, added by Reg. (EU) 2019/650',
   '{yohimbe,johimbe,yohimbine,johimbina,"pausinystalia yohimbe","corynanthe yohimbe"}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','HAD','Aloe-emodin, emodin, danthron and all preparations containing them','','forbidden',
   'Prohibited in food (Annex III Part A)','Reg. (EC) 1925/2006 Annex III Part A, added by Reg. (EU) 2021/468',
   '{aloe-emodin,emodin,danthron,dantron,"hydroxyanthracene derivatives",HAD}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','ALOE_LEAF','Preparations from the leaf of Aloe species containing hydroxyanthracene derivatives','leaf','forbidden',
   'Prohibited in food (Annex III Part A); aloe gel without hydroxyanthracenes is not covered','Reg. (EC) 1925/2006 Annex III Part A, added by Reg. (EU) 2021/468',
   '{aloe,aloes,"aloe vera","aloe leaf","aloe latex","aloe ferox"}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','EGCG','Green tea extracts containing (-)-epigallocatechin-3-gallate (EGCG)','','conditional',
   'Daily portion < 800 mg EGCG, label warnings required (Annex III Part B); also under EU scrutiny (Part C)','Reg. (EC) 1925/2006 Annex III Parts B and C, added by Reg. (EU) 2022/2340',
   '{"green tea extract",EGCG,epigallocatechin,"camellia sinensis","zielona herbata","green tea catechins"}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','MONACOLIN','Monacolins from red yeast rice','','conditional',
   'Daily portion < 3 mg monacolins, label warnings required (Annex III Part B); also under EU scrutiny (Part C)','Reg. (EC) 1925/2006 Annex III Parts B and C, added by Reg. (EU) 2022/860',
   '{"red yeast rice","monascus purpureus",monacolin,monakolina,"czerwony ryż drożdżowy",RYR}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','HAD_RHAMNUS','Preparations from the bark of Rhamnus frangula / Rhamnus purshiana containing hydroxyanthracene derivatives','bark','pending',
   'Under EU scrutiny (Annex III Part C): may still be banned','Reg. (EC) 1925/2006 Annex III Part C, added by Reg. (EU) 2021/468',
   '{"rhamnus frangula","frangula alnus",buckthorn,kruszyna,"rhamnus purshiana",cascara,"cascara sagrada"}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','HAD_SENNA','Preparations from the leaf or fruit of Cassia senna containing hydroxyanthracene derivatives','leaf, fruit','pending',
   'Under EU scrutiny (Annex III Part C): may still be banned','Reg. (EC) 1925/2006 Annex III Part C, added by Reg. (EU) 2021/468',
   '{senna,"cassia senna","senna alexandrina",strączyniec,sennosides}','https://eur-lex.europa.eu/eli/reg/2006/1925'),
  ('eu_annex3','HAD_RHEUM','Preparations from the root or rhizome of Rheum palmatum / Rheum officinale containing hydroxyanthracene derivatives','root, rhizome','pending',
   'Under EU scrutiny (Annex III Part C): may still be banned','Reg. (EC) 1925/2006 Annex III Part C, added by Reg. (EU) 2021/468',
   '{rhubarb,rabarbar,"rheum palmatum","rheum officinale","rhubarb root"}','https://eur-lex.europa.eu/eli/reg/2006/1925')
on conflict (source, source_code, part) do update set
  substance = excluded.substance, status = excluded.status, scope_note = excluded.scope_note,
  legal_basis = excluded.legal_basis, aliases = excluded.aliases, url = excluded.url, updated_at = now();

-- Stare wiersze z pustą częścią (bark/leaf się zmieniły): zostaw jeden wpis na kod
delete from core.reg_items o using core.reg_items n
where o.source = 'eu_annex3' and n.source = 'eu_annex3' and o.source_code = n.source_code
  and o.part = '' and n.part <> '' and o.id <> n.id
  and not exists (select 1 from core.product_regulatory pr where pr.reg_item_id = o.id);
-- Dopasowania do starego wiersza przenieś na nowy, potem usuń stary
with pairs as (
  select o.id as old_id, n.id as new_id from core.reg_items o join core.reg_items n
    on o.source = 'eu_annex3' and n.source = 'eu_annex3' and o.source_code = n.source_code and o.part = '' and n.part <> ''
)
update core.product_regulatory pr set reg_item_id = p.new_id from pairs p
where pr.reg_item_id = p.old_id
  and not exists (select 1 from core.product_regulatory x where x.product_id = pr.product_id and x.reg_item_id = p.new_id);
delete from core.product_regulatory pr using core.reg_items o, core.reg_items n
where pr.reg_item_id = o.id and o.source = 'eu_annex3' and n.source = 'eu_annex3'
  and o.source_code = n.source_code and o.part = '' and n.part <> '';
delete from core.reg_items o using core.reg_items n
where o.source = 'eu_annex3' and n.source = 'eu_annex3' and o.source_code = n.source_code
  and o.part = '' and n.part <> '';

-- 3. Polska lista zakazów MZ (Dz.U. 2024 poz. 420, załącznik; pkt 11 z Dz.U. 2026 poz. 371)
insert into core.reg_items as t (source, source_code, substance, part, status, scope_note, legal_basis, aliases, url) values
  ('pl_national','MZ_01','Yohimbine hydrochloride and the yohimbine group','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 1','{yohimbine,"yohimbine hcl","chlorowodorek johimbiny",johimbina,yohimbe}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_02','DMAA (1,3-dimethylamylamine, methylhexanamine, geranamine)','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 2','{DMAA,1.3-DMAA,"1,3-DMAA","1,3-dimethylamylamine",dimethylamylamine,"1,3-dimetyloamyloamina",dimetyloamyloamina,"1,3-dimethylpentylamine","2-amino-4-methylhexane","2-hexanamine","4-methyl-2-hexanamine",methylhexanamine,metyloheksanamina,geranamine,geranamina,"geranium oil extract"}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_03','Evodiamine','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 3','{evodiamine,ewodiamina,"evodia rutaecarpa","tetradium ruticarpum"}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_04','Selective androgen receptor modulators (SARMs): andarine (S-4), ligandrol (LGD-4033), ostarine (enobosarm), RAD-140 (testolone)','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 4','{SARMs,SARM,andarine,andaryna,S-4,ligandrol,LGD-4033,ostarine,ostaryna,enobosarm,RAD-140,testolone}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_05','Higenamine','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 5','{higenamine,higenamina,norcoclaurine}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_06','Hordenine','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 6','{hordenine,hordenina}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_07','Ibutamoren (MK-677)','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 7','{ibutamoren,MK-677,MK677}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_08','Pancreatin','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 8','{pancreatin,pankreatyna}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_09','Kava (Piper methysticum)','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 9','{kava,"kava kava","piper methysticum","pieprz metystynowy",kavalactones}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_10','Velvet bean (Mucuna pruriens)','','forbidden','Prohibited in food in Poland',
   'Dz.U. 2024 poz. 420, annex item 10','{mucuna,"mucuna pruriens","velvet bean","świerzbiec właściwy",swierzbiec,"L-dopa from mucuna"}','https://eli.gov.pl/eli/DU/2024/420/ogl'),
  ('pl_national','MZ_11','Greater celandine herb (Chelidonium majus), all forms','herb','forbidden','Prohibited in food in Poland since 3 Apr 2026',
   'Dz.U. 2026 poz. 371 (annex item 11 of Dz.U. 2024 poz. 420)','{"greater celandine","chelidonium majus",glistnik,"glistnik jaskółcze ziele",celandine}','https://eli.gov.pl/eli/DU/2026/371/ogl')
on conflict (source, source_code, part) do update set
  substance = excluded.substance, status = excluded.status, scope_note = excluded.scope_note,
  legal_basis = excluded.legal_basis, aliases = excluded.aliases, url = excluded.url, updated_at = now();

-- 4. Lista dla Claude: ręczne źródła także przy statusie 'pending', z kodem źródła
create or replace function core.reg_items_compact()
returns text language sql stable security invoker set search_path = '' as $$
  select string_agg(concat_ws(' | ', i.id, i.substance,
                              nullif(i.part, ''), i.status, nullif(i.scope_note, ''),
                              case i.source when 'pl_national' then 'Poland only' end), E'\n' order by i.substance, i.id)
  from core.reg_items i
  where i.status <> 'pending' or i.source in ('manual','eu_annex3','pl_national');
$$;

-- 5. Zakładka Restrictions: oba nowe źródła
create or replace function contracts_api.regulatory_restrictions()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'substance', substance, 'status', status, 'note', scope_note, 'legalBasis', legal_basis,
    'source', source, 'url', url)
    order by source desc, substance), '[]'::jsonb)
  from core.reg_items where source in ('manual','eu_annex3','pl_national');
$$;

-- 6. Wyszukiwarka (zakładka Check): pozycje źródeł i nasze produkty po nazwie, synonimie, kodzie enova lub CN
create or replace function contracts_api.regulatory_search(p_q text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with q as (select lower(trim(coalesce(p_q, ''))) as t),
  items as (
    select i.*, greatest(
             extensions.word_similarity(q.t, lower(i.substance)),
             coalesce((select max(extensions.word_similarity(q.t, lower(a))) from unnest(i.aliases) a), 0)) as score,
           (lower(i.substance) like '%' || q.t || '%'
            or exists (select 1 from unnest(i.aliases) a where lower(a) like '%' || q.t || '%')) as direct
    from core.reg_items i, q
    where length(q.t) >= 3
  ), top_items as (
    select * from items where direct or score >= 0.6
    order by direct desc, score desc,
             array_position(array['forbidden','pending','conditional','allowed'], status), substance
    limit 25
  ), prods as (
    select v.product_id, v.canonical_name, v.category, v.status, coalesce(v.items, '[]'::jsonb) as items, v.checked_at, c.note,
           p.enova_code, p.cn_code
    from core.v_product_regulatory v
    join core.products p on p.id = v.product_id and coalesce(p.is_active, true) and p.merged_into_id is null
    left join core.product_regulatory_checks c on c.product_id = v.product_id, q
    where length(q.t) >= 2 and (
      lower(v.canonical_name) like '%' || q.t || '%'
      or lower(coalesce(p.enova_code, '')) = q.t
      or (q.t ~ '^[0-9 ]{4,}$' and replace(coalesce(p.cn_code, ''), ' ', '') like replace(q.t, ' ', '') || '%')
      or exists (select 1 from core.product_aliases a where a.product_id = p.id and lower(a.alias) like '%' || q.t || '%'))
    order by array_position(array['forbidden','pending','conditional','unchecked','allowed','not_applicable'], v.status), v.canonical_name
    limit 15
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'substance', substance, 'part', part, 'status', status, 'note', scope_note,
        'source', source, 'sourceStatus', source_status, 'legalBasis', legal_basis, 'url', url,
        'direct', direct, 'score', round(score::numeric, 2))) from top_items), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
        'productId', product_id, 'product', canonical_name, 'category', category, 'status', status,
        'items', items, 'note', note, 'checkedAt', checked_at, 'enovaCode', enova_code, 'cnCode', cn_code)) from prods), '[]'::jsonb),
    'updatedAt', (select max(fetched_at) from raw.nf_items));
$$;

-- 7. Lista pozycji dla oceny Claude w Intranecie (gdy wyszukiwarka nic nie znalazła)
create or replace function contracts_api.regulatory_items_compact()
returns text language sql stable security definer set search_path = '' as $$
  select core.reg_items_compact();
$$;

revoke all on function contracts_api.regulatory_search(text), contracts_api.regulatory_items_compact(),
  contracts_api.regulatory_restrictions() from public, anon, authenticated;
grant execute on function contracts_api.regulatory_search(text), contracts_api.regulatory_items_compact(),
  contracts_api.regulatory_restrictions() to service_role;

-- 8. Ponowne sprawdzenie produktów, których mogą dotyczyć nowe wpisy (n8n sprawdzi je w najbliższych przebiegach)
update core.product_regulatory_checks c set checked_at = '2000-01-01'
from core.products p
where p.id = c.product_id and c.checked_by = 'ai'
  and (p.canonical_name ~* '(yohimb|johimb|ephedr|efedr|aloe|senna|cassia|rhamn|frangul|cascara|rheum|rhubarb|rabarb|dmaa|geranam|evodi|ewodi|sarm|andarin|ligandrol|ostarin|higenam|hordenin|ibutamor|mk-?677|pancreat|pankreat|kava|methystic|mucuna|velvet bean|chelidon|celandine|glistnik|green tea|egcg|camellia|red yeast|monacol|monascus)'
       or exists (select 1 from core.product_aliases a where a.product_id = p.id
                  and a.alias ~* '(yohimb|ephedr|aloe|senna|cascara|rhubarb|dmaa|evodi|kava|mucuna|chelidon|celandine|green tea|red yeast)'));
