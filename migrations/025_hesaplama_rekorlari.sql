-- 024 sonrasında. Eski ANO ve hızlı hesap aynı sekmede. Dönem dönem AGNO'da
-- oturum başına tek satır var. Sonraki düzenlemeler ilk hesaplama gününü değiştirmez.
begin;
create or replace function public._hesaplama_saatleri(p_baslangic timestamptz, p_bitis timestamptz)
returns table(saat timestamp, tur text, adet bigint, mobil bigint, masaustu bigint)
language sql stable set search_path = pg_catalog, public as $$
    select date_trunc('hour', olusturulma_tarihi at time zone 'Europe/Istanbul'),
           sekme::text, count(*), count(*) filter(where is_mobile), count(*) filter(where not is_mobile)
    from public.hesaplama_loglari
    where olusturulma_tarihi >= coalesce(p_baslangic, '-infinity'::timestamptz)
      and olusturulma_tarihi <= least(p_bitis, statement_timestamp())
    group by 1,2
    union all
    select date_trunc('hour', olusturulma_tarihi at time zone 'Europe/Istanbul'),
           'transkript', count(*), count(*) filter(where is_mobile), count(*) filter(where not is_mobile)
    from public.agno_donem_loglari
    where olusturulma_tarihi >= coalesce(p_baslangic, '-infinity'::timestamptz)
      and olusturulma_tarihi <= least(p_bitis, statement_timestamp())
    group by 1
$$;
revoke all on function public._hesaplama_saatleri(timestamptz,timestamptz) from public, anon, authenticated;

create or replace function public.admin_hesaplama_ozeti(p_admin_token text, p_baslangic timestamptz, p_bitis timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    if public._admin_token_gecerli_mi(p_admin_token) is not true then
        raise exception 'yetkisiz';
    end if;
    return (
        with h as materialized (select * from public._hesaplama_saatleri(p_baslangic,p_bitis)),
        gunler as (select saat::date as gun, sum(adet) n from h group by 1),
        saatler as (select extract(hour from saat)::int as s, sum(adet) n from h group by 1),
        hafta as (select extract(dow from gun)::int as g, sum(n) n from gunler group by 1)
        select jsonb_build_object(
            'toplam', coalesce(sum(adet),0), 'mobil', coalesce(sum(mobil),0), 'masaustu', coalesce(sum(masaustu),0),
            'harf', coalesce(sum(adet) filter(where tur='harf'),0),
            'gerekli', coalesce(sum(adet) filter(where tur='gerekli'),0),
            'senaryo', coalesce(sum(adet) filter(where tur='senaryo'),0),
            'ano', coalesce(sum(adet) filter(where tur='ano'),0),
            'transkript', coalesce(sum(adet) filter(where tur='transkript'),0),
            'gunler', (select jsonb_object_agg(gun,n) from gunler),
            'saatler', (select jsonb_object_agg(s,n) from saatler),
            'hafta', (select jsonb_object_agg(g,n) from hafta)
        ) from h
    );
end;
$$;
revoke all on function public.admin_hesaplama_ozeti(text,timestamptz,timestamptz) from public;
grant execute on function public.admin_hesaplama_ozeti(text,timestamptz,timestamptz) to anon, authenticated;

create or replace function public.admin_rekorlar(p_admin_token text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
    an timestamptz := statement_timestamp();
    bugun date := (an at time zone 'Europe/Istanbul')::date;
begin
    if public._admin_token_gecerli_mi(p_admin_token) is not true then
        raise exception 'yetkisiz';
    end if;

    return (
        with h as materialized (select * from public._hesaplama_saatleri(null, an)),
        saatler as materialized (
            select saat, sum(adet)::bigint as adet from h group by 1
        ), arac_gunleri as (
            select saat::date as tarih, case when tur in ('ano','transkript') then 'agno' else tur end as arac,
                   sum(adet)::bigint as adet
            from h group by 1,2
        ), siralama as (
            select *, row_number() over(partition by arac order by adet desc, tarih desc) as sira from arac_gunleri
        ), gunler as materialized (
            select saat::date as gun, sum(adet)::bigint as adet from saatler group by 1
        ), aylar as (
            select date_trunc('month', gun::timestamp)::date as ay, sum(adet)::bigint as adet
            from gunler group by 1
        ), ziyaretler as (
            select (olusturulma_tarihi at time zone 'Europe/Istanbul')::date as gun, count(*) as adet
            from public.sayfa_goruntuleme where olusturulma_tarihi <= an group by 1
        )
        select jsonb_build_object(
            'zaman', an,
            'araclar', coalesce((select jsonb_object_agg(arac, liste) from (
                select arac, jsonb_agg(jsonb_build_object('tarih',tarih,'adet',adet) order by sira) as liste
                from siralama where sira <= 3 and arac in ('harf','gerekli','senaryo','agno') group by arac
            ) a), '{}'::jsonb),
            'bugun', coalesce((select adet from gunler where gun = bugun), 0),
            'onceki', coalesce((select max(adet) from gunler where gun < bugun), 0),
            'gun', array(select row_to_json(r) from (
                select gun as tarih, adet from gunler order by adet desc, gun desc limit 3
            ) r),
            'saat', array(select row_to_json(r) from (
                select saat as tarih, adet from saatler order by adet desc, saat desc limit 3
            ) r),
            'ay', array(select row_to_json(r) from (
                select ay as tarih, adet from aylar order by adet desc, ay desc limit 3
            ) r),
            'goruntuleme', array(select row_to_json(r) from (
                select gun as tarih, adet from ziyaretler order by adet desc, gun desc limit 3
            ) r),
            'ders', array(select row_to_json(r) from (
                select d.ders_kodu, d.ders_adi, b.ad as bolum, k.adet
                from public.can_kullanim k
                join public.dersler d on d.id = k.hedef_id and d.onaylandi
                join public.bolumler b on b.id = d.bolum_id
                where k.tur = 'ders' and k.adet > 0
                order by k.adet desc, d.id limit 3
            ) r),
            'doldur', array(select row_to_json(r) from (
                select d.ders_kodu, d.ders_adi, b.ad as bolum, v.id as veri_id,
                       v.yil, v.donem, v.can_turu, k.adet
                from public.can_kullanim k
                join public.ders_verileri v on v.id = k.hedef_id
                join public.dersler d on d.id = v.ders_id and d.onaylandi
                join public.bolumler b on b.id = d.bolum_id
                where k.tur = 'doldur' and k.adet > 0
                order by k.adet desc, v.id limit 3
            ) r)
        )
    );
end;
$$;
revoke all on function public.admin_rekorlar(text) from public;
grant execute on function public.admin_rekorlar(text) to anon, authenticated;

-- 021'in herkese açık özetinde aynı sayım, aynı 10 dakikalık önbellek.
do $$
declare v_tur text;
begin
    if to_regprocedure('public._genel_istatistikler_ham()') is null then return; end if;
    select prorettype::regtype::text into v_tur from pg_proc where oid = 'public._genel_istatistikler_ham()'::regprocedure;
    if v_tur not in ('json', 'jsonb') then raise exception 'genel_istatistikler beklenmeyen tür döndürüyor: %', v_tur; end if;
    execute format($f$
        create or replace function public.genel_istatistikler() returns %1$s
        language plpgsql security definer set search_path = pg_catalog, public
        as $g$
        declare v_veri jsonb; v_zaman timestamptz; v_transkript bigint;
        begin
            select veri, zaman into v_veri, v_zaman from public.genel_istatistik_onbellek where id;
            if v_veri is null or v_zaman < now() - interval '10 minutes' then
                v_veri := public._genel_istatistikler_ham()::jsonb;
                select count(*) into v_transkript from public.agno_donem_loglari where olusturulma_tarihi <= now();
                v_veri := v_veri || jsonb_build_object(
                    'genel_toplam', coalesce((v_veri->>'genel_toplam')::bigint,0) + v_transkript,
                    'ano_sayisi_sekme', coalesce((v_veri->>'ano_sayisi_sekme')::bigint,0) + v_transkript);
                insert into public.genel_istatistik_onbellek as o (id, veri, zaman) values (true, v_veri, now())
                    on conflict (id) do update set veri = excluded.veri, zaman = excluded.zaman;
            end if;
            return v_veri::%1$s;
        end; $g$
    $f$, v_tur);
    revoke all on function public._genel_istatistikler_ham() from public, anon, authenticated;
    revoke all on function public.genel_istatistikler() from public;
    grant execute on function public.genel_istatistikler() to anon, authenticated;
    update public.genel_istatistik_onbellek set zaman = '-infinity' where id;
end $$;
commit;
