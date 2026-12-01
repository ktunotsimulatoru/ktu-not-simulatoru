-- 021 sonrasında uygulanır.
-- 021'in ilk halinde yönetici girişi DOĞRU şifreyle hata veriyordu ("Bağlantı hatası"):
-- başarılı girişte deneme sayacı "delete from ... ;" ile, WHERE olmadan temizleniyordu ve
-- Supabase, API rolleri için WHERE'siz DELETE/UPDATE işlemlerini engelliyor (safeupdate).
-- Yanlış şifre yolu etkilenmediği için hata yalnızca doğru şifrede görülüyordu.
-- Bu dosya fonksiyonu "where true" ile yeniden kurar. 021 de aynı şekilde düzeltildi; ikisini
-- birlikte ya da yalnızca bunu çalıştırmak güvenlidir.
begin;

do $$ begin
    if to_regclass('public.admin_giris_denemeleri') is null then
        raise exception 'Önce 021 migrationını çalıştırın.';
    end if;
end $$;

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

commit;
