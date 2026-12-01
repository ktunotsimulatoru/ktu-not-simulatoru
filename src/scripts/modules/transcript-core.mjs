import { AGNO_KATSAYILARI, AGNO_HARIC_NOTLAR } from './gpa-core.mjs';

// ============================================================
// DÖNEM DÖNEM TRANSKRİPT MOTORU (saf; DOM ve ağ bağımlılığı yok)
//
// Dayanak:
//  - Yönetmelik (RG 16.11.2026/33432) m.27/1: yarıyıl ortalaması o yarıyılda alınan tüm
//    derslerden hesaplanır, iki ondalıkla gösterilir.
//  - m.27/2 ve m.29/5: genel ortalamada tekrar edilen dersin EN SON harf notu esas alınır
//    (geçilen dersin not yükseltme amaçlı tekrarı dahil).
//  - m.25: AA-CC başarılı; DD/FD/FF başarısız; DC yarıyıl ortalaması en az 2,00 ise başarılı.
//    G/K ortalamaya katılmaz. m.28/3: K alınan ders de tekrar edilir.
//  - m.28/2: yarıyıl ortalaması 3,00-3,50 onur, 3,51-4,00 yüksek onur.
//  - m.29/2: dördüncü yarıyıl sonunda genel ortalama 1,80'in altındaysa üst yarıyıldan ders alınamaz.
//  - Usul ve Esaslar m.11: sonuç virgülden sonra iki haneye yuvarlanır.
//
// Terimler: "deneme" bir dersin bir yarıyılda alınışıdır. Aynı dersin birden çok denemesi
// olabilir; hepsi kendi yarıyılının ortalamasına girer, genel ortalamaya yalnızca sonuncusu girer.
// ============================================================

const BASARILI_NOTLAR = Object.freeze(['AA', 'BA', 'BB', 'CB', 'CC', 'G']);
const BASARISIZ_NOTLAR = Object.freeze(['DD', 'FD', 'FF', 'D', 'K']);
const DC_ESIGI = 2;
const UST_YARIYIL_ESIGI = 1.8;
const UST_YARIYIL_KONTROL_SIRASI = 4;
const MEZUNIYET_ESIGI = 2;
const AZAMI_DONEM = 20;
const AZAMI_DERS = 30;

function yuvarla2(deger) {
    return Math.round(deger * 100 + 1e-9) / 100;
}

function adNormallestir(ad) {
    // "Fizik I", "FİZİK I" ve "fizik i" aynı ders sayılsın diye noktasız ı, i'ye katlanır.
    return String(ad ?? '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();
}

// Aynı dersin denemelerini eşleştiren kimlik. Plandan gelen derslerde `anahtar` (ders kodu
// ya da seçmeli yuvası) kullanılır; elle girişte ders adı eşleştirir. Adsız satırlar hiçbir
// zaman başka bir satırla eşleşmez.
// Plandan gelen bir dersle aynı adı taşıyan elle girilmiş satır da (adAnahtarlari) o dersin
// denemesi sayılır; böylece kullanıcı tekrarı listeden seçmek yerine adını yazsa da eşleşir.
function dersAnahtari(ders, benzersiz, adAnahtarlari) {
    const anahtar = String(ders?.anahtar ?? '').trim();
    if (anahtar) return 'a:' + anahtar;
    const ad = adNormallestir(ders?.ad);
    if (ad && adAnahtarlari?.has(ad)) return 'a:' + adAnahtarlari.get(ad);
    return ad ? 'n:' + ad : 'b:' + benzersiz;
}

function ortalama(denemeler) {
    let kredi = 0, puan = 0;
    for (const d of denemeler) {
        if (d.katsayi == null) continue;
        kredi += d.kredi;
        puan += d.kredi * d.katsayi;
    }
    return { kredi, puan, deger: kredi > 0 ? yuvarla2(puan / kredi) : null };
}

function onurDurumu(ano) {
    if (ano == null) return null;
    if (ano >= 3.51) return 'yuksek_onur';
    if (ano >= 3) return 'onur';
    return null;
}

function denemeOku(ders, donemSira, benzersiz, adAnahtarlari) {
    const not = String(ders?.not ?? '').toUpperCase().trim();
    const hamKredi = ders?.kredi;
    const kredi = hamKredi === '' || hamKredi == null ? NaN : Number(hamKredi);
    // Kredi alanına açıkça 0 yazılan ders kredisiz derstir (bazı planlarda Atatürk İlkeleri, Türk
    // Dili, staj): ortalamalara ağırlığı yoktur ama geçme/kalma durumu ve AKTS'si izlenir.
    // Boş bırakılan kredi ise eksik bilgidir.
    const krediGecerli = Number.isFinite(kredi) && kredi >= 0 && kredi <= 30;
    const ortalamayaGirer = not in AGNO_KATSAYILARI;
    const haric = AGNO_HARIC_NOTLAR.includes(not);
    const ad = String(ders?.ad ?? '').trim().slice(0, 120);
    const bos = !ad && !not && !Number.isFinite(kredi);

    let tur;
    if (bos) tur = 'bos';
    else if (ders?.pasif) tur = 'pasif';
    else if (haric) tur = 'notlu';                       // G/K: kredi olmadan da kayda girer
    else if (!krediGecerli) tur = 'eksik';
    else if (ortalamayaGirer) tur = 'notlu';
    else tur = 'planli';                                  // kredisi var, notu henüz yok

    return {
        id: ders?.id ?? null,
        ad,
        kredi: krediGecerli ? kredi : 0,
        kredisiz: krediGecerli && kredi === 0,
        not: ortalamayaGirer || haric ? not : '',
        tur,
        katsayi: tur === 'notlu' && ortalamayaGirer ? AGNO_KATSAYILARI[not] : null,
        anahtar: dersAnahtari(ders, benzersiz, adAnahtarlari),
        hamAnahtar: String(ders?.anahtar ?? '').trim() || (ad && adAnahtarlari?.get(adNormallestir(ad))) || '',
        akts: Number.isFinite(Number(ders?.akts)) && Number(ders?.akts) > 0 && Number(ders?.akts) <= 60 ? Number(ders.akts) : 0,
        adli: !!(String(ders?.anahtar ?? '').trim() || ad),
        donemSira,
        basari: null,          // 'gecti' | 'kaldi' | null (notsuz)
        dcKosulu: null,        // DC için 'gecti' | 'kaldi'
        tekrar: null,          // bu deneme bir tekrarsa: { donemSira } (önceki notlu deneme)
        yerineGecen: null      // sonradan tekrar edildiyse: { donemSira, not }
    };
}

function transkriptHesapla({ donemler = [], hedefAgno = null } = {}) {
    if (!Array.isArray(donemler) || donemler.length > AZAMI_DONEM)
        throw new RangeError(`Yarıyıl sayısı 0-${AZAMI_DONEM} arasında olmalı.`);

    const adAnahtarlari = new Map();   // normalleştirilmiş ad -> plandaki anahtar (ilk görülen)
    for (const donem of donemler)
        for (const d of Array.isArray(donem?.dersler) ? donem.dersler : []) {
            const anahtar = String(d?.anahtar ?? '').trim(), ad = adNormallestir(d?.ad);
            if (anahtar && ad && !adAnahtarlari.has(ad)) adAnahtarlari.set(ad, anahtar);
        }

    let benzersiz = 0;
    const sonNotlu = new Map();        // anahtar -> en son notlu deneme (o ana kadar)
    const pasifKalan = new Map();      // anahtar -> alınmamış (pasif) deneme; notlu deneme gelince silinir
    const donemSonuclari = [];

    donemler.forEach((donem, index) => {
        const sira = index + 1;
        const hamDersler = Array.isArray(donem?.dersler) ? donem.dersler : [];
        if (hamDersler.length > AZAMI_DERS)
            throw new RangeError(`${sira}. yarıyılda en fazla ${AZAMI_DERS} ders olabilir.`);
        const denemeler = hamDersler.map(d => denemeOku(d, sira, ++benzersiz, adAnahtarlari));
        const buDonemAnahtarlar = new Set(denemeler.filter(d => d.tur !== 'bos').map(d => d.anahtar));

        // Bu yarıyıla "kalan dersten ekle" listesi: önceki yarıyıllardan kalınan ya da hiç
        // alınmamış, bu yarıyılda da henüz yer almayan adlı dersler.
        const eklenebilir = [];
        for (const d of sonNotlu.values())
            if (d.basari === 'kaldi' && d.adli && !buDonemAnahtarlar.has(d.anahtar))
                eklenebilir.push({ ad: d.ad, kredi: d.kredi, akts: d.akts, anahtar: d.hamAnahtar, neden: 'kaldi', not: d.not, donemSira: d.donemSira });
        // Not yükseltmek için tekrar alınabilecekler (m.29/5): geçilmiş, ortalamaya giren ve AA
        // olmayan dersler.
        const yukseltilebilir = [];
        for (const d of sonNotlu.values())
            if (d.basari === 'gecti' && d.katsayi != null && d.not !== 'AA' && d.adli && !buDonemAnahtarlar.has(d.anahtar))
                yukseltilebilir.push({ ad: d.ad, kredi: d.kredi, akts: d.akts, anahtar: d.hamAnahtar, not: d.not, donemSira: d.donemSira });
        for (const d of pasifKalan.values())
            if (d.adli && !buDonemAnahtarlar.has(d.anahtar))
                eklenebilir.push({ ad: d.ad, kredi: d.kredi, akts: d.akts, anahtar: d.hamAnahtar, neden: 'alinmadi', not: '', donemSira: d.donemSira });

        const notlular = denemeler.filter(d => d.tur === 'notlu');
        const tekrarlar = [];           // bu yarıyıldaki [yeni deneme, yerine geçtiği eski deneme] çiftleri
        const ano = ortalama(notlular);
        const dcGecer = ano.deger != null && ano.deger >= DC_ESIGI;

        for (const d of notlular) {
            if (d.not === 'DC') { d.dcKosulu = dcGecer ? 'gecti' : 'kaldi'; d.basari = d.dcKosulu; }
            else if (BASARILI_NOTLAR.includes(d.not)) d.basari = 'gecti';
            else if (BASARISIZ_NOTLAR.includes(d.not)) d.basari = 'kaldi';

            const onceki = sonNotlu.get(d.anahtar);
            if (onceki) {
                d.tekrar = { donemSira: onceki.donemSira, not: onceki.not, oncekiBasari: onceki.basari };
                tekrarlar.push([d, onceki]);
                onceki.yerineGecen = { donemSira: sira, not: d.not };
            }
            sonNotlu.set(d.anahtar, d);
            pasifKalan.delete(d.anahtar);
        }
        for (const d of denemeler)
            if (d.tur === 'pasif' && !sonNotlu.has(d.anahtar)) pasifKalan.set(d.anahtar, d);

        const agno = ortalama(sonNotlu.values());
        // Tekrarın AGNO'ya etkisi: bu yarıyıl sonundaki AGNO ile, yalnızca o ders tekrar edilmemiş
        // (eski not hâlâ geçerli) olsaydı çıkacak AGNO arasındaki fark. Ekranda görünen iki
        // ondalıklı değerler üzerinden hesaplanır ki kullanıcının gördüğü sayılarla tutsun.
        for (const [yeni, eski] of tekrarlar) {
            const kredi = agno.kredi - (yeni.katsayi == null ? 0 : yeni.kredi) + (eski.katsayi == null ? 0 : eski.kredi);
            const puan = agno.puan - (yeni.katsayi == null ? 0 : yeni.kredi * yeni.katsayi) + (eski.katsayi == null ? 0 : eski.kredi * eski.katsayi);
            const tekrarsiz = kredi > 0 ? yuvarla2(puan / kredi) : null;
            yeni.tekrar.agnoTekrarsiz = tekrarsiz;
            yeni.tekrar.agno = agno.deger;
            yeni.tekrar.fark = tekrarsiz == null || agno.deger == null ? null : yuvarla2(agno.deger - tekrarsiz);
            yeni.tekrar.tekBasina = tekrarlar.length === 1;
        }
        // Aynı yarıyılda birden çok tekrar varsa tek tek etkiler ayrı başlangıç noktalarına göre
        // hesaplandığı için yan yana okunamaz ("1.90 → 1.96" ve "1.87 → 1.96"). Bu yüzden yarıyılın
        // bütün tekrarlarının birlikte etkisi de verilir: hiçbiri tekrar edilmemiş olsaydı çıkacak
        // AGNO ile gerçekleşen AGNO.
        let tekrarEtkisi = null;
        if (tekrarlar.length) {
            let kredi = agno.kredi, puan = agno.puan;
            for (const [yeni, eski] of tekrarlar) {
                kredi += (eski.katsayi == null ? 0 : eski.kredi) - (yeni.katsayi == null ? 0 : yeni.kredi);
                puan += (eski.katsayi == null ? 0 : eski.kredi * eski.katsayi) - (yeni.katsayi == null ? 0 : yeni.kredi * yeni.katsayi);
            }
            const tekrarsiz = kredi > 0 ? yuvarla2(puan / kredi) : null;
            tekrarEtkisi = { adet: tekrarlar.length, agnoTekrarsiz: tekrarsiz, agno: agno.deger,
                fark: tekrarsiz == null || agno.deger == null ? null : yuvarla2(agno.deger - tekrarsiz) };
        }
        donemSonuclari.push({
            id: donem?.id ?? null,
            sira,
            dersler: denemeler,
            ano: ano.deger,
            anoKredi: ano.kredi,
            agno: agno.deger,
            agnoKredi: agno.kredi,
            notluDersSayisi: notlular.length,
            tekrarEtkisi,
            onur: onurDurumu(ano.deger),
            ustYariyilEngeli: sira === UST_YARIYIL_KONTROL_SIRASI && agno.deger != null && agno.deger < UST_YARIYIL_ESIGI,
            eklenebilir,
            yukseltilebilir
        });
    });

    // Planlanan (kredisi girilmiş, notu henüz olmayan) dersler: aynı dersten birden çok plan
    // varsa sonuncusu geçerlidir. Planlanan tekrar, eski notu genel ortalamadan çıkaracaktır.
    const planlar = new Map();
    for (const donem of donemSonuclari)
        for (const d of donem.dersler)
            if (d.tur === 'planli') planlar.set(d.anahtar, d);

    const guncel = [...sonNotlu.values()];
    const genel = ortalama(guncel);
    const tekrarAlinacaklar = guncel.filter(d => d.basari === 'kaldi').map(d => ({
        ad: d.ad, kredi: d.kredi, not: d.not, donemSira: d.donemSira,
        dcKosulu: d.dcKosulu, planlandi: planlar.has(d.anahtar)
    }));
    const alinmayanlar = [...pasifKalan.values()].map(d => ({
        ad: d.ad, kredi: d.kredi, donemSira: d.donemSira, planlandi: planlar.has(d.anahtar)
    }));
    const gecilenler = guncel.filter(d => d.basari === 'gecti');
    const tamamlananKredi = gecilenler.reduce((t, d) => t + d.kredi, 0);
    const tamamlananAkts = gecilenler.reduce((t, d) => t + d.akts, 0);

    const planKredi = [...planlar.values()].reduce((t, d) => t + d.kredi, 0);
    let hedef = null;
    if (hedefAgno !== '' && hedefAgno != null) {
        const deger = Number(hedefAgno);
        if (!Number.isFinite(deger) || deger < 0 || deger > 4) throw new RangeError('Hedef AGNO 0-4 arasında olmalı.');
        const korunan = ortalama(guncel.filter(d => !planlar.has(d.anahtar)));
        const gerekenAno = planKredi > 0 ? (deger * (korunan.kredi + planKredi) - korunan.puan) / planKredi : null;
        hedef = {
            deger, planKredi, gerekenAno,
            durum: gerekenAno == null ? 'plan_yok'
                : gerekenAno <= 0 ? 'zaten_yeterli'
                : gerekenAno > 4 + 1e-9 ? 'ulasilamaz' : 'ulasilabilir'
        };
    }

    return {
        donemler: donemSonuclari,
        agno: genel.deger,
        agnoKredi: genel.kredi,
        tamamlananKredi,
        tamamlananAkts,
        planKredi,
        mezuniyetOrtalamasiYeterli: genel.deger == null ? null : genel.deger >= MEZUNIYET_ESIGI,
        tekrarAlinacaklar,
        alinmayanlar,
        hedef
    };
}

// Anonim kullanım istatistiği için özet: yalnızca sayılar ve ortalamalar, ders adı yok.
// Henüz hiç notlu ders yoksa null döner (kaydedilecek bir şey yok).
function transkriptIstatistikOzeti(sonuc) {
    if (!sonuc || sonuc.agno == null || !(sonuc.agnoKredi > 0)) return null;
    const dersler = sonuc.donemler.flatMap(d => d.dersler);
    const notlular = dersler.filter(d => d.tur === 'notlu');
    const tekrarlar = notlular.filter(d => d.tekrar);
    // Sondaki boş yarıyıllar (plandan gelip henüz not girilmemiş olanlar) atılır.
    const anolar = sonuc.donemler.map(d => d.ano);
    while (anolar.length && anolar[anolar.length - 1] == null) anolar.pop();
    return {
        yariyilSayisi: sonuc.donemler.filter(d => d.notluDersSayisi > 0).length,
        notluDers: notlular.length,
        agno: sonuc.agno,
        agnoKredi: sonuc.agnoKredi,
        donemAnolari: anolar.slice(0, 20),
        tekrarSayi: tekrarlar.filter(d => d.tekrar.oncekiBasari !== 'gecti').length,
        yukseltmeSayi: tekrarlar.filter(d => d.tekrar.oncekiBasari === 'gecti').length,
        tekrarAlinacak: sonuc.tekrarAlinacaklar.length,
        pasifSayi: dersler.filter(d => d.tur === 'pasif').length
    };
}

// Ders bazında anonim istatistik için: hazır plandan gelen (anahtarı olan) derslerin notları.
// Elle yazılmış, plandaki bir dersle eşleşmeyen satırlar ve ders adları dahil edilmez.
function transkriptDersNotlari(sonuc) {
    const denemeSayaci = new Map(), liste = [];
    for (const donem of sonuc?.donemler ?? [])
        for (const d of donem.dersler) {
            // Sunucu 2-24 karakterlik, boşluksuz anahtar kabul eder; uymayan tek bir anahtar bütün
            // gönderimi düşürmesin diye burada ayıklanır.
            if (d.tur !== 'notlu' || !/^\S{2,24}$/.test(d.hamAnahtar)) continue;
            const deneme = (denemeSayaci.get(d.anahtar) ?? 0) + 1;
            denemeSayaci.set(d.anahtar, deneme);
            liste.push({ anahtar: d.hamAnahtar, yariyil: donem.sira, deneme, harf: d.not, onceki: d.tekrar?.not ?? null });
        }
    return liste.slice(0, 200);   // sunucu sınırıyla aynı (bkz. migrations/020)
}

export { transkriptHesapla, transkriptIstatistikOzeti, transkriptDersNotlari, yuvarla2, adNormallestir, dersAnahtari };
