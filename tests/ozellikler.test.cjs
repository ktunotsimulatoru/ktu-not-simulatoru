const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { renderPage, kosullariCoz } = require('../tools/templates.cjs');

const KAPALI = { notKutusu: false, uyelik: false };
const ACIK = { notKutusu: true, uyelik: true };
const sayfa = ad => fs.readFileSync(`src/pages/${ad}.html`, 'utf8');

test('Özellik blokları iç içe ve else ile doğru açılır', () => {
    const kaynak = 'a{{#if uyelik}}U{{#if !notKutusu}}x{{/if}}{{else}}N{{/if}}b';
    assert.equal(kosullariCoz(kaynak, { uyelik: true, notKutusu: false }), 'aUxb');
    assert.equal(kosullariCoz(kaynak, KAPALI), 'aNb');
    assert.throws(() => kosullariCoz('{{#if yok}}x{{/if}}', KAPALI), /Bilinmeyen/);
    assert.throws(() => kosullariCoz('{{#if uyelik}}x', KAPALI), /Kapatılmamış/);
});

test('Not Kutusu ve üyelik kapalıyken hesaplama sayfalarında bağlantı ve giriş arayüzü yok', () => {
    for (const ad of ['harf-notu-hesaplama', 'final-notu-hesaplama', 'gecme-senaryolari-hesaplama', 'gano-hesaplama', 'donem-ortalamasi-hesaplama']) {
        const html = renderPage(sayfa(ad), [], '', KAPALI);
        assert.ok(!html.includes('not-kutusu.html'), ad);
        assert.ok(!html.includes('id="hesapButonu"'), ad);
        assert.ok(!html.includes('agno-kayit-alani'), ad);
        assert.ok(!/Not Kutusu/.test(html), ad);
        assert.ok(html.includes('data-uyelik="kapali"'), ad);
    }
    const harf = renderPage(sayfa('harf-notu-hesaplama'), [], '', KAPALI);
    assert.ok(harf.includes('<link rel="canonical" href="https://www.ktunotsimulatoru.com/">'));
    assert.ok(!harf.includes('geri-don-btn'));
});

test('Özellikler tekrar açıldığında eski arayüz geri gelir', () => {
    const html = renderPage(sayfa('harf-notu-hesaplama'), [], '', ACIK);
    assert.ok(html.includes('href="not-kutusu.html"'));
    assert.ok(html.includes('id="hesapButonu"'));
    assert.ok(html.includes('agno-kayit-alani'));
    assert.ok(html.includes('data-uyelik="acik"'));
    const kosullar = renderPage(sayfa('kullanim-kosullari'), [], '', ACIK);
    assert.match(kosullar, /Kullanım Koşulları ve Üyelik Sözleşmesi/);
});

test('Üyelik kapalıyken yasal metinler üyelik ve Not Kutusu anlatmaz', () => {
    for (const ad of ['kullanim-kosullari', 'gizlilik-politikasi']) {
        const html = renderPage(sayfa(ad), [], '', KAPALI);
        assert.ok(!/Not Kutusu|Üye hesabı|Beni hatırla|Üyelik Sözleşmesi/i.test(html), ad);
    }
});

test('Yayındaki özellik dosyası geçerlidir', () => {
    const { ozellikleriOku } = require('../tools/ozellikler.cjs');
    const o = ozellikleriOku();
    assert.equal(typeof o.notKutusu, 'boolean');
    assert.equal(typeof o.uyelik, 'boolean');
});
