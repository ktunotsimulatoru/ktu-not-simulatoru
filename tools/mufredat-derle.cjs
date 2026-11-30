// mufredat-arsivi/ içindeki plan.json dosyalarını sitenin okuyacağı küçük veri dosyalarına
// çevirir: public/mufredat/index.json (fakülte > bölüm > plan listesi) ve plan başına bir dosya.
// Arşiv (ham PDF'ler dahil ~220 MB) depoya girmez; yalnızca bu çıktı yayımlanır.
// Kullanım: node tools/mufredat-derle.cjs
const fs = require('node:fs');
const path = require('node:path');

const kaynak = path.resolve(__dirname, '../mufredat-arsivi');
const hedef = path.resolve(__dirname, '../public/mufredat');
const KIMLIK = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const oku = dosya => JSON.parse(fs.readFileSync(dosya, 'utf8'));
const klasorler = dizin => fs.readdirSync(dizin, { withFileTypes: true })
    .filter(e => e.isDirectory() && KIMLIK.test(e.name)).map(e => e.name).sort();
const sayi = deger => typeof deger === 'number' && Number.isFinite(deger) && deger >= 0 ? deger : null;

// İki kaynak aynı müfredatı anlatır: bölümün kendi yayımladığı plan (yerel kredili) ve KTÜ ders
// bilgi paketinin akademik yıl görünümü (kredisiz, haftalık T/U/L saatli). Kullanıcıya tek liste
// sunulur: bölüm planıyla aynı dersleri içeren bilgi paketi yılları elenir, birbirinin aynısı olan
// ardışık yıllar birleştirilir.
//
// Bilgi paketindeki bir dersin kredisi önce ders koduyla bölüm planlarından aranır (aynı kod
// her yerde aynı krediyi taşıyorsa). Bulunamazsa kredi = T + (U + L) / 2 ile türetilir; bu kural
// bölüm planlarındaki derslerin ~%94'ünde tutuyor, tutmayanlar çoğunlukla seminer, bitirme ve
// staj. Türetilen kredi `t: 1` ile işaretlenir ve arayüz transkriptle karşılaştırmayı söyler.
const kodTemizle = kod => String(kod ?? '').replace(/\s+/g, '').toUpperCase().slice(0, 20);

function dersCevir(ders, krediSozlugu) {
    const ad = String(ders.ad ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!ad) return null;
    const cikti = { a: ad };
    const kod = kodTemizle(ders.kod);
    if (kod) cikti.k = kod;
    let kredi = sayi(ders.kredi);
    if (kredi == null && kod && krediSozlugu?.has(kod)) kredi = krediSozlugu.get(kod);
    if (kredi == null && sayi(ders.t) != null) {
        const turetilen = ders.t + ((sayi(ders.u) ?? 0) + (sayi(ders.l) ?? 0)) / 2;
        if (turetilen > 0) { kredi = turetilen; cikti.t = 1; }
    }
    // Kaynakta kredisi açıkça 0 yazan dersler (bazı planlarda Atatürk İlkeleri, Türk Dili, staj)
    // kredisiz derstir: 0 olarak aktarılır, ortalamaya girmez ama geçme durumu izlenir.
    if (kredi != null && kredi >= 0 && kredi <= 30) cikti.kr = kredi; else delete cikti.t;
    const akts = sayi(ders.akts);
    if (akts != null && akts > 0) cikti.ak = akts;
    if (ders.tur === 'secmeli') cikti.s = 1;
    return cikti;
}

const katalogMu = plan => plan.plan_turu === 'katalog_akademik_yil';
const ilkYil = metin => Number(String(metin ?? '').match(/(?:19|20)\d{2}/)?.[0] ?? 0);

function planEtiketi(plan, klasor, yillar) {
    const varyant = String(plan.program_varyanti ?? '').trim();
    if (katalogMu(plan)) {
        const liste = yillar?.length ? yillar : Array.isArray(plan.akademik_yillar) && plan.akademik_yillar.length ? plan.akademik_yillar : [klasor.replace(/^katalog-/, '')];
        const aralik = liste.length > 1 ? `${liste[0]} – ${liste[liste.length - 1]}` : liste[0];
        return `${aralik} ders planı${varyant ? ` · ${varyant}` : ''}`;
    }
    const baslik = String(plan.plan_basligi ?? klasor).replace(/\s+/g, ' ').trim();
    return varyant && !baslik.toLocaleLowerCase('tr-TR').includes(varyant.toLocaleLowerCase('tr-TR')) ? `${baslik} · ${varyant}` : baslik;
}

// Aynı kodun bütün bölüm planlarında tek bir kredisi varsa sözlüğe girer.
function krediSozluguKur(planlar) {
    const gorulen = new Map();
    for (const plan of planlar)
        for (const y of plan.yariyillar ?? [])
            for (const d of y.dersler ?? []) {
                const kod = kodTemizle(d.kod), kredi = sayi(d.kredi);
                if (!kod || kredi == null) continue;
                if (!gorulen.has(kod)) gorulen.set(kod, new Set());
                gorulen.get(kod).add(kredi);
            }
    return new Map([...gorulen].filter(([, k]) => k.size === 1).map(([kod, k]) => [kod, [...k][0]]));
}

// İki plan aynı müfredat mı? Kaynaklar aynı dersi farklı yazıyor: "Teknik Seçmeli - I" /
// "Teknik Seçmeli-I", "Atatürk İlkeleri ve İnkılap Tarihi" / "Atatürk İlk. ve İnk. Tar.",
// AITB1003 / AİTB1003; bazen aynı derse farklı kod veriyor (ME2008 / ME2010) ya da seçmeli
// yuvalarını farklı adlandırıyor. Bu yüzden üç ayrı ölçü hesaplanır ve en yükseği geçerlidir:
//   kod    : yalnız kodlu derslerin (Türkçe harfleri sadeleştirilmiş) kodları
//   zorunlu: seçmeli yuvaları dışındaki derslerin sadeleştirilmiş adları
//   hepsi  : kod yoksa ad ile, bütün dersler
const adSadelestir = ad => String(ad ?? '').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]+/gu, '');
const kodSadelestir = kod => String(kod ?? '').toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ç/g, 'C').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/[^A-Z0-9]/g, '');
const gercekKod = kod => /^[A-Z]{2,}\d{3,}$/.test(kodSadelestir(kod));          // "ECZ……", "SEÇMELİ", "PEM..." gibi yer tutucular kod sayılmaz
const secmeliMi = d => d.s === 1 || /se[çc]mel[iİ]|elective|usec|seçme\b/i.test(d.a);
const dersKumesi = yariyillar => {
    const dersler = yariyillar.flatMap(y => y.d);
    return {
        kod: new Set(dersler.filter(d => gercekKod(d.k)).map(d => kodSadelestir(d.k))),
        zorunlu: new Set(dersler.filter(d => !secmeliMi(d)).map(d => adSadelestir(d.a))),
        hepsi: new Set(dersler.map(d => gercekKod(d.k) ? kodSadelestir(d.k) : 'ad:' + adSadelestir(d.a)))
    };
};
function jaccard(a, b) {
    let ortak = 0;
    for (const x of a) if (b.has(x)) ortak++;
    return ortak / (a.size + b.size - ortak || 1);
}
const YETERLI_ORNEK = 15;   // çok az kodlu/zorunlu ders üzerinden benzerlik güvenilmez
function benzerlik(a, b) {
    const olculer = [jaccard(a.hepsi, b.hepsi)];
    if (Math.min(a.kod.size, b.kod.size) >= YETERLI_ORNEK) olculer.push(jaccard(a.kod, b.kod));
    if (Math.min(a.zorunlu.size, b.zorunlu.size) >= YETERLI_ORNEK) olculer.push(jaccard(a.zorunlu, b.zorunlu));
    return Math.max(...olculer);
}
// Bölüm bölüm incelemede (40 bilgi paketi satırı tek tek en yakın bölüm planıyla karşılaştırıldı)
// 0,65 ve üzeri benzerlik gösteren bütün çiftlerin aynı müfredat olduğu, farkların yazım,
// kısaltma ve ad değişikliğinden ("Mesleki Deneyim" -> "Staj") geldiği görüldü; gerçekten farklı
// çıkan iki plan 0,51 ve 0,56'da kaldı.
const AYNI_PLAN_ESIGI = 0.65;
// Bazı bölüm belgeleri yarıyıl tablosuna seçmeli havuzunu da ders gibi yazıyor ya da yarıyılları
// eksik veriyor. Böyle bir belge bilgi paketindeki karşılığından belirgin biçimde kalabalık ya da
// kısa ise yüklenince işe yaramaz; onun yerine bilgi paketi sürümü gösterilir.
const supheliBolumPlani = (bolum, paket) => {
    const sayi = p => p.yariyillar.reduce((t, y) => t + y.d.length, 0);
    return bolum.yariyillar.length < paket.yariyillar.length || sayi(bolum) >= 1.3 * sayi(paket);
};

function arsiviOku() {
    const kayitlar = [];
    for (const fakulte of klasorler(kaynak))
        for (const bolum of klasorler(path.join(kaynak, fakulte)))
            for (const klasor of klasorler(path.join(kaynak, fakulte, bolum))) {
                const dosya = path.join(kaynak, fakulte, bolum, klasor, 'plan.json');
                if (!fs.existsSync(dosya)) continue;
                const plan = oku(dosya);
                if (plan.durum !== 'okunamadi') kayitlar.push({ fakulte, bolum, klasor, plan });
            }
    return kayitlar;
}

function bolumPlanlari(kayitlar, krediSozlugu) {
    const adaylar = [];
    for (const { fakulte, bolum, klasor, plan } of kayitlar) {
        const yariyillar = (plan.yariyillar ?? [])
            .filter(y => Number.isInteger(y.yariyil) && y.yariyil >= 1 && y.yariyil <= 12)
            .sort((a, b) => a.yariyil - b.yariyil)
            .map(y => ({ y: y.yariyil, d: (y.dersler ?? []).map(d => dersCevir(d, krediSozlugu)).filter(Boolean).slice(0, 30) }))
            .filter(y => y.d.length);
        if (!yariyillar.length) continue;
        const dersler = yariyillar.flatMap(y => y.d);
        if (dersler.filter(d => d.kr != null).length / dersler.length < 0.5) continue;   // kredisi çoğunlukla bilinmeyen plan işe yaramaz
        const katalog = katalogMu(plan);
        adaylar.push({
            id: `${fakulte}--${bolum}--${klasor}`, plan, klasor, yariyillar, katalog,
            yil: ilkYil(katalog ? (plan.akademik_yillar?.[0] ?? klasor) : (plan.gecerlilik_baslangici ?? klasor)),
            yillar: katalog ? [...(plan.akademik_yillar ?? [klasor.replace(/^katalog-/, '')])] : [],
            kume: dersKumesi(yariyillar),
            turetilmis: dersler.some(d => d.t === 1),
            // Kaynakta kredisi açıkça 0 yazan dersler (staj gibi) eksik sayılmaz.
            eksik: plan.durum !== 'tam' || (plan.yariyillar ?? []).flatMap(y => y.dersler ?? []).some(d => sayi(d.kredi) == null && dersCevir(d, krediSozlugu)?.kr == null)
        });
    }
    const bolumunkiler = adaylar.filter(a => !a.katalog);
    const secilen = [];
    const gizlenen = new Set();
    const gruplar = new Map();   // program varyantı -> o varyantın bilgi paketi yılları
    for (const a of adaylar.filter(a => a.katalog)) {
        const anahtar = String(a.plan.katalog_pid ?? a.plan.program_varyanti ?? '');
        if (!gruplar.has(anahtar)) gruplar.set(anahtar, []);
        gruplar.get(anahtar).push(a);
    }
    for (const yillar of gruplar.values()) {
        let onceki = null;
        for (const a of yillar.sort((x, y) => x.yil - y.yil)) {
            const enYakin = bolumunkiler.map(b => ({ b, s: benzerlik(a.kume, b.kume) })).sort((x, y) => y.s - x.s)[0];
            if (enYakin && enYakin.s >= AYNI_PLAN_ESIGI) {
                if (!supheliBolumPlani(enYakin.b, a)) { onceki = null; continue; }   // bölüm planı zaten bunu veriyor
                gizlenen.add(enYakin.b);                                          // bozuk belge yerine bilgi paketi
            }
            if (onceki && benzerlik(a.kume, onceki.kume) === 1) { onceki.yillar.push(...a.yillar); continue; }
            secilen.push(a); onceki = a;
        }
    }
    secilen.push(...bolumunkiler.filter(b => !gizlenen.has(b)));
    // Yeniden eskiye; yılı bilinmeyen (tarihsiz) planlar sonda.
    return secilen.sort((x, y) => (y.yil - x.yil) || (Number(x.katalog) - Number(y.katalog)) || x.klasor.localeCompare(y.klasor, 'tr'));
}

function derle() {
    if (!fs.existsSync(kaynak)) throw new Error('mufredat-arsivi klasörü bulunamadı.');
    const kayitlar = arsiviOku();
    const krediSozlugu = krediSozluguKur(kayitlar.filter(k => !katalogMu(k.plan)).map(k => k.plan));
    const dosyalar = new Map();   // önce bellekte topla: arşiv boş ya da yarım ise eski çıktı silinmesin
    const agac = new Map();
    let planSayisi = 0, dersSayisi = 0, turetilmisSayisi = 0;

    const bolumAnahtarlari = [...new Set(kayitlar.map(k => `${k.fakulte}/${k.bolum}`))];
    for (const anahtar of bolumAnahtarlari) {
        const bolumKayitlari = kayitlar.filter(k => `${k.fakulte}/${k.bolum}` === anahtar);
        const planlar = bolumPlanlari(bolumKayitlari, krediSozlugu);
        if (!planlar.length) continue;
        const ilk = bolumKayitlari[0];
        const fakulteAdi = bolumKayitlari.find(k => k.plan.fakulte)?.plan.fakulte ?? ilk.fakulte;
        const bolumAdi = bolumKayitlari.find(k => k.plan.bolum)?.plan.bolum ?? ilk.bolum;
        if (!agac.has(fakulteAdi)) agac.set(fakulteAdi, []);
        agac.get(fakulteAdi).push({
            ad: bolumAdi,
            planlar: planlar.map(p => {
                const ad = planEtiketi(p.plan, p.klasor, p.yillar);
                dosyalar.set(p.id + '.json', JSON.stringify({ ad, yariyillar: p.yariyillar }));
                planSayisi++; dersSayisi += p.yariyillar.reduce((t, y) => t + y.d.length, 0); turetilmisSayisi += Number(p.turetilmis);
                return { id: p.id, ad, turetilmis: p.turetilmis, eksik: p.eksik };
            })
        });
    }
    const fakulteler = [...agac].map(([ad, bolumler]) => ({ ad, bolumler: bolumler.sort((a, b) => a.ad.localeCompare(b.ad, 'tr')) }))
        .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
    if (!planSayisi) throw new Error('Arşivde kullanılabilir plan bulunamadı; mevcut çıktı korunuyor.');
    dosyalar.set('index.json', JSON.stringify({ surum: 2, fakulteler }));
    fs.rmSync(hedef, { recursive: true, force: true });
    fs.mkdirSync(hedef, { recursive: true });
    let boyut = 0;
    for (const [ad, icerik] of dosyalar) { fs.writeFileSync(path.join(hedef, ad), icerik); boyut += Buffer.byteLength(icerik); }
    console.log(`mufredat: ${fakulteler.length} fakülte, ${fakulteler.reduce((t, f) => t + f.bolumler.length, 0)} bölüm, ${planSayisi} plan (${turetilmisSayisi} tanesinde türetilmiş kredi var), ${dersSayisi} ders, ${(boyut / 1024).toFixed(0)} KB`);
}

if (require.main === module) derle();
module.exports = { dersCevir, planEtiketi, krediSozluguKur, benzerlik, dersKumesi, KIMLIK };
