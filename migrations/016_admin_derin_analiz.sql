-- 015 sonrasında uygulanır.
-- Yönetim panelindeki "Derin Analiz" sekmesi için tek bir okuma RPC'si kurar.
-- Yeni veri TOPLAMAZ; yalnızca mevcut anonim log tablolarından (hesaplama_loglari,
-- ano_hesaplama_gruplari, ano_ders_loglari) çapraz özetler üretir. Ham satır döndürmez.
begin;

do $$ begin
    if to_regclass('public.hesaplama_loglari') is null
       or to_regprocedure('public._admin_token_gecerli_mi(text)') is null then
        raise exception 'Önce temel site şemasını ve yönetici oturum fonksiyonlarını kurun.';
    end if;
    if not exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'hesaplama_loglari'
          and column_name = 'olusturulma_tarihi'
    ) then
        raise exception 'hesaplama_loglari.olusturulma_tarihi sütunu bulunamadı.';
    end if;
end $$;

-- Her bölüm kendi alt bloğunda hesaplanır: bir bölüm (ör. eksik bir sütun yüzünden)
-- hata verirse yalnızca o bölüm "hatalar" altında raporlanır, diğerleri yine döner.
-- _admin_token_gecerli_mi() oturumun son kullanım zamanını güncellediği için VOLATILE.
create or replace function public.admin_derin_analiz(
    p_admin_token text,
    p_baslangic timestamptz default null,
    p_bitis timestamptz default null
)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public
-- anon rolünün varsayılan sorgu süresi (Supabase'de 3 sn) tüm-zamanlar taraması için kısa kalır.
-- PostgREST fonksiyondaki bu ayarı çağrıdan önce işleme uygular; yalnızca bu RPC'yi etkiler.
set statement_timeout = '60s'
as $$
declare
    sonuc jsonb := '{}'::jsonb;
    hatalar jsonb := '{}'::jsonb;
    parca jsonb;
    sureler jsonb := '{}'::jsonb;
    t0 timestamptz := clock_timestamp();
begin
    if not public._admin_token_gecerli_mi(p_admin_token) then raise exception 'yetkisiz'; end if;

    -- 1) Vize–final ilişkisi (yalnızca Harf Notu hesaplamaları; ikisi de girilmiş olanlar)
    begin
        with v as (
            select vize_notu::numeric as vize, final_notu::numeric as fin
            from public.hesaplama_loglari
            where sekme = 'harf'
              and vize_notu is not null and final_notu is not null
              and vize_notu between 0 and 100 and final_notu between 0 and 100
              and (p_baslangic is null or olusturulma_tarihi >= p_baslangic)
              and (p_bitis is null or olusturulma_tarihi <= p_bitis)
        ), k as (
            select least(floor(vize / 10)::int, 9) as vb, least(floor(fin / 10)::int, 9) as fb, vize, fin from v
        )
        select jsonb_build_object(
            'n', (select count(*) from v),
            'korelasyon', (select round(corr(fin, vize)::numeric, 3) from v),
            'egim', (select round(regr_slope(fin, vize)::numeric, 3) from v),
            'sabit', (select round(regr_intercept(fin, vize)::numeric, 1) from v),
            'ort_fark', (select round(avg(fin - vize)::numeric, 1) from v),
            'final_yuksek', (select count(*) from v where fin > vize),
            'final_dusuk', (select count(*) from v where fin < vize),
            'dilimler', (select coalesce(jsonb_agg(jsonb_build_object('dilim', vb, 'n', n, 'ort_final', ort) order by vb), '[]'::jsonb)
                         from (select vb, count(*) as n, round(avg(fin)::numeric, 1) as ort from k group by vb) d),
            'isi', (select coalesce(jsonb_agg(jsonb_build_array(vb, fb, n)), '[]'::jsonb)
                    from (select vb, fb, count(*) as n from k group by vb, fb) m),
            -- b: (final - vize) farkının 10 puanlık bandı; -5 "en az 41 puan düşük", 4 "en az 40 puan yüksek"
            'fark', (select coalesce(jsonb_object_agg(b::text, n), '{}'::jsonb)
                     from (select greatest(least(floor((fin - vize) / 10)::int, 4), -5) as b, count(*) as n from v group by 1) f)
        ) into parca;
        sonuc := sonuc || jsonb_build_object('vize_final', parca);
    exception when others then
        hatalar := hatalar || jsonb_build_object('vize_final', sqlerrm);
    end;
    sureler := sureler || jsonb_build_object('vize_final', round(extract(epoch from clock_timestamp() - t0) * 1000)); t0 := clock_timestamp();

    -- 2) Not histogramları ve yuvarlak sayı yanlılığı (Harf Notu hesaplamaları)
    begin
        with f as (
            select final_notu::int as fin, coalesce(tekrar_hesaplama, 1) as tekrar
            from public.hesaplama_loglari
            where sekme = 'harf' and final_notu is not null and final_notu between 0 and 100
              and (p_baslangic is null or olusturulma_tarihi >= p_baslangic)
              and (p_bitis is null or olusturulma_tarihi <= p_bitis)
        ), vz as (
            select vize_notu::int as vize
            from public.hesaplama_loglari
            where sekme = 'harf' and vize_notu is not null and vize_notu between 0 and 100
              and (p_baslangic is null or olusturulma_tarihi >= p_baslangic)
              and (p_bitis is null or olusturulma_tarihi <= p_bitis)
        )
        select jsonb_build_object(
            'n', (select count(*) from f),
            'bes_kat', (select count(*) from f where fin % 5 = 0),
            'on_kat', (select count(*) from f where fin % 10 = 0),
            'ilk_n', (select count(*) from f where tekrar <= 1),
            'ilk_bes_kat', (select count(*) from f where tekrar <= 1 and fin % 5 = 0),
            'tekrar_n', (select count(*) from f where tekrar > 1),
            'tekrar_bes_kat', (select count(*) from f where tekrar > 1 and fin % 5 = 0),
            'final_dagilim', (select coalesce(jsonb_object_agg(fin::text, n), '{}'::jsonb)
                              from (select fin, count(*) as n from f group by fin) a),
            'vize_n', (select count(*) from vz),
            'vize_bes_kat', (select count(*) from vz where vize % 5 = 0),
            'vize_dagilim', (select coalesce(jsonb_object_agg(vize::text, n), '{}'::jsonb)
                             from (select vize, count(*) as n from vz group by vize) b)
        ) into parca;
        sonuc := sonuc || jsonb_build_object('not_histogram', parca);
    exception when others then
        hatalar := hatalar || jsonb_build_object('not_histogram', sqlerrm);
    end;
    sureler := sureler || jsonb_build_object('not_histogram', round(extract(epoch from clock_timestamp() - t0) * 1000)); t0 := clock_timestamp();

    -- 3) ANO dağılımı, yüzdelikler ve başarısız ders sayısına göre kırılım
    begin
        with a as (
            select ano::numeric as ano, basarisiz_sayi, ders_sayisi, toplam_kredi, dc_sayi
            from public.hesaplama_loglari
            where sekme = 'ano' and ano is not null and ano between 0 and 4
              and (p_baslangic is null or olusturulma_tarihi >= p_baslangic)
              and (p_bitis is null or olusturulma_tarihi <= p_bitis)
        )
        select jsonb_build_object(
            'n', (select count(*) from a),
            'ort', (select round(avg(ano)::numeric, 2) from a),
            'std', (select round(stddev_samp(ano)::numeric, 2) from a),
            'p10', (select round((percentile_cont(0.10) within group (order by ano))::numeric, 2) from a),
            'p25', (select round((percentile_cont(0.25) within group (order by ano))::numeric, 2) from a),
            'p50', (select round((percentile_cont(0.50) within group (order by ano))::numeric, 2) from a),
            'p75', (select round((percentile_cont(0.75) within group (order by ano))::numeric, 2) from a),
            'p90', (select round((percentile_cont(0.90) within group (order by ano))::numeric, 2) from a),
            'alt_2', (select count(*) from a where ano < 2),
            'ust_3', (select count(*) from a where ano >= 3),
            'ust_3_5', (select count(*) from a where ano >= 3.5),
            -- DC yalnızca yarıyıl ortalaması 2,00 ve üzerindeyse başarılı sayılır (Usul ve Esaslar m.13)
            'dc_var', (select count(*) from a where dc_sayi > 0),
            'dc_var_alt_2', (select count(*) from a where dc_sayi > 0 and ano < 2),
            'ort_ders', (select round(avg(ders_sayisi)::numeric, 1) from a),
            'ort_kredi', (select round(avg(toplam_kredi)::numeric, 1) from a),
            -- b: 0,25'lik bant numarası (0 → 0,00–0,25 … 15 → 3,75–4,00)
            'dagilim', (select coalesce(jsonb_object_agg(b::text, n), '{}'::jsonb)
                        from (select least(floor(ano / 0.25)::int, 15) as b, count(*) as n from a group by 1) h),
            'basarisiz', (select coalesce(jsonb_agg(jsonb_build_object('adet', adet, 'n', n, 'ort_ano', ort) order by adet), '[]'::jsonb)
                          from (select least(basarisiz_sayi::int, 3) as adet, count(*) as n, round(avg(ano)::numeric, 2) as ort
                                from a where basarisiz_sayi is not null and basarisiz_sayi >= 0 group by 1) bs)
        ) into parca;
        sonuc := sonuc || jsonb_build_object('ano', parca);
    exception when others then
        hatalar := hatalar || jsonb_build_object('ano', sqlerrm);
    end;
    sureler := sureler || jsonb_build_object('ano', round(extract(epoch from clock_timestamp() - t0) * 1000)); t0 := clock_timestamp();

    -- 4) Gün × saat ısı haritası (Türkiye saati; gun: 0 = Pazar … 6 = Cumartesi)
    begin
        select coalesce(jsonb_agg(jsonb_build_array(gun, saat, n)), '[]'::jsonb) into parca
        from (
            select extract(dow from t)::int as gun, extract(hour from t)::int as saat, count(*) as n
            from (
                select olusturulma_tarihi at time zone 'Europe/Istanbul' as t
                from public.hesaplama_loglari
                where (p_baslangic is null or olusturulma_tarihi >= p_baslangic)
                  and (p_bitis is null or olusturulma_tarihi <= p_bitis)
            ) x
            group by 1, 2
        ) y;
        sonuc := sonuc || jsonb_build_object('isi_haritasi', parca);
    exception when others then
        hatalar := hatalar || jsonb_build_object('isi_haritasi', sqlerrm);
    end;
    sureler := sureler || jsonb_build_object('isi_haritasi', round(extract(epoch from clock_timestamp() - t0) * 1000)); t0 := clock_timestamp();

    -- 5) Çan sertliği: girilen sınıf ortalaması ve standart sapma
    begin
        with c as (
            select sinif_ortalamasi::numeric as ort, std_sapma::numeric as ss
            from public.hesaplama_loglari
            where sinif_ortalamasi is not null and std_sapma is not null
              and sinif_ortalamasi between 0 and 100 and std_sapma > 0 and std_sapma <= 50
              and (p_baslangic is null or olusturulma_tarihi >= p_baslangic)
              and (p_bitis is null or olusturulma_tarihi <= p_bitis)
        )
        select jsonb_build_object(
            'n', (select count(*) from c),
            'ort_ortalama', (select round(avg(ort)::numeric, 1) from c),
            'medyan_ortalama', (select round((percentile_cont(0.5) within group (order by ort))::numeric, 1) from c),
            'ort_std', (select round(avg(ss)::numeric, 1) from c),
            'medyan_std', (select round((percentile_cont(0.5) within group (order by ss))::numeric, 1) from c),
            'korelasyon', (select round(corr(ss, ort)::numeric, 3) from c),
            -- b: 5 puanlık standart sapma bandı (0 → 0–5 … 5 → 25 ve üzeri)
            'std_bantlar', (select coalesce(jsonb_object_agg(b::text, n), '{}'::jsonb)
                            from (select least(floor(ss / 5)::int, 5) as b, count(*) as n from c group by 1) s),
            -- b: 10 puanlık sınıf ortalaması bandı → o banttaki ortalama standart sapma
            'ortalamaya_gore_std', (select coalesce(jsonb_agg(jsonb_build_object('dilim', b, 'n', n, 'ort_std', o) order by b), '[]'::jsonb)
                                    from (select least(floor(ort / 10)::int, 9) as b, count(*) as n, round(avg(ss)::numeric, 1) as o from c group by 1) o2)
        ) into parca;
        sonuc := sonuc || jsonb_build_object('can', parca);
    exception when others then
        hatalar := hatalar || jsonb_build_object('can', sqlerrm);
    end;
    sureler := sureler || jsonb_build_object('can', round(extract(epoch from clock_timestamp() - t0) * 1000)); t0 := clock_timestamp();

    -- 6) Kitle karşılaştırması: mobil ve masaüstü
    begin
        select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) into parca
        from (
            select is_mobile as mobil,
                   count(*) as n,
                   count(*) filter (where sekme = 'harf') as harf_n,
                   count(*) filter (where sekme = 'gerekli') as gerekli_n,
                   count(*) filter (where sekme = 'senaryo') as senaryo_n,
                   count(*) filter (where sekme = 'ano') as ano_n,
                   round((avg(vize_notu) filter (where sekme = 'harf' and vize_notu between 0 and 100))::numeric, 1) as ort_vize,
                   round((avg(final_notu) filter (where sekme = 'harf' and final_notu between 0 and 100))::numeric, 1) as ort_final,
                   count(*) filter (where harf_notu is not null) as harfli,
                   count(*) filter (where harf_notu = 'FF') as ff,
                   count(*) filter (where harf_notu = 'AA') as aa,
                   round((avg(ano) filter (where sekme = 'ano' and ano between 0 and 4))::numeric, 2) as ort_ano,
                   round(avg(tekrar_hesaplama)::numeric, 2) as ort_tekrar,
                   round((percentile_cont(0.5) within group (order by hesaplama_suresi))::numeric, 0) as medyan_sure
            from public.hesaplama_loglari
            where is_mobile is not null
              and (p_baslangic is null or olusturulma_tarihi >= p_baslangic)
              and (p_bitis is null or olusturulma_tarihi <= p_bitis)
            group by is_mobile
        ) q;
        sonuc := sonuc || jsonb_build_object('kitle', parca);
    exception when others then
        hatalar := hatalar || jsonb_build_object('kitle', sqlerrm);
    end;
    sureler := sureler || jsonb_build_object('kitle', round(extract(epoch from clock_timestamp() - t0) * 1000)); t0 := clock_timestamp();

    -- 7) Aynı ANO hesaplamasında birlikte girilen dersler ve derse göre ortalama ANO.
    --    Kişi/hesaplama satırı dönmez; en az 3 hesaplamada görülen toplu sonuçlar döner.
    begin
        with d as (
            select distinct l.grup_id, lower(btrim(l.ders_adi)) as ad, g.ano_degeri::numeric as ano
            from public.ano_ders_loglari l
            join public.ano_hesaplama_gruplari g on g.id = l.grup_id
            where btrim(coalesce(l.ders_adi, '')) <> ''
              and (p_baslangic is null or g.olusturulma_tarihi >= p_baslangic)
              and (p_bitis is null or g.olusturulma_tarihi <= p_bitis)
        )
        select jsonb_build_object(
            'grup_sayisi', (select count(distinct grup_id) from d),
            'ciftler', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'b', b, 'n', n) order by n desc, a, b), '[]'::jsonb)
                        from (select x.ad as a, y.ad as b, count(*) as n
                              from d x join d y on y.grup_id = x.grup_id and x.ad < y.ad
                              group by 1, 2 having count(*) >= 3
                              order by 3 desc, 1, 2 limit 15) c),
            'dusuk_ano_dersleri', (select coalesce(jsonb_agg(jsonb_build_object('ders', ad, 'n', n, 'ort_ano', o) order by o, ad), '[]'::jsonb)
                                   from (select ad, count(*) as n, round(avg(ano)::numeric, 2) as o
                                         from d where ano between 0 and 4
                                         group by ad having count(*) >= 3
                                         order by 3, 1 limit 10) z),
            'yuksek_ano_dersleri', (select coalesce(jsonb_agg(jsonb_build_object('ders', ad, 'n', n, 'ort_ano', o) order by o desc, ad), '[]'::jsonb)
                                    from (select ad, count(*) as n, round(avg(ano)::numeric, 2) as o
                                          from d where ano between 0 and 4
                                          group by ad having count(*) >= 3
                                          order by 3 desc, 1 limit 10) z2)
        ) into parca;
        sonuc := sonuc || jsonb_build_object('dersler', parca);
    exception when others then
        hatalar := hatalar || jsonb_build_object('dersler', sqlerrm);
    end;
    sureler := sureler || jsonb_build_object('dersler', round(extract(epoch from clock_timestamp() - t0) * 1000)); t0 := clock_timestamp();

    -- sureler: her bölümün milisaniye cinsinden hesaplanma süresi (yavaş bölümü bulmak için)
    return sonuc || jsonb_build_object('hatalar', hatalar, 'sureler', sureler);
end;
$$;

revoke all on function public.admin_derin_analiz(text, timestamptz, timestamptz) from public;
grant execute on function public.admin_derin_analiz(text, timestamptz, timestamptz) to anon, authenticated;

commit;

-- Yeni fonksiyonun PostgREST'e hemen yansımasını iste.
notify pgrst, 'reload schema';

-- SQL Editor sonuç ekranında değer true görünmelidir.
select to_regprocedure('public.admin_derin_analiz(text,timestamptz,timestamptz)') is not null as derin_analiz_rpc_hazir;
