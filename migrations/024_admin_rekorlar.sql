-- 023_can_kullanim.sql sonrasında çalıştırılır. Ham kayıtlar tarayıcıya gönderilmez.
begin;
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
        with saatler as materialized (
            select date_trunc('hour', olusturulma_tarihi at time zone 'Europe/Istanbul') as saat,
                   count(*) as adet
            from public.hesaplama_loglari
            where olusturulma_tarihi <= an
            group by 1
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
commit;
