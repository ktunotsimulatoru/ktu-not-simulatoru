-- 021'in anonim yazma sınırını kullanır. Kimlik veya oturum bilgisi saklanmaz.
begin;
create table if not exists public.can_kullanim (
    tur text not null check (tur in ('fakulte','bolum','ders','doldur')),
    hedef_id bigint not null,
    adet bigint not null default 1,
    primary key(tur, hedef_id)
);
alter table public.can_kullanim enable row level security;
revoke all on public.can_kullanim from public, anon, authenticated;
drop trigger if exists anonim_yazma_siniri on public.can_kullanim;
create trigger anonim_yazma_siniri before insert on public.can_kullanim
    for each row execute function public._anonim_yazma_siniri('50000','sessiz');

create or replace function public.can_kullanim_say(p_tur text, p_id bigint)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    if p_tur = 'fakulte' then
        perform 1 from public.fakulteler where id=p_id;
    elsif p_tur = 'bolum' then
        perform 1 from public.bolumler where id=p_id;
    elsif p_tur in ('ders','doldur') then
        perform 1 from public.ders_verileri v join public.dersler d on d.id=v.ders_id
        where d.onaylandi and (v.veri_turu='can' or (coalesce(v.veri_turu,'')='' and v.ortalama is not null))
          and ((p_tur='ders' and d.id=p_id) or
               (p_tur='doldur' and v.id=p_id and v.ortalama is not null and v.std_sapma is not null))
        limit 1;
    else return;
    end if;
    if not found then return; end if;
    insert into public.can_kullanim as k(tur,hedef_id) values(p_tur,p_id)
    on conflict(tur,hedef_id) do update set adet=k.adet+1;
end;
$$;

create or replace function public.admin_can_kullanim(p_admin_token text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    if public._admin_token_gecerli_mi(p_admin_token) is not true then raise exception 'yetkisiz'; end if;
    return (select coalesce(jsonb_agg(r),'[]'::jsonb) from (
        select f.id fid, f.ad fakulte, fs.adet fakulte_secim,
               b.id bid, b.ad bolum, bs.adet bolum_secim,
               d.id did, d.ders_kodu, d.ders_adi, ds.adet goruntuleme,
               v.id vid, v.yil, v.donem, v.can_turu, v.ortalama, v.std_sapma, vs.adet doldurma
        from public.fakulteler f
        left join public.bolumler b on b.fakulte_id=f.id
        left join public.dersler d on d.bolum_id=b.id and d.onaylandi
        left join public.ders_verileri v on v.ders_id=d.id and
            (v.veri_turu='can' or (coalesce(v.veri_turu,'')='' and v.ortalama is not null))
        left join public.can_kullanim fs on fs.tur='fakulte' and fs.hedef_id=f.id
        left join public.can_kullanim bs on bs.tur='bolum' and bs.hedef_id=b.id
        left join public.can_kullanim ds on ds.tur='ders' and ds.hedef_id=d.id
        left join public.can_kullanim vs on vs.tur='doldur' and vs.hedef_id=v.id
        where coalesce(fs.adet,bs.adet,ds.adet,vs.adet) is not null
    ) r);
end;
$$;
revoke all on function public.can_kullanim_say(text,bigint), public.admin_can_kullanim(text) from public;
grant execute on function public.can_kullanim_say(text,bigint), public.admin_can_kullanim(text) to anon, authenticated;
commit;
