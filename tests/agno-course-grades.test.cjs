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

test('019 migrationı ders notlarını oturuma bağlı kaydeder, doğrular ve 5 transkript eşiğiyle özetler', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
        await db.exec(SEMA);
        await db.exec(fs.readFileSync('migrations/018_agno_donem_istatistik.sql', 'utf8'));
        const migration = fs.readFileSync('migrations/019_agno_ders_notlari.sql', 'utf8');
        await db.exec(migration); await db.exec(migration);
        const oturumAc = (n, plan = PLAN) => db.query('select public.agno_donem_log_kaydet($1,$2,2,10,2.5,30,$3,0,0,0,0,null,false)', [id(n), plan, [2.5, 2.5]]);
        const kaydet = (n, dersler, plan = PLAN) => db.query('select public.agno_ders_notlari_kaydet($1,$2,$3::jsonb) r', [id(n), plan, JSON.stringify(dersler)]).then(r => r.rows[0].r);
        const d = (anahtar, harf, ek = {}) => ({ anahtar, yariyil: 1, deneme: 1, harf, onceki: null, ...ek });

        // Oturumu olmayan kayıt reddedilir
        assert.equal((await kaydet(99, [d('MM1001', 'AA')])).hata, 'gecersiz_oturum');
        for (let n = 1; n <= 6; n++) await oturumAc(n, n === 6 ? ESKI_PLAN : PLAN);
        // Termodinamik: 6 transkript (biri eski planda), 3'ü ilk alışta kalıyor; biri tekrar edip geçiyor
        await kaydet(1, [d('MM2001', 'FF'), d('MM2001', 'CC', { yariyil: 2, deneme: 2, onceki: 'FF' }), d('MM1001', 'AA'), d('yuva:5.8', 'BB', { yariyil: 5 })]);
        await kaydet(2, [d('MM2001', 'FD'), d('MM1001', 'BA'), d('yuva:5.8', 'CC', { yariyil: 5 })]);
        await kaydet(3, [d('MM2001', 'DD'), d('MM1001', 'BB')]);
        await kaydet(4, [d('MM2001', 'DC'), d('MM1001', 'CB')]);
        await kaydet(5, [d('MM2001', 'BB'), d('MM2001', 'BA', { yariyil: 3, deneme: 2, onceki: 'BB' }), d('MM1001', 'CC')]);
        await kaydet(6, [d('MM2001', 'AA'), d('yuva:5.8', 'FF', { yariyil: 5 })], ESKI_PLAN);
        // Yeniden gönderim eskisinin yerine geçer, çoğaltmaz
        assert.deepEqual(await kaydet(6, [d('MM2001', 'AA'), d('yuva:5.8', 'FF', { yariyil: 5 })], ESKI_PLAN), { basarili: true, adet: 2 });
        assert.equal((await db.query('select count(*)::int n from public.agno_ders_notlari')).rows[0].n, 16);

        for (const kotu of [[d('MM1001', 'XX')], [d('a b', 'AA')], [d('MM1001', 'AA', { yariyil: 0 })], [d('MM1001', 'AA', { deneme: 21 })], [d('MM1001', 'AA', { onceki: 'ZZ' })], ['metin'], Array(401).fill(d('MM1001', 'AA'))])
            assert.equal((await kaydet(1, kotu)).hata, 'gecersiz_dersler');
        assert.equal((await kaydet(1, [d('MM1001', 'AA')], '../x')).hata, 'gecersiz_plan');
        assert.equal((await db.query('select count(*)::int n from public.agno_ders_notlari where oturum=$1', [id(1)])).rows[0].n, 4, 'hatalı gönderim mevcut kaydı silmemeli');

        await assert.rejects(db.query("select public.admin_agno_ders_ozeti('yanlis')"), /yetkisiz/);
        const liste = (await db.query("select public.admin_agno_ders_ozeti('test-admin') r")).rows[0].r;
        assert.deepEqual(liste.bolumler, [{ fakulte: 'muhendislik', bolum: 'makine-muhendisligi', transkript: 6, not_sayisi: 16 }]);

        const o = (await db.query("select public.admin_agno_ders_ozeti('test-admin','muhendislik','makine-muhendisligi') r")).rows[0].r;
        assert.equal(o.transkript, 6); assert.equal(o.en_az, 5);
        // MM2001 (6 transkript) ve MM1001 (5) görünür; seçmeli yuvası plan başına 2 ve 1 transkript olduğu için gizli
        assert.deepEqual(o.dersler.map(x => x.ders_anahtari), ['MM2001', 'MM1001']); assert.equal(o.gizlenen, 2);
        const termo = o.dersler[0];
        assert.equal(termo.transkript, 6); assert.equal(termo.not_sayisi, 8); assert.equal(termo.ilk_alis, 6);
        assert.equal(termo.ilk_alista_kalan, 3); assert.equal(termo.kalan, 3); assert.equal(termo.dc, 1);
        assert.equal(termo.tekrar, 2); assert.equal(termo.yukseltme, 1);
        assert.deepEqual(termo.dagilim, { FF: 1, CC: 1, FD: 1, DD: 1, DC: 1, BB: 1, BA: 1, AA: 1 });
        // (0+2+0.5+1+1.5+3+3.5+4)/8 = 1.94
        assert.equal(Number(termo.ort_katsayi), 1.94);
        // Eşik 5'in altına indirilemez
        assert.equal((await db.query("select public.admin_agno_ders_ozeti('test-admin','muhendislik','makine-muhendisligi',null,1) r")).rows[0].r.dersler.length, 2);

        // Oturum silinince notları da gider; tablo dışarıya kapalı
        await db.query('delete from public.agno_donem_loglari where oturum=$1', [id(1)]);
        assert.equal((await db.query('select count(*)::int n from public.agno_ders_notlari where oturum=$1', [id(1)])).rows[0].n, 0);
        const yetki = (await db.query(`select has_table_privilege('anon','public.agno_ders_notlari','select') s,
            has_table_privilege('authenticated','public.agno_ders_notlari','select') a,
            has_function_privilege('anon','public.agno_ders_notlari_kaydet(uuid,text,jsonb)','execute') f`)).rows[0];
        assert.deepEqual(yetki, { s: false, a: false, f: true });
    } finally { await db.close(); }
});

test('İstemci yalnızca plandaki derslerin notlarını, ders adı olmadan gönderir', async () => {
    const { transkriptHesapla, transkriptDersNotlari } = await import('../src/scripts/modules/transcript-core.mjs');
    const r = transkriptHesapla({ donemler: [
        { dersler: [{ ad: 'Termodinamik', kredi: 4, not: 'FF', anahtar: 'MM2001' }, { ad: 'Kendi yazdığım ders', kredi: 3, not: 'AA' },
            { ad: 'Teknik Seçmeli - I', kredi: 3, not: 'BB', anahtar: 'yuva:1.3' }, { ad: 'Statik', kredi: 3, not: '', anahtar: 'MM1001' },
            { ad: 'Dinamik', kredi: 3, not: 'AA', anahtar: 'MM1002', pasif: true }] },
        { dersler: [{ ad: 'termodinamik', kredi: 4, not: 'CB' }] }   // adını elle yazdığı tekrar, plandaki derse bağlanır
    ] });
    assert.deepEqual(transkriptDersNotlari(r), [
        { anahtar: 'MM2001', yariyil: 1, deneme: 1, harf: 'FF', onceki: null },
        { anahtar: 'yuva:1.3', yariyil: 1, deneme: 1, harf: 'BB', onceki: null },
        { anahtar: 'MM2001', yariyil: 2, deneme: 2, harf: 'CB', onceki: 'FF' }
    ]);
    const istemci = fs.readFileSync('src/scripts/modules/transcript.mjs', 'utf8');
    assert.match(istemci, /rpc\('agno_ders_notlari_kaydet'/);
    assert.match(istemci, /govde\.p_plan_kimligi \? transkriptDersNotlari\(sonuc\) : \[\]/, 'plan yokken ders notu gönderilmemeli');
    const panel = fs.readFileSync('src/scripts/admin-panel.js', 'utf8'), html = fs.readFileSync('src/pages/panel-mtas-7f5t.html', 'utf8');
    assert.match(panel, /rpc\('admin_agno_ders_ozeti'/); assert.ok(html.includes('id="agno-ders-icerik"'));
    const gizlilik = fs.readFileSync('src/pages/gizlilik-politikasi.html', 'utf8');
    assert.equal(gizlilik.split('o plandaki derslere girdiğiniz harf notları').length - 1, 2, 'gizlilik politikasının iki sürümü de güncel olmalı');
});
