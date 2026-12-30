const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { renderPage } = require('./templates.cjs');
const { verifyFiles } = require('./verify-dist.cjs');
const { ozellikleriOku } = require('./ozellikler.cjs');
const root = path.resolve(__dirname, '..');
const dist = path.resolve(root, 'dist');

function collect(directory, prefix = '') {
    const files = new Map();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new Error(`Sembolik bağlantı yayınlanamaz: ${entry.name}`);
        const name = prefix + entry.name;
        if (entry.isDirectory()) {
            for (const [key, value] of collect(path.join(directory, entry.name), name + '/')) files.set(key, value);
        } else files.set(name, fs.readFileSync(path.join(directory, entry.name)));
    }
    return files;
}

function contentHash(data) {
    return crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);
}

function versionHtmlAssets(files) {
    const versions = new Map();
    for (const [name, data] of files) {
        if (/\.(?:js|css)$/i.test(name)) versions.set(name, contentHash(data));
    }
    for (const [name, data] of files) {
        if (!name.endsWith('.html')) continue;
        const html = data.toString().replace(/\b(src|href)=(['"])([^'"?#]+\.(?:js|css))\2/gi,
            (match, attr, quote, url) => {
                if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) return match;
                const target = path.posix.normalize(url.startsWith('/')
                    ? url.slice(1)
                    : path.posix.join(path.posix.dirname(name), url));
                const version = versions.get(target);
                // CDN eski sorgu adresini saklayabilir. Yeni CSS için ayrı bir dosya yolu kullan.
                if (version && target.endsWith('.css')) {
                    const hashed = target.slice(0, -4) + '.' + version + '.css';
                    files.set(hashed, files.get(target));
                    return attr + '=' + quote + url.slice(0, -4) + '.' + version + '.css' + quote;
                }
                return version ? `${attr}=${quote}${url}?v=${version}${quote}` : match;
            });
        files.set(name, Buffer.from(html));
    }
}
// Kapalı bir özelliğin sayfası yayınlanmaz; eski bağlantılar ana sayfaya yönlenir.
function yonlendirmeSayfasi(hedef) {
    return `<!DOCTYPE html>
<html lang="tr">
<head>
    <meta charset="UTF-8">
    <meta name="robots" content="noindex">
    <meta http-equiv="refresh" content="0; url=${hedef}">
    <link rel="canonical" href="https://www.ktunotsimulatoru.com/">
    <title>KTÜ Not Simülatörü</title>
</head>
<body>
    <p>Bu sayfa şu an kullanılmıyor. <a href="${hedef}">Not hesaplama araçlarına git</a>.</p>
</body>
</html>
`;
}

async function main() {
    const ozellikler = ozellikleriOku();
    const files = collect(path.join(root, 'public'));
    function add(name, data) {
        if (files.has(name)) throw new Error(`Çakışan yayın dosyası: ${name}`);
        files.set(name, Buffer.from(data));
    }
    // Özellik kapalıyken yayınlanmayan kaynak sayfalar (kaynak kodu yerinde kalır).
    const kapaliSayfalar = new Set([
        ...(ozellikler.notKutusu ? [] : ['not-kutusu.html']),
        ...(ozellikler.uyelik ? [] : ['profil.html'])
    ]);
    const sayfalar = collect(path.join(root, 'src/pages'));
    for (const [name, data] of sayfalar) {
        if (!name.endsWith('.html')) throw new Error(`Sayfa klasöründe beklenmeyen dosya: ${name}`);
        if (kapaliSayfalar.has(name)) { add(name, renderPage(yonlendirmeSayfasi('index.html'))); continue; }
        // Not Kutusu kapalıyken "Not Hesaplama / Not Kutusu" seçim ekranı yayınlanmaz;
        // ana sayfa doğrudan Harf Notu hesaplayıcısını açar (src/pages/index.html korunur).
        if (name === 'index.html' && !ozellikler.notKutusu) {
            add(name, renderPage(sayfalar.get('harf-notu-hesaplama.html').toString()));
            continue;
        }
        add(name, renderPage(data.toString()));
    }
    if (kapaliSayfalar.size) {
        // Site haritasından kapalı sayfaları ve ana sayfayla aynı içeriği taşıyan harf notu sayfasını çıkar.
        const gizlenecek = [...kapaliSayfalar, ...(ozellikler.notKutusu ? [] : ['harf-notu-hesaplama.html'])];
        const sitemap = files.get('sitemap.xml').toString().replace(/\s*<url>\s*<loc>https:\/\/www\.ktunotsimulatoru\.com\/([^<]+)<\/loc>[\s\S]*?<\/url>/g,
            (blok, sayfa) => gizlenecek.includes(sayfa) ? '' : blok);
        files.set('sitemap.xml', Buffer.from(sitemap));
        // Cloudflare Pages için sunucu tarafı yönlendirme; diğer sunucularda yukarıdaki yönlendirme sayfası çalışır.
        add('_redirects', [...kapaliSayfalar].map(sayfa => `/${sayfa} / 302\n/${sayfa.replace(/\.html$/, '')} / 302`).join('\n') + '\n');
    }
    for (const [source, output, loader] of [
        
        ['src/scripts/not-kutusu.js', 'not-kutusu.min.js', 'js'],
        ['src/scripts/admin-panel.js', 'admin-panel.js', 'js'],
        ['src/scripts/admin-storage.js', 'admin-storage.js', 'js'],
        ['src/scripts/course-code.js', 'course-code.js', 'js'],
        ['src/scripts/modal-accessibility.js', 'modal-accessibility.js', 'js'],
        ['src/scripts/event-bindings.js', 'event-bindings.js', 'js'],
        ['src/scripts/privacy.js', 'privacy.js', 'js'],
        ['src/scripts/theme-boot.js', 'theme-boot.js', 'js'],
        ['src/scripts/dosya-erisim.js', 'dosya-erisim.js', 'js'],
        ['src/scripts/dosya-guvenligi.js', 'dosya-guvenligi.js', 'js'],
        ['src/styles/style.css', 'style.min.css', 'css'],
        ['src/styles/privacy.css', 'privacy.css', 'css'],
        ['src/styles/tier.css', 'tier.css', 'css'],
        ['src/styles/admin.css', 'admin.css', 'css']
    ]) {
        const result = await esbuild.transform(fs.readFileSync(path.join(root, source), 'utf8'), {
            loader, minify: true, target: 'es2020', charset: 'utf8', legalComments: 'none', sourcefile: source
        });
        add(output, result.code);
    }
    const vendorOutputs = new Map();
    for (const [entry, output] of [
        ['src/scripts/tier.mjs', 'tier.js'],
        ['src/scripts/calculator-boot.mjs', 'calculator-boot.js'],
        ['src/scripts/vendor-supabase.mjs', 'vendor-supabase.js'],
        ['src/scripts/vendor-chart.mjs', 'vendor-chart.js']
    ]) {
        const vendor = await esbuild.build({ absWorkingDir: root, entryPoints: [path.join(root, entry)], bundle: true,
            format: 'iife', write: false, minify: true, target: 'es2020', charset: 'utf8', legalComments: 'none' });
        vendorOutputs.set(output, vendor.outputFiles[0].contents);
        add(output, vendor.outputFiles[0].contents);
    }
    const chartUrl = `vendor-chart.js?v=${contentHash(vendorOutputs.get('vendor-chart.js'))}`;
    const bundle = await esbuild.build({
        absWorkingDir: root, entryPoints: [path.join(root, 'src/scripts/app.mjs')], bundle: true,
        format: 'iife', write: false, minify: true, target: 'es2020', charset: 'utf8', legalComments: 'none',
        define: { __NK_CHART_URL__: JSON.stringify(chartUrl), __NK_OZELLIKLER__: JSON.stringify(ozellikler) }
    });
    add('script.min.js', bundle.outputFiles[0].contents);
    versionHtmlAssets(files);
    verifyFiles(files);
    // Yalnızca bu projenin ürettiği dist klasörü yeniden oluşturulabilir.
    if (path.dirname(dist) !== root || path.basename(dist) !== 'dist') throw new Error('Güvensiz çıktı yolu');
    if (fs.existsSync(dist)) {
        if (fs.lstatSync(dist).isSymbolicLink() || !fs.existsSync(path.join(dist, '.build-output'))) {
            throw new Error('dist bu derleyiciye ait değil; içeriğini incelemeden silmeyin.');
        }
        fs.rmSync(dist, { recursive: true });
    }
    fs.mkdirSync(dist);
    fs.writeFileSync(path.join(dist, '.build-output'), 'ktu-not-simulatoru generated files; do not edit\n');
    let bytes = 0;
    for (const [name, data] of files) {
        const target = path.resolve(dist, name);
        if (!target.startsWith(dist + path.sep)) throw new Error('Güvensiz dosya yolu');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
        bytes += data.length;
    }
    console.log(`dist hazır: ${files.size} yayın dosyası, ${(bytes / 1024 / 1024).toFixed(2)} MB. Yerel dosya bağlantıları doğrulandı.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
