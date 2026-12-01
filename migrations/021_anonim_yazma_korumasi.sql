-- 020 sonrasında uygulanır.
-- Giriş gerektirmeyen yazma uçlarını kötüye kullanıma karşı korur. Canlı tanılamada
-- (docs/diagnostics/tani-anonim-yazma-ve-boyut.sql) görülenler:
--   * Sekiz tabloya "with check (true)" ile, hız ya da boyut sınırı olmadan yazılabiliyordu;
--     birkaç metin sütununda uzunluk sınırı yoktu. Ücretsiz planın 500 MB sınırı doldurulup
--     veritabanı salt okunur hale getirilebilirdi.
--   * dersler.insert_policy (public, true) "yalnız onay bekleyen ders önerilebilir" kuralını
--     geçersiz kılıyordu: onaysız, doğrudan onaylı ders eklenebiliyordu.
--   * anket_yanitlari_tum_erisim herkese ALL veriyordu (yalnızca tablo yetkisi engelliyordu).
--   * Yönetici şifresi sınırsız denenebiliyordu (check_admin_password anon'a açıktı).
--   * genel_istatistikler() her çağrıda 300.000+ satırı birkaç kez tarıyordu.
--
-- Sınırlar yalnızca kaydı durdurur; hesaplama tarayıcıda yapıldığı için site aynen çalışır.
-- Eşikler gerçek kullanımın çok üstündedir (bütün bir sınav döneminde ~300.000 hesaplama).
begin;

do $$ begin
    if to_regclass('public.hesaplama_loglari') is null or to_regprocedure('public._admin_token_gecerli_mi(text)') is null
       or to_regprocedure('public.check_admin_password(text)') is null then
        raise exception 'Temel site şeması bulunamadı.';
    end if;
end $$;

-- ───────────── 1) Hatalı kurallar ─────────────
drop policy if exists "insert_policy" on public.dersler;              -- onayı atlatıyordu
drop policy if exists "anket_yanitlari_tum_erisim" on public.anket_yanitlari;

-- ───────────── 2) Sütun sınırları ─────────────
-- NOT VALID: mevcut satırlar denetlenmez (eski bir kayıt migrationı durdurmasın), yeni yazılan
-- her satır denetlenir. Değerler istemcinin gönderdiklerinin rahatça üstünde.
do $$
declare k record;
begin
    for k in select * from (values
        ('hesaplama_loglari', 'hl_metin_uzunluk', 'char_length(coalesce(harf_notu, '''')) <= 16 and char_length(coalesce(sistem_secimi, '''')) <= 32 and char_length(coalesce(fakulte_turu, '''')) <= 32 and char_length(coalesce(giris_yontemi, '''')) <= 32'),
        ('hesaplama_loglari', 'hl_sayi_aralik', '(vize_notu is null or vize_notu between -1000 and 1000) and (final_notu is null or final_notu between -1000 and 1000) and (sinav_notu is null or sinav_notu between -1000 and 1000)'),
        ('sayfa_goruntuleme', 'sg_referrer_uzunluk', 'char_length(coalesce(referrer, '''')) <= 260'),
        ('ano_ders_loglari', 'adl_ders_adi_uzunluk', 'char_length(ders_adi) <= 160'),
        ('ano_hesaplama_gruplari', 'ahg_aralik', '(ano_degeri is null or ano_degeri between 0 and 4) and (toplam_kredi is null or toplam_kredi between 0 and 1000)'),
        ('paylasim_loglari', 'pl_sinir', 'char_length(sekme) <= 32 and char_length(coalesce(harf_notu, '''')) <= 16 and (ano_degeri is null or ano_degeri between 0 and 4)'),
        ('anket_yanitlari', 'ay_yanit_boyutu', 'pg_column_size(yanitlar) <= 16000'),
        ('dersler', 'd_metin_uzunluk', 'char_length(ders_adi) <= 200 and char_length(coalesce(ders_kodu, '''')) <= 32')
    ) as t(tablo, ad, ifade) loop
        if to_regclass('public.' || k.tablo) is not null
           and not exists (select 1 from pg_constraint where conname = k.ad and conrelid = to_regclass('public.' || k.tablo)) then
            execute format('alter table public.%I add constraint %I check (%s) not valid', k.tablo, k.ad, k.ifade);
        end if;
    end loop;
end $$;

-- ───────────── 3) Günlük sayaç ve doluluk tavanı ─────────────
create table if not exists public.anonim_yazma_sayaci (
    gun date not null,
    tablo text not null,
    adet integer not null default 0,
    primary key (gun, tablo)
);
create table if not exists public.anonim_yazma_durumu (
    id boolean primary key default true check (id),
    dolu boolean not null default false,
    kontrol timestamptz
);
alter table public.anonim_yazma_sayaci enable row level security;
alter table public.anonim_yazma_durumu enable row level security;
revoke all on public.anonim_yazma_sayaci, public.anonim_yazma_durumu from public, anon, authenticated;

-- Veritabanı 440 MB'a (ücretsiz plan sınırının %88'i) ulaşınca anonim kayıt durur; kalan pay
-- yönetim paneli, duyurular ve temizlik için ayrılmıştır. Boyut her yazmada değil, en çok
-- 5 dakikada bir ölçülür.
create or replace function public._veritabani_dolu_mu() returns boolean
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_dolu boolean; v_kontrol timestamptz;
begin
    select dolu, kontrol into v_dolu, v_kontrol from public.anonim_yazma_durumu where id;
    if v_kontrol is null or v_kontrol < now() - interval '5 minutes' then
        v_dolu := pg_database_size(current_database()) >= 440::bigint * 1024 * 1024;
        insert into public.anonim_yazma_durumu as d (id, dolu, kontrol) values (true, v_dolu, now())
            on conflict (id) do update set dolu = excluded.dolu, kontrol = excluded.kontrol;
    end if;
    return coalesce(v_dolu, false);
end; $$;
revoke all on function public._veritabani_dolu_mu() from public, anon, authenticated;

-- Tetikleyici: tg_argv[0] = günlük satır sınırı, tg_argv[1] = 'sessiz' (satır atlanır, istemci
-- hata görmez) ya da 'hata' (kullanıcıya dönen işlemlerde açık hata).
-- Yalnızca API üzerinden (anon / authenticated rolüyle) gelen yazmalar sınırlanır; SQL Editor,
-- yedekten yükleme ve servis anahtarıyla yapılan işlemler etkilenmez.
create or replace function public._anonim_yazma_siniri() returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_sinir integer := tg_argv[0]::integer;
    v_sessiz boolean := coalesce(tg_argv[1], 'sessiz') = 'sessiz';
    v_adet integer;
    v_dolu boolean;
begin
    if coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') then return new; end if;
    v_dolu := public._veritabani_dolu_mu();
    insert into public.anonim_yazma_sayaci as s (gun, tablo, adet) values ((now() at time zone 'utc')::date, tg_table_name, 1)
        on conflict (gun, tablo) do update set adet = s.adet + 1
        returning adet into v_adet;
    if v_dolu or v_adet > v_sinir then
        if v_sessiz then return null; end if;
        raise exception 'Bugün için kayıt sınırına ulaşıldı. Lütfen daha sonra tekrar deneyin.' using errcode = 'P0001';
    end if;
    return new;
end; $$;
revoke all on function public._anonim_yazma_siniri() from public, anon, authenticated;

do $$
declare k record;
begin
    for k in select * from (values
        ('hesaplama_loglari', 150000, 'sessiz'),      -- bütün sezonun yarısı tek günde
        ('sayfa_goruntuleme', 60000, 'sessiz'),
        ('ano_ders_loglari', 40000, 'sessiz'),
        ('ano_hesaplama_gruplari', 20000, 'sessiz'),
        ('paylasim_loglari', 20000, 'sessiz'),
        ('ny_oyun_loglari', 50000, 'sessiz'),
        ('anket_yanitlari', 20000, 'hata'),
        ('ders_verileri', 500, 'hata'),
        ('dersler', 300, 'hata')
    ) as t(tablo, sinir, bicim) loop
        if to_regclass('public.' || k.tablo) is not null then
            execute format('drop trigger if exists anonim_yazma_siniri on public.%I', k.tablo);
            execute format('create trigger anonim_yazma_siniri before insert on public.%I for each row execute function public._anonim_yazma_siniri(%L, %L)',
                k.tablo, k.sinir, k.bicim);
        end if;
    end loop;
end $$;

-- ───────────── 4) Yönetici girişi: deneme sınırı ─────────────
create table if not exists public.admin_giris_denemeleri (
    id bigint generated always as identity primary key,
    zaman timestamptz not null default now()
);
create index if not exists admin_giris_denemeleri_zaman on public.admin_giris_denemeleri (zaman desc);
alter table public.admin_giris_denemeleri enable row level security;
revoke all on public.admin_giris_denemeleri from public, anon, authenticated;

-- Saatte 30, günde 200 hatalı denemeden sonra şifre hiç denetlenmeden reddedilir. Doğru girişte
-- sayaç sıfırlanır. Kilitlenirseniz SQL Editor'da: delete from public.admin_giris_denemeleri where true;
-- Şifre denetimi mevcut check_admin_password fonksiyonuna bırakılır (crypt çözümü değişmesin diye);
-- oturum anahtarı çekirdek gen_random_uuid ile üretilir (64 onaltılık karakter, 244 bit rastgele).
create or replace function public.admin_oturum_olustur(p_sifre text)
returns json language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_dogru boolean;
    v_token text;
begin
    delete from public.admin_giris_denemeleri where zaman < now() - interval '2 days';
    if (select count(*) from public.admin_giris_denemeleri where zaman > now() - interval '1 hour') >= 30
       or (select count(*) from public.admin_giris_denemeleri where zaman > now() - interval '1 day') >= 200 then
        return json_build_object('basarili', false, 'hata', 'cok_fazla_deneme');
    end if;
    if p_sifre is null or char_length(p_sifre) > 200 then
        insert into public.admin_giris_denemeleri default values;
        return json_build_object('basarili', false);
    end if;

    select public.check_admin_password(p_sifre) into v_dogru;
    if v_dogru is not true then
        insert into public.admin_giris_denemeleri default values;
        return json_build_object('basarili', false);
    end if;

    -- "where true" şart: Supabase API rollerinde WHERE'siz DELETE/UPDATE engellenir (safeupdate).
    delete from public.admin_giris_denemeleri where true;
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.admin_oturumlar (token) values (v_token);
    return json_build_object('basarili', true, 'token', v_token);
end; $$;
revoke all on function public.admin_oturum_olustur(text) from public;
grant execute on function public.admin_oturum_olustur(text) to anon, authenticated;
-- Şifre denetimi artık yalnızca yukarıdaki sınırlı fonksiyonun içinden çağrılabilir.
revoke all on function public.check_admin_password(text) from public, anon, authenticated;

-- ───────────── 5) Herkese açık istatistik özeti: önbellek ─────────────
-- Mevcut fonksiyon olduğu gibi korunup _genel_istatistikler_ham adını alır; aynı adla ve aynı
-- dönüş türüyle yazılan yeni fonksiyon sonucu 10 dakika önbellekten verir.
create table if not exists public.genel_istatistik_onbellek (
    id boolean primary key default true check (id),
    veri jsonb not null,
    zaman timestamptz not null default now()
);
alter table public.genel_istatistik_onbellek enable row level security;
revoke all on public.genel_istatistik_onbellek from public, anon, authenticated;

do $$
declare v_tur text;
begin
    if to_regprocedure('public.genel_istatistikler()') is null then return; end if;
    if to_regprocedure('public._genel_istatistikler_ham()') is null then
        alter function public.genel_istatistikler() rename to _genel_istatistikler_ham;
    else
        return;   -- daha önce uygulanmış
    end if;
    select prorettype::regtype::text into v_tur from pg_proc where oid = 'public._genel_istatistikler_ham()'::regprocedure;
    if v_tur not in ('json', 'jsonb') then raise exception 'genel_istatistikler beklenmeyen tür döndürüyor: %', v_tur; end if;
    execute format($f$
        create function public.genel_istatistikler() returns %1$s
        language plpgsql security definer set search_path = pg_catalog, public
        as $g$
        declare v_veri jsonb; v_zaman timestamptz;
        begin
            select veri, zaman into v_veri, v_zaman from public.genel_istatistik_onbellek where id;
            if v_veri is null or v_zaman < now() - interval '10 minutes' then
                v_veri := public._genel_istatistikler_ham()::jsonb;
                insert into public.genel_istatistik_onbellek as o (id, veri, zaman) values (true, v_veri, now())
                    on conflict (id) do update set veri = excluded.veri, zaman = excluded.zaman;
            end if;
            return v_veri::%1$s;
        end; $g$
    $f$, v_tur);
    revoke all on function public._genel_istatistikler_ham() from public, anon, authenticated;
    revoke all on function public.genel_istatistikler() from public;
    grant execute on function public.genel_istatistikler() to anon, authenticated;
end $$;

-- ───────────── 6) Panel: doluluk ve bugünkü sayaçlar ─────────────
create or replace function public.admin_veritabani_durumu(p_admin_token text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_boyut bigint;
begin
    if not public._admin_token_gecerli_mi(p_admin_token) then raise exception 'yetkisiz'; end if;
    v_boyut := pg_database_size(current_database());
    return jsonb_build_object(
        'boyut_bayt', v_boyut,
        'sinir_bayt', 500::bigint * 1024 * 1024,
        'tavan_bayt', 440::bigint * 1024 * 1024,
        'kayit_durdu', v_boyut >= 440::bigint * 1024 * 1024,
        'giris_denemesi_son_saat', (select count(*) from public.admin_giris_denemeleri where zaman > now() - interval '1 hour'),
        'bugun', coalesce((select jsonb_agg(jsonb_build_object('tablo', s.tablo, 'adet', s.adet,
                'sinir', (select (regexp_match(pg_get_triggerdef(tg.oid), '_anonim_yazma_siniri\(''(\d+)'''))[1]::int
                          from pg_trigger tg where tg.tgname = 'anonim_yazma_siniri' and tg.tgrelid = to_regclass('public.' || quote_ident(s.tablo))))
                order by s.adet desc)
            from public.anonim_yazma_sayaci s where s.gun = (now() at time zone 'utc')::date), '[]'::jsonb),
        'en_buyuk_tablolar', (select coalesce(jsonb_agg(to_jsonb(t) order by t.bayt desc), '[]'::jsonb)
            from (select c.relname tablo, pg_total_relation_size(c.oid) bayt
                  from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind = 'r' order by pg_total_relation_size(c.oid) desc limit 6) t)
    );
end; $$;
revoke all on function public.admin_veritabani_durumu(text) from public;
grant execute on function public.admin_veritabani_durumu(text) to anon, authenticated;

commit;
