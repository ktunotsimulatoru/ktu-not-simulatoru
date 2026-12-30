import { getSupabase } from './api.mjs';
import { escHtml } from './dom.mjs';
import { hataKaydet } from './error-monitor.mjs';
import { AGNO_KATSAYILARI, AGNO_HARIC_NOTLAR } from './gpa-core.mjs';
import { transkriptHesapla, transkriptIstatistikOzeti, transkriptDersNotlari } from './transcript-core.mjs';

// ============================================================
// DÖNEM DÖNEM AGNO — elle giriş ekranı
// Hesap transcript-core.mjs içindedir; bu dosya yalnızca durumu tutar ve çizer.
// Dersler yalnızca bu tarayıcıda (localStorage) saklanır. Sunucuya yalnızca anonim bir özet
// gider (bkz. istatistikPlanla): AGNO, yarıyıl ortalamaları, sayılar ve kullanılan bölüm planı.
// ============================================================

const DEPO_ANAHTARI = 'ktu-transkript-v1';
const MOD_ANAHTARI = 'ktu-agno-mod';
const AZAMI_DONEM = 20;
const AZAMI_DERS = 30;
const NOTLAR = [...Object.keys(AGNO_KATSAYILARI), ...AGNO_HARIC_NOTLAR];
const NOT_ETIKETLERI = { AA:'AA · 4.0', BA:'BA · 3.5', BB:'BB · 3.0', CB:'CB · 2.5', CC:'CC · 2.0', DC:'DC · 1.5', DD:'DD · 1.0', FD:'FD · 0.5', FF:'FF · 0.0', D:'D · Devamsız', G:'G · Geçer', K:'K · Kalır' };

let durum = { surum: 1, sonId: 0, hedef: '', plan: null, donemler: [] };
let planDizini = null;                 // public/mufredat/index.json
const PLAN_KIMLIGI = /^[a-z0-9]+(?:-{1,2}[a-z0-9]+)*$/;   // fakulte--bolum--plan
let baslatildi = false;
let istatistikZamanlayici = null;
let istatistikOturumu = null;          // bu transkripte özgü rastgele kimlik; saklanmaz
const eklenebilirler = new Map();        // yarıyıl id -> o yarıyıla eklenebilecek kalan/alınmamış dersler
const yukseltilebilirler = new Map();    // yarıyıl id -> not yükseltmek için tekrar alınabilecek geçilmiş dersler
let istatistikSonImza = '';             // en son gönderilen özet (aynısı tekrar gönderilmez)
const ISTATISTIK_GECIKME_MS = 4000;

const attr = deger => escHtml(deger).replace(/"/g, '&quot;');
const sayi2 = deger => deger == null ? '—' : deger.toFixed(2);
const krediYaz = deger => Number.isInteger(deger) ? String(deger) : deger.toFixed(1);
const yeniId = () => ++durum.sonId;
const bosDers = (veri = {}) => ({ id: yeniId(), ad: '', kredi: '', not: '', pasif: false, anahtar: '', akts: 0, ...veri });
const ortalamaSinifi = deger => deger == null ? '' : deger >= 3 ? 'gano-iyi' : deger >= 2 ? 'gano-orta' : 'gano-dusuk';

// ---------- Saklama ----------

// Depodan ya da içe aktarılan dosyadan gelen veri güvenilmez kabul edilir: yalnızca beklenen
// alanlar, sınırlı uzunlukta ve beklenen türde alınır; kimlikler yeniden üretilir.
function durumuTemizle(ham) {
    const temiz = { surum: 1, sonId: 0, hedef: '', plan: null, donemler: [] };
    if (!ham || typeof ham !== 'object' || !Array.isArray(ham.donemler)) return temiz;
    if (ham.plan && typeof ham.plan === 'object' && PLAN_KIMLIGI.test(String(ham.plan.id ?? '')))
        temiz.plan = { id: String(ham.plan.id), etiket: String(ham.plan.etiket ?? '').slice(0, 240), turetilmis: ham.plan.turetilmis === true, eksik: ham.plan.eksik === true };
    const hedef = Number(ham.hedef);
    if (ham.hedef !== '' && ham.hedef != null && Number.isFinite(hedef) && hedef >= 0 && hedef <= 4) temiz.hedef = String(hedef);
    for (const donem of ham.donemler.slice(0, AZAMI_DONEM)) {
        const dersler = [];
        for (const d of (Array.isArray(donem?.dersler) ? donem.dersler : []).slice(0, AZAMI_DERS)) {
            if (!d || typeof d !== 'object') continue;
            const kredi = Number(d.kredi);
            const not = String(d.not ?? '').toUpperCase();
            dersler.push({
                id: ++temiz.sonId,
                ad: String(d.ad ?? '').slice(0, 120),
                kredi: d.kredi !== '' && d.kredi != null && Number.isFinite(kredi) && kredi >= 0 && kredi <= 30 ? String(kredi) : '',
                not: NOTLAR.includes(not) ? not : '',
                pasif: d.pasif === true,
                anahtar: String(d.anahtar ?? '').slice(0, 40),
                akts: Number.isFinite(Number(d.akts)) && Number(d.akts) > 0 && Number(d.akts) <= 60 ? Number(d.akts) : 0
            });
        }
        temiz.donemler.push({ id: ++temiz.sonId, dersler });
    }
    return temiz;
}

function durumuYukle() {
    try {
        const ham = localStorage.getItem(DEPO_ANAHTARI);
        if (ham) durum = durumuTemizle(JSON.parse(ham));
    } catch (hata) {
        durum = durumuTemizle(null);
    }
    if (!durum.donemler.length) durum.donemler.push({ id: yeniId(), dersler: [bosDers(), bosDers(), bosDers(), bosDers()] });
}

function durumuKaydet() {
    try { localStorage.setItem(DEPO_ANAHTARI, JSON.stringify(durum)); } catch (hata) { /* gizli sekme / dolu depo: sessiz geç */ }
}

function dersiBul(dersId) {
    for (const donem of durum.donemler) {
        const index = donem.dersler.findIndex(d => d.id === dersId);
        if (index !== -1) return { donem, index, ders: donem.dersler[index] };
    }
    return null;
}

function mesajGoster(metin, hata = false) {
    const el = document.getElementById('tr-mesaj');
    if (!el) return;
    el.textContent = metin;
    el.className = metin ? (hata ? 'error-message' : 'nk-basari') : '';
}

// ---------- Anonim kullanım istatistiği ----------

// Dönem dönem modunun kendi kaydı (agno_donem_loglari; hızlı hesabın 'ano' kayıtlarına karışmaz).
// Bir transkriptin düzenlemeleri aynı kaydı günceller. Kimlik yalnız bellekte kalır.
// Yeni plana veya yedeğe geçerken bekleyen son hesabı eski kimliğiyle gönder.
function yeniTranskriptIstatistigi() {
    if (istatistikZamanlayici !== null) {
        clearTimeout(istatistikZamanlayici);
        istatistikGonder();
    }
    istatistikOturumu = null;
    istatistikSonImza = '';
}

function istatistikPlanla() {
    clearTimeout(istatistikZamanlayici);
    istatistikZamanlayici = setTimeout(istatistikGonder, ISTATISTIK_GECIKME_MS);
}

async function istatistikGonder() {
    istatistikZamanlayici = null;
    try {
        const sonuc = transkriptHesapla({ donemler: durum.donemler });
        const ozet = transkriptIstatistikOzeti(sonuc);
        if (!ozet) return;
        const hedef = durum.hedef === '' ? null : Number(durum.hedef);
        const govde = {
            p_plan_kimligi: durum.plan && /^[a-z0-9-]+--[a-z0-9-]+--[a-z0-9-]+$/.test(durum.plan.id) ? durum.plan.id : null,
            p_yariyil_sayisi: ozet.yariyilSayisi, p_notlu_ders: ozet.notluDers,
            p_agno: ozet.agno, p_agno_kredi: ozet.agnoKredi, p_donem_anolari: ozet.donemAnolari,
            p_tekrar_sayi: ozet.tekrarSayi, p_yukseltme_sayi: ozet.yukseltmeSayi,
            p_tekrar_alinacak: ozet.tekrarAlinacak, p_pasif_sayi: ozet.pasifSayi,
            p_hedef_agno: Number.isFinite(hedef) ? hedef : null,
            p_is_mobile: /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
        };
        // Hazır plan yüklüyse plandaki derslere girilen harf notları da gider (ders bazında
        // istatistik için); ders adı ve elle eklenen dersler gitmez.
        const dersler = govde.p_plan_kimligi ? transkriptDersNotlari(sonuc) : [];
        const imza = JSON.stringify([govde, dersler]);
        if (imza === istatistikSonImza) return;
        istatistikSonImza = imza;
        const oturum = istatistikOturumu ??= crypto.randomUUID();
        const { data } = await getSupabase().rpc('agno_donem_log_kaydet', { p_oturum: oturum, ...govde });
        if (data?.basarili && govde.p_plan_kimligi)
            await getSupabase().rpc('agno_ders_notlari_kaydet', { p_oturum: oturum, p_plan_kimligi: govde.p_plan_kimligi, p_dersler: dersler });
    } catch (hata) { /* istatistik arayüzü etkilemez */ }
}

// ---------- Çizim ----------

function notSecenekleri(secili) {
    return '<option value="">Not</option>' + NOTLAR.map(n => `<option value="${n}"${n === secili ? ' selected' : ''}>${NOT_ETIKETLERI[n]}</option>`).join('');
}

function dersSatiriHtml(ders) {
    return `<div class="tr-ders${ders.pasif ? ' tr-ders-pasif' : ''}" id="tr-ders-${ders.id}" data-ders="${ders.id}">
        <div class="gano-ders-icerik tr-ders-icerik">
            <input type="text" class="tr-ad" maxlength="120" aria-label="Ders adı" placeholder="Ders adı" value="${attr(ders.ad)}" data-alan="ad" data-nk-input="trAlanDegisti" data-nk-input-arg0="@this">
            <input type="number" class="tr-kredi" min="0" max="30" step="0.5" inputmode="decimal" aria-label="Kredi" placeholder="Kredi" value="${attr(ders.kredi)}" data-alan="kredi" data-nk-input="trAlanDegisti" data-nk-input-arg0="@this">
            <select class="tr-not" aria-label="Harf notu" data-alan="not" data-nk-change="trAlanDegisti" data-nk-change-arg0="@this">${notSecenekleri(ders.not)}</select>
            <button type="button" class="tr-pasif-btn" aria-pressed="${ders.pasif}" title="Bu dersi bu yarıyıl almadıysan işaretle" data-nk-click="trPasifDegistir" data-nk-click-arg0="#${ders.id}">${ders.pasif ? 'Almadım' : 'Aldım'}</button>
            <button type="button" class="gano-ders-sil-btn" aria-label="Dersi kaldır" data-nk-click="trDersSil" data-nk-click-arg0="#${ders.id}">✕</button>
        </div>
        <div class="tr-etiketler" id="tr-etiket-${ders.id}"></div>
    </div>`;
}

function donemHtml(donem, index) {
    const sira = index + 1;
    return `<section class="tr-donem" id="tr-donem-${donem.id}" aria-labelledby="tr-donem-baslik-${donem.id}">
        <header class="tr-donem-ust">
            <h3 id="tr-donem-baslik-${donem.id}">${sira}. Yarıyıl <span>${sira % 2 ? 'Güz' : 'Bahar'}</span></h3>
            <button type="button" class="tr-donem-sil" data-nk-click="trDonemSil" data-nk-click-arg0="#${donem.id}">Yarıyılı sil</button>
        </header>
        <div class="tr-sutun-baslik" aria-hidden="true"><span>Ders adı</span><span>Kredi</span><span>Harf notu</span><span>Durum</span><span></span></div>
        <div class="tr-dersler">${donem.dersler.length ? donem.dersler.map(dersSatiriHtml).join('') : '<p class="tr-bos-sonuc tr-bos-donem">Bu yarıyılda henüz ders yok. "Ders ekle" ile kalan derslerini ya da yeni bir dersi ekle.</p>'}</div>
        <div class="tr-donem-eylem">
            <button type="button" class="gano-ders-ekle-btn" id="tr-ekle-btn-${donem.id}" aria-expanded="false" aria-controls="tr-ekle-menu-${donem.id}" data-nk-click="trDersEkleTikla" data-nk-click-arg0="#${donem.id}">+ Ders ekle</button>
        </div>
        <div class="tr-ekle-menu" id="tr-ekle-menu-${donem.id}" role="group" aria-label="Eklenecek dersi seç" hidden></div>
        <div class="tr-donem-sonuc" id="tr-donem-sonuc-${donem.id}" role="status" aria-live="polite"></div>
    </section>`;
}

function trCiz() {
    const alan = document.getElementById('tr-donemler');
    if (!alan) return;
    alan.innerHTML = durum.donemler.map(donemHtml).join('');
    const hedef = document.getElementById('tr-hedef');
    if (hedef && document.activeElement !== hedef) hedef.value = durum.hedef;
    trSonuclariGuncelle();
}

function dersEtiketleri(d) {
    const e = [];
    if (d.tur === 'pasif') e.push(['notr', 'Bu yarıyıl alınmadı; ortalamalara girmez.']);
    if (d.tur === 'eksik') e.push(['uyari', 'Hesaba katılması için kredi gir (kredisiz dersse 0 yaz).']);
    if (d.kredisiz && d.tur !== 'pasif') e.push(['notr', 'Kredisiz ders: ortalamaya girmez, geçme durumu izlenir.']);
    if (d.tekrar) {
        const t = d.tekrar, gecis = `${t.not} → ${d.not}`;
        if (t.fark == null || t.fark === 0) e.push(['bilgi', `Tekrar (${t.donemSira}. yarıyıldan): ${gecis}. AGNO'nu değiştirmedi.`]);
        // Yarıyılda tek tekrar varsa önce/sonra AGNO'su gösterilir. Birden çok tekrar varsa her
        // dersin başlangıç noktası farklı olduğu için yalnızca kendi payı yazılır; toplam etki
        // yarıyıl sonucunda verilir (bkz. donemSonucHtml).
        else if (t.tekBasina) e.push([t.fark > 0 ? 'olumlu' : 'olumsuz', `Tekrar (${t.donemSira}. yarıyıldan): ${gecis}. AGNO'nu ${Math.abs(t.fark).toFixed(2)} puan ${t.fark > 0 ? 'yükseltti' : 'düşürdü'} (${sayi2(t.agnoTekrarsiz)} → ${sayi2(t.agno)}).`]);
        else e.push([t.fark > 0 ? 'olumlu' : 'olumsuz', `Tekrar (${t.donemSira}. yarıyıldan): ${gecis}. Bu dersin AGNO'na etkisi: ${t.fark > 0 ? '+' : '−'}${Math.abs(t.fark).toFixed(2)} puan.`]);
    }
    if (d.dcKosulu === 'gecti') e.push(['olumlu', 'DC: dönem ANO en az 2.00 olduğu için geçti.']);
    if (d.dcKosulu === 'kaldi') e.push(['olumsuz', 'DC: dönem ANO 2.00 altında olduğu için kaldı.']);
    if (d.yerineGecen) e.push(['bilgi', `${d.yerineGecen.donemSira}. yarıyılda tekrar alındı (${d.yerineGecen.not}). Bu not dönem ANO'sunda kalır, AGNO'ya girmez.`]);
    else if (d.basari === 'kaldi' && d.dcKosulu !== 'kaldi') e.push(['olumsuz', d.not === 'D' ? 'Devamsız: tekrar alınmalı.' : 'Başarısız: tekrar alınmalı.']);
    return e.map(([tur, metin]) => `<span class="tr-etiket tr-etiket-${tur}">${escHtml(metin)}</span>`).join('');
}

function donemSonucHtml(s) {
    if (!s.notluDersSayisi) {
        const plan = s.dersler.filter(d => d.tur === 'planli').reduce((t, d) => t + d.kredi, 0);
        return `<p class="tr-bos-sonuc">${plan ? `Planlanan ${krediYaz(plan)} kredi. Notları girince ortalama burada görünür.` : 'Kredi ve harf notu girince bu yarıyılın ortalaması burada görünür.'}</p>`;
    }
    let html = `<div class="tr-sonuc-satir">
        <div class="tr-sonuc-kutu"><span>Dönem ANO</span><strong class="${ortalamaSinifi(s.ano)}">${sayi2(s.ano)}</strong><small>${s.anoKredi ? krediYaz(s.anoKredi) + ' kredi' : 'ortalamaya giren ders yok'}</small></div>
        <div class="tr-sonuc-kutu tr-sonuc-agno"><span>${s.sira}. yarıyıl sonu AGNO</span><strong class="${ortalamaSinifi(s.agno)}">${sayi2(s.agno)}</strong><small>${s.agnoKredi ? krediYaz(s.agnoKredi) + ' kredi' : '—'}</small></div>
    </div>`;
    const te = s.tekrarEtkisi;
    if (te && te.adet > 1 && te.fark != null) html += te.fark === 0
        ? `<p class="tr-rozet tr-rozet-tekrar">Bu yarıyıldaki ${te.adet} ders tekrarı birlikte AGNO'nu değiştirmedi.</p>`
        : `<p class="tr-rozet tr-rozet-tekrar">Bu yarıyıldaki ${te.adet} ders tekrarı birlikte AGNO'nu ${Math.abs(te.fark).toFixed(2)} puan ${te.fark > 0 ? 'yükseltti' : 'düşürdü'}: tekrar etmeseydin ${sayi2(te.agnoTekrarsiz)} olacaktı, şimdi ${sayi2(te.agno)}.</p>`;
    if (s.onur) html += `<p class="tr-rozet tr-rozet-onur">${s.onur === 'yuksek_onur' ? 'Yüksek onur' : 'Onur'} aralığında (dönem ANO ${s.onur === 'yuksek_onur' ? '3.51–4.00' : '3.00–3.50'}). Ayrıca normal ders yükünü tamamlamış ve disiplin cezası almamış olmak gerekir.</p>`;
    if (s.ustYariyilEngeli) html += `<p class="tr-rozet tr-rozet-uyari">4. yarıyıl sonunda AGNO 1.80'in altında: lisans öğrencileri ortalamayı 1.80'e çıkarana kadar üst yarıyıldan ders alamaz, başarısız derslerini tekrar eder (Yönetmelik m.29/2).</p>`;
    return html;
}

function ozetHtml(r) {
    if (r.agno == null && !r.tekrarAlinacaklar.length && !r.alinmayanlar.length)
        return '<p class="tr-bos-sonuc">Derslerini girdikçe genel durumun burada özetlenir.</p>';
    let html = `<div class="gano-sonuc-grid">
        <div class="gano-sonuc-kutu gano-agno-kutu"><div class="gano-sonuc-etiket">Güncel AGNO</div><div class="gano-sonuc-deger ${ortalamaSinifi(r.agno)}">${sayi2(r.agno)}</div><div class="gano-sonuc-alt">${krediYaz(r.agnoKredi)} kredi üzerinden</div></div>
        <div class="gano-sonuc-kutu"><div class="gano-sonuc-etiket">Başarılan kredi</div><div class="gano-sonuc-deger">${krediYaz(r.tamamlananKredi)}</div><div class="gano-sonuc-alt">${r.tamamlananAkts ? `${krediYaz(r.tamamlananAkts)} AKTS · mezuniyet için 240` : 'G notlu dersler dahil'}</div></div>
        <div class="gano-sonuc-kutu"><div class="gano-sonuc-etiket">Mezuniyet ortalaması</div><div class="gano-sonuc-deger ${r.mezuniyetOrtalamasiYeterli ? 'gano-iyi' : 'gano-dusuk'}">${r.mezuniyetOrtalamasiYeterli == null ? '—' : r.mezuniyetOrtalamasiYeterli ? '✓' : '✗'}</div><div class="gano-sonuc-alt">En az 2.00 gerekir</div></div>
    </div>`;
    if (r.hedef) {
        const h = r.hedef;
        html += h.durum === 'plan_yok' ? `<div class="agno-hedef-karti agno-hedef-uyari"><strong>Hedef hesabı için planlanan ders yok.</strong><span>Bir yarıyıla kredisini yazıp notunu boş bıraktığın dersler plan sayılır.</span></div>`
            : h.durum === 'ulasilamaz' ? `<div class="agno-hedef-karti agno-hedef-uyari"><strong>${sayi2(h.deger)} hedefi bu planla ulaşılamıyor.</strong><span>Planlanan ${krediYaz(h.planKredi)} kredide ${sayi2(h.gerekenAno)} ortalama gerekirdi; en fazla 4.00 alınabilir.</span></div>`
            : h.durum === 'zaten_yeterli' ? `<div class="agno-hedef-karti"><strong>${sayi2(h.deger)} hedefi her durumda korunuyor.</strong><span>Planlanan derslerin hepsinden kalsan bile ortalama hedefin altına düşmüyor.</span></div>`
            : `<div class="agno-hedef-karti"><strong>${sayi2(h.deger)} hedefi için planlanan derslerde gereken ortalama: ${sayi2(h.gerekenAno)}</strong><span>Notu henüz girilmemiş ${krediYaz(h.planKredi)} kredi üzerinden. Planlanan tekrarların eski notları hesaptan çıkarıldı.</span></div>`;
    }
    const liste = (baslik, sinif, ogeler, satir) => ogeler.length ? `<div class="${sinif}"><div class="tr-liste-baslik">${baslik}</div>${ogeler.map(o => `<div class="tr-liste-satir">${satir(o)}${o.planlandi ? '<span class="tr-etiket tr-etiket-bilgi">planlandı</span>' : ''}</div>`).join('')}</div>` : '';
    html += liste('Tekrar alınacak dersler', 'tr-liste tr-liste-kalan', r.tekrarAlinacaklar,
        o => `<span class="grade-display-badge grade-display-${o.not.toLowerCase()}">${o.not}</span><span>${escHtml(o.ad || 'Adsız ders')} · ${o.kredi ? krediYaz(o.kredi) + ' kredi · ' : ''}${o.donemSira}. yarıyıl</span>`);
    html += liste('Hiç alınmamış dersler', 'tr-liste', r.alinmayanlar,
        o => `<span>${escHtml(o.ad || 'Adsız ders')} · ${o.kredi ? krediYaz(o.kredi) + ' kredi · ' : ''}${o.donemSira}. yarıyıl</span>`);
    return html;
}

function trSonuclariGuncelle() {
    const ozet = document.getElementById('tr-ozet');
    if (!ozet) return;
    let r;
    try {
        r = transkriptHesapla({ donemler: durum.donemler, hedefAgno: durum.hedef });
    } catch (hata) {
        ozet.innerHTML = `<p class="error-message">${escHtml(hata.message)}</p>`;
        hataKaydet('gano', 'transkript', hata.message);
        return;
    }
    r.donemler.forEach((s, index) => {
        const donem = durum.donemler[index];
        const sonuc = document.getElementById(`tr-donem-sonuc-${donem.id}`);
        if (sonuc) sonuc.innerHTML = donemSonucHtml(s);
        for (const d of s.dersler) {
            const etiket = document.getElementById(`tr-etiket-${d.id}`);
            if (etiket) etiket.innerHTML = dersEtiketleri(d);
            document.getElementById(`tr-ders-${d.id}`)?.classList.toggle('tr-ders-degisti', !!d.yerineGecen);
        }
        eklenebilirler.set(donem.id, s.eklenebilir);
        yukseltilebilirler.set(donem.id, s.yukseltilebilir);
        const buton = document.getElementById(`tr-ekle-btn-${donem.id}`);
        if (buton) buton.textContent = s.eklenebilir.length ? `+ Ders ekle (${s.eklenebilir.length} kalan ders var)` : '+ Ders ekle';
        const menu = document.getElementById(`tr-ekle-menu-${donem.id}`);
        if (menu && !menu.hidden) { if (s.eklenebilir.length || s.yukseltilebilir.length) menu.innerHTML = ekleMenuHtml(donem.id); else ekleMenuKapat(donem.id); }
    });
    ozet.innerHTML = ozetHtml(r);
}

// ---------- Olaylar ----------

function trAlanDegisti(el) {
    const bulunan = dersiBul(Number(el?.closest?.('.tr-ders')?.dataset.ders));
    const alan = el?.dataset?.alan;
    if (!bulunan || !['ad', 'kredi', 'not'].includes(alan)) return;
    bulunan.ders[alan] = alan === 'ad' ? el.value.slice(0, 120) : el.value;
    durumuKaydet();
    trSonuclariGuncelle();
    if (alan !== 'ad') istatistikPlanla(bulunan.donem.id);
}

function trPasifDegistir(dersId) {
    const bulunan = dersiBul(dersId);
    if (!bulunan) return;
    bulunan.ders.pasif = !bulunan.ders.pasif;
    durumuKaydet();
    trCiz();
    istatistikPlanla(bulunan.donem.id);
    document.querySelector(`#tr-ders-${dersId} .tr-pasif-btn`)?.focus();
}

function trDersEkle(donemId, veri) {
    const donem = durum.donemler.find(d => d.id === donemId);
    if (!donem) return;
    if (donem.dersler.length >= AZAMI_DERS) { mesajGoster(`Bir yarıyıla en fazla ${AZAMI_DERS} ders eklenebilir.`, true); return; }
    const ders = bosDers(veri && typeof veri === 'object' ? veri : {});
    donem.dersler.push(ders);
    durumuKaydet();
    trCiz();
    document.querySelector(`#tr-ders-${ders.id} ${ders.ad ? '.tr-not' : '.tr-ad'}`)?.focus();
}

// "Ders ekle": önceki yarıyıllardan kalınan ya da hiç alınmamış ders varsa bunları ve
// "yeni boş ders" seçeneğini listeleyen bir menü açar; yoksa doğrudan boş satır ekler.
const yariyilAdi = sira => `${sira}. Yarıyıl (${sira % 2 ? 'Güz' : 'Bahar'})`;

// Dersleri geldikleri yarıyıla göre gruplar; her öğe özgün dizinini (i) taşır, çünkü seçim
// o dizinle yapılır.
function yariyilaGoreGrupla(ogeler) {
    const gruplar = new Map();
    ogeler.forEach((o, i) => { if (!gruplar.has(o.donemSira)) gruplar.set(o.donemSira, []); gruplar.get(o.donemSira).push({ o, i }); });
    return [...gruplar].sort((a, b) => a[0] - b[0]);
}

function ekleMenuHtml(donemId) {
    const ogeler = eklenebilirler.get(donemId) ?? [];
    const yukseltme = yukseltilebilirler.get(donemId) ?? [];
    let html = `<button type="button" class="tr-ekle-oge tr-ekle-bos" data-nk-click="trDersEkle" data-nk-click-arg0="#${donemId}"><strong>Yeni boş ders</strong><span>Listede olmayan bir dersi elle gir</span></button>`;
    // Kalan dersler hangi yarıyıldan geldiğine göre ayrı başlıklar altında listelenir ki aynı
    // adlı ya da benzer dersler karışmasın; her satırda durum (kaldı / alınmadı) rozetle yazar.
    if (ogeler.length) html += `<div class="tr-ekle-menu-baslik">Kalan ve alınmamış derslerin</div>` + yariyilaGoreGrupla(ogeler).map(([sira, grup]) =>
        `<div class="tr-ekle-grup" role="group" aria-label="${yariyilAdi(sira)}"><div class="tr-ekle-grup-baslik">${yariyilAdi(sira)}</div>${grup.map(({ o, i }) =>
            `<button type="button" class="tr-ekle-oge tr-ekle-kalan" data-nk-click="trKalanEkle" data-nk-click-arg0="#${donemId}" data-nk-click-arg1="#${i}"><span class="tr-ekle-rozet tr-ekle-rozet-${o.neden === 'kaldi' ? 'kaldi' : 'alinmadi'}">${o.neden === 'kaldi' ? escHtml(o.not) : 'Almadın'}</span><span class="tr-ekle-metin"><strong>${escHtml(o.ad)}</strong><span>${o.neden === 'kaldi' ? `${sira}. yarıyılda ${escHtml(o.not)} ile kaldın` : `${sira}. yarıyılda almadın`}${o.kredi ? ' · ' + krediYaz(o.kredi) + ' kredi' : ''}</span></span></button>`).join('')}</div>`).join('');
    // Geçilen dersler çok olabildiği için düğme yerine, yarıyıllara ayrılmış açılır listede sunulur.
    if (yukseltme.length) html += `<label class="tr-ekle-menu-baslik" for="tr-yukselt-${donemId}">Not yükseltmek için geçtiğin bir dersi tekrar al</label>
        <select class="tr-yukselt-sec" id="tr-yukselt-${donemId}" data-donem="${donemId}" data-nk-change="trYukseltmeEkle" data-nk-change-arg0="@this"><option value="">-- Ders seç --</option>${yariyilaGoreGrupla(yukseltme).map(([sira, grup]) =>
            `<optgroup label="${yariyilAdi(sira)}">${grup.map(({ o, i }) => `<option value="${i}">${escHtml(o.ad)} · ${o.not}</option>`).join('')}</optgroup>`).join('')}</select>`;
    return html;
}

function ekleMenuKapat(donemId) {
    const menu = document.getElementById(`tr-ekle-menu-${donemId}`);
    if (menu) { menu.hidden = true; menu.replaceChildren(); }
    document.getElementById(`tr-ekle-btn-${donemId}`)?.setAttribute('aria-expanded', 'false');
}

function trDersEkleTikla(donemId) {
    const menu = document.getElementById(`tr-ekle-menu-${donemId}`);
    if (!((eklenebilirler.get(donemId) ?? []).length + (yukseltilebilirler.get(donemId) ?? []).length) || !menu) { trDersEkle(donemId); return; }
    if (!menu.hidden) { ekleMenuKapat(donemId); return; }
    ekleMenuAc(donemId, { odakla: true });
}

function ekleMenuAc(donemId, { odakla = false } = {}) {
    const menu = document.getElementById(`tr-ekle-menu-${donemId}`);
    if (!menu) return;
    menu.innerHTML = ekleMenuHtml(donemId);
    menu.hidden = false;
    document.getElementById(`tr-ekle-btn-${donemId}`)?.setAttribute('aria-expanded', 'true');
    if (odakla) menu.querySelector('button')?.focus({ preventScroll: true });
}

function trYukseltmeEkle(el) {
    const donemId = Number(el?.dataset?.donem);
    const secenek = el?.value === '' ? null : yukseltilebilirler.get(donemId)?.[Number(el.value)];
    if (!secenek) return;
    trDersEkle(donemId, { ad: secenek.ad, kredi: String(secenek.kredi), anahtar: secenek.anahtar || '', akts: secenek.akts || 0 });
}

function trKalanEkle(donemId, index) {
    const secenek = eklenebilirler.get(donemId)?.[index];
    if (!secenek) return;
    trDersEkle(donemId, { ad: secenek.ad, kredi: secenek.kredi ? String(secenek.kredi) : '', anahtar: secenek.anahtar || '', akts: secenek.akts || 0 });
    // Başka kalan ders varsa menü açık kalır: art arda eklemek için her seferinde yeniden açmak
    // gerekmez. Odak, yeni eklenen dersin not alanında bırakılır.
    if ((eklenebilirler.get(donemId) ?? []).length) ekleMenuAc(donemId);
}

function trDersSil(dersId) {
    const bulunan = dersiBul(dersId);
    if (!bulunan) return;
    bulunan.donem.dersler.splice(bulunan.index, 1);
    durumuKaydet();
    trCiz();
    istatistikPlanla(bulunan.donem.id);
}

function trDonemEkle() {
    if (durum.donemler.length >= AZAMI_DONEM) { mesajGoster(`En fazla ${AZAMI_DONEM} yarıyıl eklenebilir.`, true); return; }
    const donem = { id: yeniId(), dersler: [] };
    durum.donemler.push(donem);
    // Önceki yarıyıllardan kalan ya da alınmamış ders varsa yarıyıl boş açılır ve "Ders ekle"
    // menüsü bu dersleri sunar. Yoksa (her şey elle giriliyorsa) boş satırlar hazır gelir.
    const kalanVar = (() => { try { return transkriptHesapla({ donemler: durum.donemler }).donemler.at(-1).eklenebilir.length > 0; } catch (hata) { return false; } })();
    if (!kalanVar) donem.dersler.push(bosDers(), bosDers(), bosDers(), bosDers());
    durumuKaydet();
    mesajGoster('');
    trCiz();
    const el = document.getElementById(`tr-donem-${donem.id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (kalanVar) ekleMenuAc(donem.id, { odakla: true });
    else el?.querySelector('.tr-ad')?.focus({ preventScroll: true });
}

function trDonemSil(donemId) {
    const index = durum.donemler.findIndex(d => d.id === donemId);
    if (index === -1) return;
    const dolu = durum.donemler[index].dersler.some(d => d.ad || d.kredi || d.not);
    if (dolu && !confirm(`${index + 1}. yarıyıl ve içindeki dersler silinsin mi?`)) return;
    durum.donemler.splice(index, 1);
    durumuKaydet();
    trCiz();
}

function trHedefDegisti(el) {
    const deger = el.value.trim();
    const n = Number(deger);
    durum.hedef = deger !== '' && Number.isFinite(n) && n >= 0 && n <= 4 ? deger : '';
    durumuKaydet();
    trSonuclariGuncelle();
    istatistikPlanla();
}

function trTemizle() {
    if (!confirm('Girdiğin tüm yarıyıllar ve dersler bu tarayıcıdan silinsin mi?')) return;
    yeniTranskriptIstatistigi();
    durum = durumuTemizle(null);
    durum.donemler.push({ id: yeniId(), dersler: [bosDers(), bosDers(), bosDers(), bosDers()] });
    durumuKaydet();
    mesajGoster('Tüm kayıt temizlendi.');
    trCiz();
    planDurumunuCiz();
}

function trDisaAktar() {
    const veri = { uygulama: 'ktu-not-simulatoru', tur: 'transkript', surum: 1, hedef: durum.hedef, plan: durum.plan,
        donemler: durum.donemler.map(d => ({ dersler: d.dersler.map(({ ad, kredi, not, pasif, anahtar, akts }) => ({ ad, kredi, not, pasif, anahtar, akts })) })) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(veri, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'ktu-agno-transkript.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    mesajGoster('Yedek dosyası indirildi.');
}

async function trIceAktar(el) {
    const dosya = el?.files?.[0];
    if (el) el.value = '';
    if (!dosya) return;
    try {
        if (dosya.size > 512 * 1024) throw new Error('Dosya çok büyük.');
        const ham = JSON.parse(await dosya.text());
        if (ham?.tur !== 'transkript' || !Array.isArray(ham.donemler)) throw new Error('Bu dosya bir AGNO yedeği değil.');
        const yeni = durumuTemizle(ham);
        if (!yeni.donemler.length) throw new Error('Dosyada yarıyıl bulunamadı.');
        if (!confirm('Mevcut girişlerin yerine dosyadaki kayıt yüklensin mi?')) return;
        yeniTranskriptIstatistigi();
        durum = yeni;
        durumuKaydet();
        trCiz();
        planDurumunuCiz();
        istatistikPlanla();
        mesajGoster('Yedek yüklendi.');
    } catch (hata) {
        mesajGoster(hata instanceof SyntaxError ? 'Dosya okunamadı: geçerli bir yedek dosyası değil.' : hata.message, true);
    }
}

// ---------- Bölüm ders planı: fakülte > bölüm > plan ----------

function planSecimi() {
    const fakulte = planDizini?.fakulteler?.[Number(document.getElementById('tr-plan-fakulte')?.value)];
    const bolumDegeri = document.getElementById('tr-plan-bolum')?.value;
    const bolum = bolumDegeri === '' ? null : fakulte?.bolumler?.[Number(bolumDegeri)];
    const planDegeri = document.getElementById('tr-plan-surum')?.value;
    const plan = planDegeri === '' ? null : bolum?.planlar?.[Number(planDegeri)];
    return { fakulte: document.getElementById('tr-plan-fakulte')?.value === '' ? null : fakulte, bolum, plan };
}

function planSecenekleriniDoldur(id, ilkMetin, ogeler, etiket) {
    const sec = document.getElementById(id);
    if (!sec) return;
    sec.innerHTML = `<option value="">${ilkMetin}</option>` + ogeler.map((o, i) => `<option value="${i}">${escHtml(etiket(o))}</option>`).join('');
    sec.disabled = !ogeler.length;
}

function planDurumunuCiz(mesaj, hata = false) {
    const el = document.getElementById('tr-plan-durum');
    if (!el) return;
    if (mesaj) { el.innerHTML = `<p class="${hata ? 'error-message' : 'tr-plan-bilgi'}">${escHtml(mesaj)}</p>`; return; }
    if (!durum.plan) { el.innerHTML = ''; return; }
    let html = `<p class="tr-plan-bilgi"><strong>Yüklü plan:</strong> ${escHtml(durum.plan.etiket)}</p>`;
    if (durum.plan.turetilmis) html += `<p class="tr-rozet tr-rozet-dikkat">Bu kaynakta dersin kredisi yazmıyor; krediler haftalık ders saatlerinden (teorik + uygulama ve laboratuvarın yarısı) hesaplandı. Seminer, bitirme çalışması ve staj gibi derslerde farklı olabilir. Transkriptindeki kredilerle karşılaştır, gerekirse kredi alanını düzelt.</p>`;
    else if (durum.plan.eksik) html += `<p class="tr-rozet tr-rozet-dikkat">Bu planın kaynağında bazı bilgiler eksik. Kredisi boş gelen dersleri transkriptinden bakarak doldur.</p>`;
    el.innerHTML = html;
}

async function planDizininiYukle() {
    try {
        const yanit = await fetch('mufredat/index.json');
        if (!yanit.ok) throw new Error('HTTP ' + yanit.status);
        const veri = await yanit.json();
        if (!Array.isArray(veri?.fakulteler)) throw new Error('biçim');
        planDizini = veri;
        planSecenekleriniDoldur('tr-plan-fakulte', '-- Fakülte seç --', planDizini.fakulteler, f => f.ad);
    } catch (hata) {
        planDurumunuCiz('Ders planı listesi yüklenemedi. Derslerini elle girebilirsin.', true);
        hataKaydet('gano', 'plan_dizini', hata.message);
    }
}

function trPlanFakulteSecildi() {
    const { fakulte } = planSecimi();
    planSecenekleriniDoldur('tr-plan-bolum', fakulte ? '-- Bölüm seç --' : '-- Önce fakülte seç --', fakulte?.bolumler ?? [], b => b.ad);
    trPlanBolumSecildi();
}

function trPlanBolumSecildi() {
    const { bolum } = planSecimi();
    const sec = document.getElementById('tr-plan-surum');
    if (sec) {
        const planlar = bolum?.planlar ?? [];
        sec.innerHTML = `<option value="">${bolum ? '-- Ders planı seç --' : '-- Önce bölüm seç --'}</option>` + planlar.map((p, i) => `<option value="${i}">${escHtml(p.ad)}</option>`).join('');
        sec.disabled = !planlar.length;
    }
    trPlanSurumSecildi();
}

function trPlanSurumSecildi() {
    const buton = document.getElementById('tr-plan-uygula');
    if (buton) buton.disabled = !planSecimi().plan;
}

async function trPlanUygula() {
    const { fakulte, bolum, plan } = planSecimi();
    if (!fakulte || !bolum || !plan || !PLAN_KIMLIGI.test(plan.id)) return;
    const dolu = durum.donemler.some(d => d.dersler.some(x => x.ad || x.kredi || x.not));
    if (dolu && !confirm('Şu an girili olan yarıyıllar ve notlar silinip seçtiğin planın dersleri yüklenecek. Devam edilsin mi?')) return;
    const buton = document.getElementById('tr-plan-uygula');
    if (buton) buton.disabled = true;
    try {
        const yanit = await fetch(`mufredat/${plan.id}.json`);
        if (!yanit.ok) throw new Error('HTTP ' + yanit.status);
        const veri = await yanit.json();
        const yariyillar = (Array.isArray(veri?.yariyillar) ? veri.yariyillar : []).filter(y => Number.isInteger(y?.y) && y.y >= 1 && y.y <= 12 && Array.isArray(y.d));
        if (!yariyillar.length) throw new Error('boş plan');
        const yeni = durumuTemizle(null);
        yeniTranskriptIstatistigi();
        durum = yeni;
        const sonYariyil = Math.max(...yariyillar.map(y => y.y));
        for (let sira = 1; sira <= sonYariyil; sira++) {
            const dersler = (yariyillar.find(y => y.y === sira)?.d ?? []).slice(0, AZAMI_DERS).map((d, index) => bosDers({
                ad: String(d.a ?? '').slice(0, 120),
                kredi: Number.isFinite(d.kr) && d.kr >= 0 && d.kr <= 30 ? String(d.kr) : '',
                // Kodlu ders koduyla, seçmeli yuvası plandaki yeriyle eşleşir: yuvaya hangi ders
                // alınırsa alınsın (ad değişse de) tekrar aynı yuvanın denemesi sayılır.
                anahtar: d.k ? String(d.k).slice(0, 40) : `yuva:${sira}.${index + 1}`,
                akts: Number.isFinite(d.ak) && d.ak > 0 ? d.ak : 0
            }));
            durum.donemler.push({ id: yeniId(), dersler });
        }
        durum.plan = { id: plan.id, etiket: `${bolum.ad} · ${plan.ad}`.slice(0, 240), turetilmis: plan.turetilmis === true, eksik: plan.eksik === true };
        durumuKaydet();
        trCiz();
        planDurumunuCiz();
        mesajGoster('');
        document.getElementById('tr-donemler')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (hata) {
        planDurumunuCiz('Seçilen ders planı yüklenemedi. Biraz sonra tekrar dene ya da derslerini elle gir.', true);
        hataKaydet('gano', 'plan_yukle', hata.message);
    } finally {
        trPlanSurumSecildi();
    }
}

// ---------- Plan hatası / eksik bölüm bildirimi ----------

function bildirMesaji(metin, hata = false) {
    const el = document.getElementById('tr-bildir-mesaj');
    if (!el) return;
    el.textContent = metin;
    el.className = metin ? (hata ? 'error-message' : 'nk-basari') : '';
}

function bildirSecimi() {
    const deger = id => document.getElementById(id)?.value ?? '';
    const f = deger('tr-bildir-fakulte'), b = deger('tr-bildir-bolum'), p = deger('tr-bildir-plan');
    const fakulte = f === '' || f === 'diger' ? null : planDizini?.fakulteler?.[Number(f)];
    const bolum = b === '' || b === 'diger' ? null : fakulte?.bolumler?.[Number(b)];
    const plan = p === '' || p === 'yok' ? null : bolum?.planlar?.[Number(p)];
    return { f, b, p, fakulte, bolum, plan };
}

function trBildirFakulteSecildi() {
    const { fakulte } = bildirSecimi();
    const sec = document.getElementById('tr-bildir-bolum');
    if (sec) sec.innerHTML = (fakulte ? '<option value="">-- Bölüm seç --</option>' + fakulte.bolumler.map((o, i) => `<option value="${i}">${escHtml(o.ad)}</option>`).join('') : '')
        + '<option value="diger">Diğer / bölümüm listede yok</option>';
    trBildirBolumSecildi();
}

function trBildirBolumSecildi() {
    const { b, bolum } = bildirSecimi();
    const sec = document.getElementById('tr-bildir-plan');
    if (sec) sec.innerHTML = '<option value="">-- Belirli bir plan değil --</option>'
        + (bolum ? bolum.planlar.map((o, i) => `<option value="${i}">${escHtml(o.ad)}</option>`).join('') : '')
        + '<option value="yok">Planım listede yok</option>';
    const tur = document.getElementById('tr-bildir-tur');
    if (tur && b === 'diger') tur.value = 'bolum_yok';
}

function trBildirAc() {
    const form = document.getElementById('tr-bildir-form'), buton = document.getElementById('tr-bildir-ac');
    if (!form) return;
    const acilacak = form.hidden;
    form.hidden = !acilacak;
    buton?.setAttribute('aria-expanded', String(acilacak));
    if (!acilacak) return;
    bildirMesaji('');
    // Üstteki seçimden başla: kullanıcı planını zaten seçtiyse yeniden seçmesin.
    const fakulteSec = document.getElementById('tr-bildir-fakulte');
    fakulteSec.innerHTML = '<option value="">-- Fakülte seç --</option>' + (planDizini?.fakulteler ?? []).map((o, i) => `<option value="${i}">${escHtml(o.ad)}</option>`).join('')
        + '<option value="diger">Diğer / fakültem listede yok</option>';
    fakulteSec.value = document.getElementById('tr-plan-fakulte')?.value ?? '';
    trBildirFakulteSecildi();
    const bolumDegeri = document.getElementById('tr-plan-bolum')?.value ?? '';
    if (bolumDegeri !== '') { document.getElementById('tr-bildir-bolum').value = bolumDegeri; trBildirBolumSecildi(); }
    const planDegeri = document.getElementById('tr-plan-surum')?.value ?? '';
    if (planDegeri !== '') document.getElementById('tr-bildir-plan').value = planDegeri;
    document.getElementById('tr-bildir-aciklama')?.focus();
}

async function trBildirGonder() {
    const { f, b, p, fakulte, bolum, plan } = bildirSecimi();
    const aciklamaEl = document.getElementById('tr-bildir-aciklama'), buton = document.getElementById('tr-bildir-gonder');
    const aciklama = (aciklamaEl?.value ?? '').replace(/\s+/g, ' ').trim();
    if (f === '') { bildirMesaji('Fakülteni seç ya da "Diğer"i işaretle.', true); return; }
    if (aciklama.length < 10) { bildirMesaji('Sorunu birkaç kelimeyle açıkla (en az 10 karakter).', true); aciklamaEl?.focus(); return; }
    if (buton) buton.disabled = true;
    try {
        const { data, error } = await getSupabase().rpc('plan_hatasi_bildir', {
            p_fakulte: fakulte?.ad ?? 'Diğer',
            p_bolum: bolum?.ad ?? (b === 'diger' || f === 'diger' ? 'Diğer' : null),
            p_plan_kimligi: plan && PLAN_KIMLIGI.test(plan.id) ? plan.id : null,
            p_plan_adi: plan?.ad ?? (p === 'yok' ? 'Listede yok' : null),
            p_tur: document.getElementById('tr-bildir-tur')?.value || 'diger',
            p_aciklama: aciklama.slice(0, 1000)
        });
        if (error) throw error;
        if (data?.hata === 'cok_fazla') { bildirMesaji('Şu an çok fazla bildirim alıyoruz. Lütfen daha sonra tekrar dene.', true); return; }
        if (!data?.basarili) throw new Error(data?.hata || 'yanit');
        if (aciklamaEl) aciklamaEl.value = '';
        document.getElementById('tr-bildir-form').hidden = true;
        document.getElementById('tr-bildir-ac')?.setAttribute('aria-expanded', 'false');
        bildirMesaji('Teşekkürler, bildirimin bize ulaştı. İnceleyip planı düzelteceğiz.');
    } catch (hata) {
        bildirMesaji('Bildirim şu an gönderilemedi. Lütfen biraz sonra tekrar dene.', true);
        hataKaydet('gano', 'plan_bildir', hata?.message || String(hata));
    } finally {
        if (buton) buton.disabled = false;
    }
}

// ---------- Mod seçimi: dönem dönem / hızlı hesap ----------

function agnoModSec(mod) {
    const secili = mod === 'hizli' ? 'hizli' : 'transkript';
    for (const ad of ['transkript', 'hizli']) {
        const panel = document.getElementById(`agno-mod-${ad}`);
        const buton = document.getElementById(`agno-mod-btn-${ad}`);
        if (panel) panel.hidden = ad !== secili;
        if (buton) { buton.classList.toggle('active', ad === secili); buton.setAttribute('aria-pressed', String(ad === secili)); }
    }
    try { localStorage.setItem(MOD_ANAHTARI, secili); } catch (hata) { /* yok say */ }
}

function transkriptSayfasiBaslat() {
    if (baslatildi || !document.getElementById('tr-donemler')) return;
    baslatildi = true;
    durumuYukle();
    trCiz();
    planDurumunuCiz();
    planDizininiYukle();
    let mod = 'transkript';
    try { mod = localStorage.getItem(MOD_ANAHTARI) || mod; } catch (hata) { /* yok say */ }
    agnoModSec(mod);
}

export { trBildirAc, trBildirFakulteSecildi, trBildirBolumSecildi, trBildirGonder, trYukseltmeEkle, trDersEkleTikla, trPlanFakulteSecildi, trPlanBolumSecildi, trPlanSurumSecildi, trPlanUygula, trAlanDegisti, trPasifDegistir, trDersEkle, trKalanEkle, trDersSil, trDonemEkle, trDonemSil, trHedefDegisti, trTemizle, trDisaAktar, trIceAktar, trSonuclariGuncelle, agnoModSec, transkriptSayfasiBaslat };
