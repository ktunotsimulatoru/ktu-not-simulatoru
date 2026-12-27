const fs = require('node:fs');
const path = require('node:path');
const { META_CSP, SCRIPT_ORIGIN_CSP } = require('./security-config.cjs');
const { ozellikleriOku, OZELLIK_ADLARI } = require('./ozellikler.cjs');
const templateRoot = path.resolve(__dirname, '../src/templates');

// {{#if ad}} ... {{else}} ... {{/if}} ve {{#if !ad}} ... {{/if}} bloklarını
// src/ozellikler.json değerlerine göre açar. İç içe bloklar içten dışa çözülür.
const KOSUL = /\{\{#if (!?)([a-zA-Z]+)\}\}((?:(?!\{\{#if )[\s\S])*?)\{\{\/if\}\}/;
function kosullariCoz(source, ozellikler) {
    let html = source;
    for (let m = html.match(KOSUL); m; m = html.match(KOSUL)) {
        const [tum, degil, ad, govde] = m;
        if (!OZELLIK_ADLARI.includes(ad)) throw new Error(`Bilinmeyen özellik anahtarı: ${ad}`);
        const parcalar = govde.split('{{else}}');
        if (parcalar.length > 2) throw new Error(`Birden fazla {{else}}: ${ad}`);
        const acik = degil ? !ozellikler[ad] : ozellikler[ad];
        html = html.slice(0, m.index) + (acik ? parcalar[0] : (parcalar[1] || '')) + html.slice(m.index + tum.length);
    }
    if (/\{\{(?:#if|else|\/if)/.test(html)) throw new Error('Kapatılmamış özellik bloğu');
    return html;
}

function renderPage(source, stack = [], active = '', ozellikler = ozellikleriOku()) {
    const rendered = kosullariCoz(source, ozellikler).replace(/\{\{> ([a-z0-9-]+)(?: active=([a-zA-Z0-9]+))?\}\}/g, (_, name, selected) => {
        if (stack.includes(name)) throw new Error(`Döngülü şablon: ${name}`);
        return renderPage(fs.readFileSync(path.join(templateRoot, name + '.html'), 'utf8'), [...stack, name], selected || active, ozellikler);
    }).replace(/\{\{active:([a-zA-Z0-9]+)\}\}/g, (_, id) => id === active ? ' active' : '');
    if (/\{\{(?:>|active:)/.test(rendered)) throw new Error('Geçersiz şablon ifadesi');
    if (stack.length) return rendered;
    if (!/<head\b/i.test(rendered)) throw new Error('Sayfada head bulunamadı');
    // Üyelik arayüzü CSS ile ilk boyamada doğru görünsün diye durum <html> üzerinde gelir;
    // account.mjs aynı işareti çalışma anında günceller.
    return rendered.replace(/<html\b([^>]*)>/i, (etiket, nitelikler) => /data-uyelik=/.test(nitelikler) ? etiket
        : `<html${nitelikler} data-uyelik="${ozellikler.uyelik ? 'acik' : 'kapali'}">`).replace(/(<meta\s+charset=[^>]+>)/i,
        `$1\n    <meta http-equiv="Content-Security-Policy" content="${META_CSP}">\n    <meta http-equiv="Content-Security-Policy" content="${SCRIPT_ORIGIN_CSP}">`);
}
module.exports = { renderPage, kosullariCoz };
