const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('Duyuru rengi panelde seçilir, içerikte taşınır ve sitede yalnız bilinen renkler uygulanır', () => {
    const site = fs.readFileSync('src/scripts/modules/announcements.mjs', 'utf8');
    const panel = fs.readFileSync('src/scripts/admin-panel.js', 'utf8');
    const html = fs.readFileSync('src/pages/panel-mtas-7f5t.html', 'utf8');
    const css = fs.readFileSync('src/styles/style.css', 'utf8'), adminCss = fs.readFileSync('src/styles/admin.css', 'utf8');
    const liste = kaynak => JSON.parse(kaynak.match(/const DUYURU_RENKLERI = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
    const renkler = liste(site);
    assert.deepEqual(liste(panel), renkler);
    const secenekler = [...html.slice(html.indexOf('id="duyuru-renk"')).split('</select>')[0].matchAll(/<option value="([a-z]*)"/g)].map(m => m[1]);
    assert.deepEqual(secenekler, ['', ...renkler]);
    for (const renk of renkler) {
        assert.ok(css.includes(`.duyuru-bandi.duyuru-renk-${renk} {`), renk);
        assert.ok(css.includes(`[data-theme="dark"] .duyuru-bandi.duyuru-renk-${renk} {`), renk);
        assert.ok(adminCss.includes(`.don-renk-${renk} {`), renk);
    }
    // Sitedeki ayrıştırıcı panelin ürettiği biçimi okur; bilinmeyen değer varsayılana düşer
    const govde = site.slice(site.indexOf('function duyuruRengi'), site.indexOf('async function dinamikDuyurulariYukle'));
    const duyuruRengi = new Function('DUYURU_RENKLERI', govde + '; return duyuruRengi;')(renkler);
    assert.equal(duyuruRengi('<p class="duyuru-alt-metin" data-renk="yesil">Metin</p>'), 'yesil');
    assert.equal(duyuruRengi('<p class="duyuru-alt-metin">Metin</p>'), '');
    assert.equal(duyuruRengi('<p class="duyuru-alt-metin" data-renk="pembe">x</p>'), '');
    assert.equal(duyuruRengi('<p class="duyuru-alt-metin" data-renk="x onload=1">x</p>'), '');
    assert.equal(duyuruRengi(null), '');
    assert.ok(panel.includes('data-renk="${renk}"'));
    assert.match(panel, /function duyuruSimgeEkle/);
    assert.ok(html.includes('id="duyuru-simge-dugmeleri"'));
});
