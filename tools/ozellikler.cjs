// Yayındaki özellik anahtarlarının tek kaynağı: src/ozellikler.json.
// Şablonlar ({{#if notKutusu}} ... {{else}} ... {{/if}}), derleme ve tarayıcı
// paketi (__NK_OZELLIKLER__) aynı değerleri buradan okur.
const fs = require('node:fs');
const path = require('node:path');
const dosya = path.resolve(__dirname, '../src/ozellikler.json');
const BILINEN = ['notKutusu', 'uyelik'];

function ozellikleriOku() {
    const ham = JSON.parse(fs.readFileSync(dosya, 'utf8'));
    const sonuc = {};
    for (const ad of BILINEN) {
        if (typeof ham[ad] !== 'boolean') throw new Error(`src/ozellikler.json: "${ad}" true/false olmalı`);
        sonuc[ad] = ham[ad];
    }
    // Not Kutusu üyeliğe bağlıdır; üyelik kapalıyken açık kalamaz.
    if (sonuc.notKutusu && !sonuc.uyelik) throw new Error('src/ozellikler.json: notKutusu için uyelik de true olmalı');
    return Object.freeze(sonuc);
}
module.exports = { ozellikleriOku, OZELLIK_ADLARI: BILINEN };
