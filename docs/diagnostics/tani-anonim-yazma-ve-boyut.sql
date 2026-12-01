-- Salt okunur tanılama: veritabanı ne kadar dolu ve giriş yapmamış biri nereye yazabiliyor?
-- Supabase SQL Editor'da tek seferde çalıştırın; hiçbir şeyi değiştirmez. Sonuç tek tablodur:
--   1 BOYUT        veritabanının toplam boyutu (ücretsiz planda sınır 500 MB)
--   2 TABLO        en çok yer kaplayan 25 tablo ve yaklaşık satır sayıları
--   3 ANON_YAZMA   anon rolünün doğrudan INSERT/UPDATE/DELETE yapabildiği tablolar
--   4 POLITIKA     bu tablolardaki yazma kuralları (RLS politikaları)
--   5 TETIKLEYICI  bu tablolardaki tetikleyiciler (hız sınırı varsa burada görünür)
--   6 ANON_RPC     anon rolünün çağırabildiği, tablo sahibinin yetkisiyle çalışan fonksiyonlar
with anon_tablolar as (
    select c.oid, c.relname,
           has_table_privilege('anon', c.oid, 'INSERT') as ekle,
           has_table_privilege('anon', c.oid, 'UPDATE') as guncelle,
           has_table_privilege('anon', c.oid, 'DELETE') as sil
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and (has_table_privilege('anon', c.oid, 'INSERT') or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'))
), tablolar as (
    select c.oid, c.relname, pg_total_relation_size(c.oid) as boyut, c.reltuples::bigint as satir, c.relrowsecurity as rls
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
)
select bolum, ad, deger, ayrinti from (
    select 1 as sira, 0::bigint as alt, '1 BOYUT' as bolum, current_database()::text as ad,
           pg_size_pretty(pg_database_size(current_database())) as deger,
           'ücretsiz plan sınırı 500 MB; kullanım %' || round(pg_database_size(current_database()) * 100.0 / (500 * 1024 * 1024), 1) as ayrinti
    union all
    select 2, -boyut, '2 TABLO', relname, pg_size_pretty(boyut),
           'yaklaşık ' || greatest(satir, 0) || ' satır' || case when rls then '' else ' · RLS KAPALI' end
    from (select * from tablolar order by boyut desc limit 25) t
    union all
    select 3, 0, '3 ANON_YAZMA', a.relname,
           concat_ws(' ', case when a.ekle then 'INSERT' end, case when a.guncelle then 'UPDATE' end, case when a.sil then 'DELETE' end),
           'boyut ' || pg_size_pretty(t.boyut) || ' · yaklaşık ' || greatest(t.satir, 0) || ' satır' || case when t.rls then ' · RLS açık' else ' · RLS KAPALI' end
    from anon_tablolar a join tablolar t on t.oid = a.oid
    union all
    select 4, 0, '4 POLITIKA', p.tablename || ' / ' || p.policyname,
           p.cmd || ' → ' || array_to_string(p.roles, ','),
           'koşul: ' || coalesce(nullif(p.with_check, ''), nullif(p.qual, ''), '(yok)')
    from pg_policies p
    where p.schemaname = 'public' and p.tablename in (select relname from anon_tablolar)
      and p.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    union all
    select 5, 0, '5 TETIKLEYICI', a.relname || ' / ' || tg.tgname, pr.proname::text,
           case when tg.tgenabled = 'D' then 'KAPALI' else 'açık' end
    from pg_trigger tg join anon_tablolar a on a.oid = tg.tgrelid join pg_proc pr on pr.oid = tg.tgfoid
    where not tg.tgisinternal
    union all
    select 6, 0, '6 ANON_RPC', pr.proname || '(' || pg_get_function_identity_arguments(pr.oid) || ')',
           case when pr.prosecdef then 'tablo sahibi yetkisiyle' else 'çağıranın yetkisiyle' end,
           case when pr.provolatile = 'v' then 'yazabilir' else 'yalnız okur' end
    from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
    where n.nspname = 'public' and pr.prokind = 'f' and has_function_privilege('anon', pr.oid, 'EXECUTE')
      and pr.proname not like 'admin\_%'
) s
order by sira, alt, ad;
