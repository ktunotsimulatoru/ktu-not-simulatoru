const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const SEMA = `
    create role anon; create role authenticated;
    create function public._admin_token_gecerli_mi(t text) returns boolean language sql as $$select t='test-admin'$$;
`;
const SQL = 'select public.agno_donem_log_kaydet($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) r';
const kaydet = (db, a) => db.query(SQL, [a.oturum, a.plan ?? null, a.yariyil ?? 2, a.ders ?? 10, a.agno ?? 2.5, a.kredi ?? 30,
    a.anolar ?? [2.4, 2.6], a.tekrar ?? 0, a.yukseltme ?? 0, a.kalan ?? 0, a.pasif ?? 0, a.hedef ?? null, a.mobil ?? false]).then(r => r.rows[0].r);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('018 migrationı dönem dönem AGNO istatistiğini kurar: kayıt, güncelleme, doğrulama ve özet', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
        await db.exec(SEMA);
        const migration = fs.readFileSync('migrations/018_agno_donem_istatistik.sql', 'utf8');
        await db.exec(migration); await db.exec(migration);

        const makina = 'muhendislik--makine-muhendisligi--2024-2025';
        assert.deepEqual(await kaydet(db, { oturum: id(1), plan: makina, agno: 1.5, anolar: [1.4, 1.6], tekrar: 2, kalan: 1, mobil: true }), { basarili: true });
        // Aynı oturum yeni satır açmaz, son hali yazar
        assert.deepEqual(await kaydet(db, { oturum: id(1), plan: makina, agno: 1.9, anolar: [1.4, 2.4], tekrar: 2, yukseltme: 1, kalan: 1, mobil: true, hedef: 2.5 }), { basarili: true });
        await kaydet(db, { oturum: id(2), plan: makina, agno: 3.2, anolar: [3.0, null, 3.4], yariyil: 2, pasif: 3 });
        await kaydet(db, { oturum: id(3), agno: 2.6, anolar: [2.6], yariyil: 1 });   // elle giriş
        const satir = (await db.query('select count(*)::int n from public.agno_donem_loglari')).rows[0].n;
        assert.equal(satir, 3);
        const ilk = (await db.query('select fakulte,bolum,agno::float agno,yukseltme_sayi from public.agno_donem_loglari where oturum=$1', [id(1)])).rows[0];
        assert.deepEqual(ilk, { fakulte: 'muhendislik', bolum: 'makine-muhendisligi', agno: 1.9, yukseltme_sayi: 1 });

        for (const [alan, deger] of [['agno', 4.5], ['agno', -1], ['kredi', 0], ['yariyil', 0], ['yariyil', 21], ['ders', 0], ['hedef', 9], ['anolar', [5]], ['anolar', Array(21).fill(2)]])
            assert.equal((await kaydet(db, { oturum: id(9), [alan]: deger })).hata, 'gecersiz_deger', alan);
        assert.equal((await kaydet(db, { oturum: id(9), plan: '../../x' })).hata, 'gecersiz_plan');
        assert.equal((await kaydet(db, { oturum: id(9), plan: 'tek-parca' })).hata, 'gecersiz_plan');
        assert.equal((await kaydet(db, { oturum: null })).hata, 'gecersiz_oturum');
        assert.equal((await db.query('select count(*)::int n from public.agno_donem_loglari')).rows[0].n, 3);

        await assert.rejects(db.query("select public.admin_agno_donem_ozeti('yanlis')"), /yetkisiz/);
        const o = (await db.query("select public.admin_agno_donem_ozeti('test-admin', null) r")).rows[0].r;
        assert.equal(o.toplam, 3); assert.equal(o.planli, 2); assert.equal(o.elle, 1); assert.equal(o.mobil, 1);
        assert.equal(Number(o.ort_agno), 2.57); assert.equal(o.iki_alti, 1);
        assert.equal(o.tekrar_kullanan, 1); assert.equal(o.yukseltme_kullanan, 1); assert.equal(o.kalan_dersi_olan, 1);
        assert.equal(o.pasif_kullanan, 1); assert.equal(o.hedef_giren, 1); assert.equal(Number(o.ort_hedef), 2.5);
        const aralik = Object.fromEntries(o.agno_dagilimi.map(x => [x.aralik, x.adet]));
        assert.equal(aralik['1.80–1.99'], 1); assert.equal(aralik['2.50–2.99'], 1); assert.equal(aralik['3.00–3.49'], 1);
        assert.equal(o.agno_dagilimi.reduce((t, x) => t + x.adet, 0), 3);
        // 1. yarıyıl: 1.4, 3.0, 2.6 -> 2.33 ; 2. yarıyıl: yalnız 2.4 (null atlanır) ; 3. yarıyıl: 3.4
        assert.deepEqual(o.yariyil_anolari.map(y => [y.yariyil, y.adet, Number(y.ort_ano)]), [[1, 3, 2.33], [2, 1, 2.4], [3, 1, 3.4]]);
        assert.deepEqual(o.bolumler.map(b => [b.bolum, b.adet, Number(b.ort_agno), b.tekrar_kullanan]), [['makine-muhendisligi', 2, 2.55, 1]]);
        assert.deepEqual(o.planlar, [{ plan_kimligi: makina, adet: 2 }]);
        // Tarih filtresi: eski kayıt dışarıda kalır
        await db.exec(`update public.agno_donem_loglari set guncelleme_tarihi = now() - interval '40 days' where oturum = '${id(3)}'`);
        assert.equal((await db.query("select public.admin_agno_donem_ozeti('test-admin', 30) r")).rows[0].r.toplam, 2);

        const yetki = (await db.query(`select has_table_privilege('anon','public.agno_donem_loglari','select') s,
            has_table_privilege('anon','public.agno_donem_loglari','insert') i,
            has_function_privilege('anon','public.agno_donem_log_kaydet(uuid,text,integer,integer,numeric,numeric,numeric[],integer,integer,integer,integer,numeric,boolean)','execute') f`)).rows[0];
        assert.deepEqual(yetki, { s: false, i: false, f: true });
    } finally { await db.close(); }
});

test('Panelde dönem dönem AGNO sekmesi hızlı hesap sekmesinden ayrı ve bağlı', () => {
    const html = fs.readFileSync('src/pages/panel-mtas-7f5t.html', 'utf8'), js = fs.readFileSync('src/scripts/admin-panel.js', 'utf8');
    assert.ok(html.includes('id="bolum-agnodonem"')); assert.ok(html.includes('data-nk-click-arg0="agnodonem"'));
    assert.ok(html.includes('ANO Ders Analizi (Hızlı hesap)'));
    assert.match(js, /rpc\('admin_agno_donem_ozeti'/); assert.match(js, /bolum === 'agnodonem'\) agnoDonemOzetiYukle\(\)/);
    // İstemcinin gönderdiği parametreler veritabanı fonksiyonunun parametreleriyle aynı
    const sql = fs.readFileSync('migrations/018_agno_donem_istatistik.sql', 'utf8');
    const beklenen = [...sql.slice(sql.indexOf('function public.agno_donem_log_kaydet('), sql.indexOf('returns jsonb')).matchAll(/\b(p_[a-z_]+)\b/g)].map(m => m[1]).sort();
    const istemci = fs.readFileSync('src/scripts/modules/transcript.mjs', 'utf8');
    const govde = istemci.slice(istemci.indexOf('function istatistikPlanla'), istemci.indexOf('// ---------- Çizim'));
    assert.deepEqual([...new Set([...govde.matchAll(/\b(p_[a-z_]+):/g)].map(m => m[1]))]
        .filter(ad => ad !== 'p_dersler')   // 019'daki ayrı ders notu fonksiyonuna ait
        .sort(), beklenen);
});
