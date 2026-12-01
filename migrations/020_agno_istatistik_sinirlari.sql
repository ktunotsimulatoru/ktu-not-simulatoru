-- 019 sonrasında uygulanır.
-- AGNO "Dönem dönem" istatistiğini hem gerçek kullanıma hem kötüye kullanıma göre yeniden ayarlar.
--
-- 1) DEPOLAMA. 019 her ders notunu ayrı satırda tutuyordu: ölçümde 40 notluk bir transkript
--    dizinleriyle birlikte ~8,5 KB yer kaplıyor. Sınav döneminde on binlerce transkript bu
--    haliyle yüzlerce megabayt ederdi. Notlar artık oturum satırında tek bir kompakt jsonb
--    alanında durur (aynı transkript ~0,5 KB, yaklaşık 17 kat küçük). Var olan satırlar taşınır,
--    eski tablo kaldırılır. Fonksiyon adları ve parametreleri aynıdır; site kodu değişmez.
--
-- 2) SINIRLAR. Yalnızca İSTATİSTİK KAYDINI durdurur; hesaplama tarayıcıda yapıldığı için site
--    aynen çalışır ve kullanıcı hata görmez. Eşikler yoğun sınav dönemine göre seçildi
--    (Mayıs sonu-Temmuz arasında sitenin tamamında ~300.000 hesaplama görüldü):
--      Ziyaret başına ders notu ............. 200     (bir transkript en fazla ~100 not içerir)
--      Ziyaret başına yeniden yazma ......... 300
--      Günlük yeni ziyaret .................. 30.000  (tüm sezonun onda biri tek günde)
--      Günlük yazılan ders notu ............. 1.500.000
--      Tablonun toplam boyutu ............... 100 MB  (dolunca kayıt durur; eski veri arşivlenir)
--    Günlük sınırlar bir saldırganı yavaşlatır, boyut bütçesi ise kesin tavandır: en kötü
--    durumda bu tablo 100 MB'ı geçemez. Rakam ücretsiz Supabase planının 500 MB'lık toplam
--    veritabanı sınırına göre seçildi; olağan kullanım sezon başına ~30 MB'tır.
begin;

do $$ begin
    if to_regclass('public.agno_donem_loglari') is null then
        raise exception 'Önce 018 migrationını çalıştırın.';
    end if;
end $$;

alter table public.agno_donem_loglari add column if not exists guncelleme_sayisi integer not null default 0;
-- Plandaki derslere girilen notlar: [[ders_anahtari, yariyil, deneme, harf, onceki_harf], ...]
alter table public.agno_donem_loglari add column if not exists dersler jsonb;
create index if not exists agno_donem_loglari_olusturulma on public.agno_donem_loglari (olusturulma_tarihi desc);

-- 019'un satır-başına-ders tablosundaki kayıtları taşı ve tabloyu kaldır.
do $$ begin
    if to_regclass('public.agno_ders_notlari') is not null then
        update public.agno_donem_loglari l
        set dersler = t.dersler
        from (select oturum, jsonb_agg(jsonb_build_array(ders_anahtari, yariyil, deneme, harf, onceki_harf) order by sira) dersler
              from public.agno_ders_notlari group by oturum) t
        where t.oturum = l.oturum and l.dersler is null;
        drop table public.agno_ders_notlari;
    end if;
end $$;

-- Günlük sayaç: sınır denetimi tabloyu saymadan, tek satırdan yapılır.
create table if not exists public.agno_gunluk_sayac (
    gun date primary key,
    yeni_oturum integer not null default 0,
    ders_notu integer not null default 0
);
alter table public.agno_gunluk_sayac enable row level security;
revoke all on public.agno_gunluk_sayac from public, anon, authenticated;

create or replace function public._agno_istatistik_dolu() returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $$ select pg_total_relation_size('public.agno_donem_loglari'::regclass) >= 100 * 1024 * 1024 $$;
revoke all on function public._agno_istatistik_dolu() from public, anon, authenticated;

create or replace function public.agno_donem_log_kaydet(
    p_oturum uuid, p_plan_kimligi text, p_yariyil_sayisi integer, p_notlu_ders integer,
    p_agno numeric, p_agno_kredi numeric, p_donem_anolari numeric[],
    p_tekrar_sayi integer, p_yukseltme_sayi integer, p_tekrar_alinacak integer, p_pasif_sayi integer,
    p_hedef_agno numeric, p_is_mobile boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_plan text := nullif(btrim(coalesce(p_plan_kimligi, '')), '');
    v_anolar numeric[] := coalesce(p_donem_anolari, '{}');
    v_ano numeric;
    v_gun date := (now() at time zone 'utc')::date;
    v_guncelleme integer;
begin
    if p_oturum is null then return jsonb_build_object('hata', 'gecersiz_oturum'); end if;
    if v_plan is not null and (char_length(v_plan) > 200 or v_plan !~ '^[a-z0-9]+(-[a-z0-9]+)*--[a-z0-9]+(-[a-z0-9]+)*--[a-z0-9]+(-[a-z0-9]+)*$') then
        return jsonb_build_object('hata', 'gecersiz_plan');
    end if;
    if p_agno is null or p_agno < 0 or p_agno > 4
       or p_agno_kredi is null or p_agno_kredi <= 0 or p_agno_kredi > 600
       or p_yariyil_sayisi is null or p_yariyil_sayisi not between 1 and 20
       or p_notlu_ders is null or p_notlu_ders not between 1 and 600
       or coalesce(p_tekrar_sayi, 0) not between 0 and 600 or coalesce(p_yukseltme_sayi, 0) not between 0 and 600
       or coalesce(p_tekrar_alinacak, 0) not between 0 and 600 or coalesce(p_pasif_sayi, 0) not between 0 and 600
       or (p_hedef_agno is not null and (p_hedef_agno < 0 or p_hedef_agno > 4))
       or coalesce(array_length(v_anolar, 1), 0) > 20 then
        return jsonb_build_object('hata', 'gecersiz_deger');
    end if;
    foreach v_ano in array v_anolar loop
        if v_ano is not null and (v_ano < 0 or v_ano > 4) then return jsonb_build_object('hata', 'gecersiz_deger'); end if;
    end loop;

    select guncelleme_sayisi into v_guncelleme from public.agno_donem_loglari where oturum = p_oturum;
    if found then
        -- Aynı ziyaretin sürekli yeniden yazılması (tablo şişirme) engellenir.
        if v_guncelleme >= 300 then return jsonb_build_object('hata', 'cok_fazla'); end if;
    else
        if coalesce((select yeni_oturum from public.agno_gunluk_sayac where gun = v_gun), 0) >= 30000
           or public._agno_istatistik_dolu() then
            return jsonb_build_object('hata', 'cok_fazla');
        end if;
        insert into public.agno_gunluk_sayac as s (gun, yeni_oturum) values (v_gun, 1)
            on conflict (gun) do update set yeni_oturum = s.yeni_oturum + 1;
    end if;

    insert into public.agno_donem_loglari as l (oturum, plan_kimligi, fakulte, bolum, yariyil_sayisi, notlu_ders, agno, agno_kredi,
        donem_anolari, tekrar_sayi, yukseltme_sayi, tekrar_alinacak, pasif_sayi, hedef_agno, is_mobile)
    values (p_oturum, v_plan, nullif(split_part(coalesce(v_plan, ''), '--', 1), ''), nullif(split_part(coalesce(v_plan, ''), '--', 2), ''),
        p_yariyil_sayisi, p_notlu_ders, round(p_agno, 2), round(p_agno_kredi, 1), v_anolar,
        coalesce(p_tekrar_sayi, 0), coalesce(p_yukseltme_sayi, 0), coalesce(p_tekrar_alinacak, 0), coalesce(p_pasif_sayi, 0),
        round(p_hedef_agno, 2), p_is_mobile)
    on conflict (oturum) do update set
        guncelleme_tarihi = now(), guncelleme_sayisi = l.guncelleme_sayisi + 1,
        plan_kimligi = excluded.plan_kimligi, fakulte = excluded.fakulte, bolum = excluded.bolum,
        yariyil_sayisi = excluded.yariyil_sayisi, notlu_ders = excluded.notlu_ders, agno = excluded.agno, agno_kredi = excluded.agno_kredi,
        donem_anolari = excluded.donem_anolari, tekrar_sayi = excluded.tekrar_sayi, yukseltme_sayi = excluded.yukseltme_sayi,
        tekrar_alinacak = excluded.tekrar_alinacak, pasif_sayi = excluded.pasif_sayi, hedef_agno = excluded.hedef_agno, is_mobile = excluded.is_mobile,
        -- Plan değiştiyse ya da kaldırıldıysa eski planın ders notları geçersizdir.
        dersler = case when excluded.plan_kimligi is not distinct from l.plan_kimligi then l.dersler end;
    return jsonb_build_object('basarili', true);
end; $$;
revoke all on function public.agno_donem_log_kaydet(uuid,text,integer,integer,numeric,numeric,numeric[],integer,integer,integer,integer,numeric,boolean) from public;
grant execute on function public.agno_donem_log_kaydet(uuid,text,integer,integer,numeric,numeric,numeric[],integer,integer,integer,integer,numeric,boolean) to anon, authenticated;

create or replace function public.agno_ders_notlari_kaydet(p_oturum uuid, p_plan_kimligi text, p_dersler jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_plan text := btrim(coalesce(p_plan_kimligi, ''));
    v_harfler constant text[] := array['AA','BA','BB','CB','CC','DC','DD','FD','FF','D','G','K'];
    v_adet integer;
    v_gun date := (now() at time zone 'utc')::date;
    v_guncelleme integer;
    v_kayitli_plan text;
begin
    if p_oturum is null then return jsonb_build_object('hata', 'gecersiz_oturum'); end if;
    select guncelleme_sayisi, plan_kimligi into v_guncelleme, v_kayitli_plan from public.agno_donem_loglari where oturum = p_oturum;
    if not found then return jsonb_build_object('hata', 'gecersiz_oturum'); end if;
    if char_length(v_plan) > 200 or v_plan !~ '^[a-z0-9]+(-[a-z0-9]+)*--[a-z0-9]+(-[a-z0-9]+)*--[a-z0-9]+(-[a-z0-9]+)*$'
       or v_plan is distinct from v_kayitli_plan then
        return jsonb_build_object('hata', 'gecersiz_plan');
    end if;
    if p_dersler is null or jsonb_typeof(p_dersler) <> 'array' then return jsonb_build_object('hata', 'gecersiz_dersler'); end if;
    v_adet := jsonb_array_length(p_dersler);
    if v_adet > 200 then return jsonb_build_object('hata', 'gecersiz_dersler'); end if;
    if exists (
        select 1 from jsonb_array_elements(p_dersler) e
        where jsonb_typeof(e) <> 'object'
           or coalesce(e->>'anahtar', '') !~ '^[^[:space:][:cntrl:]]{2,24}$'
           or not (coalesce(e->>'harf', '') = any (v_harfler))
           or (e ? 'onceki' and e->>'onceki' is not null and not ((e->>'onceki') = any (v_harfler)))
           or coalesce(e->>'yariyil', '') !~ '^[0-9]{1,2}$' or (e->>'yariyil')::int not between 1 and 20
           or coalesce(e->>'deneme', '') !~ '^[0-9]{1,2}$' or (e->>'deneme')::int not between 1 and 20
    ) then
        return jsonb_build_object('hata', 'gecersiz_dersler');
    end if;

    if v_guncelleme > 300
       or coalesce((select ders_notu from public.agno_gunluk_sayac where gun = v_gun), 0) + v_adet > 1500000
       or public._agno_istatistik_dolu() then
        return jsonb_build_object('hata', 'cok_fazla');
    end if;
    insert into public.agno_gunluk_sayac as s (gun, ders_notu) values (v_gun, v_adet)
        on conflict (gun) do update set ders_notu = s.ders_notu + excluded.ders_notu;

    update public.agno_donem_loglari
    set dersler = (select jsonb_agg(jsonb_build_array(t.e->>'anahtar', (t.e->>'yariyil')::int, (t.e->>'deneme')::int, t.e->>'harf',
                       nullif(t.e->>'onceki', '')) order by t.sira)
                   from jsonb_array_elements(p_dersler) with ordinality t(e, sira))
    where oturum = p_oturum;
    return jsonb_build_object('basarili', true, 'adet', v_adet);
end; $$;
revoke all on function public.agno_ders_notlari_kaydet(uuid,text,jsonb) from public;
grant execute on function public.agno_ders_notlari_kaydet(uuid,text,jsonb) to anon, authenticated;

-- Panel özeti: 019 ile aynı çıktı, veriyi kompakt alandan açarak üretir.
create or replace function public.admin_agno_ders_ozeti(p_admin_token text, p_fakulte text default null, p_bolum text default null,
    p_gun integer default null, p_en_az integer default 5)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    sonuc jsonb;
    v_bas timestamptz := case when p_gun is null or p_gun <= 0 then '-infinity'::timestamptz else now() - make_interval(days => least(p_gun, 3650)) end;
    v_en_az integer := greatest(coalesce(p_en_az, 5), 5);
begin
    if not public._admin_token_gecerli_mi(p_admin_token) then raise exception 'yetkisiz'; end if;
    if coalesce(p_bolum, '') = '' then
        select jsonb_build_object('bolumler', coalesce(jsonb_agg(to_jsonb(b) order by b.transkript desc, b.bolum), '[]'::jsonb)) into sonuc
        from (select fakulte, bolum, count(*) transkript, sum(jsonb_array_length(dersler)) not_sayisi
              from public.agno_donem_loglari
              where guncelleme_tarihi >= v_bas and bolum is not null and jsonb_array_length(coalesce(dersler, '[]'::jsonb)) > 0
              group by fakulte, bolum) b;
        return sonuc;
    end if;

    with k as (
        select l.oturum, l.plan_kimligi, e->>0 ders_anahtari, (e->>1)::int yariyil, (e->>2)::int deneme, e->>3 harf, e->>4 onceki_harf,
               case e->>3 when 'AA' then 4 when 'BA' then 3.5 when 'BB' then 3 when 'CB' then 2.5 when 'CC' then 2
                 when 'DC' then 1.5 when 'DD' then 1 when 'FD' then 0.5 when 'FF' then 0 when 'D' then 0 end as katsayi
        from public.agno_donem_loglari l cross join lateral jsonb_array_elements(l.dersler) e
        where l.dersler is not null and l.guncelleme_tarihi >= v_bas and l.bolum = p_bolum
          and (coalesce(p_fakulte, '') = '' or l.fakulte = p_fakulte)
    ), d as (
        -- Seçmeli yuvası plana özgüdür ("yuva:5.8" her planda başka bir yuva olabilir); kodlu dersler
        -- bölümün bütün plan sürümlerinde birlikte sayılır.
        select ders_anahtari, case when ders_anahtari like 'yuva:%' then plan_kimligi end as plan_kimligi,
               count(distinct oturum) transkript, count(*) not_sayisi,
               round(avg(katsayi), 2) ort_katsayi,
               count(*) filter (where deneme = 1) ilk_alis,
               count(*) filter (where deneme = 1 and harf in ('DD','FD','FF','D','K')) ilk_alista_kalan,
               count(*) filter (where harf in ('DD','FD','FF','D','K')) kalan,
               count(*) filter (where harf = 'DC') dc,
               count(*) filter (where deneme > 1) tekrar,
               count(*) filter (where deneme > 1 and onceki_harf in ('AA','BA','BB','CB','CC','G')) yukseltme,
               round(avg(yariyil), 1) ort_yariyil,
               jsonb_object_agg(harf, adet) dagilim_ham
        from (select k.*, count(*) over (partition by ders_anahtari, case when ders_anahtari like 'yuva:%' then plan_kimligi end, harf) adet from k) k
        group by 1, 2
    )
    select jsonb_build_object(
        'transkript', (select count(distinct oturum) from k),
        'not_sayisi', (select count(*) from k),
        'en_az', v_en_az,
        'gizlenen', (select count(*) from d where transkript < v_en_az),
        'dersler', coalesce((select jsonb_agg(jsonb_build_object('ders_anahtari', ders_anahtari, 'plan_kimligi', plan_kimligi,
                'transkript', transkript, 'not_sayisi', not_sayisi, 'ort_katsayi', ort_katsayi, 'ilk_alis', ilk_alis,
                'ilk_alista_kalan', ilk_alista_kalan, 'kalan', kalan, 'dc', dc, 'tekrar', tekrar, 'yukseltme', yukseltme,
                'ort_yariyil', ort_yariyil, 'dagilim', dagilim_ham) order by transkript desc, ders_anahtari)
            from d where transkript >= v_en_az), '[]'::jsonb)
    ) into sonuc;
    return sonuc;
end; $$;
revoke all on function public.admin_agno_ders_ozeti(text,text,text,integer,integer) from public;
grant execute on function public.admin_agno_ders_ozeti(text,text,text,integer,integer) to anon, authenticated;

commit;
