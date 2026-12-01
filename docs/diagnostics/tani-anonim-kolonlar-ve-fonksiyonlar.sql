-- Salt okunur tanılama (2. adım): anonim yazılabilen tabloların sütunları, kısıtları ve
-- giriş gerektirmeyen birkaç fonksiyonun gövdesi. Hiçbir şeyi değiştirmez.
--   1 SUTUN      sütun adı, türü, uzunluk sınırı, varsayılan değer
--   2 KISIT      tablo kısıtları (CHECK, UNIQUE, FOREIGN KEY)
--   3 YETKI      anon ve authenticated rollerinin tablo düzeyindeki yetkileri
--   4 FONKSIYON  seçili fonksiyonların kaynak kodu
-- DİKKAT: 4. bölümde bir fonksiyonun içinde açık bir şifre ya da gizli anahtar görürseniz
-- o satırı paylaşmadan önce silin.
with hedef(ad) as (values ('hesaplama_loglari'), ('sayfa_goruntuleme'), ('ano_ders_loglari'), ('ano_hesaplama_gruplari'),
    ('paylasim_loglari'), ('anket_yanitlari'), ('ders_verileri'), ('dersler'), ('ny_oyun_loglari'))
select bolum, ad, deger, ayrinti from (
    select 1 as sira, c.table_name || '.' || lpad(c.ordinal_position::text, 2, '0') as alt, '1 SUTUN' as bolum,
           c.table_name || '.' || c.column_name as ad,
           c.data_type || coalesce('(' || c.character_maximum_length || ')', '') as deger,
           concat_ws(' · ', case when c.is_nullable = 'NO' then 'zorunlu' end, 'varsayılan: ' || coalesce(left(c.column_default, 60), '(yok)')) as ayrinti
    from information_schema.columns c
    where c.table_schema = 'public' and c.table_name in (select ad from hedef)
    union all
    select 2, cl.relname || '.' || co.conname, '2 KISIT', cl.relname || ' / ' || co.conname,
           case co.contype when 'c' then 'CHECK' when 'u' then 'UNIQUE' when 'p' then 'PRIMARY KEY' when 'f' then 'FOREIGN KEY' else co.contype::text end,
           left(pg_get_constraintdef(co.oid), 300)
    from pg_constraint co join pg_class cl on cl.oid = co.conrelid join pg_namespace n on n.oid = cl.relnamespace
    where n.nspname = 'public' and cl.relname in (select ad from hedef) and co.contype <> 'p'
    union all
    select 3, cl.relname || '.' || r.rol, '3 YETKI', cl.relname || ' / ' || r.rol,
           concat_ws(' ', case when has_table_privilege(r.rol, cl.oid, 'SELECT') then 'SELECT' end,
               case when has_table_privilege(r.rol, cl.oid, 'INSERT') then 'INSERT' end,
               case when has_table_privilege(r.rol, cl.oid, 'UPDATE') then 'UPDATE' end,
               case when has_table_privilege(r.rol, cl.oid, 'DELETE') then 'DELETE' end),
           ''
    from pg_class cl join pg_namespace n on n.oid = cl.relnamespace cross join (values ('anon'), ('authenticated')) r(rol)
    where n.nspname = 'public' and cl.relkind = 'r' and cl.relname in (select ad from hedef)
    union all
    select 4, pr.proname, '4 FONKSIYON', pr.proname || '(' || pg_get_function_identity_arguments(pr.oid) || ')',
           case when pr.prosecdef then 'tablo sahibi yetkisiyle' else 'çağıranın yetkisiyle' end,
           left(pr.prosrc, 4000)
    from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
    where n.nspname = 'public' and pr.proname in ('check_admin_password', 'admin_oturum_olustur', '_admin_token_gecerli_mi',
        'genel_istatistikler', 'ny_misafir_oyun_kaydet', 'oyun_skor_gonder', 'ny_oturum_olustur')
) s
order by sira, alt;
