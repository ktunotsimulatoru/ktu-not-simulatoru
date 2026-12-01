const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const SEMA = `
    create role anon; create role authenticated;
    create function public._admin_token_gecerli_mi(t text) returns boolean language sql as $$select t='test-admin'$$;
`;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PLAN = 'muhendislik--makine-muhendisligi--2024-2025';
const ESKI_PLAN = 'muhendislik--makine-muhendisligi--2018-2019';
const d = (anahtar, harf, ek = {}) => ({ anahtar, yariyil: 1, deneme: 1, harf, onceki: null, ...ek });
const BUGUN = "(now() at time zone 'utc')::date";

async function kur() {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    await db.exec(SEMA);
    for (const ad of ['018_agno_donem_istatistik', '019_agno_ders_notlari']) await db.exec(fs.readFileSync(`migrations/${ad}.sql`, 'utf8'));
    const ozet = (n, plan = PLAN) => db.query('select public.agno_donem_log_kaydet($1,$2,2,10,2.5,30,$3,0,0,0,0,null,false) r', [id(n), plan, [2.5]]).then(r => r.rows[0].r);
    const dersler = (n, liste, plan = PLAN) => db.query('select public.agno_ders_notlari_kaydet($1,$2,$3::jsonb) r', [id(n), plan, JSON.stringify(liste)]).then(r => r.rows[0].r);
    const uygula = async () => { const sql = fs.readFileSync('migrations/020_agno_istatistik_sinirlari.sql', 'utf8'); await db.exec(sql); await db.exec(sql); };
    return { db, ozet, dersler, uygula };
}

test('020: 019 kayıtları kompakt biçime taşınır, panel özeti aynı sonucu verir', async () => {
    const { db, ozet, dersler, uygula } = await kur();
    try {
        // 019 düzeninde kaydedilmiş veri (agno-course-grades testindeki senaryonun aynısı)
        for (let n = 1; n <= 6; n++) await ozet(n, n === 6 ? ESKI_PLAN : PLAN);
        await dersler(1, [d('MM2001', 'FF'), d('MM2001', 'CC', { yariyil: 2, deneme: 2, onceki: 'FF' }), d('MM1001', 'AA'), d('yuva:5.8', 'BB', { yariyil: 5 })]);
        await dersler(2, [d('MM2001', 'FD'), d('MM1001', 'BA'), d('yuva:5.8', 'CC', { yariyil: 5 })]);
        await dersler(3, [d('MM2001', 'DD'), d('MM1001', 'BB')]);
        await dersler(4, [d('MM2001', 'DC'), d('MM1001', 'CB')]);
        await dersler(5, [d('MM2001', 'BB'), d('MM2001', 'BA', { yariyil: 3, deneme: 2, onceki: 'BB' }), d('MM1001', 'CC')]);
        await dersler(6, [d('MM2001', 'AA'), d('yuva:5.8', 'FF', { yariyil: 5 })], ESKI_PLAN);
        const onceki = (await db.query("select public.admin_agno_ders_ozeti('test-admin','muhendislik','makine-muhendisligi') r")).rows[0].r;

        await uygula();
        assert.equal((await db.query("select to_regclass('public.agno_ders_notlari') t")).rows[0].t, null, 'eski tablo kaldırılmalı');
        assert.deepEqual((await db.query('select dersler from public.agno_donem_loglari where oturum=$1', [id(1)])).rows[0].dersler,
            [['MM2001', 1, 1, 'FF', null], ['MM2001', 2, 2, 'CC', 'FF'], ['MM1001', 1, 1, 'AA', null], ['yuva:5.8', 5, 1, 'BB', null]]);

        const sonraki = (await db.query("select public.admin_agno_ders_ozeti('test-admin','muhendislik','makine-muhendisligi') r")).rows[0].r;
        assert.deepEqual(sonraki, onceki, 'taşıma sonrası özet değişmemeli');
        assert.deepEqual(sonraki.dersler.map(x => x.ders_anahtari), ['MM2001', 'MM1001']); assert.equal(sonraki.gizlenen, 2);
        assert.equal(sonraki.dersler[0].ilk_alista_kalan, 3); assert.equal(Number(sonraki.dersler[0].ort_katsayi), 1.94);
        assert.deepEqual((await db.query("select public.admin_agno_ders_ozeti('test-admin') r")).rows[0].r.bolumler,
            [{ fakulte: 'muhendislik', bolum: 'makine-muhendisligi', transkript: 6, not_sayisi: 16 }]);
        await assert.rejects(db.query("select public.admin_agno_ders_ozeti('yanlis')"), /yetkisiz/);

        // Yeni düzende yazma: aynı ziyaret yeniden gönderince yerine geçer
        assert.deepEqual(await dersler(3, [d('MM2001', 'CC'), d('MM1001', 'BB'), d('MM3001', 'AA', { yariyil: 3 })]), { basarili: true, adet: 3 });
        assert.equal((await db.query('select jsonb_array_length(dersler) n from public.agno_donem_loglari where oturum=$1', [id(3)])).rows[0].n, 3);
        // Plan değişince ya da kalkınca eski planın notları silinir; yanlış planla not yazılamaz
        assert.equal((await dersler(3, [d('MM2001', 'CC')], ESKI_PLAN)).hata, 'gecersiz_plan');
        await ozet(3, ESKI_PLAN);
        assert.equal((await db.query('select dersler from public.agno_donem_loglari where oturum=$1', [id(3)])).rows[0].dersler, null);
        await ozet(2, null);
        assert.equal((await db.query('select dersler from public.agno_donem_loglari where oturum=$1', [id(2)])).rows[0].dersler, null);
    } finally { await db.close(); }
});

test('020: sınırlar kötüye kullanımı durdurur, yoğun sınav günü kullanımını durdurmaz', async () => {
    const { db, ozet, dersler, uygula } = await kur();
    try {
        await uygula();
        const liste = n => Array.from({ length: n }, (_, i) => d(`MM${1000 + i}`, 'BB'));
        // Olağan kullanım: 100 notluk transkript, onlarca düzenleme
        assert.deepEqual(await ozet(1), { basarili: true });
        assert.deepEqual(await dersler(1, liste(100)), { basarili: true, adet: 100 });
        for (let i = 0; i < 60; i++) assert.deepEqual(await ozet(1), { basarili: true });
        assert.deepEqual(await dersler(1, liste(200)), { basarili: true, adet: 200 });

        // Ziyaret başına en çok 200 not; uzun ya da boşluklu anahtar reddedilir
        assert.equal((await dersler(1, liste(201))).hata, 'gecersiz_dersler');
        assert.equal((await dersler(1, [d('A'.repeat(25), 'BB')])).hata, 'gecersiz_dersler');
        assert.equal((await db.query('select jsonb_array_length(dersler) n from public.agno_donem_loglari where oturum=$1', [id(1)])).rows[0].n, 200, 'reddedilen istek kaydı bozmamalı');

        // Aynı ziyaret en çok 300 kez yeniden yazılabilir
        await db.query('update public.agno_donem_loglari set guncelleme_sayisi = 300 where oturum=$1', [id(1)]);
        assert.equal((await ozet(1)).hata, 'cok_fazla');
        await db.query('update public.agno_donem_loglari set guncelleme_sayisi = 301 where oturum=$1', [id(1)]);
        assert.equal((await dersler(1, liste(1))).hata, 'cok_fazla');

        const sayac = () => db.query(`select yeni_oturum, ders_notu from public.agno_gunluk_sayac where gun = ${BUGUN}`).then(r => r.rows[0]);
        assert.deepEqual(await sayac(), { yeni_oturum: 1, ders_notu: 300 });

        // Yoğun gün: 29.999 ziyaretten sonra bile yeni ziyaret kabul edilir; 30.000'de durur
        await db.query(`update public.agno_gunluk_sayac set yeni_oturum = 29999 where gun = ${BUGUN}`);
        assert.deepEqual(await ozet(2), { basarili: true });
        assert.equal((await ozet(3)).hata, 'cok_fazla');
        assert.deepEqual(await ozet(2), { basarili: true }, 'sınır dolsa da mevcut ziyaret güncellenebilir');

        // Günlük ders notu sınırı 1.500.000
        await db.query(`update public.agno_gunluk_sayac set ders_notu = 1499950 where gun = ${BUGUN}`);
        assert.equal((await dersler(2, liste(51))).hata, 'cok_fazla');
        assert.deepEqual(await dersler(2, liste(50)), { basarili: true, adet: 50 });

        // Boyut bütçesi: tablo 100 MB'a ulaşınca yeni kayıt durur
        assert.match(fs.readFileSync('migrations/020_agno_istatistik_sinirlari.sql', 'utf8'), />= 100 \* 1024 \* 1024/);
        assert.equal((await db.query('select public._agno_istatistik_dolu() r')).rows[0].r, false);
        await db.query(`update public.agno_gunluk_sayac set yeni_oturum = 0, ders_notu = 0 where gun = ${BUGUN}`);
        await db.exec("create or replace function public._agno_istatistik_dolu() returns boolean language sql stable as $$ select true $$");
        assert.equal((await ozet(50)).hata, 'cok_fazla');
        assert.equal((await dersler(2, liste(1))).hata, 'cok_fazla');
        assert.deepEqual(await ozet(2), { basarili: true }, 'özet güncellemesi yeni yer açmadığı için sürer');

        const yetki = (await db.query(`select has_table_privilege('anon','public.agno_gunluk_sayac','select') s,
            has_table_privilege('anon','public.agno_donem_loglari','select') l,
            has_function_privilege('anon','public._agno_istatistik_dolu()','execute') ic,
            has_function_privilege('anon','public.agno_ders_notlari_kaydet(uuid,text,jsonb)','execute') f`)).rows[0];
        assert.deepEqual(yetki, { s: false, l: false, ic: false, f: true });
    } finally { await db.close(); }
});

test('020: kompakt saklama satır-başına-ders düzeninden en az 8 kat küçük', async () => {
    const { db, ozet, dersler, uygula } = await kur();
    try {
        const liste = Array.from({ length: 40 }, (_, i) => d(`MM${1000 + i}`, ['AA', 'BA', 'BB', 'CB', 'CC', 'DC', 'FF'][i % 7], { yariyil: 1 + Math.floor(i / 6) }));
        for (let n = 1; n <= 150; n++) { await ozet(n); await dersler(n, liste); }
        const eski = Number((await db.query("select pg_total_relation_size('public.agno_ders_notlari') b")).rows[0].b);
        await uygula();
        await db.exec('vacuum full public.agno_donem_loglari');
        const yeni = Number((await db.query("select sum(pg_column_size(dersler)) b from public.agno_donem_loglari")).rows[0].b);
        assert.ok(eski / yeni >= 8, `oran ${(eski / yeni).toFixed(1)}`);
    } finally { await db.close(); }
});

test('İstemcinin ders notu sınırı sunucuyla aynı; kayıt hatası hesabı etkilemez', async () => {
    const { transkriptHesapla, transkriptDersNotlari } = await import('../src/scripts/modules/transcript-core.mjs');
    const donemler = Array.from({ length: 10 }, (_, y) => ({ dersler: Array.from({ length: 30 }, (_, i) => ({ ad: `D${y}-${i}`, kredi: 3, not: 'BB', anahtar: `K${y}X${i}` })) }));
    assert.equal(transkriptDersNotlari(transkriptHesapla({ donemler })).length, 200);
    // Sunucunun kabul etmeyeceği anahtar tek başına ayıklanır, diğerleri gider
    const karisik = transkriptDersNotlari(transkriptHesapla({ donemler: [{ dersler: [
        { ad: 'A', kredi: 3, not: 'BB', anahtar: 'MM1001' }, { ad: 'B', kredi: 3, not: 'BB', anahtar: 'X'.repeat(30) }] }] }));
    assert.deepEqual(karisik.map(x => x.anahtar), ['MM1001']);
    const sql = fs.readFileSync('migrations/020_agno_istatistik_sinirlari.sql', 'utf8');
    assert.match(sql, /if v_adet > 200 then/); assert.match(sql, /\{2,24\}/);
    const istemci = fs.readFileSync('src/scripts/modules/transcript.mjs', 'utf8');
    const govde = istemci.slice(istemci.indexOf('function istatistikPlanla'), istemci.indexOf('// ---------- Çizim'));
    assert.match(govde, /try \{[\s\S]+\} catch \(hata\) \{ \/\* istatistik arayüzü etkilemez \*\/ \}/);
    assert.ok(!/mesajGoster|alert\(|innerHTML/.test(govde));
});
