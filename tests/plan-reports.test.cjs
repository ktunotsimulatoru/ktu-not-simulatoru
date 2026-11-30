const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const SEMA = `
    create role anon; create role authenticated;
    create function public._admin_token_gecerli_mi(t text) returns boolean language sql as $$select t='test-admin'$$;
`;
const bildir = (db, a) => db.query('select public.plan_hatasi_bildir($1,$2,$3,$4,$5,$6) r',
    [a.fakulte ?? 'Mühendislik Fakültesi', a.bolum ?? 'Makina Mühendisliği', a.plan ?? 'muhendislik--makine-muhendisligi--2024-2025', a.planAdi ?? '2024-2025', a.tur ?? 'kredi', a.aciklama]).then(r => r.rows[0].r);

test('017 migrationı plan hata bildirimlerini kurar: doğrulama, tekrar, sınır ve yönetici işlemleri', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
        await db.exec(SEMA);
        const migration = fs.readFileSync('migrations/017_plan_hata_bildirimleri.sql', 'utf8');
        await db.exec(migration); await db.exec(migration);   // yeniden uygulanabilir

        assert.deepEqual(await bildir(db, { aciklama: '  Termodinamik   3 değil 4 kredi olmalı.  ' }), { basarili: true });
        // Aynı bildirim 24 saat içinde ikinci kez kaydedilmez
        assert.deepEqual(await bildir(db, { aciklama: 'Termodinamik 3 değil 4 kredi olmalı.' }), { basarili: true, tekrar: true });
        assert.equal((await bildir(db, { aciklama: 'kısa' })).hata, 'gecersiz_aciklama');
        assert.equal((await bildir(db, { aciklama: 'x'.repeat(1001) })).hata, 'gecersiz_aciklama');
        assert.equal((await bildir(db, { tur: 'uydurma', aciklama: 'Geçerli uzunlukta açıklama.' })).hata, 'gecersiz_tur');
        assert.equal((await bildir(db, { plan: '../../etc', aciklama: 'Geçerli uzunlukta açıklama.' })).hata, 'gecersiz_plan');
        // Listede olmayan bölüm: plan kimliği olmadan da bildirilebilir
        assert.deepEqual(await db.query("select public.plan_hatasi_bildir('Diğer','Diğer',null,null,'bolum_yok','Adli Bilimler bölümü listede yok.') r").then(r => r.rows[0].r), { basarili: true });

        const satir = (await db.query('select fakulte,bolum,plan_kimligi,tur,aciklama,durum from public.plan_hata_bildirimleri order by olusturulma_tarihi')).rows;
        assert.equal(satir.length, 2);
        assert.equal(satir[0].aciklama, 'Termodinamik 3 değil 4 kredi olmalı.');
        assert.equal(satir[1].plan_kimligi, null);

        // Yönetici: listeleme yetki ister, kapatma durumu değiştirir
        await assert.rejects(db.query("select public.admin_plan_bildirim_listele('yanlis')"), /yetkisiz/);
        const liste = (await db.query("select public.admin_plan_bildirim_listele('test-admin','acik',25,0) r")).rows[0].r;
        assert.equal(liste.toplam, 2); assert.equal(liste.acik, 2); assert.equal(liste.satirlar.length, 2);
        const id = liste.satirlar[0].id;
        assert.equal((await db.query('select public.admin_plan_bildirim_kapat($1,$2,$3) r', ['yanlis', id, null])).rows[0].r.hata, 'yetkisiz');
        assert.deepEqual((await db.query('select public.admin_plan_bildirim_kapat($1,$2,$3) r', ['test-admin', id, 'düzeltildi'])).rows[0].r, { basarili: true });
        assert.equal((await db.query('select public.admin_plan_bildirim_kapat($1,$2,$3) r', ['test-admin', id, null])).rows[0].r.hata, 'bulunamadi');
        const sonra = (await db.query("select public.admin_plan_bildirim_listele('test-admin','acik',25,0) r")).rows[0].r;
        assert.equal(sonra.toplam, 1); assert.equal(sonra.acik, 1);

        // Saatlik genel sınır: 60 bildirimden sonra reddedilir
        await db.exec(`insert into public.plan_hata_bildirimleri(tur,aciklama) select 'diger','Sınır testi bildirimi '||g from generate_series(1,60) g`);
        assert.equal((await bildir(db, { aciklama: 'Sınır dolduktan sonra gelen bildirim.' })).hata, 'cok_fazla');

        // Tabloya doğrudan erişim kapalı; bildirme anonim role açık
        const yetki = (await db.query(`select has_table_privilege('anon','public.plan_hata_bildirimleri','select') s,
            has_table_privilege('anon','public.plan_hata_bildirimleri','insert') i,
            has_function_privilege('anon','public.plan_hatasi_bildir(text,text,text,text,text,text)','execute') f`)).rows[0];
        assert.deepEqual(yetki, { s: false, i: false, f: true });
    } finally { await db.close(); }
});

test('Plan bildirimi formu sayfada, yönetici listesi panelde bağlı', () => {
    const sablon = fs.readFileSync('src/templates/calculators.html', 'utf8');
    for (const id of ['tr-bildir-ac', 'tr-bildir-form', 'tr-bildir-fakulte', 'tr-bildir-bolum', 'tr-bildir-plan', 'tr-bildir-tur', 'tr-bildir-aciklama', 'tr-bildir-mesaj'])
        assert.ok(sablon.includes(`id="${id}"`), id);
    const js = fs.readFileSync('src/scripts/modules/transcript.mjs', 'utf8');
    assert.match(js, /rpc\('plan_hatasi_bildir'/);
    // Formdaki sorun türleri veritabanındaki izinli türlerle aynı olmalı
    const sql = fs.readFileSync('migrations/017_plan_hata_bildirimleri.sql', 'utf8');
    const izinli = sql.match(/tur in \(([^)]+)\)/)[1].split(',').map(s => s.trim().replace(/'/g, '')).sort();
    const formdaki = [...sablon.slice(sablon.indexOf('id="tr-bildir-tur"')).split('</select>')[0].matchAll(/<option value="([a-z_]+)"/g)].map(m => m[1]).sort();
    assert.deepEqual(formdaki, izinli);
    const panel = fs.readFileSync('src/pages/panel-mtas-7f5t.html', 'utf8'), admin = fs.readFileSync('src/scripts/admin-panel.js', 'utf8');
    assert.ok(panel.includes('id="plan-bildirim-icerik"'));
    assert.match(admin, /rpc\('admin_plan_bildirim_listele'/); assert.match(admin, /rpc\('admin_plan_bildirim_kapat'/);
    for (const tur of izinli) assert.ok(admin.includes(tur + ':'), tur);
});
