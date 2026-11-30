-- 016 sonrasında uygulanır.
-- AGNO sayfasındaki "Plan hatası bildir" formu için: ziyaretçiler (giriş yapmadan) bir bölümün
-- ders planındaki hatayı ya da listede olmayan bölüm/planı bildirir; yönetici panelden görür.
-- Kişisel veri toplanmaz: kullanıcı kimliği, e-posta ya da IP saklanmaz.
begin;

do $$ begin
    if to_regprocedure('public._admin_token_gecerli_mi(text)') is null then
        raise exception 'Önce yönetici oturum fonksiyonlarını kurun.';
    end if;
end $$;

create table if not exists public.plan_hata_bildirimleri (
    id uuid primary key default gen_random_uuid(),
    fakulte text,
    bolum text,
    plan_kimligi text,
    plan_adi text,
    tur text not null check (tur in ('kredi','ders_eksik','ders_fazla','ders_adi','yariyil','plan_yok','bolum_yok','diger')),
    aciklama text not null check (char_length(aciklama) between 10 and 1000),
    durum text not null default 'acik' check (durum in ('acik','kapatildi')),
    sonuc_notu text,
    olusturulma_tarihi timestamptz not null default now(),
    sonuclanma_tarihi timestamptz
);
create index if not exists plan_hata_bildirimleri_durum_tarih
    on public.plan_hata_bildirimleri (durum, olusturulma_tarihi desc);

-- Tabloya yalnızca aşağıdaki fonksiyonlar üzerinden erişilir.
alter table public.plan_hata_bildirimleri enable row level security;
revoke all on public.plan_hata_bildirimleri from public, anon, authenticated;

-- Giriş gerektirmediği için kimliğe bağlı sınır konamaz; kötüye kullanıma karşı genel sınırlar:
-- saatte en çok 60, günde en çok 300 bildirim ve aynı metnin 24 saat içinde tekrarı reddedilir.
create or replace function public.plan_hatasi_bildir(
    p_fakulte text, p_bolum text, p_plan_kimligi text, p_plan_adi text, p_tur text, p_aciklama text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
    v_fakulte text := nullif(left(btrim(coalesce(p_fakulte, '')), 160), '');
    v_bolum text := nullif(left(btrim(coalesce(p_bolum, '')), 160), '');
    v_plan_kimligi text := nullif(left(btrim(coalesce(p_plan_kimligi, '')), 200), '');
    v_plan_adi text := nullif(left(btrim(coalesce(p_plan_adi, '')), 240), '');
    v_aciklama text := btrim(regexp_replace(coalesce(p_aciklama, ''), '\s+', ' ', 'g'));
begin
    if p_tur is null or p_tur not in ('kredi','ders_eksik','ders_fazla','ders_adi','yariyil','plan_yok','bolum_yok','diger') then
        return jsonb_build_object('hata', 'gecersiz_tur');
    end if;
    if char_length(v_aciklama) < 10 or char_length(v_aciklama) > 1000 then
        return jsonb_build_object('hata', 'gecersiz_aciklama');
    end if;
    if v_plan_kimligi is not null and v_plan_kimligi !~ '^[a-z0-9]+(-{1,2}[a-z0-9]+)*$' then
        return jsonb_build_object('hata', 'gecersiz_plan');
    end if;
    if (select count(*) from public.plan_hata_bildirimleri where olusturulma_tarihi > now() - interval '1 hour') >= 60
       or (select count(*) from public.plan_hata_bildirimleri where olusturulma_tarihi > now() - interval '1 day') >= 300 then
        return jsonb_build_object('hata', 'cok_fazla');
    end if;
    if exists (select 1 from public.plan_hata_bildirimleri
               where olusturulma_tarihi > now() - interval '1 day' and aciklama = v_aciklama
                 and coalesce(plan_kimligi, '') = coalesce(v_plan_kimligi, '') and coalesce(bolum, '') = coalesce(v_bolum, '')) then
        return jsonb_build_object('basarili', true, 'tekrar', true);
    end if;
    insert into public.plan_hata_bildirimleri(fakulte, bolum, plan_kimligi, plan_adi, tur, aciklama)
        values (v_fakulte, v_bolum, v_plan_kimligi, v_plan_adi, p_tur, v_aciklama);
    return jsonb_build_object('basarili', true);
end; $$;
revoke all on function public.plan_hatasi_bildir(text,text,text,text,text,text) from public;
grant execute on function public.plan_hatasi_bildir(text,text,text,text,text,text) to anon, authenticated;

create or replace function public.admin_plan_bildirim_listele(p_admin_token text, p_durum text default 'acik',
    p_limit integer default 25, p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare l integer := least(greatest(coalesce(p_limit, 25), 1), 100); o integer := greatest(coalesce(p_offset, 0), 0); sonuc jsonb;
begin
    if not public._admin_token_gecerli_mi(p_admin_token) then raise exception 'yetkisiz'; end if;
    with eslesen as (
        select id, fakulte, bolum, plan_kimligi, plan_adi, tur, aciklama, durum, sonuc_notu, olusturulma_tarihi, sonuclanma_tarihi
        from public.plan_hata_bildirimleri
        where p_durum is null or p_durum = '' or durum = p_durum
    ), sayfa as (select * from eslesen order by olusturulma_tarihi desc, id limit l offset o)
    select jsonb_build_object('toplam', (select count(*) from eslesen),
        'acik', (select count(*) from public.plan_hata_bildirimleri where durum = 'acik'),
        'satirlar', coalesce((select jsonb_agg(to_jsonb(sayfa) order by olusturulma_tarihi desc, id) from sayfa), '[]'::jsonb)) into sonuc;
    return sonuc;
end; $$;
revoke all on function public.admin_plan_bildirim_listele(text,text,integer,integer) from public;
grant execute on function public.admin_plan_bildirim_listele(text,text,integer,integer) to anon, authenticated;

create or replace function public.admin_plan_bildirim_kapat(p_admin_token text, p_id uuid, p_not text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $$
declare hedef uuid;
begin
    if not public._admin_token_gecerli_mi(p_admin_token) then return jsonb_build_object('hata', 'yetkisiz'); end if;
    if char_length(coalesce(p_not, '')) > 1000 then return jsonb_build_object('hata', 'gecersiz_not'); end if;
    update public.plan_hata_bildirimleri
        set durum = 'kapatildi', sonuc_notu = nullif(btrim(p_not), ''), sonuclanma_tarihi = now()
        where id = p_id and durum = 'acik' returning id into hedef;
    if hedef is null then return jsonb_build_object('hata', 'bulunamadi'); end if;
    return jsonb_build_object('basarili', true);
end; $$;
revoke all on function public.admin_plan_bildirim_kapat(text,uuid,text) from public;
grant execute on function public.admin_plan_bildirim_kapat(text,uuid,text) to anon, authenticated;

commit;
