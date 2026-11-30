-- 018 sonrasında uygulanır.
-- AGNO "Dönem dönem" modunda hazır plandan yüklenen derslere girilen harf notları (anonim).
-- Amaç ders bazında istatistik: not dağılımı, kalma oranı, tekrar ve yükseltme.
--
-- Yalnızca plandan gelen dersler kaydedilir (ders kodu ya da seçmeli yuvası); elle yazılan ders
-- adları gelmez. Satırlar 018'deki oturuma bağlıdır: o kimlik her sayfa açılışında rastgele
-- üretilir ve saklanmaz, ziyaretler ve kişiler birbirine bağlanamaz. Bir ziyaretin bütün notları
-- bir arada durduğu için tablo dışarıya tamamen kapalıdır ve panel özeti, 5'ten az transkriptte
-- görülen dersleri göstermez.
begin;

do $$ begin
    if to_regclass('public.agno_donem_loglari') is null then
        raise exception 'Önce 018 migrationını çalıştırın.';
    end if;
end $$;

create table if not exists public.agno_ders_notlari (
    oturum uuid not null references public.agno_donem_loglari(oturum) on delete cascade,
    sira smallint not null,
    plan_kimligi text not null,
    fakulte text not null,
    bolum text not null,
    ders_anahtari text not null,       -- ders kodu ya da "yuva:<yarıyıl>.<sıra>" (seçmeli yuvası)
    yariyil smallint not null,         -- dersin alındığı yarıyıl
    deneme smallint not null,          -- 1 = ilk alış, 2+ = tekrar
    harf text not null,
    onceki_harf text,                  -- tekrarsa bir önceki denemenin notu
    primary key (oturum, sira)
);
create index if not exists agno_ders_notlari_bolum_ders on public.agno_ders_notlari (fakulte, bolum, ders_anahtari);

alter table public.agno_ders_notlari enable row level security;
revoke all on public.agno_ders_notlari from public, anon, authenticated;

-- Oturumun ders notlarını tümüyle yeniler (ekran her düzenlemede son hali gönderir).
create or replace function public.agno_ders_notlari_kaydet(p_oturum uuid, p_plan_kimligi text, p_dersler jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_plan text := btrim(coalesce(p_plan_kimligi, ''));
    v_harfler constant text[] := array['AA','BA','BB','CB','CC','DC','DD','FD','FF','D','G','K'];
    v_adet integer;
begin
    if p_oturum is null or not exists (select 1 from public.agno_donem_loglari where oturum = p_oturum) then
        return jsonb_build_object('hata', 'gecersiz_oturum');
    end if;
    if char_length(v_plan) > 200 or v_plan !~ '^[a-z0-9]+(-[a-z0-9]+)*--[a-z0-9]+(-[a-z0-9]+)*--[a-z0-9]+(-[a-z0-9]+)*$' then
        return jsonb_build_object('hata', 'gecersiz_plan');
    end if;
    if p_dersler is null or jsonb_typeof(p_dersler) <> 'array' then return jsonb_build_object('hata', 'gecersiz_dersler'); end if;
    v_adet := jsonb_array_length(p_dersler);
    if v_adet > 400 then return jsonb_build_object('hata', 'gecersiz_dersler'); end if;
    if exists (
        select 1 from jsonb_array_elements(p_dersler) e
        where jsonb_typeof(e) <> 'object'
           or coalesce(e->>'anahtar', '') !~ '^[^[:space:][:cntrl:]]{2,40}$'
           or not (coalesce(e->>'harf', '') = any (v_harfler))
           or (e ? 'onceki' and e->>'onceki' is not null and not ((e->>'onceki') = any (v_harfler)))
           or coalesce(e->>'yariyil', '') !~ '^[0-9]{1,2}$' or (e->>'yariyil')::int not between 1 and 20
           or coalesce(e->>'deneme', '') !~ '^[0-9]{1,2}$' or (e->>'deneme')::int not between 1 and 20
    ) then
        return jsonb_build_object('hata', 'gecersiz_dersler');
    end if;

    delete from public.agno_ders_notlari where oturum = p_oturum;
    insert into public.agno_ders_notlari (oturum, sira, plan_kimligi, fakulte, bolum, ders_anahtari, yariyil, deneme, harf, onceki_harf)
    select p_oturum, t.sira::smallint, v_plan, split_part(v_plan, '--', 1), split_part(v_plan, '--', 2),
           t.e->>'anahtar', (t.e->>'yariyil')::smallint, (t.e->>'deneme')::smallint, t.e->>'harf', nullif(t.e->>'onceki', '')
    from jsonb_array_elements(p_dersler) with ordinality t(e, sira);
    return jsonb_build_object('basarili', true, 'adet', v_adet);
end; $$;
revoke all on function public.agno_ders_notlari_kaydet(uuid,text,jsonb) from public;
grant execute on function public.agno_ders_notlari_kaydet(uuid,text,jsonb) to anon, authenticated;

-- Panel: p_bolum boşsa veri olan bölümlerin listesi, doluysa o bölümün ders bazında özeti.
-- Ham satır döndürmez. p_en_az'dan (en az 5) az transkriptte görülen dersler gizlenir.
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
        from (select n.fakulte, n.bolum, count(distinct n.oturum) transkript, count(*) not_sayisi
              from public.agno_ders_notlari n join public.agno_donem_loglari l on l.oturum = n.oturum
              where l.guncelleme_tarihi >= v_bas group by n.fakulte, n.bolum) b;
        return sonuc;
    end if;

    with k as (
        select n.*, case n.harf when 'AA' then 4 when 'BA' then 3.5 when 'BB' then 3 when 'CB' then 2.5 when 'CC' then 2
                 when 'DC' then 1.5 when 'DD' then 1 when 'FD' then 0.5 when 'FF' then 0 when 'D' then 0 end as katsayi
        from public.agno_ders_notlari n join public.agno_donem_loglari l on l.oturum = n.oturum
        where l.guncelleme_tarihi >= v_bas and n.bolum = p_bolum and (coalesce(p_fakulte, '') = '' or n.fakulte = p_fakulte)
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
               jsonb_object_agg(harf, adet) filter (where harf is not null) dagilim_ham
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
