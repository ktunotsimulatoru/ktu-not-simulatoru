-- 017 sonrasında uygulanır.
-- AGNO sayfasının "Dönem dönem" modu için ayrı, anonim kullanım istatistiği.
-- Hızlı hesabın yazdığı hesaplama_loglari(sekme='ano') kayıtlarına karışmaz; böylece panelde
-- eski tek dönemlik ANO istatistikleri ile yeni transkript modu ayrı izlenir.
--
-- Bir satır = bir sayfa ziyaretindeki transkriptin son hali. Anahtar (oturum) her sayfa
-- açılışında tarayıcıda rastgele üretilir ve hiçbir yerde saklanmaz: ziyaretler ve kişiler
-- birbirine bağlanamaz. Ders adı, kullanıcı kimliği, e-posta ya da IP tutulmaz.
begin;

do $$ begin
    if to_regprocedure('public._admin_token_gecerli_mi(text)') is null then
        raise exception 'Önce yönetici oturum fonksiyonlarını kurun.';
    end if;
end $$;

create table if not exists public.agno_donem_loglari (
    oturum uuid primary key,
    olusturulma_tarihi timestamptz not null default now(),
    guncelleme_tarihi timestamptz not null default now(),
    plan_kimligi text,                 -- "fakulte--bolum--plan"; elle girişte null
    fakulte text,
    bolum text,
    yariyil_sayisi smallint not null,  -- en az bir notlu dersi olan yarıyıl sayısı
    notlu_ders smallint not null,
    agno numeric(3,2) not null,
    agno_kredi numeric(6,1) not null,
    donem_anolari numeric(3,2)[] not null default '{}',   -- yarıyıl sırasına göre; notu olmayan yarıyıl null
    tekrar_sayi smallint not null default 0,      -- kalınan dersin tekrarı
    yukseltme_sayi smallint not null default 0,   -- geçilen dersin not yükseltme amaçlı tekrarı
    tekrar_alinacak smallint not null default 0,  -- hâlâ verilmemiş ders
    pasif_sayi smallint not null default 0,
    hedef_agno numeric(3,2),
    is_mobile boolean
);
create index if not exists agno_donem_loglari_tarih on public.agno_donem_loglari (guncelleme_tarihi desc);
create index if not exists agno_donem_loglari_bolum on public.agno_donem_loglari (fakulte, bolum);

alter table public.agno_donem_loglari enable row level security;
revoke all on public.agno_donem_loglari from public, anon, authenticated;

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
    -- Kötüye kullanıma karşı genel sınır: günde en çok 20.000 yeni oturum. Var olan oturumun
    -- güncellenmesi yeni satır üretmediği için sınıra takılmaz.
    if not exists (select 1 from public.agno_donem_loglari where oturum = p_oturum)
       and (select count(*) from public.agno_donem_loglari where olusturulma_tarihi > now() - interval '1 day') >= 20000 then
        return jsonb_build_object('hata', 'cok_fazla');
    end if;

    insert into public.agno_donem_loglari as l (oturum, plan_kimligi, fakulte, bolum, yariyil_sayisi, notlu_ders, agno, agno_kredi,
        donem_anolari, tekrar_sayi, yukseltme_sayi, tekrar_alinacak, pasif_sayi, hedef_agno, is_mobile)
    values (p_oturum, v_plan, nullif(split_part(coalesce(v_plan, ''), '--', 1), ''), nullif(split_part(coalesce(v_plan, ''), '--', 2), ''),
        p_yariyil_sayisi, p_notlu_ders, round(p_agno, 2), round(p_agno_kredi, 1), v_anolar,
        coalesce(p_tekrar_sayi, 0), coalesce(p_yukseltme_sayi, 0), coalesce(p_tekrar_alinacak, 0), coalesce(p_pasif_sayi, 0),
        round(p_hedef_agno, 2), p_is_mobile)
    on conflict (oturum) do update set
        guncelleme_tarihi = now(), plan_kimligi = excluded.plan_kimligi, fakulte = excluded.fakulte, bolum = excluded.bolum,
        yariyil_sayisi = excluded.yariyil_sayisi, notlu_ders = excluded.notlu_ders, agno = excluded.agno, agno_kredi = excluded.agno_kredi,
        donem_anolari = excluded.donem_anolari, tekrar_sayi = excluded.tekrar_sayi, yukseltme_sayi = excluded.yukseltme_sayi,
        tekrar_alinacak = excluded.tekrar_alinacak, pasif_sayi = excluded.pasif_sayi, hedef_agno = excluded.hedef_agno, is_mobile = excluded.is_mobile;
    return jsonb_build_object('basarili', true);
end; $$;
revoke all on function public.agno_donem_log_kaydet(uuid,text,integer,integer,numeric,numeric,numeric[],integer,integer,integer,integer,numeric,boolean) from public;
grant execute on function public.agno_donem_log_kaydet(uuid,text,integer,integer,numeric,numeric,numeric[],integer,integer,integer,integer,numeric,boolean) to anon, authenticated;

-- Panel özeti. Ham satır döndürmez; p_gun null ise tüm zamanlar.
create or replace function public.admin_agno_donem_ozeti(p_admin_token text, p_gun integer default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare sonuc jsonb; v_bas timestamptz := case when p_gun is null or p_gun <= 0 then '-infinity'::timestamptz else now() - make_interval(days => least(p_gun, 3650)) end;
begin
    if not public._admin_token_gecerli_mi(p_admin_token) then raise exception 'yetkisiz'; end if;
    with k as (select * from public.agno_donem_loglari where guncelleme_tarihi >= v_bas),
    araliklar(sira, etiket, alt, ust) as (values
        (1, '0.00–0.99', 0::numeric, 1::numeric), (2, '1.00–1.49', 1, 1.5), (3, '1.50–1.79', 1.5, 1.8), (4, '1.80–1.99', 1.8, 2),
        (5, '2.00–2.49', 2, 2.5), (6, '2.50–2.99', 2.5, 3), (7, '3.00–3.49', 3, 3.5), (8, '3.50–4.00', 3.5, 4.01))
    select jsonb_build_object(
        'toplam', (select count(*) from k),
        'son_24_saat', (select count(*) from public.agno_donem_loglari where guncelleme_tarihi > now() - interval '1 day'),
        'son_7_gun', (select count(*) from public.agno_donem_loglari where guncelleme_tarihi > now() - interval '7 days'),
        'planli', (select count(*) from k where plan_kimligi is not null),
        'elle', (select count(*) from k where plan_kimligi is null),
        'mobil', (select count(*) from k where is_mobile),
        'ort_agno', (select round(avg(agno), 2) from k),
        'ort_yariyil', (select round(avg(yariyil_sayisi), 1) from k),
        'ort_ders', (select round(avg(notlu_ders), 1) from k),
        'iki_alti', (select count(*) from k where agno < 2),
        'tekrar_kullanan', (select count(*) from k where tekrar_sayi > 0),
        'yukseltme_kullanan', (select count(*) from k where yukseltme_sayi > 0),
        'kalan_dersi_olan', (select count(*) from k where tekrar_alinacak > 0),
        'pasif_kullanan', (select count(*) from k where pasif_sayi > 0),
        'hedef_giren', (select count(*) from k where hedef_agno is not null),
        'ort_hedef', (select round(avg(hedef_agno), 2) from k where hedef_agno is not null),
        'agno_dagilimi', (select coalesce(jsonb_agg(jsonb_build_object('aralik', a.etiket, 'adet',
                (select count(*) from k where k.agno >= a.alt and k.agno < a.ust)) order by a.sira), '[]'::jsonb) from araliklar a),
        'yariyil_anolari', (select coalesce(jsonb_agg(jsonb_build_object('yariyil', y.sira, 'adet', y.adet, 'ort_ano', y.ort) order by y.sira), '[]'::jsonb)
            from (select u.sira, count(*) adet, round(avg(u.ano), 2) ort from k cross join lateral unnest(k.donem_anolari) with ordinality u(ano, sira)
                  where u.ano is not null group by u.sira) y),
        'bolumler', (select coalesce(jsonb_agg(to_jsonb(b) order by b.adet desc, b.bolum), '[]'::jsonb)
            from (select fakulte, bolum, count(*) adet, round(avg(agno), 2) ort_agno, count(*) filter (where tekrar_sayi > 0) tekrar_kullanan
                  from k where bolum is not null group by fakulte, bolum order by count(*) desc, bolum limit 25) b),
        'planlar', (select coalesce(jsonb_agg(to_jsonb(p) order by p.adet desc, p.plan_kimligi), '[]'::jsonb)
            from (select plan_kimligi, count(*) adet from k where plan_kimligi is not null group by plan_kimligi order by count(*) desc, plan_kimligi limit 15) p)
    ) into sonuc;
    return sonuc;
end; $$;
revoke all on function public.admin_agno_donem_ozeti(text,integer) from public;
grant execute on function public.admin_agno_donem_ozeti(text,integer) to anon, authenticated;

commit;
