const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

// Canlı şemanın tanılamada görülen ilgili kısmı (docs/diagnostics/tani-anonim-*.sql çıktıları).
const SEMA = `
    create role anon; create role authenticated;
    create table public.admin_oturumlar(token text primary key, son_kullanim timestamptz not null default now());
    create function public._admin_token_gecerli_mi(p_admin_token text) returns boolean language sql security definer as
        $$ select exists(select 1 from public.admin_oturumlar where token = p_admin_token and length(p_admin_token) = 64) $$;
    create function public.check_admin_password(attempt text) returns boolean language sql security definer as $$ select attempt = 'dogru-sifre' $$;
    grant execute on function public.check_admin_password(text) to anon;
    create function public.admin_oturum_olustur(p_sifre text) returns json language sql security definer as $$ select json_build_object('basarili', false) $$;

    create table public.hesaplama_loglari(id uuid primary key default gen_random_uuid(), sekme text not null, harf_notu text, vize_notu numeric,
        final_notu numeric, olusturulma_tarihi timestamptz default now(), is_mobile boolean, ano numeric, sistem_secimi text, fakulte_turu text,
        giris_yontemi text, sinav_notu numeric);
    create table public.sayfa_goruntuleme(id bigserial primary key, is_mobile boolean, referrer text, olusturulma_tarihi timestamptz default now());
    create table public.ano_hesaplama_gruplari(id bigserial primary key, olusturulma_tarihi timestamptz default now(), ano_degeri numeric, toplam_kredi integer);
    create table public.ano_ders_loglari(id bigserial primary key, grup_id bigint, ders_adi text not null);
    create table public.paylasim_loglari(id bigserial primary key, sekme text not null, harf_notu text, ano_degeri numeric);
    create table public.anket_yanitlari(id bigserial primary key, anket_id bigint not null, yanitlar jsonb not null);
    create table public.dersler(id serial primary key, bolum_id integer, ders_adi varchar not null, ders_kodu varchar, onaylandi boolean default false);
    create table public.ders_verileri(id serial primary key, ders_id integer, ortalama real, donem varchar not null, yil integer not null);
    create table public.ny_oyun_loglari(id bigserial primary key, kullanici_adi text, skor integer not null);
    do $$ declare t text; begin
        foreach t in array array['hesaplama_loglari','sayfa_goruntuleme','ano_hesaplama_gruplari','ano_ders_loglari','paylasim_loglari','anket_yanitlari','dersler','ders_verileri'] loop
            execute format('alter table public.%I enable row level security', t);
            execute format('grant insert on public.%I to anon, authenticated', t);
            execute format('create policy anon_ekler on public.%I for insert to anon, authenticated with check (true)', t);
        end loop; end $$;
    grant usage on all sequences in schema public to anon, authenticated;
    grant select on public.dersler to anon;
    create policy oku on public.dersler for select to anon using (true);
    drop policy anon_ekler on public.dersler;
    create policy dersler_bekleyen_onerisi on public.dersler for insert to anon, authenticated with check (onaylandi = false);
    create policy insert_policy on public.dersler for insert to public with check (true);
    create policy anket_yanitlari_tum_erisim on public.anket_yanitlari for all to public using (true) with check (true);
    insert into public.dersler(ders_adi, onaylandi) values ('Eski onaylı ders', true);
    insert into public.sayfa_goruntuleme(referrer) values (repeat('x', 5000));   -- sınırı aşan eski kayıt migrationı durdurmamalı
    create function public.genel_istatistikler() returns json language plpgsql security definer as
        $$ begin return json_build_object('genel_toplam', (select count(*) from public.hesaplama_loglari)); end $$;
    grant execute on function public.genel_istatistikler() to anon;
    create function public.ny_misafir_oyun_kaydet(p_skor integer) returns void language plpgsql security definer as
        $$ begin insert into public.ny_oyun_loglari(kullanici_adi, skor) values (null, p_skor); end $$;
    grant execute on function public.ny_misafir_oyun_kaydet(integer) to anon;
`;
const BUGUN = "(now() at time zone 'utc')::date";

async function kur() {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    await db.exec(SEMA);
    for (const ad of ['018_agno_donem_istatistik', '019_agno_ders_notlari', '020_agno_istatistik_sinirlari'])
        await db.exec(fs.readFileSync(`migrations/${ad}.sql`, 'utf8'));
    const sql = fs.readFileSync('migrations/021_anonim_yazma_korumasi.sql', 'utf8');
    await db.exec(sql); await db.exec(sql);   // yeniden uygulanabilir
    // API çağrısı gibi: anon rolüyle çalıştır, sonra yönetici rolüne dön
    const anon = async (metin, parametreler) => { await db.exec('set role anon'); try { return await db.query(metin, parametreler); } finally { await db.exec('reset role'); } };
    const say = t => db.query(`select count(*)::int n from public.${t}`).then(r => r.rows[0].n);
    return { db, anon, say };
}

test('021: hatalı kurallar kalkar, sütun sınırları yeni yazmalara uygulanır', async () => {
    const { db, anon, say } = await kur();
    try {
        // Onayı atlatan kural kalktı: onaylı ders eklenemez, öneri eklenebilir
        await assert.rejects(anon("insert into public.dersler(ders_adi, onaylandi) values ('Sahte', true)"), /row-level security/);
        await anon("insert into public.dersler(ders_adi, onaylandi) values ('Önerilen ders', false)");
        assert.equal((await db.query("select count(*)::int n from pg_policies where tablename in ('dersler','anket_yanitlari') and policyname in ('insert_policy','anket_yanitlari_tum_erisim')")).rows[0].n, 0);

        // Olağan kayıtlar geçer
        await anon("insert into public.hesaplama_loglari(sekme, harf_notu, vize_notu, final_notu, sistem_secimi, fakulte_turu, giris_yontemi) values ('harf','AA',70,85,'tablo1','genel','tek')");
        await anon("insert into public.sayfa_goruntuleme(is_mobile, referrer) values (true, 'google')");
        await anon("insert into public.ano_ders_loglari(ders_adi) values ('Matematik I')");
        await anon("insert into public.anket_yanitlari(anket_id, yanitlar) values (1, '{\"a\":\"evet\"}')");
        // Aşırı büyük değerler reddedilir
        await assert.rejects(anon("insert into public.hesaplama_loglari(sekme, harf_notu) values ('harf', repeat('A', 5000))"), /hl_metin_uzunluk/);
        await assert.rejects(anon("insert into public.hesaplama_loglari(sekme, vize_notu) values ('harf', 1e60)"), /hl_sayi_aralik/);
        await assert.rejects(anon("insert into public.sayfa_goruntuleme(referrer) values (repeat('x', 100000))"), /sg_referrer_uzunluk/);
        await assert.rejects(anon("insert into public.ano_ders_loglari(ders_adi) values (repeat('x', 100000))"), /adl_ders_adi_uzunluk/);
        await assert.rejects(anon("insert into public.dersler(ders_adi, onaylandi) values (repeat('x', 5000), false)"), /d_metin_uzunluk/);
        await assert.rejects(anon(`insert into public.anket_yanitlari(anket_id, yanitlar) values (1, jsonb_build_object('a', (select string_agg(md5(g::text), '') from generate_series(1, 2000) g)))`), /ay_yanit_boyutu/);
        // Eski, sınırı aşan satır yerinde
        assert.equal((await db.query('select max(char_length(referrer)) n from public.sayfa_goruntuleme')).rows[0].n, 5000);
        assert.equal(await say('hesaplama_loglari'), 1);
    } finally { await db.close(); }
});

test('021: günlük sayaç ve doluluk tavanı kaydı durdurur; API dışı yazmalar etkilenmez', async () => {
    const { db, anon, say } = await kur();
    try {
        const ekle = () => anon("insert into public.hesaplama_loglari(sekme, harf_notu) values ('harf','BB')");
        await ekle(); await ekle();
        const sayac = t => db.query(`select adet from public.anonim_yazma_sayaci where gun = ${BUGUN} and tablo = $1`, [t]).then(r => r.rows[0]?.adet ?? 0);
        assert.equal(await sayac('hesaplama_loglari'), 2);

        // Sessiz sınır: 150.000'den sonra satır atlanır, istemci hata almaz
        await db.query(`update public.anonim_yazma_sayaci set adet = 150000 where gun = ${BUGUN} and tablo = 'hesaplama_loglari'`);
        await ekle();
        assert.equal(await say('hesaplama_loglari'), 2);
        // Hatalı sınır: kullanıcıya dönen işlemlerde açık mesaj
        await db.query(`insert into public.anonim_yazma_sayaci(gun, tablo, adet) values (${BUGUN}, 'dersler', 300)`);
        await assert.rejects(anon("insert into public.dersler(ders_adi, onaylandi) values ('Yeni', false)"), /kayıt sınırına ulaşıldı/);
        // Sahip yetkisiyle çalışan RPC içinden yapılan anonim yazma da sayılır
        await anon('select public.ny_misafir_oyun_kaydet(10)');
        assert.equal(await sayac('ny_oyun_loglari'), 1);

        // API dışı (SQL Editor / yedekten yükleme) yazmalar sınırlanmaz ve sayılmaz
        await db.query("insert into public.hesaplama_loglari(sekme) select 'harf' from generate_series(1, 50)");
        assert.equal(await say('hesaplama_loglari'), 52);
        assert.equal(await sayac('hesaplama_loglari'), 150001);

        // Doluluk tavanı: veritabanı dolu işaretliyken hiçbir anonim kayıt alınmaz
        await db.query(`update public.anonim_yazma_sayaci set adet = 0 where gun = ${BUGUN}`);
        assert.equal((await db.query('select public._veritabani_dolu_mu() r')).rows[0].r, false);
        await db.query('update public.anonim_yazma_durumu set dolu = true, kontrol = now()');
        await ekle(); await anon("insert into public.sayfa_goruntuleme(referrer) values ('google')");
        assert.equal(await say('hesaplama_loglari'), 52); assert.equal(await say('sayfa_goruntuleme'), 1);
        // Ölçüm 5 dakikadan eskiyse yeniden yapılır ve kayıt geri açılır
        await db.query("update public.anonim_yazma_durumu set kontrol = now() - interval '6 minutes'");
        await ekle();
        assert.equal(await say('hesaplama_loglari'), 53);

        const yetki = (await db.query(`select has_table_privilege('anon','public.anonim_yazma_sayaci','select') s,
            has_function_privilege('anon','public._anonim_yazma_siniri()','execute') t,
            has_function_privilege('anon','public._veritabani_dolu_mu()','execute') d`)).rows[0];
        assert.deepEqual(yetki, { s: false, t: false, d: false });
    } finally { await db.close(); }
});

test('021: yönetici girişi çalışır, şifre denemesi sınırlanır, şifre denetimi doğrudan çağrılamaz', async () => {
    const { db, anon } = await kur();
    try {
        const giris = sifre => anon('select public.admin_oturum_olustur($1) r', [sifre]).then(r => r.rows[0].r);
        // Doğru şifreyle giriş: 64 karakterlik, mevcut doğrulayıcının kabul ettiği anahtar
        const ok = await giris('dogru-sifre');
        assert.equal(ok.basarili, true); assert.match(ok.token, /^[0-9a-f]{64}$/);
        assert.equal((await db.query('select public._admin_token_gecerli_mi($1) r', [ok.token])).rows[0].r, true);
        assert.notEqual((await giris('dogru-sifre')).token, ok.token);

        // Şifre denetimi artık dışarıdan çağrılamaz
        await assert.rejects(anon("select public.check_admin_password('x')"), /permission denied/);

        // 30 hatalı denemeden sonra doğru şifre bile reddedilir (şifre hiç denetlenmez)
        for (let i = 0; i < 30; i++) assert.deepEqual(await giris('yanlis' + i), { basarili: false });
        assert.deepEqual(await giris('dogru-sifre'), { basarili: false, hata: 'cok_fazla_deneme' });
        // Bir saat geçince yeniden denenebilir; doğru giriş sayacı sıfırlar
        await db.query("update public.admin_giris_denemeleri set zaman = now() - interval '61 minutes'");
        assert.equal((await giris('dogru-sifre')).basarili, true);
        assert.equal((await db.query('select count(*)::int n from public.admin_giris_denemeleri')).rows[0].n, 0);
        // Aşırı uzun girdi şifre denetimine gitmeden reddedilir
        assert.deepEqual(await giris('x'.repeat(5000)), { basarili: false });
    } finally { await db.close(); }
});

test('021: herkese açık istatistik önbellekten verilir; panel durumu yetki ister', async () => {
    const { db, anon } = await kur();
    try {
        await anon("insert into public.hesaplama_loglari(sekme) values ('harf')");
        assert.deepEqual((await anon('select public.genel_istatistikler() r')).rows[0].r, { genel_toplam: 1 });
        await anon("insert into public.hesaplama_loglari(sekme) values ('harf')");
        assert.deepEqual((await anon('select public.genel_istatistikler() r')).rows[0].r, { genel_toplam: 1 }, '10 dakika önbellekten');
        await db.query("update public.genel_istatistik_onbellek set zaman = now() - interval '11 minutes'");
        assert.deepEqual((await anon('select public.genel_istatistikler() r')).rows[0].r, { genel_toplam: 2 });
        assert.equal((await db.query("select prorettype::regtype::text t from pg_proc where proname = 'genel_istatistikler'")).rows[0].t, 'json');
        await assert.rejects(anon('select public._genel_istatistikler_ham()'), /permission denied/);

        await assert.rejects(anon("select public.admin_veritabani_durumu('yanlis')"), /yetkisiz/);
        const token = (await anon("select public.admin_oturum_olustur('dogru-sifre') r")).rows[0].r.token;
        const durum = (await anon('select public.admin_veritabani_durumu($1) r', [token])).rows[0].r;
        assert.ok(durum.boyut_bayt > 0); assert.equal(durum.sinir_bayt, 500 * 1024 * 1024); assert.equal(durum.kayit_durdu, false);
        assert.deepEqual(durum.bugun.find(x => x.tablo === 'hesaplama_loglari'), { tablo: 'hesaplama_loglari', adet: 2, sinir: 150000 });
        assert.ok(durum.en_buyuk_tablolar.length > 0);
    } finally { await db.close(); }
});

test('Migrationlarda WHERE olmadan DELETE/UPDATE yok (Supabase API rollerinde engellenir)', () => {
    for (const ad of fs.readdirSync('migrations').filter(n => /^0(1[7-9]|2\d)_.*\.sql$/.test(n))) {
        const sql = fs.readFileSync('migrations/' + ad, 'utf8').replace(/--.*$/gm, '');
        for (const ifade of sql.split(';')) {
            const temiz = ifade.replace(/\s+/g, ' ').trim();
            const m = temiz.match(/\b(delete from|update) public\.[a-z_]+\b(?! as)/i);
            if (!m) continue;
            const parca = temiz.slice(temiz.toLowerCase().lastIndexOf(m[0].toLowerCase()));
            if (/^update/i.test(parca) && /\bon conflict\b/i.test(temiz.slice(0, temiz.toLowerCase().lastIndexOf(m[0].toLowerCase())))) continue;
            assert.match(parca, /\bwhere\b/i, `${ad}: ${parca.slice(0, 90)}`);
        }
    }
});

test('022: 021 uygulanmış veritabanında giriş fonksiyonunu düzeltir ve davranışı korur', async () => {
    const { db, anon } = await kur();
    try {
        const sql = fs.readFileSync('migrations/022_admin_giris_duzeltmesi.sql', 'utf8');
        await db.exec(sql); await db.exec(sql);
        const giris = sifre => anon('select public.admin_oturum_olustur($1) r', [sifre]).then(r => r.rows[0].r);
        assert.deepEqual(await giris('yanlis'), { basarili: false });
        const ok = await giris('dogru-sifre');
        assert.equal(ok.basarili, true); assert.match(ok.token, /^[0-9a-f]{64}$/);
        assert.equal((await db.query('select count(*)::int n from public.admin_giris_denemeleri')).rows[0].n, 0);
        const govde = (await db.query("select prosrc from pg_proc where proname = 'admin_oturum_olustur'")).rows[0].prosrc;
        assert.match(govde, /delete from public\.admin_giris_denemeleri where true;/);
        assert.equal((await db.query("select has_function_privilege('anon','public.admin_oturum_olustur(text)','execute') f")).rows[0].f, true);
    } finally { await db.close(); }
});
