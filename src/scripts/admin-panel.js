const SUPABASE_URL = 'https://tsfscfgwbmiouptsljyi.supabase.co';
const SUPABASE_KEY = 'sb_publishable_7VUXgTfS6iYY3NU0IVwYpA_FRI0t7MI';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
let chartInstances = {};

// ── GİRİŞ ──
// v5 güvenlik güncellemesi: Önceden girişten sonra tüm admin işlemleri (ders
// onaylama, duyuru/anket yönetimi, fakülte/bölüm ekleme vb.) doğrudan tablo
// çağrılarıyla yapılıyordu; asıl yetki sınırı tamamen o tabloların RLS'ine
// kalmıştı ve bazı tablolar (dersler, ders_verileri, ano_* log tabloları)
// RLS'siz (UNRESTRICTED) olduğu için herkes panele hiç girmeden bu tablolara
// doğrudan yazabiliyordu. Artık girişte gerçek bir sunucu oturum token'ı
// (admin_oturum_olustur, ny_oturum_* ile aynı desen) üretiliyor ve panelin
// yaptığı HER yazma/silme işlemi bu token'ı isteyen bir admin_* RPC'si
// üzerinden gidiyor (bkz. supabase-admin-guvenlik-v5.sql).
function adminToken() { return sessionStorage.getItem('admin_token') || ''; }
document.addEventListener('DOMContentLoaded', () => NKDosyaErisim.ayarla({ adminToken }));

// Bir admin_* RPC'si {basarili:false, hata:'yetkisiz'} döndüyse (token süresi
// dolmuş/geçersiz) oturumu temizleyip giriş ekranına döner ve true döner —
// çağıran fonksiyon bu durumda kendi normal akışını (tabloyu yeniden yükleme
// vb.) atlamalı.
function adminYetkisizIseGirisEkraninaDon(sonuc) {
    if (sonuc && sonuc.hata === 'yetkisiz') {
        sessionStorage.removeItem('admin_token');
        alert('Oturum süresi doldu, tekrar giriş yapmalısınız.');
        location.reload();
        return true;
    }
    return false;
}

// admin_ano_gruplari_getir / admin_ano_grup_sayisi gibi "table"/skaler dönen okuma RPC'leri
// geçersiz token'da json {basarili:false} değil, doğrudan bir SQL hatası ('yetkisiz' mesajıyla)
// fırlatıyor — bu yüzden onlar için ayrı, hata mesajını kontrol eden bir yardımcı gerekiyor.
function oturumSuresiDolduMuKontrolEt(errorMesaji) {
    if (errorMesaji && errorMesaji.includes('yetkisiz')) {
        sessionStorage.removeItem('admin_token');
        alert('Oturum süresi doldu, tekrar giriş yapmalısınız.');
        location.reload();
        return true;
    }
    return false;
}

async function girisYap() {
    const sifre = document.getElementById('sifre-input').value.trim();
    if (!sifre) return;
    // Şifre artık client-side'da okunmuyor — admin_config tablosu anon key ile hiç okunamıyor
    // (bkz. check_admin_password SQL fonksiyonu). admin_oturum_olustur şifreyi sunucuda bir kez
    // daha doğrulayıp rastgele bir oturum token'ı üretiyor; panel artık şifreyi değil, sadece
    // bu token'ı saklıyor ve her admin işleminde onu gönderiyor.
    const { data: sonuc, error } = await sb.rpc('admin_oturum_olustur', { p_sifre: sifre });
    if (error) { document.getElementById('giris-hata').textContent = 'Bağlantı hatası.'; return; }
    if (sonuc && sonuc.basarili && sonuc.token) {
        sessionStorage.setItem('admin_token', sonuc.token);
        document.getElementById('giris-ekrani').style.display = 'none';
        document.getElementById('admin-panel').style.display = 'block';
        panelBaslat();
    } else if (sonuc && sonuc.hata === 'cok_fazla_deneme') {
        document.getElementById('giris-hata').textContent = '⏳ Çok fazla hatalı deneme yapıldı. Yaklaşık bir saat sonra tekrar deneyin.';
    } else {
        document.getElementById('giris-hata').textContent = '❌ Yanlış şifre.';
    }
}

async function cikisYap() {
    NKDosyaErisim.temizle();
    const token = adminToken();
    sessionStorage.removeItem('admin_token');
    if (token) { try { await sb.rpc('admin_oturum_iptal', { p_admin_token: token }); } catch (e) {} }
    location.reload();
}

if (sessionStorage.getItem('admin_token')) {
    document.getElementById('giris-ekrani').style.display = 'none';
    document.getElementById('admin-panel').style.display = 'block';
    window.addEventListener('DOMContentLoaded', panelBaslat);
}

async function panelBaslat() {
    await duyuruSuresiBitenleriKapat();
    await istatistikleriYukle();
    platformOzetiYukle(); canKullanimYukle();
    onayBekleyenSayisiGoster();
    soruOnayBekleyenSayisiGoster();
    isletimOzetiYukle();
    veritabaniDurumuYukle();
}

function sekmeDegistir(bolum, btn) {
    document.querySelectorAll('.panel-bolum').forEach(b => b.classList.remove('aktif'));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('aktif'));
    document.getElementById('bolum-' + bolum).classList.add('aktif');
    btn.classList.add('aktif');
    if (bolum === 'dersler') { dersFiltreFakulteDoldur(); dersleriYukle(); }
    else if (bolum === 'sorular') { sorulariYukle(); tumSorulariYukle(); nkAdminDersleriYukle(); bildirimleriYukle(); adminDuzeltmeTalepleriniYukle(); guvenlikOlaylariniYukle(); }
    else if (bolum === 'veriler') { veriFiltreFakulteDoldur(); }
    else if (bolum === 'duyurular') { duyurulariYukle(); duyuruKutulariRenderla(); duyuruSimgeDugmeleriniCiz(); }
    else if (bolum === 'anketler') { anketleriYukle(); anketSorulariRenderla(); }
    else if (bolum === 'fakulteler') { fakulteleriYukle(); bolumleriYukle(); fakulteSelectDoldur(); planBildirimleriYukle(); }
    else if (bolum === 'istatistik') { istatistikleriYukle(); platformOzetiYukle(); canKullanimYukle(); isletimOzetiYukle(); veritabaniDurumuYukle(); }
    else if (bolum === 'tier') tierIstatistikYukle();
    else if (bolum === 'rekorlar') rekorlariYukle();
    else if (bolum === 'derin') derinAnalizYukle();
    else if (bolum === 'anodersler') anoDersAnalizYukle();
    else if (bolum === 'agnodonem') agnoDonemOzetiYukle();
    else if (bolum === 'oyun') oyunIstatistikYukle();
}

async function platformOzetiYukle() {
    const alan = document.getElementById('platform-ozeti');
    if (!alan) return;
    alan.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const { data, error } = await sb.rpc('admin_platform_ozeti', { p_admin_token: adminToken() });
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        const eksik = ['42883', 'PGRST202'].includes(error.code);
        alan.innerHTML = `<div class="bos-mesaj">${eksik ? 'Platform özeti için 010 migrationını çalıştırın.' : 'Platform özeti şu anda alınamadı.'}</div>`;
        return;
    }
    const kartlar = [
        ['👤', 'Kayıtlı kullanıcı', data?.kayitli_kullanici, `${Number(data?.kullanici_adi || 0).toLocaleString('tr-TR')} kullanıcı adı belirledi`],
        ['📚', 'Ders', data?.ders, 'Hesaplama bölümündeki dersler'],
        ['📈', 'Ders verisi', data?.ders_verisi, 'Paylaşılan ortalama ve sınıf verileri'],
        ['🎓', 'Kayıtlı AGNO dönemi', data?.kayitli_agno_donemi, 'Kullanıcıların kaydettiği dönemler'],
        ['🗂️', 'Not Kutusu dersi', data?.not_kutusu_dersi, 'Arşivdeki ders klasörleri'],
        ['📝', 'Toplam paylaşım', data?.paylasim, `${Number(data?.onayli_paylasim || 0).toLocaleString('tr-TR')} onaylı · ${Number(data?.bekleyen_paylasim || 0).toLocaleString('tr-TR')} bekliyor`],
        ['📎', 'Saklanan dosya', data?.saklanan_dosya, 'Silinmiş ve temizliktekiler hariç'],
        ['💬', 'Emoji tepkisi', data?.emoji_tepkisi, 'Paylaşımlara verilen tepkiler'],
        ['🚩', 'Açık bildirim', data?.acik_bildirim, `${Number(data?.bekleyen_duzeltme || 0).toLocaleString('tr-TR')} düzeltme talebi bekliyor`]
    ];
    alan.innerHTML = `<div class="stat-karti-grid platform-ozet-kartlari">${kartlar.map(([ikon, baslik, deger, alt]) => `<div class="stat-karti"><div class="stat-karti-baslik">${ikon} ${baslik}</div><div class="stat-karti-deger">${Number(deger || 0).toLocaleString('tr-TR')}</div><div class="stat-karti-alt">${alt}</div></div>`).join('')}</div>`;
}

// Veritabanı doluluğu ve bugünkü anonim kayıt sayaçları (migrations/021). Ücretsiz planda
// veritabanı 500 MB'ta salt okunur olur; 440 MB'ta anonim kayıt kendiliğinden durur.
async function veritabaniDurumuYukle() {
    const alan = document.getElementById('veritabani-durumu');
    if (!alan) return;
    const { data, error } = await sb.rpc('admin_veritabani_durumu', { p_admin_token: adminToken() });
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        alan.innerHTML = ['42883', 'PGRST202'].includes(error.code) ? '<div class="bos-mesaj">Veritabanı durumu için 021 migrationını çalıştırın.</div>' : '';
        return;
    }
    const d = data || {}, mb = b => (Number(b || 0) / 1048576).toFixed(0);
    const yuzde = Math.min(100, Math.round(Number(d.boyut_bayt || 0) * 100 / Number(d.sinir_bayt || 1)));
    const renk = d.kayit_durdu ? 'var(--red, #dc2626)' : yuzde >= 70 ? 'var(--yellow, #d97706)' : 'var(--accent)';
    const bugun = (d.bugun || []).filter(x => Number(x.adet) > 0);
    alan.innerHTML = `<div class="admin-tablo-wrapper"><div class="admin-tablo-baslik"><span>🗄️ Veritabanı Doluluğu</span><button class="btn btn-gri" data-nk-click="veritabaniDurumuYukle">↻ Yenile</button></div>
        <div style="padding:4px 2px 10px;">
            <div style="display:flex;justify-content:space-between;font-size:0.88em;margin-bottom:6px;"><strong>${mb(d.boyut_bayt)} MB / ${mb(d.sinir_bayt)} MB (%${yuzde})</strong><span style="color:var(--muted);">Anonim kayıt ${mb(d.tavan_bayt)} MB'ta durur</span></div>
            <div style="background:var(--border);border-radius:6px;height:10px;"><div style="background:${renk};height:10px;border-radius:6px;width:${yuzde}%"></div></div>
            ${d.kayit_durdu ? '<p style="color:var(--red, #dc2626);font-size:0.86em;margin:8px 0 0;"><strong>Anonim kayıt durdu.</strong> Eski istatistik kayıtlarını arşivleyip silmeden yeni kayıt alınmaz; hesaplama araçları çalışmaya devam eder.</p>' : ''}
            ${Number(d.giris_denemesi_son_saat) ? `<p style="font-size:0.86em;margin:8px 0 0;">Son bir saatte <strong>${Number(d.giris_denemesi_son_saat)}</strong> hatalı yönetici girişi denemesi (30'da giriş bir saat kilitlenir).</p>` : ''}
        </div>
        ${bugun.length ? `<table><thead><tr><th>Bugün yazılan tablo</th><th>Kayıt</th><th>Günlük sınır</th></tr></thead><tbody>${bugun.map(x => `<tr><td>${escHtml(x.tablo)}</td><td>${Number(x.adet).toLocaleString('tr-TR')}</td><td>${x.sinir == null ? '—' : Number(x.sinir).toLocaleString('tr-TR')}</td></tr>`).join('')}</tbody></table>` : ''}
        <p style="font-size:0.8em;color:var(--muted);margin:8px 2px 0;">En büyük tablolar: ${(d.en_buyuk_tablolar || []).map(t => `${escHtml(t.tablo)} ${mb(t.bayt)} MB`).join(' · ')}</p>
    </div>`;
}

async function isletimOzetiYukle() {
    const alan=document.getElementById('isletim-ozeti');if(!alan)return;
    alan.innerHTML='<div class="yukleniyor">Yükleniyor...</div>';
    const {data,error}=await sb.rpc('admin_isletim_ozeti',{p_admin_token:adminToken()});
    if(error){
        if(oturumSuresiDolduMuKontrolEt(error.message))return;
        console.warn('[işletim-özeti] RPC başarısız:',error.code||'bilinmeyen');
        const eksik=['42883','PGRST202'].includes(error.code);
        const yetki=error.code==='42501'||/yetkisiz/i.test(error.message||'');
        alan.innerHTML=`<div class="bos-mesaj">${eksik?'İşletim özeti RPC’si bulunamadı. 007 migrationını çalıştırın.':yetki?'İşletim özetine erişim reddedildi. Yönetici oturumunu yenileyin.':'İşletim özeti şu anda alınamadı.'}</div>`;
        return;
    }
    const tekrar=data?.tekrarli_hatalar||[];
    alan.innerHTML=`<div class="stat-karti-grid isletim-kartlari"><div class="stat-karti"><div class="stat-karti-baslik">Son 24 saat hata</div><div class="stat-karti-deger">${Number(data?.son_24_saat||0)}</div></div><div class="stat-karti"><div class="stat-karti-baslik">Son 7 gün hata</div><div class="stat-karti-deger">${Number(data?.son_7_gun||0)}</div></div><div class="stat-karti"><div class="stat-karti-baslik">Temizlik bekleyen dosya</div><div class="stat-karti-deger">${Number(data?.temizlik_bekleyen||0)}</div></div></div>${tekrar.length?`<table><thead><tr><th>Kategori</th><th>Kod</th><th>Güvenli mesaj</th><th>Adet</th><th>Son görülme</th></tr></thead><tbody>${tekrar.map(h=>`<tr><td>${escHtml(h.kategori)}</td><td><code>${escHtml(h.kod)}</code></td><td>${escHtml(h.mesaj)}</td><td>${Number(h.adet)}</td><td>${new Date(h.son_tarih).toLocaleString('tr-TR')}</td></tr>`).join('')}</tbody></table>`:'<div class="bos-mesaj">Son 7 günde kayıtlı üye hatası yok.</div>'}`;
}

async function onayBekleyenSayisiGoster() {
    const { count } = await sb.from('dersler').select('id', { count: 'exact', head: true }).eq('onaylandi', false);
    const badge = document.getElementById('onay-badge');
    if (count && count > 0) { badge.textContent = count; badge.style.display = 'inline'; }
    else { badge.style.display = 'none'; }
}

function aralikDegisti() {
    const val = document.getElementById('istat-aralik').value;
    const ozelDiv = document.getElementById('filtre-tarih-ozel');
    if (val === 'ozel') {
        ozelDiv.classList.add('aktif');
    } else {
        ozelDiv.classList.remove('aktif');
        istatistikleriYukle();
    }
}

// ── İSTATİSTİKLER ──
// "Uygula"ya art arda basmak ya da sekmeye girer girmez aralık değiştirmek gibi durumlarda
// birden fazla istatistikleriYukle() çağrısı aynı anda uçuşabiliyor. Ağdan geç dönen ESKİ bir
// çağrı, kullanıcının o sırada seçtiği YENİ (ör. özel aralık) sonucun üzerine yazmasın diye
// her çağrıya bir sıra numarası veriyor, yalnızca en son başlatılan çağrının sonucunu uyguluyoruz.
let istatistikIstekSayaci = 0;
const GUN_MS = 86400000;
const trGun = ms => new Date(ms + 3 * 3600000).toISOString().slice(0, 10);
const trBaslangic = gun => Date.parse(gun + 'T00:00:00+03:00');

function grafikAraligi(secim, bas, bit, simdi = Date.now()) {
    const ozel = secim === 'ozel';
    const son = ozel && bit ? Math.min(simdi, trBaslangic(bit) + GUN_MS - 1) : simdi;
    const gun = Number(secim) || 30;
    const ilk = ozel && bas ? trBaslangic(bas) : gun === 1 ? son - GUN_MS
        : trBaslangic(trGun(son)) - (gun - 1) * GUN_MS;
    if (ilk > son) throw new Error('Başlangıç tarihi bitiş tarihinden veya bugünden sonra olamaz.');
    const gunler = [];
    for (let t = trBaslangic(trGun(ilk)); t <= son; t += GUN_MS) gunler.push(trGun(t));
    return { ilk, son, gunler };
}

// Aynı yönetici oturumundaki okumalar DB'de aynı oturum satırını güncelliyor.
// Filtre değiştiğinde sırada bekleyen eski sorguları göndermeden bırak.
const istatistikSirasi = [];
let etkinOkuma = 0;
function istatistikOkuyucu(gecerliMi) {
    return async (ad, parametreler, hazirla = sorgu => sorgu) => {
        if (etkinOkuma >= 3) await new Promise(resolve => istatistikSirasi.push(resolve));
        else etkinOkuma++;
        try {
            for (let deneme = 0; deneme < 3; deneme++) {
                if (!gecerliMi()) throw new Error('Filtre değişti');
                const sonuc = await hazirla(sb.rpc(ad, parametreler));
                const hata = sonuc.error;
                if (deneme === 2 || !hata || !(hata.code === '57014' || /timeout/i.test(hata.message))) return sonuc;
                await new Promise(resolve => setTimeout(resolve, 400 * (deneme + 1)));
            }
        } finally {
            const sonraki = istatistikSirasi.shift();
            if (sonraki) sonraki();
            else etkinOkuma--;
        }
    };
}

// Günlük seriyi kartlardaki bağımsız toplamla denetle. Bazı eski tarih
// fonksiyonları kendi içinde de satır sınırı uygulayabiliyor.
async function gunlukSeri(tablo, aralik, gecerliMi) {
    const oku = istatistikOkuyucu(gecerliMi);
    const { ilk, son, gunler } = aralik;
    const sayac = Object.fromEntries(gunler.map(g => [g, 0]));
    const params = (a, b) => ({
        p_admin_token: adminToken(), p_baslangic: new Date(a).toISOString(), p_bitis: new Date(b).toISOString()
    });
    async function say(a,b) {
        const {data, error} = await oku('admin_log_sayisi', { ...params(a,b), p_tablo: tablo, p_filtre: {} });
        if (error || data == null) throw error || new Error('Günlük toplam alınamadı.');
        return Number(data);
    }
    const toplam = await say(ilk, son);
    const rpc = tablo === 'hesaplama_loglari' ? 'admin_hesaplama_tarihleri' : 'admin_sayfa_tarihleri';
    let okunan = 0;
    // Çok yoğun dönemlerde binlerce tarih indirmek yerine doğrudan günleri say.
    while (okunan < toplam && toplam <= gunler.length * 1000) {
        if (!gecerliMi()) return null;
        const {data, error} = await oku(rpc, params(ilk,son), sorgu =>
            sorgu.order('olusturulma_tarihi').range(okunan, okunan + 999));
        if (error || !Array.isArray(data) || !data.length) break;
        for (const row of data) {
            const t = Date.parse(row.olusturulma_tarihi);
            if (t >= ilk && t <= son) sayac[trGun(t)]++;
        }
        okunan += data.length;
    }
    if (Object.values(sayac).reduce((a,b) => a+b, 0) === toplam) return sayac;
    for (let i = 0; i < gunler.length; i += 4) {
        if (!gecerliMi()) return null;
        await Promise.all(gunler.slice(i,i+4).map(async g => {
            const t = trBaslangic(g);
            sayac[g] = await say(Math.max(t,ilk), Math.min(t + GUN_MS - 1,son));
        }));
    }
    return sayac;
}


async function istatistikleriYukle() {
    const buIstek = ++istatistikIstekSayaci;
    const gecerliMi = () => buIstek === istatistikIstekSayaci;
    const oku = istatistikOkuyucu(gecerliMi);
    const CHART_IDS = ['sekmeChart','harfChart','cihazChart','gunlukChart','saatChart','haftaChart','hedefChart','ortChart','vizeHedefChart','referrerChart','ziyaretciTrendChart'];
    CHART_IDS.forEach(id => { if(chartInstances[id]) { chartInstances[id].destroy(); delete chartInstances[id]; } });

    const kartlar = document.getElementById('stat-kartlar');
    kartlar.innerHTML = '<div style="color:var(--muted);font-size:0.9em;padding:8px;">Yükleniyor...</div>';

    try {
        const aralikVal = document.getElementById('istat-aralik').value;
        const bas = document.getElementById('istat-baslangic').value;
        const bit = document.getElementById('istat-bitis-tarih').value;
        const aralik = grafikAraligi(aralikVal, bas, bit);
        const ozel = aralikVal === 'ozel';
        const sinir = aralikVal === '0' || (ozel && !bas) ? null : new Date(aralik.ilk).toISOString();
        const sinirBitis = ozel && bit ? new Date(aralik.son).toISOString() : null;
        const aralikMetinKisa = ozel
            ? (bas && bit ? `${bas} – ${bit}` : bas ? `${bas} sonrası` : bit ? `${bit} öncesi` : 'Özel')
            : aralikVal === '0' ? 'Tüm zamanlar' : aralikVal === '1' ? 'Son 24 saat' : `Son ${aralikVal} gün`;

        const HARF_LISTESI = ['AA','BA','BB','CB','CC','DC','DD','FD','FF'];
        const HARF_CLR = { AA:'#28a745',BA:'#5cb85c',BB:'#82ca9c',CB:'#007bff',CC:'#17a2b8',DC:'#fd7e14',DD:'#ffc107',FD:'#dc3545',FF:'#a21427' };
        const fmtSure = s => s==null ? '—' : s>=60 ? `${Math.floor(s/60)}dk ${Math.round(s%60)}sn` : `${Math.round(s)}sn`;

        // v6: hesaplama_loglari/paylasim_loglari/sayfa_goruntuleme artık anon'a kapalı — bu
        // yardımcılar artık doğrudan tablo sorgusu yerine admin_log_sayisi RPC'sini çağırıyor,
        // ama geriye dönen şekil ({count: N}) aynı kaldığı için aşağıdaki c(r) okuma kodu
        // değişmeden çalışıyor.
        const adminSayi = (tablo, filtre) => oku('admin_log_sayisi', {
            p_admin_token: adminToken(), p_tablo: tablo, p_filtre: filtre || {},
            p_baslangic: sinir, p_bitis: sinirBitis
        }).then(({ data, error }) => {
            if (error) { if (oturumSuresiDolduMuKontrolEt(error.message)) throw new Error('yetkisiz'); throw error; }
            return { count: data };
        });
        const qf = (filtre) => adminSayi('hesaplama_loglari', filtre);
        const qp = (filtre) => adminSayi('paylasim_loglari', filtre);

        // ── 1. Count sorguları (limitsiz, sadece sayı) ──
        const SISTEM_LISTESI = ['tablo1','tablo2','mutlak'];
        const FAKULTE_TURU_LISTESI = ['genel','saglik','eczacilik'];
        const [
            ozetR, final45R,
            paylasimR, paylasimHarfR, paylasimGerekliR, paylasimSenaryoR, paylasimAnoR,
            ...digerCountRler
        ] = await Promise.allSettled([
            oku('admin_hesaplama_ozeti', {
                p_admin_token: adminToken(), p_baslangic: sinir, p_bitis: sinirBitis
            }),
            qf({sekme:'harf',final_notu:45}),
            qp({}), qp({sekme:'harf'}), qp({sekme:'gerekli'}), qp({sekme:'senaryo'}), qp({sekme:'ano'}),
            ...HARF_LISTESI.map(h => qf({harf_notu:h})),
            ...SISTEM_LISTESI.map(s => qf({sistem_secimi:s})),
            ...FAKULTE_TURU_LISTESI.map(f => qf({fakulte_turu:f}))
        ]);
        const harfCountRler = digerCountRler.slice(0, HARF_LISTESI.length);
        const sistemCountRler = digerCountRler.slice(HARF_LISTESI.length, HARF_LISTESI.length + SISTEM_LISTESI.length);
        const fakulteTuruCountRler = digerCountRler.slice(HARF_LISTESI.length + SISTEM_LISTESI.length);

        const c = r => {
            if (r.status === 'rejected') throw r.reason;
            return Number(r.value.count || 0);
        };
        if (ozetR.status === 'rejected') throw ozetR.reason;
        const {data: hesap, error: ozetHata} = ozetR.value;
        if (ozetHata) {
            if (oturumSuresiDolduMuKontrolEt(ozetHata.message)) return;
            throw ozetHata;
        }
        const {toplam, harf, gerekli, senaryo, ano, transkript, mobil: mobilSayisi, masaustu: masaustuSayisi} = hesap;
        const sekmeler = {harf, gerekli, senaryo, agno: ano + transkript};
        const final45 = c(final45R);
        const paylasimToplam = c(paylasimR), paylasimHarf = c(paylasimHarfR), paylasimGerekli = c(paylasimGerekliR), paylasimSenaryo = c(paylasimSenaryoR), paylasimAno = c(paylasimAnoR);
        const harfSayac    = {}; HARF_LISTESI.forEach((h,i) => { const v=c(harfCountRler[i]); if(v>0) harfSayac[h]=v; });
        const sistemSayac  = {}; SISTEM_LISTESI.forEach((s,i) => { sistemSayac[s]=c(sistemCountRler[i]); });
        const fakulteTuruSayac = {}; FAKULTE_TURU_LISTESI.forEach((f,i) => { fakulteTuruSayac[f]=c(fakulteTuruCountRler[i]); });
        const sistemToplam = SISTEM_LISTESI.reduce((t,s)=>t+sistemSayac[s],0);
        const fakulteTuruToplam = FAKULTE_TURU_LISTESI.reduce((t,f)=>t+fakulteTuruSayac[f],0);
        const mobilBilinmiyor = toplam - mobilSayisi - masaustuSayisi;
        // Paylaşım oranı genelde çok küçük bir yüzde olduğu için ("%0.0" gibi anlamsız görünmesin diye)
        // 1 ondalık yerine gerektiğinde "<0.01" gösteren bir biçimlendirme kullanıyoruz.
        const fmtKucukOran = (pay, tob) => {
            if (!tob || !pay) return '0';
            const o = (pay/tob)*100;
            return o < 0.01 ? '<0.01' : o.toFixed(2);
        };
        const paylasimOran = fmtKucukOran(paylasimToplam, toplam);

        // ── 2. Tek RPC çağrısı — tüm ağır hesaplamalar DB'de ──
        const rpcParams = { p_admin_token: adminToken() };
        if (sinir) rpcParams.sinir_tarihi = sinir;
        if (ozel && bit) rpcParams.sinir_bitis = sinirBitis;
        let { data: fnData, error: fnErr } = await oku('istatistik_ozet', rpcParams);
        let bitisTarihiUyarisi = false;
        if (fnErr && fnErr.message && fnErr.message.includes('istatistik_ozet') && rpcParams.sinir_bitis) {
            // DB'de henüz (sinir_tarihi, sinir_bitis) ikilisini birlikte kabul eden bir fonksiyon
            // tanımı yok (PGRST202). Panel tamamen kırılmasın diye sadece başlangıç sınırıyla tekrar dene.
            const tekParamRes = await oku('istatistik_ozet', sinir ? { p_admin_token: adminToken(), sinir_tarihi: sinir } : { p_admin_token: adminToken() });
            fnData = tekParamRes.data; fnErr = tekParamRes.error;
            if (!fnErr) bitisTarihiUyarisi = true;
        }
        if (fnErr) { if (oturumSuresiDolduMuKontrolEt(fnErr.message)) return; throw new Error('istatistik_ozet: ' + fnErr.message); }
        const fn = fnData || {};
        if (adminYetkisizIseGirisEkraninaDon(fn)) return;

        const ortVize      = fn.ort_vize   != null ? fn.ort_vize   : '—';
        const ortFinal     = fn.ort_final  != null ? fn.ort_final  : '—';
        const vizeSayisi   = fn.vize_sayisi || 0;
        const finalSayisi  = fn.final_sayisi || 0;
        const ortAno       = fn.ort_ano    != null ? fn.ort_ano    : '—';
        const anoSayisi    = fn.ano_sayisi || 0;
        const ortTekrar    = fn.ort_tekrar != null ? fn.ort_tekrar : '—';
        const tekrarSayisi = fn.tekrar_sayisi || 0;
        const tekrar2Plus  = fn.tekrar2plus || 0;
        const tekrar2PlusOran = tekrarSayisi ? ((tekrar2Plus/tekrarSayisi)*100).toFixed(0) : 0;
        const ortSureStr   = fmtSure(fn.ort_sure);
        const medyanSureStr= fmtSure(fn.medyan_sure != null ? parseFloat(fn.medyan_sure) : null);

        // Dağılımlar — DB'den gelen JSON nesneleri
        const ortBantSira  = ['0-30','30-40','40-50','50-60','60-70','70-80','80+'];
        const ortBantlar   = fn.sinif_ort_bantlar || {};
        const hedefSayac   = fn.hedef_dagilim    || {};
        const vizeHedefOrt = fn.vize_hedef_ort   || {};
        const saatDagilim  = hesap.saatler     || {};
        const gunDagilim   = hesap.hafta      || {};

        // Saatlik/haftalık dizileri oluştur
        const saatBantlar  = Array.from({length:24}, (_,i) => saatDagilim[i] || 0);
        const gunAdlar     = ['Paz','Pzt','Sal','Çar','Per','Cum','Cmt'];
        const haftaBantlar = Array.from({length:7},  (_,i) => gunDagilim[i]  || 0);

        if (!gecerliMi()) return;

        // ── 3. Ziyaretçi verileri ──
        const [ztR, zmR] = await Promise.all([
            adminSayi('sayfa_goruntuleme', {}),
            adminSayi('sayfa_goruntuleme', {is_mobile:true})
        ]);
        const ziyaretciToplam = ztR.count || 0;
        const ziyaretciMobil = zmR.count || 0;


        // ── 4. Ara Sınav Hesaplama Yöntemi kullanımı — sistem bazında (Tek Not Girişi /
        // Detaylı Giriş / Mezuniyet Sınavı). 'giris_yontemi' sütunu henüz eklenmediyse
        // (migration çalıştırılmadıysa) sorgular hatasız biçimde 0 döner, panel kırılmaz.
        const [
            t1TekR, t1DetayliR, t2TekR, t2DetayliR, mTekR, mDetayliR, mMezuniyetR
        ] = await Promise.allSettled([
            qf({sistem_secimi:'tablo1', giris_yontemi:'tek'}), qf({sistem_secimi:'tablo1', giris_yontemi:'detayli'}),
            qf({sistem_secimi:'tablo2', giris_yontemi:'tek'}), qf({sistem_secimi:'tablo2', giris_yontemi:'detayli'}),
            qf({sistem_secimi:'mutlak', giris_yontemi:'tek'}), qf({sistem_secimi:'mutlak', giris_yontemi:'detayli'}),
            qf({sistem_secimi:'mutlak', giris_yontemi:'mezuniyet'})
        ]);
        const yontemSayac = {
            tablo1: { tek: c(t1TekR), detayli: c(t1DetayliR) },
            tablo2: { tek: c(t2TekR), detayli: c(t2DetayliR) },
            mutlak: { tek: c(mTekR), detayli: c(mDetayliR), mezuniyet: c(mMezuniyetR) }
        };

        // ── 5. Mezuniyet Sınavı'na özgü istatistik ──
        // Bilinçli olarak "Ort. Final Notu" / "Ort. Vize Notu" gibi genel sınav istatistiklerine
        // KARIŞTIRILMIYOR (mezuniyet sınavının ara sınav/final ayrımı olmadığından karşılaştırılabilir
        // bir "final notu" değildir) — kendi sinav_notu sütunundan, ayrı bir kart olarak hesaplanır.
        // Toplam hesaplama sayısına (yukarıdaki `toplam`) zaten hesaplama_loglari'na eklenen her satır
        // gibi otomatik dahildir.
        let mezuniyetSayisi = 0, mezuniyetOrtSinavNotu = '—', mezuniyetGecti = 0, mezuniyetDcSartli = 0, mezuniyetKaldi = 0;
        try {
            const GECEN_NOTLAR = ['AA','BA','BB','CB','CC'];
            let mezSayfa = 0, mezLimit = 1000, mezSatirlar = [];
            while (true) {
                const { data: mezData, error: mezErr } = await oku('admin_mezuniyet_kayitlari', {
                    p_admin_token: adminToken(), p_baslangic: sinir, p_bitis: sinirBitis,
                    p_limit: mezLimit, p_offset: mezSayfa*mezLimit
                });
                if (mezErr || !mezData || !mezData.length) break;
                mezSatirlar = mezSatirlar.concat(mezData);
                if (mezData.length < mezLimit) break;
                mezSayfa++;
            }
            mezuniyetSayisi = mezSatirlar.length;
            if (mezuniyetSayisi > 0) {
                const notlar = mezSatirlar.map(r => r.sinav_notu).filter(v => v !== null && v !== undefined);
                if (notlar.length) mezuniyetOrtSinavNotu = (notlar.reduce((a,b)=>a+b,0) / notlar.length).toFixed(1);
                mezSatirlar.forEach(r => {
                    if (GECEN_NOTLAR.includes(r.harf_notu)) mezuniyetGecti++;
                    else if (r.harf_notu === 'DC') mezuniyetDcSartli++;
                    else mezuniyetKaldi++;
                });
            }
        } catch (e) { /* giris_yontemi/sinav_notu sütunları henüz yoksa sessizce geç */ }

        // Bu sırada daha yeni bir istatistikleriYukle() çağrısı başlamışsa (ör. kullanıcı aralığı
        // tekrar değiştirdi), bu eski sonucu ekrana hiç yazmadan sessizce vazgeçiyoruz.
        if (!gecerliMi()) return;

        // Not: bu, "ziyaretçilerin kaçının en az 1 hesaplama yaptığı" değil — bir ziyaretçi aynı
        // oturumda birden fazla hesaplama yapabildiği için bu oran %100'ü rahatlıkla aşabiliyordu
        // ve "%455 hesaplama yaptı" gibi anlamsız görünüyordu. Bunun yerine ziyaretçi başına
        // ortalama kaç hesaplama yapıldığını (bir oran/katsayı olarak) gösteriyoruz.
        const ziyaretciBasinaHesaplama = ziyaretciToplam ? (toplam/ziyaretciToplam).toFixed(1) : '—';
        const ziyaretciMasaustuSayisi = ziyaretciToplam - ziyaretciMobil;
        const ffSayisi = harfSayac['FF']||0, aaSayisi = harfSayac['AA']||0;
        const ffOran = harf ? ((ffSayisi/harf)*100).toFixed(1) : 0;
        const aaOran = harf ? ((aaSayisi/harf)*100).toFixed(1) : 0;
        const saatAralikMetin = aralikMetinKisa;

        // ── KARTLAR ──
        kartlar.innerHTML = `
            ${bitisTarihiUyarisi ? `<div style="grid-column:1/-1;background:rgba(245,165,36,0.16);color:#92600b;border:1px solid #f5a524;border-radius:6px;padding:8px 12px;font-size:0.85em;">⚠️ Veritabanındaki <code>istatistik_ozet</code> fonksiyonu henüz bitiş tarihini kabul etmiyor; aşağıdaki ortalama/dağılım kartları (ziyaretçi ve hesaplama sayıları hariç) yalnızca başlangıç tarihine göre hesaplandı. Fonksiyonun güncellenmesi gerekiyor.</div>` : ''}
            <div class="stat-karti"><div class="stat-karti-baslik">👥 Toplam Ziyaretçi</div>
                <div class="stat-karti-deger">${ziyaretciToplam.toLocaleString('tr-TR')}</div>
                <div class="stat-karti-alt">📱 ${ziyaretciMobil.toLocaleString('tr-TR')} mobil · 🖥️ ${ziyaretciMasaustuSayisi.toLocaleString('tr-TR')} masaüstü</div>
                <div class="stat-karti-alt" style="margin-top:2px;color:var(--muted)">Ziyaretçi başına ortalama ${ziyaretciBasinaHesaplama} hesaplama</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">📊 Toplam Hesaplama</div>
                <div class="stat-karti-deger">${toplam.toLocaleString('tr-TR')}</div>
                <div class="stat-karti-alt">Harf: ${sekmeler.harf.toLocaleString('tr-TR')} · Gerekli: ${sekmeler.gerekli.toLocaleString('tr-TR')} · Senaryo: ${sekmeler.senaryo.toLocaleString('tr-TR')} · AGNO: ${sekmeler.agno.toLocaleString('tr-TR')}</div>
                <div class="stat-karti-alt">AGNO içinde ${ano.toLocaleString('tr-TR')} eski ANO / hızlı hesap ve ${transkript.toLocaleString('tr-TR')} transkript var.</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">❌ FF Oranı</div>
                <div class="stat-karti-deger" style="color:var(--red)">${ffOran}%</div>
                <div class="stat-karti-alt">${ffSayisi.toLocaleString('tr-TR')} harf notu hesabında sonuç FF çıktı</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">✅ AA Oranı</div>
                <div class="stat-karti-deger" style="color:var(--green)">${aaOran}%</div>
                <div class="stat-karti-alt">${aaSayisi.toLocaleString('tr-TR')} harf notu hesabında sonuç AA çıktı</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">📝 Ort. Vize Notu</div>
                <div class="stat-karti-deger">${ortVize}</div>
                <div class="stat-karti-alt">${vizeSayisi.toLocaleString('tr-TR')} kayıt üzerinden hesaplandı</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">📝 Ort. Final Notu</div>
                <div class="stat-karti-deger">${ortFinal}</div>
                <div class="stat-karti-alt">${finalSayisi.toLocaleString('tr-TR')} kayıt üzerinden hesaplandı</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">😅 Final = 45 Girişi</div>
                <div class="stat-karti-deger" style="color:var(--orange)">${final45.toLocaleString('tr-TR')}</div>
                <div class="stat-karti-alt">Tam 45 girerek hesaplayan kullanıcı sayısı</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🎓 Ort. ANO</div>
                <div class="stat-karti-deger" style="color:var(--purple)">${ortAno}</div>
                <div class="stat-karti-alt">${anoSayisi.toLocaleString('tr-TR')} eski ANO ve hızlı hesap kaydının ortalaması</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🔗 Paylaşılan Link</div>
                <div class="stat-karti-deger" style="color:var(--accent)">${paylasimToplam.toLocaleString('tr-TR')}</div>
                <div class="stat-karti-alt">Sonuç paylaşım oranı: %${paylasimOran} · Tüm hesaplamaların içindeki payı</div>
                <div class="stat-karti-alt">Harf: ${paylasimHarf.toLocaleString('tr-TR')} · Gerekli: ${paylasimGerekli.toLocaleString('tr-TR')} · Senaryo: ${paylasimSenaryo.toLocaleString('tr-TR')} · ANO: ${paylasimAno.toLocaleString('tr-TR')}</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🔄 Oturum Başı Hesaplama</div>
                <div class="stat-karti-deger" style="color:var(--accent)">${ortTekrar}</div>
                <div class="stat-karti-alt">Kullanıcıların %${tekrar2PlusOran}'i aynı oturumda 2+ hesaplama yaptı</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">⏱️ Ort. Sayfa Süresi</div>
                <div class="stat-karti-deger">${ortSureStr}</div>
                <div class="stat-karti-alt">Medyan: ${medyanSureStr}</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🧮 Seçilen Hesaplama Sistemi</div>
                <div class="stat-karti-deger" style="font-size:1.05em;color:var(--accent)">${sistemToplam.toLocaleString('tr-TR')} kayıt</div>
                <div class="stat-karti-alt">30+ Öğr: ${sistemSayac.tablo1.toLocaleString('tr-TR')} (%${sistemToplam?((sistemSayac.tablo1/sistemToplam)*100).toFixed(0):0}) · 1-29 Öğr: ${sistemSayac.tablo2.toLocaleString('tr-TR')} (%${sistemToplam?((sistemSayac.tablo2/sistemToplam)*100).toFixed(0):0}) · Mutlak: ${sistemSayac.mutlak.toLocaleString('tr-TR')} (%${sistemToplam?((sistemSayac.mutlak/sistemToplam)*100).toFixed(0):0})</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🏛️ Seçilen Final Alt Sınırı</div>
                <div class="stat-karti-deger" style="font-size:1.05em;color:var(--accent)">${fakulteTuruToplam.toLocaleString('tr-TR')} kayıt</div>
                <div class="stat-karti-alt">Genel/45: ${fakulteTuruSayac.genel.toLocaleString('tr-TR')} · Sağlık/50: ${fakulteTuruSayac.saglik.toLocaleString('tr-TR')} · Eczacılık/60: ${fakulteTuruSayac.eczacilik.toLocaleString('tr-TR')}</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🎯 T-Skoru — Giriş Yöntemi</div>
                <div class="stat-karti-deger" style="font-size:1.05em;color:var(--accent)">${(yontemSayac.tablo1.tek+yontemSayac.tablo1.detayli).toLocaleString('tr-TR')} kayıt</div>
                <div class="stat-karti-alt">Tek Not Girişi: ${yontemSayac.tablo1.tek.toLocaleString('tr-TR')} · Detaylı Giriş: ${yontemSayac.tablo1.detayli.toLocaleString('tr-TR')}</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🎯 Yüzdelik Dilim — Giriş Yöntemi</div>
                <div class="stat-karti-deger" style="font-size:1.05em;color:var(--accent)">${(yontemSayac.tablo2.tek+yontemSayac.tablo2.detayli).toLocaleString('tr-TR')} kayıt</div>
                <div class="stat-karti-alt">Tek Not Girişi: ${yontemSayac.tablo2.tek.toLocaleString('tr-TR')} · Detaylı Giriş: ${yontemSayac.tablo2.detayli.toLocaleString('tr-TR')}</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🎯 Mutlak Sistem — Giriş Yöntemi</div>
                <div class="stat-karti-deger" style="font-size:1.05em;color:var(--accent)">${(yontemSayac.mutlak.tek+yontemSayac.mutlak.detayli+yontemSayac.mutlak.mezuniyet).toLocaleString('tr-TR')} kayıt</div>
                <div class="stat-karti-alt">Tek Not Girişi: ${yontemSayac.mutlak.tek.toLocaleString('tr-TR')} · Detaylı Giriş: ${yontemSayac.mutlak.detayli.toLocaleString('tr-TR')} · Mezuniyet Sınavı: ${yontemSayac.mutlak.mezuniyet.toLocaleString('tr-TR')}</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🎓 Mezuniyet Sınavı</div>
                <div class="stat-karti-deger" style="color:var(--purple)">${mezuniyetSayisi.toLocaleString('tr-TR')}</div>
                <div class="stat-karti-alt">Ort. Sınav Notu: ${mezuniyetOrtSinavNotu} · ✅ Geçti: ${mezuniyetGecti.toLocaleString('tr-TR')} · ℹ️ DC (şartlı): ${mezuniyetDcSartli.toLocaleString('tr-TR')} · ❌ Kaldı: ${mezuniyetKaldi.toLocaleString('tr-TR')}</div>
                <div class="stat-karti-alt" style="margin-top:2px;color:var(--muted)">Genel sınav istatistiklerine (Ort. Final Notu vb.) dahil edilmez; Toplam Hesaplama sayısına dahildir</div></div>
        `;

        // ── GRAFİKLER ──
        chartInstances['sekmeChart'] = new Chart(document.getElementById('sekmeChart'), {
            type: 'bar',
            data: { labels: ['Harf Notu','Gerekli Final','Senaryolar','AGNO'],
                datasets: [{ label:'Hesaplama', data: [sekmeler.harf,sekmeler.gerekli,sekmeler.senaryo,sekmeler.agno],
                    backgroundColor: ['#006FEE','#17c964','#f5a524','#7828c8'], borderRadius: 5 }] },
            options: { plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label: i => ` ${i.raw.toLocaleString('tr-TR')} hesaplama` } } },
                scales:{ x:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'}}, y:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true} } }
        });

        const harfEtiket = HARF_LISTESI.filter(h=>harfSayac[h]);
        chartInstances['harfChart'] = new Chart(document.getElementById('harfChart'), {
            type: 'doughnut',
            data: { labels: harfEtiket, datasets: [{ data: harfEtiket.map(h=>harfSayac[h]),
                backgroundColor: harfEtiket.map(h=>HARF_CLR[h]), borderWidth: 2, borderColor: '#ffffff' }] },
            options: { responsive:true, maintainAspectRatio:true,
                plugins:{ legend:{ position:'right', labels:{ color:'#18181b', font:{family:'Poppins'}, boxWidth:12 } },
                tooltip:{ callbacks:{ label: i => ` ${i.label}: ${i.raw.toLocaleString('tr-TR')} hesaplama` } } } }
        });

        chartInstances['cihazChart'] = new Chart(document.getElementById('cihazChart'), {
            type: 'doughnut',
            data: { labels: ['Mobil','Masaüstü','Bilinmiyor'],
                datasets: [{ data: [mobilSayisi,masaustuSayisi,mobilBilinmiyor],
                    backgroundColor: ['#006FEE','#17c964','#a1a1aa'], borderWidth:2, borderColor:'#ffffff' }] },
            options: { responsive:true, maintainAspectRatio:true,
                plugins:{ legend:{display:false},
                tooltip:{ callbacks:{ label: i => ` ${i.label}: ${i.raw.toLocaleString('tr-TR')}` } } } }
        });
        document.getElementById('cihaz-legend').innerHTML = [
            {label:'Mobil',sayi:mobilSayisi,renk:'#006FEE'},
            {label:'Masaüstü',sayi:masaustuSayisi,renk:'#17c964'},
            {label:'Bilinmiyor',sayi:mobilBilinmiyor,renk:'#a1a1aa'}
        ].map(c=>`<div class="cihaz-legend-item"><span class="cihaz-legend-renk" style="background:${c.renk}"></span><span>${c.label}: <strong>${c.sayi.toLocaleString('tr-TR')}</strong></span></div>`).join('');

        chartInstances['saatChart'] = new Chart(document.getElementById('saatChart'), {
            type: 'bar',
            data: { labels: Array.from({length:24},(_,i)=>`${i}:00`),
                datasets: [{ label:'Hesaplama', data:saatBantlar, backgroundColor:'rgba(88,166,255,0.7)', borderRadius:3 }] },
            options: { plugins:{ legend:{display:false},
                subtitle:{ display:true, text:`Türkiye saatiyle (UTC+3) — ${saatAralikMetin}`, color:'#71717a', font:{size:11}, padding:{bottom:8} },
                tooltip:{ callbacks:{ label: i => ` ${i.raw.toLocaleString('tr-TR')} hesaplama` } } },
                scales:{ x:{ticks:{color:'#71717a',maxTicksLimit:12},grid:{color:'#e4e4e7'}}, y:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true} } }
        });

        chartInstances['haftaChart'] = new Chart(document.getElementById('haftaChart'), {
            type: 'bar',
            data: { labels: gunAdlar,
                datasets: [{ label:'Hesaplama', data:haftaBantlar, backgroundColor:'rgba(63,185,80,0.7)', borderRadius:4 }] },
            options: { plugins:{ legend:{display:false},
                subtitle:{ display:true, text:`Türkiye saatiyle (UTC+3) — ${saatAralikMetin}`, color:'#71717a', font:{size:11}, padding:{bottom:8} },
                tooltip:{ callbacks:{ label: i => ` ${i.raw.toLocaleString('tr-TR')} hesaplama` } } },
                scales:{ x:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'}}, y:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true} } }
        });

        const hedefEtiket2 = Object.keys(hedefSayac).sort((a,b)=>(hedefSayac[b]||0)-(hedefSayac[a]||0));
        if(hedefEtiket2.length > 0) {
            chartInstances['hedefChart'] = new Chart(document.getElementById('hedefChart'), {
                type: 'bar',
                data: { labels:hedefEtiket2, datasets:[{ label:'Kişi', data:hedefEtiket2.map(h=>hedefSayac[h]),
                    backgroundColor:hedefEtiket2.map(h=>HARF_CLR[h]||'#71717a'), borderRadius:5 }] },
                options: { plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label: i => ` ${i.raw.toLocaleString('tr-TR')} kişi bu notu hedefledi` } } },
                    scales:{ x:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'}}, y:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true} } }
            });
        }

        const ortBantValues = ortBantSira.map(k => ortBantlar[k]||0);
        if(ortBantValues.some(v=>v>0)) {
            chartInstances['ortChart'] = new Chart(document.getElementById('ortChart'), {
                type: 'bar',
                data: { labels:ortBantSira, datasets:[{ label:'Hesaplama', data:ortBantValues, backgroundColor:'#006FEE', borderRadius:5 }] },
                options: { plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label: i => ` ${i.raw.toLocaleString('tr-TR')} hesaplama` } } },
                    scales:{ x:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'}}, y:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true} } }
            });
        }

        const HARF_SIRA = ['AA','BA','BB','CB','CC','DC','DD'];
        const vizeHedefNotlar = Object.keys(vizeHedefOrt).sort((a,b)=>HARF_SIRA.indexOf(a)-HARF_SIRA.indexOf(b));
        if(vizeHedefNotlar.length > 0) {
            chartInstances['vizeHedefChart'] = new Chart(document.getElementById('vizeHedefChart'), {
                type: 'bar',
                data: { labels:vizeHedefNotlar, datasets:[{ label:'Ort. Vize', data:vizeHedefNotlar.map(h=>parseFloat(vizeHedefOrt[h])),
                    backgroundColor:vizeHedefNotlar.map(h=>HARF_CLR[h]||'#71717a'), borderRadius:5 }] },
                options: { plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label: i => ` Ort. vize: ${i.raw}` } } },
                    scales:{ x:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'}}, y:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true,max:100} } }
            });
        }

        const gunlukDonem = sinir ? aralikMetinKisa : (ozel && bit ? `${bit} tarihine kadar son 30 gün` : 'Son 30 Gün');
        await Promise.all([
            kaynakGrafik().catch(e => {
                if (gecerliMi()) console.error('Ziyaret kaynakları yüklenemedi', e);
            }),
            gunlukGrafik('hesaplama_loglari', 'gunlukChart', 'Günlük Hesaplama Sayısı', 'Hesaplama', '#006FEE'),
            gunlukGrafik('sayfa_goruntuleme', 'ziyaretciTrendChart', 'Günlük Ziyaretçi Trendi', 'Ziyaretçi', '#17c964')
        ]);

        async function kaynakGrafik() {
            // Referrer: sayfalama ile tümünü çek
            const refSayac={};
            let refSayfa=0, refLimit=1000;
            while(true) {
                const { data: refData, error: refErr } = await oku('admin_sayfa_referrerlari', {
                    p_admin_token: adminToken(), p_baslangic: sinir, p_bitis: sinirBitis,
                    p_limit: refLimit, p_offset: refSayfa*refLimit
                });
                if (refErr) { if (oturumSuresiDolduMuKontrolEt(refErr.message)) return; throw refErr; }
                if(!refData || !refData.length) break;
                refData.forEach(r => { const ref=r.referrer||'direkt'; refSayac[ref]=(refSayac[ref]||0)+1; });
                if(refData.length < refLimit) break;
                refSayfa++;
            }
            const topReferrerler = Object.entries(refSayac).sort((a,b)=>b[1]-a[1]).slice(0,8);
            if (!gecerliMi() || !topReferrerler.length) return;
            chartInstances['referrerChart'] = new Chart(document.getElementById('referrerChart'), {
                type: 'bar',
                data: { labels:topReferrerler.map(r=>r[0]), datasets:[{ label:'Ziyaret', data:topReferrerler.map(r=>r[1]),
                    backgroundColor:['#006FEE','#17c964','#f5a524','#7828c8','#f31260'], borderRadius:5 }] },
                options: { indexAxis:'y', plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label: i => ` ${i.raw.toLocaleString('tr-TR')} ziyaret` } } },
                    scales:{ x:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true}, y:{ticks:{color:'#18181b'},grid:{color:'#e4e4e7'}} } }
            });
        }

        async function gunlukGrafik(tablo, id, ad, etiket, renk) {
            const tuval = document.getElementById(id);
            const baslik = tuval.previousElementSibling;
            const metin = `${gunlukDonem} — ${ad}`;
            baslik.textContent = metin + ' · Yükleniyor…';
            try {
                const seri = tablo === 'hesaplama_loglari'
                    ? Object.fromEntries(aralik.gunler.map(g => [g, hesap.gunler?.[g] || 0]))
                    : await gunlukSeri(tablo, aralik, gecerliMi);
                if (!gecerliMi()) return;
                const labels = aralik.gunler.map(g => g.slice(8) + '.' + g.slice(5,7));
                chartInstances[id] = new Chart(tuval, {
                    type: 'line',
                    data: { labels, datasets: [{ label: etiket, data: Object.values(seri), borderColor: renk,
                        backgroundColor: renk + '1a', fill: true, tension: 0.2, pointRadius: 3 }] },
                    options: {
                        plugins: { legend: { display: false }, tooltip: { callbacks: {
                            label: i => ` ${i.raw.toLocaleString('tr-TR')} ${etiket.toLocaleLowerCase('tr-TR')}`
                        } } },
                        scales: { x: { ticks: { maxTicksLimit: 10 } }, y: { beginAtZero: true } }
                    }
                });
                baslik.textContent = metin;
            } catch (e) {
                if (!gecerliMi() || oturumSuresiDolduMuKontrolEt(e.message)) return;
                baslik.textContent = metin + ' · Grafik yüklenemedi';
                console.error(ad, e);
            }
        }

    } catch(e) {
        // Bu da diğer tüm DOM-mutasyon noktaları gibi gecerliMi() ile korunmalı — yoksa bayat
        // (stale) bir istekten gelen hata, daha yeni ve başarılı bir isteğin çizdiği ekranın
        // üzerine "⚠️ Hata" mesajı yazabilir.
        if (!gecerliMi()) return;
        if (oturumSuresiDolduMuKontrolEt(e.message)) return;
        console.error('İstatistik hatası:', e);
        document.getElementById('stat-kartlar').innerHTML = `<div style="color:var(--red);padding:12px;font-size:0.9em;">⚠️ Hata: ${escHtml(e.message)}</div>`;
    }
}

async function dersleriYukle() {
    await onayliDersleriYukle();
    const icerik = document.getElementById('ders-onay-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const { data } = await sb.from('dersler')
        .select('id, ders_adi, ders_kodu, bolumler(ad, fakulteler(ad))')
        .eq('onaylandi', false).order('id', { ascending: false });

    if (!data || data.length === 0) {
        icerik.innerHTML = '<div class="bos-mesaj">✅ Onay bekleyen ders yok.</div>';
        document.getElementById('onay-badge').style.display = 'none';
        return;
    }
    document.getElementById('onay-badge').textContent = data.length;
    document.getElementById('onay-badge').style.display = 'inline';

    // Not: ders_adi/ders_kodu ziyaretçilerin serbestçe yazdığı metin — escHtml olmadan
    // buraya yazılırsa bir XSS vektörü olur (bkz. sekmeDegistir/dersleriYukle inceleme notu).
    icerik.innerHTML = `<table><thead><tr><th>Ders Adı</th><th>Kod</th><th>Bölüm</th><th>Fakülte</th><th>İşlem</th></tr></thead><tbody>
        ${data.map(d => `<tr>
            <td>${escHtml(d.ders_adi)}</td><td>${escHtml(d.ders_kodu||'—')}</td>
            <td>${escHtml(d.bolumler?.ad||'—')}</td><td>${escHtml(d.bolumler?.fakulteler?.ad||'—')}</td>
            <td><div class="btn-grup">
                <button class="btn btn-yesil" data-nk-click="dersiOnayla" data-nk-click-arg0="${d.id}">✓ Onayla</button>
                <button class="btn btn-kirmizi" data-nk-click="dersiReddet" data-nk-click-arg0="${d.id}">✕ Reddet</button>
            </div></td>
        </tr>`).join('')}
    </tbody></table>`;
}

let tumOnayliDersler = [];
async function onayliDersleriYukle() {
    const icerik = document.getElementById('ders-onayli-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const { data } = await sb.from('dersler')
        .select('id, ders_adi, ders_kodu, bolum_id, bolumler(id, ad, fakulte_id, fakulteler(id, ad))')
        .eq('onaylandi', true).order('ders_adi');
    tumOnayliDersler = data || [];
    onayliDersleriFiltrele();
}

async function dersFiltreFakulteDoldur() {
    fakulteSelectiDoldurBasit('filtre-fakulte-ders', await tumFakulteleriGetir());
}

async function dersFiltreFakulteDegisti() {
    const fakulteId = document.getElementById('filtre-fakulte-ders').value;
    bolumSelectiDoldur('filtre-bolum-ders', fakulteId, await tumBolumleriGetir());
    onayliDersleriFiltrele();
}

function onayliDersleriFiltrele() {
    const arama = (document.getElementById('ders-arama').value || '').toLowerCase();
    const fakulteId = document.getElementById('filtre-fakulte-ders')?.value || '';
    const bolumId = document.getElementById('filtre-bolum-ders')?.value || '';
    let filtrelenmis = arama
        ? tumOnayliDersler.filter(d => d.ders_adi.toLowerCase().includes(arama) || (d.ders_kodu||'').toLowerCase().includes(arama))
        : tumOnayliDersler;
    if (bolumId) filtrelenmis = filtrelenmis.filter(d => String(d.bolum_id) === String(bolumId));
    else if (fakulteId) filtrelenmis = filtrelenmis.filter(d => String(d.bolumler?.fakulte_id) === String(fakulteId));
    const icerik = document.getElementById('ders-onayli-icerik');
    if (!filtrelenmis.length) { icerik.innerHTML = '<div class="bos-mesaj">Ders bulunamadı.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Ders Adı</th><th>Kod</th><th>Bölüm</th><th>Fakülte</th><th>İşlem</th></tr></thead><tbody>
        ${filtrelenmis.map(d => `<tr>
            <td>${escHtml(d.ders_adi)}</td><td>${escHtml(d.ders_kodu||'—')}</td>
            <td>${escHtml(d.bolumler?.ad||'—')}</td><td>${escHtml(d.bolumler?.fakulteler?.ad||'—')}</td>
            <td><div class="btn-grup">
                <button class="btn btn-mor" data-nk-click="dersDuzenleModal" data-nk-click-arg0="${d.id}">✏️</button>
                <button class="btn btn-kirmizi" data-nk-click="onayliDersiSil" data-nk-click-arg0="${d.id}">✕</button>
            </div></td>
        </tr>`).join('')}
    </tbody></table>`;
}

async function dersiOnayla(id) {
    const { data: sonuc, error } = await sb.rpc('admin_ders_onayla', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Ders onaylandı ✓', 'basari'); dersleriYukle();
}
async function dersiReddet(id) {
    if (!confirm('Bu dersi silmek istediğine emin misin?')) return;
    const { data: sonuc, error } = await sb.rpc('admin_ders_reddet', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Ders silindi.', 'hata'); dersleriYukle();
}
async function onayliDersiSil(id) {
    if (!confirm('Bu dersi ve tüm verilerini silmek istediğine emin misin?')) return;
    const { data: sonuc, error } = await sb.rpc('admin_ders_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Ders silindi.', 'hata'); onayliDersleriYukle();
}
// Not: id'yi ve düzenlenecek metinleri onclick attribute'una gömmek yerine (eskiden
// dersDuzenleModal(id, adi, kodu) şeklindeydi) sadece id geçiyoruz ve veriyi zaten bellekte
// duran tumOnayliDersler'den buluyoruz — hem HTML-escape hem JS-string-escape hatalarından
// (ör. ders adında tek tırnak veya ters slash olması) tamamen kaçınmış oluyoruz.
function dersDuzenleModal(id) {
    const d = tumOnayliDersler.find(x => String(x.id) === String(id));
    if (!d) return;
    document.getElementById('modal-ders-id').value = d.id;
    document.getElementById('modal-ders-adi').value = d.ders_adi;
    document.getElementById('modal-ders-kodu').value = d.ders_kodu || '';
    document.getElementById('ders-modal').classList.add('aktif');
}
function modalKapat() { document.getElementById('ders-modal').classList.remove('aktif'); }
async function dersiKaydet() {
    const id = document.getElementById('modal-ders-id').value;
    const adi = document.getElementById('modal-ders-adi').value.trim();
    const kodu = document.getElementById('modal-ders-kodu').value.trim();
    if (!adi) { bildirimGoster('Ders adı boş olamaz.', 'hata'); return; }
    const { data: sonuc, error } = await sb.rpc('admin_ders_duzenle', { p_admin_token: adminToken(), p_id: id, p_adi: adi, p_kodu: kodu || null });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Ders güncellendi ✓', 'basari'); modalKapat(); onayliDersleriYukle();
}

// ── NOT KUTUSU ONAYLARI ──
// sorular tablosunun RLS'i normal ziyaretçilerin/anon key'in SADECE onaylanmış soruları
// görmesine izin veriyor (bkz. supabase-not-kutusu-kurulum.sql) — bu yüzden ders onayının
// aksine burada anon sb.from('sorular') ile doğrudan sorgu YAPILAMIYOR, hepsi admin_soru_*
// RPC'leri (SECURITY DEFINER, admin_token doğrulamalı) üzerinden gidiyor.
// admin_soru_listele bir "okuma" RPC'si olduğu için (admin_ano_gruplari_getir gibi) geçersiz
// token'da json {basarili:false} değil, 'yetkisiz' mesajlı bir SQL exception fırlatıyor —
// o yüzden mutasyonlarda adminYetkisizIseGirisEkraninaDon(sonuc), listelemede ise
// oturumSuresiDolduMuKontrolEt(error.message) kullanılıyor.

function soruDurumRozeti(durum) {
    if (durum === 'onaylandi') return '<span class="rozet rozet-yesil">Onaylandı</span>';
    if (durum === 'reddedildi') return '<span class="rozet rozet-kirmizi">Reddedildi</span>';
    return '<span class="rozet rozet-turuncu">Beklemede</span>';
}

const SINAV_TURU_ETIKET = { vize: 'Vize', final: 'Final', butunleme: 'Bütünleme', ders_notu: 'Ders Notu', diger: 'Diğer' };

async function guvenlikOlaylariniYukle() {
    const alan = document.getElementById('nk-guvenlik-olaylari');
    if (!alan) return;
    alan.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const { data, error } = await sb.rpc('admin_nk_guvenlik_olaylari', { p_admin_token: adminToken(), p_durum: null, p_limit: 50, p_offset: 0 });
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        alan.innerHTML = `<div class="bos-mesaj">${['42883','PGRST202'].includes(error.code) ? 'Güvenlik incelemesi için 011 migrationını çalıştırın.' : 'Güvenlik olayları alınamadı.'}</div>`;
        return;
    }
    const satirlar = data?.satirlar || [];
    if (!satirlar.length) { alan.innerHTML = '<div class="bos-mesaj">Zararlı veya şüpheli dosya tespiti yok.</div>'; return; }
    alan.innerHTML = `<table><thead><tr><th>Kullanıcı</th><th>Tarama</th><th>Durum</th><th>İtiraz</th><th>Tarih</th><th>İşlem</th></tr></thead><tbody>${satirlar.map(o => {
        const acik = ['acik','itirazda'].includes(o.durum);
        return `<tr><td>${escHtml(o.email || o.kullanici_id)}<br><small>${Number(o.tespit_sayisi || 0)} tespit · hesap: ${escHtml(o.hesap_durumu || '—')}</small></td><td>${escHtml(o.tarama_sonucu)}<br><small>${escHtml(o.tarayici)}${o.imza ? ' · '+escHtml(o.imza) : ''}</small></td><td>${escHtml(o.durum)}</td><td>${escHtml(o.kullanici_aciklamasi || '—')}</td><td>${new Date(o.olusturulma_tarihi).toLocaleString('tr-TR')}</td><td>${acik ? `<div class="aksiyonlar"><button class="btn btn-yesil" data-nk-click="guvenlikOlayiKarar" data-nk-click-arg0="${o.id}" data-nk-click-arg1="yanlis_pozitif">Yanlış pozitif</button><button class="btn btn-kirmizi" data-nk-click="guvenlikOlayiKarar" data-nk-click-arg0="${o.id}" data-nk-click-arg1="onaylandi">Tespiti doğrula</button></div>` : escHtml(o.yonetici_notu || 'Sonuçlandı')}</td></tr>`;
    }).join('')}</tbody></table>`;
}

async function guvenlikOlayiKarar(id, karar) {
    const soru = karar === 'yanlis_pozitif' ? 'Yanlış pozitif kararının gerekçesi:' : 'Tespiti doğrulama ve hesap dondurma gerekçesi:';
    const not = prompt(soru);
    if (!not || not.trim().length < 5) return;
    const { data, error } = await sb.rpc('admin_nk_guvenlik_sonuclandir', { p_admin_token: adminToken(), p_id: id, p_karar: karar, p_not: not.trim() });
    if (error || !data?.basarili) { bildirimGoster('Güvenlik olayı sonuçlandırılamadı.', 'hata'); return; }
    bildirimGoster(karar === 'yanlis_pozitif' ? 'Hesabın paylaşım erişimi yeniden değerlendirildi.' : 'Tespit doğrulandı; hesap donduruldu.', karar === 'yanlis_pozitif' ? 'basari' : 'hata');
    guvenlikOlaylariniYukle();
}
const MODERASYON_NEDEN_ETIKET = { uygun:'Uygun',okunmuyor:'Okunmuyor',yanlis_ders:'Yanlış ders',yanlis_bilgi:'Yanlış bilgi',tekrar:'Tekrar içerik',telif:'Telif hakkı',kisisel_veri:'Kişisel veri',spam:'Spam',diger:'Diğer' };
const ADMIN_SAYFA_BOYUTU = 25;
let soruBekleyenSayfa = 0, soruTumSayfa = 0, soruAramaZamanlayici;
const adminSoruKayitlari = new Map();

function adminSayfalamaHtml(islem, sayfa, toplam, boyut = ADMIN_SAYFA_BOYUTU) {
    const toplamSayfa = Math.max(1, Math.ceil(Number(toplam || 0) / boyut));
    if (toplamSayfa <= 1) return '';
    return `<nav class="admin-sayfalama"><button class="btn btn-gri" data-nk-click="${islem}" data-nk-click-arg0="#${sayfa - 1}" ${sayfa <= 0 ? 'disabled' : ''}>← Önceki</button><span>${sayfa + 1} / ${toplamSayfa}</span><button class="btn btn-gri" data-nk-click="${islem}" data-nk-click-arg0="#${sayfa + 1}" ${sayfa + 1 >= toplamSayfa ? 'disabled' : ''}>Sonraki →</button></nav>`;
}

// Ekler (fotoğraf/PDF) artık Supabase Storage'da değil, Cloudflare R2'de
// tutuluyor (bkz. cloudflare-worker/worker.js). Worker'ı deploy ettikten
// sonra wrangler'ın verdiği gerçek adresi BURAYA yapıştır.
const NK_SORU_ELEMENT_WORKER_URL = 'https://not-kutusu.elements0.workers.dev';
function nkSoruElementUrlAl(yol) { return NKDosya.dosyaUrl(yol, NK_SORU_ELEMENT_WORKER_URL); }
function nkSoruElementPdfMi(yol) { return /\.pdf$/i.test(String(yol || '')); }

function soruSatiriOlustur(s, mod) {
    adminSoruKayitlari.set(String(s.id), s);
    const dersEtiket = s.ders_kodu ? `${escHtml(s.ders_kodu)} — ${escHtml(s.ders_adi)}` : escHtml(s.ders_adi || '—');
    const sinavEtiket = SINAV_TURU_ETIKET[s.sinav_turu] || escHtml(s.sinav_turu || '—');
    const yilEtiket = s.akademik_yil ? `${s.akademik_yil}-${s.akademik_yil + 1}` : '—';
    const tarih = s.olusturulma_tarihi ? new Date(s.olusturulma_tarihi).toLocaleDateString('tr-TR') : '—';
    const elementler = NKDosya.guvenliYollar(s.element_yollari);
    const fotoEtiket = elementler.length
        ? elementler.map((yol, i) => NKDosya.baglantiOlustur(yol, NK_SORU_ELEMENT_WORKER_URL, `${nkSoruElementPdfMi(yol) ? '📄' : '📷'} ${i + 1}`).outerHTML).join(' ')
        : '<span style="color:var(--muted)">—</span>';
    const gecmis = `<button class="btn btn-gri" data-nk-click="moderasyonGecmisiGoster" data-nk-click-arg0="soru" data-nk-click-arg1="${s.id}">Geçmiş</button>`;
    const islemler = mod === 'bekleyen'
        ? `<div class="btn-grup">
            <button class="btn btn-yesil" data-nk-click="soruyuOnayla" data-nk-click-arg0="${s.id}">✓ Onayla</button>
            <button class="btn btn-kirmizi" data-nk-click="soruyuReddet" data-nk-click-arg0="${s.id}">✕ Reddet</button>
            ${gecmis}
        </div>`
        : `<div class="btn-grup"><button class="btn btn-mavi" data-nk-click="adminSoruDuzenleAc" data-nk-click-arg0="${s.id}">✏️ Düzenle</button>${gecmis}<button class="btn btn-kirmizi" data-nk-click="soruyuSil" data-nk-click-arg0="${s.id}">✕ Sil</button></div>`;
    const neden = s.moderasyon_nedeni ? `<small class="moderasyon-nedeni">${escHtml(MODERASYON_NEDEN_ETIKET[s.moderasyon_nedeni] || s.moderasyon_nedeni)}${s.moderasyon_notu ? ': ' + escHtml(s.moderasyon_notu) : ''}</small>` : '';
    return `<tr>
        <td>${dersEtiket}</td>
        <td style="font-size:0.8em;color:var(--muted)">${escHtml(s.bolum_adi || '—')} / ${escHtml(s.fakulte_adi || '—')}</td>
        <td>${sinavEtiket}</td>
        <td>${yilEtiket}<br><small>${s.goruntuleme_sirasi == null ? 'Otomatik sıra' : `Sıra: ${s.goruntuleme_sirasi}`}</small></td>
        <td style="font-size:0.8em;color:var(--muted)">${escHtml(s.kullanici_email || '—')}</td>
        <td style="font-size:0.8em;color:var(--muted)">${tarih}</td>
        <td style="font-size:0.85em;white-space:nowrap;">${fotoEtiket}</td>
        ${mod === 'tum' ? `<td>${soruDurumRozeti(s.durum)}${neden}</td>` : ''}
        <td>${islemler}</td>
    </tr>`;
}

async function sorulariYukle() {
    const icerik = document.getElementById('soru-onay-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const { data, error } = await sb.rpc('admin_soru_ara', { p_admin_token: adminToken(), p_durum: 'beklemede', p_arama: null, p_limit: ADMIN_SAYFA_BOYUTU, p_offset: soruBekleyenSayfa * ADMIN_SAYFA_BOYUTU });
    const badge = document.getElementById('soru-onay-badge');
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        icerik.innerHTML = `<div style="color:var(--red);padding:12px;font-size:0.9em;">⚠️ Hata: ${escHtml(error.message)}</div>`;
        return;
    }
    const satirlar = data?.satirlar || [], toplam = Number(data?.toplam || 0);
    if (!satirlar.length) {
        icerik.innerHTML = '<div class="bos-mesaj">✅ Onay bekleyen soru yok.</div>';
        badge.style.display = 'none';
        return;
    }
    badge.textContent = toplam;
    badge.style.display = 'inline';
    icerik.innerHTML = `<table><thead><tr><th>Ders</th><th>Bölüm / Fakülte</th><th>Sınav</th><th>Akademik Yıl</th><th>Öğrenci</th><th>Tarih</th><th>Ekler</th><th>İşlem</th></tr></thead><tbody>
        ${satirlar.map(s => soruSatiriOlustur(s, 'bekleyen')).join('')}
    </tbody></table>${adminSayfalamaHtml('soruBekleyenSayfaDegistir', soruBekleyenSayfa, toplam)}`;
}

async function tumSorulariYukle() {
    const icerik = document.getElementById('soru-tum-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const durum = document.getElementById('soru-durum-filtre').value || null;
    const arama = document.getElementById('soru-arama')?.value.trim() || null;
    const { data, error } = await sb.rpc('admin_soru_ara', { p_admin_token: adminToken(), p_durum: durum, p_arama: arama, p_limit: ADMIN_SAYFA_BOYUTU, p_offset: soruTumSayfa * ADMIN_SAYFA_BOYUTU });
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        icerik.innerHTML = `<div style="color:var(--red);padding:12px;font-size:0.9em;">⚠️ Hata: ${escHtml(error.message)}</div>`;
        return;
    }
    const satirlar = data?.satirlar || [], toplam = Number(data?.toplam || 0);
    if (!satirlar.length) { icerik.innerHTML = '<div class="bos-mesaj">Soru bulunamadı.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Ders</th><th>Bölüm / Fakülte</th><th>Sınav</th><th>Akademik Yıl</th><th>Öğrenci</th><th>Tarih</th><th>Ekler</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>
        ${satirlar.map(s => soruSatiriOlustur(s, 'tum')).join('')}
    </tbody></table>${adminSayfalamaHtml('soruTumSayfaDegistir', soruTumSayfa, toplam)}`;
}

function soruBekleyenSayfaDegistir(sayfa) { soruBekleyenSayfa = Math.max(0, Number(sayfa) || 0); sorulariYukle(); }
function soruTumSayfaDegistir(sayfa) { soruTumSayfa = Math.max(0, Number(sayfa) || 0); tumSorulariYukle(); }
function adminSoruAramaPlanla() { soruTumSayfa = 0; clearTimeout(soruAramaZamanlayici); soruAramaZamanlayici = setTimeout(tumSorulariYukle, 300); }
function adminSoruFiltresiDegisti() { soruTumSayfa = 0; tumSorulariYukle(); }

function adminSoruDuzenleAc(id) {
    const soru = adminSoruKayitlari.get(String(id));
    if (!soru) return;
    document.getElementById('soru-duzenle-id').value = soru.id;
    document.getElementById('soru-duzenle-tur').value = soru.sinav_turu;
    document.getElementById('soru-duzenle-yil').value = soru.akademik_yil;
    document.getElementById('soru-duzenle-sira').value = soru.goruntuleme_sirasi ?? '';
    document.getElementById('soru-duzenle-modal').classList.add('aktif');
}
function adminSoruDuzenleKapat() { document.getElementById('soru-duzenle-modal').classList.remove('aktif'); }
async function adminSoruDuzenleKaydet() {
    const id = document.getElementById('soru-duzenle-id').value;
    const tur = document.getElementById('soru-duzenle-tur').value;
    const yil = Number(document.getElementById('soru-duzenle-yil').value);
    const siraDegeri = document.getElementById('soru-duzenle-sira').value.trim();
    const sira = siraDegeri === '' ? null : Number(siraDegeri);
    if (!Number.isInteger(yil) || yil < 2000 || !Number.isInteger(sira ?? 0)) { bildirimGoster('Yıl ve sıra değerlerini kontrol et.', 'hata'); return; }
    const { data, error } = await sb.rpc('admin_soru_duzenle', {
        p_admin_token: adminToken(), p_id: id, p_sinav_turu: tur,
        p_akademik_yil: yil, p_goruntuleme_sirasi: sira
    });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(data)) return;
    if (!data?.basarili) { bildirimGoster(data?.hata || 'Paylaşım güncellenemedi.', 'hata'); return; }
    adminSoruDuzenleKapat(); bildirimGoster('Paylaşım bilgileri güncellendi.', 'basari');
    sorulariYukle(); tumSorulariYukle();
}

async function soruyuOnayla(id) {
    const { data: sonuc, error } = await sb.rpc('admin_soru_modere_et', { p_admin_token: adminToken(), p_id: id, p_karar: 'onaylandi', p_neden: 'uygun', p_not: null });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Soru onaylandı ✓', 'basari'); sorulariYukle(); tumSorulariYukle(); bildirimleriYukle();
}
async function soruyuReddet(id) {
    document.getElementById('moderasyon-soru-id').value = id;
    document.getElementById('moderasyon-neden').value = 'okunmuyor';
    document.getElementById('moderasyon-not').value = '';
    document.getElementById('moderasyon-modal').classList.add('aktif');
}
function moderasyonModalKapat() { document.getElementById('moderasyon-modal').classList.remove('aktif'); }
async function soruModerasyonKaydet() {
    const id = document.getElementById('moderasyon-soru-id').value;
    const neden = document.getElementById('moderasyon-neden').value;
    const not = document.getElementById('moderasyon-not').value.trim();
    const { data: sonuc, error } = await sb.rpc('admin_soru_modere_et', { p_admin_token: adminToken(), p_id: id, p_karar: 'reddedildi', p_neden: neden, p_not: not || null });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    if (!sonuc?.basarili) { bildirimGoster(sonuc?.hata || 'Karar kaydedilemedi.', 'hata'); return; }
    moderasyonModalKapat(); bildirimGoster('Soru gerekçesiyle reddedildi.', 'hata'); sorulariYukle(); tumSorulariYukle(); bildirimleriYukle();
}
async function soruyuSil(id) {
    if (!confirm('Bu soruyu kalıcı olarak silmek istediğine emin misin?')) return;
    const { data: sonuc, error } = await sb.rpc('admin_soru_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Soru silindi.', 'hata'); sorulariYukle(); tumSorulariYukle();
}

async function soruOnayBekleyenSayisiGoster() {
    try {
        const { data, error } = await sb.rpc('admin_soru_ara', { p_admin_token: adminToken(), p_durum: 'beklemede', p_arama: null, p_limit: 1, p_offset: 0 });
        if (error) return;
        const badge = document.getElementById('soru-onay-badge');
        if (Number(data?.toplam || 0) > 0) { badge.textContent = data.toplam; badge.style.display = 'inline'; }
        else { badge.style.display = 'none'; }
    } catch (e) {}
}

// ── NOT KUTUSU DERSLERİ (kullanıcıların "Dersim listede yok" ile eklediği nk_dersler) ──
let tumNkDersler = [];
let nkAdminDersSayfa = 0, nkAdminDersAramaZamanlayici;
function nkAdminDersSatiriOlustur(d) {
    const dersEtiket = d.ders_kodu ? `${escHtml(d.ders_kodu)} — ${escHtml(d.ders_adi)}` : escHtml(d.ders_adi || '—');
    const tarih = d.olusturulma_tarihi ? new Date(d.olusturulma_tarihi).toLocaleDateString('tr-TR') : '—';
    return `<tr>
        <td>${dersEtiket}</td>
        <td style="font-size:0.8em;color:var(--muted)">${escHtml(d.bolum_adi || '—')} / ${escHtml(d.fakulte_adi || '—')}</td>
        <td style="font-size:0.8em;color:var(--muted)">${escHtml(d.ekleyen_email || '—')}</td>
        <td>${d.soru_sayisi || 0}</td>
        <td style="font-size:0.8em;color:var(--muted)">${tarih}</td>
        <td>
            <div class="btn-grup">
                <button class="btn btn-gri" data-nk-click="nkAdminDersDuzenleAc" data-nk-click-arg0="${d.id}">✏️ Düzenle</button>
                <button class="btn btn-gri" data-nk-click="nkAdminDersBirlestirAc" data-nk-click-arg0="${d.id}">Birleştir</button>
                <button class="btn btn-gri" data-nk-click="moderasyonGecmisiGoster" data-nk-click-arg0="ders" data-nk-click-arg1="${d.id}">Geçmiş</button>
                <button class="btn btn-kirmizi" data-nk-click="nkAdminDersiSil" data-nk-click-arg0="${d.id}">✕ Sil</button>
            </div>
        </td>
    </tr>`;
}

async function nkAdminDersleriYukle() {
    const icerik = document.getElementById('nk-ders-icerik');
    if (!icerik) return;
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const arama = document.getElementById('nk-ders-admin-arama')?.value.trim() || null;
    const { data, error } = await sb.rpc('admin_nk_ders_ara', {
        p_admin_token: adminToken(), p_arama: arama, p_limit: ADMIN_SAYFA_BOYUTU,
        p_offset: nkAdminDersSayfa * ADMIN_SAYFA_BOYUTU, p_bolum_id: null
    });
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        icerik.innerHTML = `<div style="color:var(--red);padding:12px;font-size:0.9em;">⚠️ Hata: ${escHtml(error.message)}</div>`;
        return;
    }
    tumNkDersler = data?.satirlar || [];
    const toplam = Number(data?.toplam || 0);
    if (!tumNkDersler.length) { icerik.innerHTML = '<div class="bos-mesaj">Kullanıcı tarafından eklenmiş ders yok.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Ders</th><th>Bölüm / Fakülte</th><th>Ekleyen</th><th>Soru Sayısı</th><th>Tarih</th><th>İşlem</th></tr></thead><tbody>
        ${tumNkDersler.map(d => nkAdminDersSatiriOlustur(d)).join('')}
    </tbody></table>${adminSayfalamaHtml('nkAdminDersSayfaDegistir', nkAdminDersSayfa, toplam)}`;
}

function nkAdminDersSayfaDegistir(sayfa) { nkAdminDersSayfa = Math.max(0, Number(sayfa) || 0); nkAdminDersleriYukle(); }
function nkAdminDersAramaPlanla() { nkAdminDersSayfa = 0; clearTimeout(nkAdminDersAramaZamanlayici); nkAdminDersAramaZamanlayici = setTimeout(nkAdminDersleriYukle, 300); }

function nkAdminDersDuzenleAc(id) {
    const d = tumNkDersler.find(x => String(x.id) === String(id));
    if (!d) return;
    document.getElementById('nk-modal-ders-id').value = d.id;
    document.getElementById('nk-modal-ders-adi').value = d.ders_adi;
    document.getElementById('nk-modal-ders-kodu').value = d.ders_kodu || '';
    document.getElementById('nk-ders-modal').classList.add('aktif');
}
function nkAdminDersModalKapat() { document.getElementById('nk-ders-modal').classList.remove('aktif'); }

async function nkAdminDersiKaydet() {
    const id = document.getElementById('nk-modal-ders-id').value;
    const adi = document.getElementById('nk-modal-ders-adi').value.trim();
    const kodHam = document.getElementById('nk-modal-ders-kodu').value.trim();
    const kodu = kodHam ? NKDersKodu.standartlastir(kodHam) : null;
    if (!adi) { bildirimGoster('Ders adı boş olamaz.', 'hata'); return; }
    if (kodHam && !kodu) { bildirimGoster('Ders kodu BLM301 gibi harf ve rakamlardan oluşmalı.', 'hata'); return; }
    const { data: sonuc, error } = await sb.rpc('admin_nk_ders_duzenle', { p_admin_token: adminToken(), p_id: id, p_ders_adi: adi, p_ders_kodu: kodu });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Ders güncellendi ✓', 'basari'); nkAdminDersModalKapat(); nkAdminDersleriYukle();
}

async function nkAdminDersiSil(id) {
    const ders = tumNkDersler.find(d => String(d.id) === String(id));
    if (Number(ders?.soru_sayisi) > 0) { bildirimGoster('Bu derste soru var. Önce soruları başka derse taşıyın veya ayrı ayrı silin.', 'hata'); return; }
    if (!confirm('Bu dersi silmek istediğine emin misin? İçinde soru bulunan dersler silinemez.')) return;
    const { data: sonuc, error } = await sb.rpc('admin_nk_ders_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    if (!sonuc?.basarili) { bildirimGoster(sonuc?.hata || 'Ders silinemedi.', 'hata'); return; }
    bildirimGoster('Ders silindi.', 'hata'); nkAdminDersleriYukle();
}

async function nkAdminDersBirlestirAc(id) {
    const kaynak = tumNkDersler.find(d => String(d.id) === String(id));
    if (!kaynak) return;
    const { data, error } = await sb.rpc('admin_nk_ders_ara', { p_admin_token: adminToken(), p_arama: null, p_limit: 100, p_offset: 0, p_bolum_id: kaynak.bolum_id });
    if (error) { bildirimGoster('Hedef dersler yüklenemedi: ' + error.message, 'hata'); return; }
    const hedefler = (data?.satirlar || []).filter(d => String(d.id) !== String(id));
    if (!hedefler.length) { bildirimGoster('Aynı bölümde birleştirilebilecek başka ders yok.', 'hata'); return; }
    document.getElementById('nk-birlestir-kaynak-id').value = id;
    document.getElementById('nk-birlestir-kaynak').textContent = kaynak.ders_kodu ? `${kaynak.ders_kodu} — ${kaynak.ders_adi}` : kaynak.ders_adi;
    document.getElementById('nk-birlestir-hedef').innerHTML = hedefler.map(d => `<option value="${d.id}">${escHtml(d.ders_kodu ? `${d.ders_kodu} — ${d.ders_adi}` : d.ders_adi)} (${d.soru_sayisi || 0} soru)</option>`).join('');
    document.getElementById('nk-birlestir-neden').value = 'tekrar';
    document.getElementById('nk-birlestir-not').value = '';
    document.getElementById('nk-ders-birlestir-modal').classList.add('aktif');
}
function nkAdminDersBirlestirKapat() { document.getElementById('nk-ders-birlestir-modal').classList.remove('aktif'); }
async function nkAdminDersBirlestirKaydet() {
    const kaynakId = Number(document.getElementById('nk-birlestir-kaynak-id').value);
    const hedefId = Number(document.getElementById('nk-birlestir-hedef').value);
    const neden = document.getElementById('nk-birlestir-neden').value;
    const not = document.getElementById('nk-birlestir-not').value.trim() || null;
    const { data: sonuc, error } = await sb.rpc('admin_nk_ders_birlestir', { p_admin_token: adminToken(), p_kaynak_id: kaynakId, p_hedef_id: hedefId, p_neden: neden, p_not: not });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    if (!sonuc?.basarili) { bildirimGoster(sonuc?.hata || 'Dersler birleştirilemedi.', 'hata'); return; }
    nkAdminDersBirlestirKapat();
    bildirimGoster(`${sonuc.tasinan_soru || 0} soru hedef derse taşındı.`, 'basari');
    nkAdminDersleriYukle(); tumSorulariYukle();
}

async function moderasyonGecmisiGoster(hedefTuru, hedefId) {
    const icerik = document.getElementById('moderasyon-gecmis-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    document.getElementById('moderasyon-gecmis-modal').classList.add('aktif');
    const { data, error } = await sb.rpc('admin_nk_moderasyon_gecmisi', { p_admin_token: adminToken(), p_hedef_turu: hedefTuru, p_hedef_id: String(hedefId) });
    if (error) { icerik.innerHTML = `<div class="bos-mesaj">${escHtml(error.message)}</div>`; return; }
    if (!data?.length) { icerik.innerHTML = '<div class="bos-mesaj">Bu kayıt için işlem geçmişi yok.</div>'; return; }
    icerik.innerHTML = `<div class="moderasyon-gecmisi">${data.map(g => `<article><strong>${escHtml(g.islem)}</strong><time>${new Date(g.olusturulma_tarihi).toLocaleString('tr-TR')}</time><div>${escHtml(MODERASYON_NEDEN_ETIKET[g.neden] || g.neden)}</div>${g.aciklama ? `<p>${escHtml(g.aciklama)}</p>` : ''}${g.iliskili_hedef_id ? `<small>İlişkili kayıt: ${escHtml(g.iliskili_hedef_id)}</small>` : ''}</article>`).join('')}</div>`;
}
function moderasyonGecmisiKapat() { document.getElementById('moderasyon-gecmis-modal').classList.remove('aktif'); }

let bildirimSayfa = 0;
async function bildirimleriYukle() {
    const icerik = document.getElementById('nk-bildirim-icerik');
    if (!icerik) return;
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const durum = document.getElementById('nk-bildirim-durum')?.value || null;
    const { data, error } = await sb.rpc('admin_nk_bildirim_listele', { p_admin_token: adminToken(), p_durum: durum, p_limit: ADMIN_SAYFA_BOYUTU, p_offset: bildirimSayfa * ADMIN_SAYFA_BOYUTU });
    if (error) { icerik.innerHTML = `<div class="bos-mesaj">${escHtml(error.message)}</div>`; return; }
    const satirlar = data?.satirlar || [], toplam = Number(data?.toplam || 0);
    if (!satirlar.length) { icerik.innerHTML = '<div class="bos-mesaj">Bu durumda içerik bildirimi yok.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Ders</th><th>Neden</th><th>Açıklama</th><th>Bildiren</th><th>Soru</th><th>Tarih</th><th>İşlem</th></tr></thead><tbody>${satirlar.map(r => `<tr><td>${escHtml(r.ders_kodu ? `${r.ders_kodu} — ${r.ders_adi}` : r.ders_adi)}</td><td>${escHtml(MODERASYON_NEDEN_ETIKET[r.neden] || r.neden)}</td><td>${escHtml(r.aciklama || '—')}</td><td>${escHtml(r.bildiren_email || '—')}</td><td>${soruDurumRozeti(r.soru_durumu)}</td><td>${new Date(r.olusturulma_tarihi).toLocaleDateString('tr-TR')}</td><td><div class="btn-grup"><button class="btn btn-gri" data-nk-click="moderasyonGecmisiGoster" data-nk-click-arg0="soru" data-nk-click-arg1="${r.soru_id}">Soru geçmişi</button>${r.durum === 'acik' ? `<button class="btn btn-yesil" data-nk-click="bildirimKapat" data-nk-click-arg0="${r.id}">İncelendi</button>` : ''}</div></td></tr>`).join('')}</tbody></table>${adminSayfalamaHtml('bildirimSayfaDegistir', bildirimSayfa, toplam)}`;
}
function bildirimSayfaDegistir(sayfa) { bildirimSayfa = Math.max(0, Number(sayfa) || 0); bildirimleriYukle(); }
function bildirimFiltresiDegisti() { bildirimSayfa = 0; bildirimleriYukle(); }
async function bildirimKapat(id) {
    const { data: sonuc, error } = await sb.rpc('admin_nk_bildirim_kapat', { p_admin_token: adminToken(), p_id: id, p_not: 'Yönetici tarafından incelendi.' });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    if (!sonuc?.basarili) { bildirimGoster(sonuc?.hata || 'Bildirim kapatılamadı.', 'hata'); return; }
    bildirimGoster('Bildirim incelendi olarak kapatıldı.', 'basari'); bildirimleriYukle();
}

// ── DÖNEM DÖNEM AGNO İSTATİSTİKLERİ (transkript modu; hızlı hesaptan ayrı) ──
let agnoPlanAdlari = null;   // "fakulte--bolum" -> bölüm adı, plan kimliği -> plan adı
async function agnoPlanAdlariniYukle() {
    if (agnoPlanAdlari) return agnoPlanAdlari;
    agnoPlanAdlari = { bolum: new Map(), plan: new Map() };
    try {
        const dizin = await (await fetch('mufredat/index.json')).json();
        for (const f of dizin.fakulteler || []) for (const b of f.bolumler || []) for (const p of b.planlar || []) {
            const [fak, bol] = String(p.id).split('--');
            agnoPlanAdlari.bolum.set(`${fak}--${bol}`, { bolum: b.ad, fakulte: f.ad });
            agnoPlanAdlari.plan.set(p.id, `${b.ad} · ${p.ad}`);
        }
    } catch (e) { /* adlar bulunamazsa kimlikler gösterilir */ }
    return agnoPlanAdlari;
}
async function agnoDonemOzetiYukle() {
    const alan = document.getElementById('agno-donem-icerik');
    if (!alan) return;
    agnoDersBolumleriniYukle();
    alan.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const gun = Number(document.getElementById('agno-donem-gun')?.value) || null;
    const [{ data, error }, adlar] = await Promise.all([sb.rpc('admin_agno_donem_ozeti', { p_admin_token: adminToken(), p_gun: gun }), agnoPlanAdlariniYukle()]);
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        const eksik = ['42883', 'PGRST202'].includes(error.code);
        alan.innerHTML = `<div class="bos-mesaj">${eksik ? 'Dönem dönem AGNO istatistikleri için 018 migrationını çalıştırın.' : escHtml(error.message)}</div>`;
        return;
    }
    const d = data || {}, toplam = Number(d.toplam || 0);
    if (!toplam) { alan.innerHTML = '<div class="bos-mesaj">Bu dönemde kayıt yok.</div>'; return; }
    const say = v => Number(v || 0).toLocaleString('tr-TR'), yuzde = v => `%${toplam ? Math.round(Number(v || 0) * 100 / toplam) : 0}`;
    const ondalik = v => v == null ? '—' : Number(v).toFixed(2);
    const kart = (baslik, deger, alt) => `<div class="stat-karti"><div class="stat-karti-baslik">${baslik}</div><div class="stat-karti-deger">${deger}</div><div class="stat-karti-alt">${alt}</div></div>`;
    const cubuk = (adet, enCok) => `<div style="background:var(--border);border-radius:4px;height:8px;min-width:120px;"><div style="background:var(--accent);height:8px;border-radius:4px;width:${enCok ? Math.round(adet * 100 / enCok) : 0}%"></div></div>`;
    const dagilim = d.agno_dagilimi || [], enCokAralik = Math.max(1, ...dagilim.map(x => Number(x.adet)));
    const yariyillar = d.yariyil_anolari || [], bolumler = d.bolumler || [], planlar = d.planlar || [];
    alan.innerHTML = `
        <div class="stat-karti-grid" style="margin-bottom:20px;">
            ${kart('🧮 Transkript', say(toplam), `Son 24 saat: ${say(d.son_24_saat)} · son 7 gün: ${say(d.son_7_gun)}`)}
            ${kart('🎯 Ortalama AGNO', ondalik(d.ort_agno), `2.00 altı: ${say(d.iki_alti)} (${yuzde(d.iki_alti)})`)}
            ${kart('📚 Hazır plan kullanan', yuzde(d.planli), `${say(d.planli)} planlı · ${say(d.elle)} elle giriş`)}
            ${kart('🗓️ Ortalama giriş', `${d.ort_yariyil ?? '—'} yarıyıl`, `Transkript başına ${d.ort_ders ?? '—'} notlu ders`)}
            ${kart('🔁 Ders tekrarı giren', yuzde(d.tekrar_kullanan), `${say(d.tekrar_kullanan)} transkript · not yükseltme: ${say(d.yukseltme_kullanan)}`)}
            ${kart('⚠️ Verilmemiş dersi olan', yuzde(d.kalan_dersi_olan), `${say(d.kalan_dersi_olan)} transkript · "Almadım" kullanan: ${say(d.pasif_kullanan)}`)}
            ${kart('🏁 Hedef AGNO giren', yuzde(d.hedef_giren), `Ortalama hedef: ${ondalik(d.ort_hedef)}`)}
            ${kart('📱 Mobil', yuzde(d.mobil), `${say(d.mobil)} transkript`)}
        </div>
        <div class="bolum-grid">
            <div class="admin-tablo-wrapper"><div class="admin-tablo-baslik"><span>🎯 AGNO Dağılımı</span></div>
                <table><thead><tr><th>Aralık</th><th>Transkript</th><th>Pay</th><th></th></tr></thead><tbody>${dagilim.map(x => `<tr><td>${escHtml(x.aralik)}</td><td>${say(x.adet)}</td><td>${yuzde(x.adet)}</td><td>${cubuk(Number(x.adet), enCokAralik)}</td></tr>`).join('')}</tbody></table></div>
            <div class="admin-tablo-wrapper"><div class="admin-tablo-baslik"><span>🗓️ Yarıyıla Göre Ortalama Dönem ANO'su</span></div>
                ${yariyillar.length ? `<table><thead><tr><th>Yarıyıl</th><th>Ortalama ANO</th><th>Kayıt</th></tr></thead><tbody>${yariyillar.map(y => `<tr><td>${Number(y.yariyil)}. yarıyıl</td><td>${ondalik(y.ort_ano)}</td><td>${say(y.adet)}</td></tr>`).join('')}</tbody></table>` : '<div class="bos-mesaj">Veri yok.</div>'}</div>
        </div>
        <div class="admin-tablo-wrapper"><div class="admin-tablo-baslik"><span>🏫 Bölümlere Göre Kullanım (ilk 25)</span></div>
            ${bolumler.length ? `<table><thead><tr><th>Bölüm</th><th>Fakülte</th><th>Transkript</th><th>Ortalama AGNO</th><th>Tekrar giren</th></tr></thead><tbody>${bolumler.map(b => { const ad = adlar.bolum.get(`${b.fakulte}--${b.bolum}`); return `<tr><td>${escHtml(ad?.bolum || b.bolum)}</td><td>${escHtml(ad?.fakulte || b.fakulte)}</td><td>${say(b.adet)}</td><td>${ondalik(b.ort_agno)}</td><td>${say(b.tekrar_kullanan)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="bos-mesaj">Henüz hazır planla girilmiş transkript yok.</div>'}</div>
        <div class="admin-tablo-wrapper"><div class="admin-tablo-baslik"><span>📚 En Çok Yüklenen Ders Planları (ilk 15)</span></div>
            ${planlar.length ? `<table><thead><tr><th>Plan</th><th>Transkript</th></tr></thead><tbody>${planlar.map(p => `<tr><td>${escHtml(adlar.plan.get(p.plan_kimligi) || p.plan_kimligi)}</td><td>${say(p.adet)}</td></tr>`).join('')}</tbody></table>` : '<div class="bos-mesaj">Veri yok.</div>'}</div>`;
}

// Ders bazında notlar: bölüm seçilince o bölümün plan dosyalarından ders adları çözülür.
let agnoDersVerisi = null, agnoDersAdlari = new Map();
const AGNO_HARF_SIRASI = ['AA', 'BA', 'BB', 'CB', 'CC', 'DC', 'DD', 'FD', 'FF', 'D', 'G', 'K'];
async function agnoDersBolumleriniYukle() {
    const sec = document.getElementById('agno-ders-bolum');
    if (!sec) return;
    const secili = sec.value;
    const gun = Number(document.getElementById('agno-donem-gun')?.value) || null;
    const [{ data, error }, adlar] = await Promise.all([sb.rpc('admin_agno_ders_ozeti', { p_admin_token: adminToken(), p_gun: gun }), agnoPlanAdlariniYukle()]);
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        if (['42883', 'PGRST202'].includes(error.code)) document.getElementById('agno-ders-icerik').innerHTML = '<div class="bos-mesaj">Ders bazında notlar için 019 migrationını çalıştırın.</div>';
        return;
    }
    sec.innerHTML = '<option value="">Bölüm seçin</option>' + (data?.bolumler || []).map(b => { const ad = adlar.bolum.get(`${b.fakulte}--${b.bolum}`);
        return `<option value="${escAttr(`${b.fakulte}--${b.bolum}`)}">${escHtml(ad?.bolum || b.bolum)} (${Number(b.transkript)} transkript)</option>`; }).join('');
    if ([...sec.options].some(o => o.value === secili)) sec.value = secili;
    if (sec.value) agnoDersOzetiYukle();
}
async function agnoDersAdlariniYukle(fakulte, bolum) {
    const adlar = new Map();
    try {
        const dizin = await (await fetch('mufredat/index.json')).json();
        const planlar = (dizin.fakulteler || []).flatMap(f => f.bolumler || []).flatMap(b => b.planlar || []).filter(p => String(p.id).startsWith(`${fakulte}--${bolum}--`));
        await Promise.all(planlar.map(async p => {
            const plan = await (await fetch(`mufredat/${p.id}.json`)).json();
            for (const y of plan.yariyillar || []) (y.d || []).forEach((d, i) => {
                if (d.k) { if (!adlar.has(d.k)) adlar.set(d.k, d.a); }
                else adlar.set(`${p.id}|yuva:${y.y}.${i + 1}`, d.a);
            });
        }));
    } catch (e) { /* ad bulunamazsa kod gösterilir */ }
    return adlar;
}
async function agnoDersOzetiYukle() {
    const alan = document.getElementById('agno-ders-icerik'), deger = document.getElementById('agno-ders-bolum')?.value || '';
    if (!alan) return;
    if (!deger) { agnoDersVerisi = null; alan.innerHTML = '<div class="bos-mesaj">Dersleri görmek için bölüm seçin.</div>'; return; }
    alan.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const [fakulte, bolum] = deger.split('--');
    const gun = Number(document.getElementById('agno-donem-gun')?.value) || null;
    const [{ data, error }, adlar] = await Promise.all([
        sb.rpc('admin_agno_ders_ozeti', { p_admin_token: adminToken(), p_fakulte: fakulte, p_bolum: bolum, p_gun: gun }), agnoDersAdlariniYukle(fakulte, bolum)]);
    if (error) { if (oturumSuresiDolduMuKontrolEt(error.message)) return; alan.innerHTML = `<div class="bos-mesaj">${escHtml(error.message)}</div>`; return; }
    agnoDersVerisi = data || {}; agnoDersAdlari = adlar;
    agnoDersTablosunuCiz();
}
function agnoDersTablosunuCiz() {
    const alan = document.getElementById('agno-ders-icerik');
    if (!alan || !agnoDersVerisi) return;
    const v = agnoDersVerisi, sira = document.getElementById('agno-ders-sira')?.value || 'kalma';
    const oran = (a, b) => Number(b) ? Number(a) / Number(b) : 0;
    const dersler = [...(v.dersler || [])].sort((a, b) =>
        sira === 'kayit' ? b.transkript - a.transkript
        : sira === 'tekrar' ? b.tekrar - a.tekrar
        : sira === 'ortalama' ? (a.ort_katsayi ?? 9) - (b.ort_katsayi ?? 9)
        : oran(b.ilk_alista_kalan, b.ilk_alis) - oran(a.ilk_alista_kalan, a.ilk_alis) || b.transkript - a.transkript);
    const ozet = `<p style="font-size:0.82em;color:var(--muted);margin:0 0 10px;">${Number(v.transkript || 0).toLocaleString('tr-TR')} transkript · ${Number(v.not_sayisi || 0).toLocaleString('tr-TR')} not${Number(v.gizlenen) ? ` · ${Number(v.gizlenen)} ders ${Number(v.en_az)}'ten az transkriptte görüldüğü için gizli` : ''}</p>`;
    if (!dersler.length) { alan.innerHTML = ozet + '<div class="bos-mesaj">Bu bölümde gösterilecek kadar kayıt birikmedi.</div>'; return; }
    alan.innerHTML = ozet + `<table><thead><tr><th>Ders</th><th>Transkript</th><th>Ort. not</th><th>İlk alışta kalma</th><th>DC</th><th>Tekrar</th><th>Yükseltme</th><th>Not dağılımı</th></tr></thead><tbody>${dersler.map(d => {
        const yuva = String(d.ders_anahtari).startsWith('yuva:');
        const ad = yuva ? agnoDersAdlari.get(`${d.plan_kimligi}|${d.ders_anahtari}`) : agnoDersAdlari.get(d.ders_anahtari);
        const dagilim = AGNO_HARF_SIRASI.filter(h => d.dagilim?.[h]).map(h => `${h} ${Number(d.dagilim[h])}`).join(' · ');
        return `<tr><td>${escHtml(ad || d.ders_anahtari)}<br><small>${escHtml(yuva ? 'seçmeli yuvası' : d.ders_anahtari)} · ort. ${d.ort_yariyil ?? '—'}. yarıyılda alınıyor</small></td><td>${Number(d.transkript)}</td><td>${d.ort_katsayi == null ? '—' : Number(d.ort_katsayi).toFixed(2)}</td><td>${Number(d.ilk_alis) ? `%${Math.round(oran(d.ilk_alista_kalan, d.ilk_alis) * 100)} <small>(${Number(d.ilk_alista_kalan)}/${Number(d.ilk_alis)})</small>` : '—'}</td><td>${Number(d.dc)}</td><td>${Number(d.tekrar)}</td><td>${Number(d.yukseltme)}</td><td><small>${escHtml(dagilim)}</small></td></tr>`;
    }).join('')}</tbody></table>`;
}

// ── DERS PLANI HATA BİLDİRİMLERİ (AGNO sayfası, anonim) ──
const PLAN_BILDIRIM_TUR_ETIKET = { kredi: 'Kredi / AKTS yanlış', ders_eksik: 'Eksik ders', ders_fazla: 'Fazla ders', ders_adi: 'Ders adı / kodu', yariyil: 'Yanlış yarıyıl', plan_yok: 'Plan listede yok', bolum_yok: 'Bölüm listede yok', diger: 'Diğer' };
let planBildirimSayfa = 0;
async function planBildirimleriYukle() {
    const icerik = document.getElementById('plan-bildirim-icerik');
    if (!icerik) return;
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const durum = document.getElementById('plan-bildirim-durum')?.value || null;
    const { data, error } = await sb.rpc('admin_plan_bildirim_listele', { p_admin_token: adminToken(), p_durum: durum, p_limit: ADMIN_SAYFA_BOYUTU, p_offset: planBildirimSayfa * ADMIN_SAYFA_BOYUTU });
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        const eksik = ['42883', 'PGRST202'].includes(error.code);
        icerik.innerHTML = `<div class="bos-mesaj">${eksik ? 'Plan bildirimleri için 017 migrationını çalıştırın.' : escHtml(error.message)}</div>`;
        return;
    }
    const satirlar = data?.satirlar || [], toplam = Number(data?.toplam || 0), acik = Number(data?.acik || 0);
    const rozet = document.getElementById('plan-bildirim-badge');
    if (rozet) { rozet.textContent = acik; rozet.style.display = acik ? '' : 'none'; }
    if (!satirlar.length) { icerik.innerHTML = '<div class="bos-mesaj">Bu durumda plan bildirimi yok.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Bölüm</th><th>Plan</th><th>Sorun</th><th>Açıklama</th><th>Tarih</th><th>İşlem</th></tr></thead><tbody>${satirlar.map(r => `<tr><td>${escHtml(r.bolum || '—')}<br><small>${escHtml(r.fakulte || '—')}</small></td><td>${escHtml(r.plan_adi || '—')}${r.plan_kimligi ? `<br><small>${escHtml(r.plan_kimligi)}</small>` : ''}</td><td>${escHtml(PLAN_BILDIRIM_TUR_ETIKET[r.tur] || r.tur)}</td><td>${escHtml(r.aciklama)}</td><td>${new Date(r.olusturulma_tarihi).toLocaleDateString('tr-TR')}</td><td>${r.durum === 'acik' ? `<button class="btn btn-yesil" data-nk-click="planBildirimKapat" data-nk-click-arg0="${escHtml(r.id)}">İncelendi</button>` : 'Kapatıldı'}</td></tr>`).join('')}</tbody></table>${adminSayfalamaHtml('planBildirimSayfaDegistir', planBildirimSayfa, toplam)}`;
}
function planBildirimSayfaDegistir(sayfa) { planBildirimSayfa = Math.max(0, Number(sayfa) || 0); planBildirimleriYukle(); }
function planBildirimFiltresiDegisti() { planBildirimSayfa = 0; planBildirimleriYukle(); }
async function planBildirimKapat(id) {
    const { data: sonuc, error } = await sb.rpc('admin_plan_bildirim_kapat', { p_admin_token: adminToken(), p_id: id, p_not: 'Yönetici tarafından incelendi.' });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    if (!sonuc?.basarili) { bildirimGoster(sonuc?.hata || 'Bildirim kapatılamadı.', 'hata'); return; }
    bildirimGoster('Plan bildirimi incelendi olarak kapatıldı.', 'basari'); planBildirimleriYukle();
}

// ── KULLANICI DÜZELTME TALEPLERİ ──
let adminDuzeltmeSayfa=0;
function adminDuzeltmeDegerMetni(t,deger){
    const o=deger||{};
    if(t.hedef_turu==='soru')return `${SINAV_TURU_ETIKET[o.sinav_turu]||o.sinav_turu||'—'} · ${o.akademik_yil?`${o.akademik_yil}-${Number(o.akademik_yil)+1}`:'—'}`;
    if(t.hedef_turu==='ders_verisi')return [o.ortalama!==undefined?`HBN: ${o.ortalama}`:'',o.std_sapma!==undefined?`Std: ${o.std_sapma}`:'',o.ogrenci_sayisi!==undefined?`Öğrenci: ${o.ogrenci_sayisi}`:''].filter(Boolean).join(' · ');
    return `${o.ders_kodu?o.ders_kodu+' — ':''}${o.ders_adi||'—'}`;
}
async function adminDuzeltmeTalepleriniYukle(){
    const alan=document.getElementById('duzeltme-talebi-icerik');if(!alan)return;alan.innerHTML='<div class="yukleniyor">Yükleniyor...</div>';
    const durum=document.getElementById('duzeltme-talebi-durum')?.value||null;
    const {data,error}=await sb.rpc('admin_duzeltme_talepleri_listele',{p_admin_token:adminToken(),p_durum:durum,p_limit:ADMIN_SAYFA_BOYUTU,p_offset:adminDuzeltmeSayfa*ADMIN_SAYFA_BOYUTU});
    if(error){alan.innerHTML=`<div style="color:var(--red);padding:12px;font-size:.9em;">⚠️ ${escHtml(error.message)}</div>`;return;}
    const satirlar=data?.satirlar||[],toplam=Number(data?.toplam||0);if(!satirlar.length){alan.innerHTML='<div class="bos-mesaj">Bu durumda düzeltme talebi yok.</div>';return;}
    const tur={soru:'Not Kutusu paylaşımı',nk_ders:'Not Kutusu dersi',ders:'Ders',ders_verisi:'Ders verisi'};
    alan.innerHTML=`<table><thead><tr><th>Tür / Kayıt</th><th>Mevcut → Öneri</th><th>Gerekçe</th><th>Gönderen</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>${satirlar.map(t=>`<tr><td>${escHtml(tur[t.hedef_turu]||t.hedef_turu)} #${escHtml(t.hedef_id)}</td><td><div style="color:var(--muted);font-size:.78em;">${escHtml(adminDuzeltmeDegerMetni(t,t.mevcut))}</div><strong>→ ${escHtml(adminDuzeltmeDegerMetni(t,t.oneri))}</strong></td><td>${escHtml(t.aciklama)}</td><td>${escHtml(t.email||'—')}</td><td>${escHtml(t.durum)}</td><td>${t.durum==='beklemede'?`<div class="btn-grup"><button class="btn btn-yesil" data-nk-click="adminDuzeltmeKarar" data-nk-click-arg0="${t.id}" data-nk-click-arg1="onaylandi">Onayla</button><button class="btn btn-kirmizi" data-nk-click="adminDuzeltmeKarar" data-nk-click-arg0="${t.id}" data-nk-click-arg1="reddedildi">Reddet</button></div>`:escHtml(t.sonuc_notu||'—')}</td></tr>`).join('')}</tbody></table>${adminSayfalamaHtml('adminDuzeltmeSayfaDegistir',adminDuzeltmeSayfa,toplam)}`;
}
function adminDuzeltmeFiltresiDegisti(){adminDuzeltmeSayfa=0;adminDuzeltmeTalepleriniYukle();}
function adminDuzeltmeSayfaDegistir(sayfa){adminDuzeltmeSayfa=Math.max(0,Number(sayfa)||0);adminDuzeltmeTalepleriniYukle();}
async function adminDuzeltmeKarar(id,karar){
    const not=prompt(karar==='onaylandi'?'Onay notu (isteğe bağlı):':'Ret gerekçesi:')?.trim();if(karar==='reddedildi'&&!not){bildirimGoster('Ret gerekçesi zorunludur.','hata');return;}
    const {data,error}=await sb.rpc('admin_duzeltme_talebi_sonuclandir',{p_admin_token:adminToken(),p_id:id,p_karar:karar,p_not:not||null});
    if(error){bildirimGoster('Hata: '+error.message,'hata');return;}if(adminYetkisizIseGirisEkraninaDon(data))return;if(!data?.basarili){bildirimGoster(data?.hata||'Talep sonuçlandırılamadı.','hata');return;}
    bildirimGoster(karar==='onaylandi'?'Düzeltme uygulandı.':'Talep reddedildi.',karar==='onaylandi'?'basari':'hata');adminDuzeltmeTalepleriniYukle();
}

// ── PAYLAŞILAN VERİLER ──
// Fakülte/bölüm seçim kutularını dolduran ortak yardımcılar (Paylaşılan Veriler + Ders Yönetimi sekmelerinde kullanılır)
let tumFakulteCache = null;
let tumBolumCache = null;
async function tumFakulteleriGetir() {
    if (!tumFakulteCache) {
        const { data } = await sb.from('fakulteler').select('id, ad').order('ad');
        tumFakulteCache = data || [];
    }
    return tumFakulteCache;
}
async function tumBolumleriGetir() {
    if (!tumBolumCache) {
        const { data } = await sb.from('bolumler').select('id, ad, fakulte_id').order('ad');
        tumBolumCache = data || [];
    }
    return tumBolumCache;
}
function fakulteSelectiDoldurBasit(selId, fakulteler) {
    const sel = document.getElementById(selId);
    if (!sel || sel.options.length > 1) return;
    fakulteler.forEach(f => { const o = document.createElement('option'); o.value = f.id; o.textContent = f.ad; sel.appendChild(o); });
}
function bolumSelectiDoldur(selId, fakulteId, bolumler) {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const mevcut = sel.value;
    sel.innerHTML = '<option value="">Tüm Bölümler</option>';
    bolumler.filter(b => !fakulteId || String(b.fakulte_id) === String(fakulteId)).forEach(b => {
        const o = document.createElement('option'); o.value = b.id; o.textContent = b.ad; sel.appendChild(o);
    });
    if ([...sel.options].some(o => o.value === mevcut)) sel.value = mevcut;
}

async function veriFiltreFakulteDoldur() {
    fakulteSelectiDoldurBasit('filtre-fakulte', await tumFakulteleriGetir());
    verileriYukleGuncelGorunum();
}

async function veriFiltreFakulteDegisti() {
    const fakulteId = document.getElementById('filtre-fakulte').value;
    bolumSelectiDoldur('filtre-bolum', fakulteId, await tumBolumleriGetir());
    verileriYukleGuncelGorunum();
}

// "Paylaşılan Veriler" sekmesinde iki görünüm var: ham liste (tek tek her paylaşım) ve ders
// bazlı istatistik (aynı derse ait tüm paylaşımların özeti). Filtre değiştiğinde veya "Yenile"ye
// basıldığında hangi görünüm açıksa o yeniden yüklenir.
let veriAktifGorunum = 'liste';

function veriGorunumDegistir(mod, btn) {
    veriAktifGorunum = mod;
    document.querySelectorAll('.gorunum-toggle-btn').forEach(b => b.classList.remove('aktif'));
    btn.classList.add('aktif');
    document.getElementById('veri-liste-gorunumu').style.display = mod === 'liste' ? 'block' : 'none';
    document.getElementById('veri-istatistik-gorunumu').style.display = mod === 'istatistik' ? 'block' : 'none';
    verileriYukleGuncelGorunum();
}

function verileriYukleGuncelGorunum() {
    if (veriAktifGorunum === 'istatistik') dersIstatistikleriYukle();
    else verileriYukle();
}

async function verileriYukle() {
    const icerik = document.getElementById('veri-tablo-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const fakulteId = document.getElementById('filtre-fakulte').value;
    const bolumId = document.getElementById('filtre-bolum')?.value || '';
    const canTuru = document.getElementById('filtre-can-turu').value;

    // Fakülte/bölüme göre filtreleme yapılacaksa dersler/bolumler embed'lerini !inner yapıyoruz ki
    // filtre gerçekten üst satırları da eleyebilsin (aksi halde PostgREST sadece eşleşmeyen embed'i boş bırakır, satırı elemez).
    const dersEmbed = 'dersler' + ((fakulteId || bolumId) ? '!inner' : '');
    const bolumEmbed = 'bolumler' + (fakulteId ? '!inner' : '');
    const selectStr = `id, ortalama, std_sapma, ogrenci_sayisi, can_turu, donem, yil, ${dersEmbed}(ders_adi, ders_kodu, ${bolumEmbed}(ad, fakulteler(id, ad)))`;

    let query = sb.from('ders_verileri').select(selectStr).order('id', { ascending: false }).limit(200);
    if (bolumId) query = query.eq('dersler.bolum_id', bolumId);
    else if (fakulteId) query = query.eq('dersler.bolumler.fakulte_id', fakulteId);
    if (canTuru) query = query.eq('can_turu', canTuru);

    const { data, error } = await query;
    if (error) { icerik.innerHTML = `<div style="color:var(--red);padding:12px;font-size:0.9em;">⚠️ Hata: ${escHtml(error.message)}</div>`; return; }

    const f = data || [];
    if (!f.length) { icerik.innerHTML = '<div class="bos-mesaj">Veri bulunamadı.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Ders</th><th>Bölüm</th><th>Dönem/Yıl</th><th>Tür</th><th>Ort.</th><th>Std.</th><th>Öğrenci</th><th>Sil</th></tr></thead><tbody>
        ${f.map(v => `<tr>
            <td>${escHtml(v.dersler?.ders_kodu?v.dersler.ders_kodu+' — ':'')}${escHtml(v.dersler?.ders_adi||'—')}</td>
            <td style="font-size:0.8em;color:var(--muted)">${escHtml(v.dersler?.bolumler?.ad||'—')}</td>
            <td>${v.yil}-${v.yil+1} ${v.donem}</td>
            <td><span class="rozet ${v.can_turu==='but'?'rozet-turuncu':'rozet-mavi'}">${v.can_turu==='but'?'Büt':'Final'}</span></td>
            <td>${v.ortalama!=null?v.ortalama.toFixed(2):'—'}</td>
            <td>${v.std_sapma!=null?v.std_sapma.toFixed(2):'—'}</td>
            <td>${v.ogrenci_sayisi!=null?v.ogrenci_sayisi:'—'}</td>
            <td><button class="btn btn-kirmizi" data-nk-click="veriSil" data-nk-click-arg0="${v.id}">✕</button></td>
        </tr>`).join('')}
    </tbody></table>`;
}

// Ders bazlı istatistik görünümü: aynı fakülte/bölüm/çan-türü filtreleriyle en son 2000 paylaşımı
// çekip ders_id'ye göre client-side gruplayarak her ders için özet (paylaşım sayısı, ortalama HBN/
// std. sapma/öğrenci sayısı, yıl aralığı) çıkarır. PostgREST üzerinden anon key ile GROUP BY
// yapılamadığı için (ör. yeni bir view/RPC eklemeden) aggregation client-side yapılıyor; ders_verileri
// tablosunun büyüklüğü göz önüne alındığında 2000 satır limiti pratikte yeterli.
async function dersIstatistikleriYukle() {
    const icerik = document.getElementById('veri-istatistik-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const fakulteId = document.getElementById('filtre-fakulte').value;
    const bolumId = document.getElementById('filtre-bolum')?.value || '';
    const canTuru = document.getElementById('filtre-can-turu').value;

    const dersEmbed = 'dersler' + ((fakulteId || bolumId) ? '!inner' : '');
    const bolumEmbed = 'bolumler' + (fakulteId ? '!inner' : '');
    const selectStr = `id, ders_id, ortalama, std_sapma, ogrenci_sayisi, can_turu, yil, ${dersEmbed}(ders_adi, ders_kodu, ${bolumEmbed}(ad, fakulteler(id, ad)))`;

    let query = sb.from('ders_verileri').select(selectStr).order('id', { ascending: false }).limit(2000);
    if (bolumId) query = query.eq('dersler.bolum_id', bolumId);
    else if (fakulteId) query = query.eq('dersler.bolumler.fakulte_id', fakulteId);
    if (canTuru) query = query.eq('can_turu', canTuru);

    const { data, error } = await query;
    if (error) { icerik.innerHTML = `<div style="color:var(--red);padding:12px;font-size:0.9em;">⚠️ Hata: ${escHtml(error.message)}</div>`; return; }

    const f = data || [];
    if (!f.length) { icerik.innerHTML = '<div class="bos-mesaj">Veri bulunamadı.</div>'; return; }

    const gruplar = new Map();
    f.forEach(v => {
        if (!v.ders_id) return;
        if (!gruplar.has(v.ders_id)) {
            gruplar.set(v.ders_id, {
                dersAdi: v.dersler?.ders_adi || '—',
                dersKodu: v.dersler?.ders_kodu || '',
                bolumAdi: v.dersler?.bolumler?.ad || '—',
                kayitlar: []
            });
        }
        gruplar.get(v.ders_id).kayitlar.push(v);
    });

    const ort = arr => arr.length > 0 ? arr.reduce((s, x) => s + x, 0) / arr.length : null;

    const satirlar = [...gruplar.values()].map(g => {
        const ortalamalar = g.kayitlar.map(k => k.ortalama).filter(v => v != null);
        const stdSapmalar = g.kayitlar.map(k => k.std_sapma).filter(v => v != null);
        const ogrenciSayilari = g.kayitlar.map(k => k.ogrenci_sayisi).filter(v => v != null);
        const yillar = g.kayitlar.map(k => k.yil).filter(v => v != null);
        return {
            dersAdi: g.dersAdi,
            dersKodu: g.dersKodu,
            bolumAdi: g.bolumAdi,
            sayisi: g.kayitlar.length,
            ortHBN: ort(ortalamalar),
            ortStd: ort(stdSapmalar),
            ortOgrenci: ort(ogrenciSayilari),
            minYil: yillar.length ? Math.min(...yillar) : null,
            maxYil: yillar.length ? Math.max(...yillar) : null
        };
    }).sort((a, b) => b.sayisi - a.sayisi);

    const uyari = f.length >= 2000
        ? `<div style="color:var(--orange);font-size:0.8em;margin-bottom:8px;">⚠️ 2000 kayıt limitine ulaşıldı; çok eski paylaşımlar bu özete dahil edilmemiş olabilir.</div>`
        : '';

    icerik.innerHTML = uyari + `<table><thead><tr><th>Ders</th><th>Bölüm</th><th>Paylaşım</th><th>Ort. HBN</th><th>Ort. Std.</th><th>Ort. Öğrenci</th><th>Yıl Aralığı</th></tr></thead><tbody>
        ${satirlar.map(g => `<tr>
            <td>${escHtml(g.dersKodu ? g.dersKodu + ' — ' : '')}${escHtml(g.dersAdi)}</td>
            <td style="font-size:0.8em;color:var(--muted)">${escHtml(g.bolumAdi)}</td>
            <td><strong>${g.sayisi}</strong></td>
            <td>${g.ortHBN != null ? g.ortHBN.toFixed(2) : '—'}</td>
            <td>${g.ortStd != null ? g.ortStd.toFixed(2) : '—'}</td>
            <td>${g.ortOgrenci != null ? Math.round(g.ortOgrenci) : '—'}</td>
            <td>${g.minYil != null ? (g.minYil === g.maxYil ? `${g.minYil}-${g.minYil+1}` : `${g.minYil}-${g.minYil+1} … ${g.maxYil}-${g.maxYil+1}`) : '—'}</td>
        </tr>`).join('')}
    </tbody></table>`;
}

async function veriSil(id) {
    if (!confirm('Bu veriyi silmek istediğine emin misin?')) return;
    const { data: sonuc, error } = await sb.rpc('admin_ders_verisi_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Veri silindi.', 'hata'); verileriYukle();
}

// ── DUYURULAR ──
// Duyurular artık zengin içerikli olabilir: bir "ana metin" + isteğe bağlı bir resmi link +
// isteğe bağlı bir dizi "değişiklik kutusu" (başlık/açıklama/örnek). Bunlar tek bir HTML dizgisi
// olarak `icerik` sütununda saklanır (site tarafında zaten HTML olarak basılıyordu), böylece
// veritabanı şeması değişmeden sitedeki gibi vurgulu kutular içeren duyurular üretilebiliyor.
let tumDuyurular = [];
let duyuruKutuState = [];

function escHtml(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function escAttr(s) { return escHtml(s).replace(/"/g,'&quot;'); }
function stripHtml(s) { const d = document.createElement('div'); d.innerHTML = s || ''; return d.textContent || ''; }

// Duyuru formunda klavyede olmayan işaretleri tek tıkla eklemek için. Simge, en son yazılan
// duyuru alanında (başlık, ana metin, link metni ya da bir kutu alanı) imlecin olduğu yere girer.
const DUYURU_SIMGELERI = ['→', '←', '↗', '↓', '▸', '•', '✓', '✗', '—', '⚠️', '📌', '🆕', '🎉', '📢', '🎓', '⏰'];
const DUYURU_RENKLERI = ['yesil', 'turuncu', 'kirmizi', 'mor'];
let duyuruSonAlan = null;
// Odak olayı her tarayıcı durumunda gelmeyebildiği için tıklama ve yazma da izlenir.
for (const olay of ['focusin', 'click', 'input']) document.addEventListener(olay, event => {
    const el = event.target;
    if (el?.matches?.('#bolum-duyurular .admin-form input[type="text"], #bolum-duyurular .admin-form textarea')) duyuruSonAlan = el;
});
function duyuruSimgeDugmeleriniCiz() {
    const alan = document.getElementById('duyuru-simge-dugmeleri');
    if (alan && !alan.childElementCount) alan.innerHTML = DUYURU_SIMGELERI.map((s, i) =>
        `<button type="button" class="duyuru-simge-btn" data-nk-click="duyuruSimgeEkle" data-nk-click-arg0="#${i}" aria-label="${escAttr(s)} ekle">${s}</button>`).join('');
}
function duyuruSimgeEkle(index) {
    const simge = DUYURU_SIMGELERI[index];
    const el = duyuruSonAlan?.isConnected ? duyuruSonAlan : document.getElementById('duyuru-icerik');
    if (!simge || !el) return;
    const bas = el.selectionStart ?? el.value.length, son = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, bas) + simge + el.value.slice(son);
    el.focus();
    el.setSelectionRange(bas + simge.length, bas + simge.length);
    el.dispatchEvent(new Event('input', { bubbles: true }));   // önizleme ve kutu durumu güncellensin
}

function duyuruKutuEkle() {
    duyuruKutuState.push({ baslik: '', aciklama: '', ornek: '' });
    duyuruKutulariRenderla();
}
function duyuruKutuSil(i) {
    duyuruKutuState.splice(i, 1);
    duyuruKutulariRenderla();
}
function duyuruKutuAlanGuncelle(i, alan, deger) {
    duyuruKutuState[i][alan] = deger;
    duyuruOnizlemeGuncelle();
}
function duyuruKutulariRenderla() {
    const cont = document.getElementById('duyuru-kutular-container');
    cont.innerHTML = duyuruKutuState.length ? duyuruKutuState.map((k, i) => `
        <div class="duyuru-kutu-row">
            <div class="form-row-admin" style="margin-bottom:8px;">
                <div class="form-group-admin" style="flex:2"><label>Kutu Başlığı</label><input type="text" value="${escAttr(k.baslik)}" placeholder="⚠️ Değişiklik: ..." data-nk-input="duyuruKutuAlanGuncelle" data-nk-input-arg0="#${i}" data-nk-input-arg1="baslik" data-nk-input-arg2="@value"></div>
                <div class="form-group-admin" style="flex:0 0 90px;display:flex;align-items:flex-end;"><button type="button" class="btn btn-kirmizi" style="width:100%;" data-nk-click="duyuruKutuSil" data-nk-click-arg0="#${i}">✕ Sil</button></div>
            </div>
            <div class="form-group-admin" style="margin-bottom:8px;"><label>Açıklama</label><textarea data-nk-input="duyuruKutuAlanGuncelle" data-nk-input-arg0="#${i}" data-nk-input-arg1="aciklama" data-nk-input-arg2="@value">${escHtml(k.aciklama)}</textarea></div>
            <div class="form-group-admin"><label>Örnek <span style="color:var(--muted);font-weight:400;">(opsiyonel, italik gösterilir)</span></label><input type="text" value="${escAttr(k.ornek)}" placeholder="Örnek: ..." data-nk-input="duyuruKutuAlanGuncelle" data-nk-input-arg0="#${i}" data-nk-input-arg1="ornek" data-nk-input-arg2="@value"></div>
        </div>
    `).join('') : '<p style="font-size:0.82em;color:var(--muted);">Henüz kutu eklenmedi.</p>';
    duyuruOnizlemeGuncelle();
}

function duyuruLinkSiteIciMi(url) {
    try {
        const adres = new URL(url, 'https://www.ktunotsimulatoru.com/');
        return /^https?:$/.test(adres.protocol) && /(^|\.)ktunotsimulatoru\.com$/i.test(adres.hostname);
    } catch { return false; }
}

function duyuruIcerikOlustur() {
    const anaMetin = document.getElementById('duyuru-icerik').value.trim();
    const linkUrl = document.getElementById('duyuru-link-url').value.trim();
    const linkMetin = document.getElementById('duyuru-link-metin').value.trim();
    const renk = document.getElementById('duyuru-renk')?.value || '';
    let html = `<p class="duyuru-alt-metin"${DUYURU_RENKLERI.includes(renk) ? ` data-renk="${renk}"` : ''}>${escHtml(anaMetin)}`;
    // Site içi link (ör. gano-hesaplama.html) yeni sekme açmaz; sitede sekme geçişi olarak çalışır.
    if (linkUrl) html += ` <a href="${escAttr(linkUrl)}"${duyuruLinkSiteIciMi(linkUrl) ? '' : ' target="_blank" rel="noopener"'} class="duyuru-link">${escHtml(linkMetin || 'Detaylar →')}</a>`;
    html += `</p>`;
    duyuruKutuState.forEach(k => {
        if (!k.baslik && !k.aciklama && !k.ornek) return;
        html += `<div class="duyuru-degisiklik-kutu">`;
        if (k.baslik) html += `<div class="duyuru-degisiklik-baslik">${escHtml(k.baslik)}</div>`;
        if (k.aciklama) html += `<p>${escHtml(k.aciklama)}</p>`;
        if (k.ornek) html += `<div class="duyuru-ornek">📌 <em>${escHtml(k.ornek)}</em></div>`;
        html += `</div>`;
    });
    return html;
}

// Var olan (zengin HTML veya eski düz metin) bir duyuruyu forma geri doldurmak için çözümler.
function duyuruIcerikCoz(icerikHTML) {
    const div = document.createElement('div');
    div.innerHTML = icerikHTML || '';
    let anaMetin = '', linkUrl = '', linkMetin = '', renk = '';
    const ilkP = div.querySelector('p');
    if (ilkP) {
        if (DUYURU_RENKLERI.includes(ilkP.dataset.renk)) renk = ilkP.dataset.renk;
        const a = ilkP.querySelector('a');
        if (a) { linkUrl = a.getAttribute('href') || ''; linkMetin = a.textContent.trim(); a.remove(); }
        anaMetin = ilkP.textContent.trim();
    } else {
        anaMetin = div.textContent.trim();
    }
    const kutular = [];
    div.querySelectorAll('.duyuru-degisiklik-kutu').forEach(kutu => {
        const baslikEl = kutu.querySelector('.duyuru-degisiklik-baslik');
        const pEl = kutu.querySelector('p');
        const ornekEl = kutu.querySelector('.duyuru-ornek em') || kutu.querySelector('.duyuru-ornek');
        kutular.push({
            baslik: baslikEl ? baslikEl.textContent.trim() : '',
            aciklama: pEl ? pEl.textContent.trim() : '',
            ornek: ornekEl ? ornekEl.textContent.replace(/^📌\s*/,'').trim() : ''
        });
    });
    return { anaMetin, linkUrl, linkMetin, kutular, renk };
}

function duyuruOnizlemeGuncelle() {
    const baslik = document.getElementById('duyuru-baslik')?.value.trim() || '(Başlık girilmedi)';
    const anaMetin = document.getElementById('duyuru-icerik')?.value.trim() || '';
    const linkUrl = document.getElementById('duyuru-link-url')?.value.trim() || '';
    const linkMetin = document.getElementById('duyuru-link-metin')?.value.trim() || '';
    let html = `<div class="don-baslik">📢 ${escHtml(baslik)}</div>`;
    if (anaMetin) {
        html += `<p>${escHtml(anaMetin)}`;
        if (linkUrl) html += ` <a href="#" data-nk-click="nkOlayEngelle" data-nk-click-prevent="true">${escHtml(linkMetin || 'Detaylar →')}</a>`;
        html += `</p>`;
    }
    duyuruKutuState.forEach(k => {
        if (!k.baslik && !k.aciklama && !k.ornek) return;
        html += `<div class="don-kutu">`;
        if (k.baslik) html += `<div class="don-kutu-baslik">${escHtml(k.baslik)}</div>`;
        if (k.aciklama) html += `<p style="margin:0;">${escHtml(k.aciklama)}</p>`;
        if (k.ornek) html += `<div class="don-ornek">📌 <em>${escHtml(k.ornek)}</em></div>`;
        html += `</div>`;
    });
    const renk = document.getElementById('duyuru-renk')?.value || '';
    document.getElementById('duyuru-onizleme').innerHTML = `<div class="duyuru-onizleme-kutu${DUYURU_RENKLERI.includes(renk) ? ' don-renk-' + renk : ''}">${html}</div>`;
}

async function duyurulariYukle() {
    const icerik = document.getElementById('duyuru-tablo-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const { data } = await sb.from('duyurular').select('*').order('olusturulma_tarihi', { ascending: false });
    tumDuyurular = data || [];
    if (!tumDuyurular.length) { icerik.innerHTML = '<div class="bos-mesaj">Henüz duyuru yok.</div>'; return; }
    const bugun = new Date().toISOString().slice(0,10);
    icerik.innerHTML = `<table><thead><tr><th>Başlık</th><th>İçerik</th><th>Durum</th><th>Tarih</th><th>Son Kullanma</th><th>İşlem</th></tr></thead><tbody>
        ${tumDuyurular.map(d => {
            const bitis = d.gecerlilik_tarihi?.slice(0,10);
            const suresi = bitis && bitis < bugun;
            const bitisMetin = bitis
                ? `<span style="color:${suresi?'var(--red)':'var(--muted)'};font-size:0.82em;">${suresi?'⏰ Süresi doldu':'📅 '+bitis}</span>`
                : '<span style="color:var(--muted);font-size:0.82em;">—</span>';
            const onizMetin = stripHtml(d.icerik);
            return `<tr>
                <td><strong>${d.baslik}</strong></td>
                <td style="font-size:0.82em;color:var(--muted);max-width:200px;">${onizMetin.slice(0,60)}${onizMetin.length>60?'...':''}</td>
                <td><span class="rozet ${d.aktif?'rozet-yesil':'rozet-sari'}">${d.aktif?'✅ Aktif':'⏸️ Pasif'}</span></td>
                <td style="font-size:0.8em;color:var(--muted)">${d.olusturulma_tarihi?.slice(0,10)}</td>
                <td>${bitisMetin}</td>
                <td><div class="btn-grup">
                    <button class="btn btn-mor" data-nk-click="duyuruDuzenle" data-nk-click-arg0="${d.id}">✏️</button>
                    <button class="btn ${d.aktif?'btn-turuncu':'btn-yesil'}" data-nk-click="duyuruDurumDegistir" data-nk-click-arg0="${d.id}" data-nk-click-arg1="?${!d.aktif}">${d.aktif?'⏸️':'✅'}</button>
                    <button class="btn btn-kirmizi" data-nk-click="duyuruSil" data-nk-click-arg0="${d.id}">✕</button>
                </div></td>
            </tr>`;
        }).join('')}
    </tbody></table>`;
}

function duyuruDuzenle(id) {
    const d = tumDuyurular.find(x => String(x.id) === String(id));
    if (!d) return;
    const cozulmus = duyuruIcerikCoz(d.icerik);
    document.getElementById('duyuru-duzenleme-id').value = d.id;
    document.getElementById('duyuru-baslik').value = d.baslik || '';
    document.getElementById('duyuru-aktif').value = d.aktif ? 'true' : 'false';
    document.getElementById('duyuru-bitis').value = d.gecerlilik_tarihi ? d.gecerlilik_tarihi.slice(0,10) : '';
    document.getElementById('duyuru-icerik').value = cozulmus.anaMetin;
    document.getElementById('duyuru-link-url').value = cozulmus.linkUrl;
    document.getElementById('duyuru-link-metin').value = cozulmus.linkMetin;
    document.getElementById('duyuru-renk').value = cozulmus.renk;
    duyuruKutuState = cozulmus.kutular;
    duyuruKutulariRenderla();
    document.getElementById('duyuru-form-baslik').textContent = '✏️ Duyuruyu Düzenle';
    document.getElementById('duyuru-submit-btn').textContent = '💾 Güncelle';
    document.getElementById('duyuru-iptal-btn').style.display = 'inline-block';
    document.getElementById('bolum-duyurular').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function duyuruDuzenlemeIptal() {
    document.getElementById('duyuru-duzenleme-id').value = '';
    document.getElementById('duyuru-baslik').value = '';
    document.getElementById('duyuru-aktif').value = 'true';
    document.getElementById('duyuru-bitis').value = '';
    document.getElementById('duyuru-icerik').value = '';
    document.getElementById('duyuru-link-url').value = '';
    document.getElementById('duyuru-link-metin').value = '';
    document.getElementById('duyuru-renk').value = '';
    duyuruKutuState = [];
    duyuruKutulariRenderla();
    document.getElementById('duyuru-form-baslik').textContent = '➕ Yeni Duyuru Yayınla';
    document.getElementById('duyuru-submit-btn').textContent = '📢 Duyuruyu Yayınla';
    document.getElementById('duyuru-iptal-btn').style.display = 'none';
}

async function duyuruKaydet() {
    const duzenlemeId = document.getElementById('duyuru-duzenleme-id').value;
    const baslik = document.getElementById('duyuru-baslik').value.trim();
    const anaMetin = document.getElementById('duyuru-icerik').value.trim();
    const aktif = document.getElementById('duyuru-aktif').value === 'true';
    const bitis = document.getElementById('duyuru-bitis').value || null;
    if (!baslik || !anaMetin) { bildirimGoster('Başlık ve ana metin zorunlu!', 'hata'); return; }
    const icerik = duyuruIcerikOlustur();
    const { data: sonuc, error } = await sb.rpc('admin_duyuru_kaydet', {
        p_admin_token: adminToken(),
        p_id: duzenlemeId || null,
        p_baslik: baslik,
        p_icerik: icerik,
        p_aktif: aktif,
        p_gecerlilik_tarihi: bitis
    });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    const guncellemeMi = !!duzenlemeId;
    duyuruDuzenlemeIptal();
    bildirimGoster(guncellemeMi ? 'Duyuru güncellendi ✓' : 'Duyuru yayınlandı! 📢', 'basari');
    duyurulariYukle();
}

async function duyuruSuresiBitenleriKapat() {
    try {
        await sb.rpc('admin_duyuru_suresi_bitenleri_kapat', { p_admin_token: adminToken() });
    } catch(e) {}
}

async function duyuruDurumDegistir(id, aktif) {
    const { data: sonuc, error } = await sb.rpc('admin_duyuru_durum_degistir', { p_admin_token: adminToken(), p_id: id, p_aktif: aktif });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster(aktif?'Duyuru aktif edildi.':'Duyuru pasif yapıldı.', 'basari'); duyurulariYukle();
}
async function duyuruSil(id) {
    if (!confirm('Bu duyuruyu silmek istediğine emin misin?')) return;
    const { data: sonuc, error } = await sb.rpc('admin_duyuru_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    if (document.getElementById('duyuru-duzenleme-id').value === String(id)) duyuruDuzenlemeIptal();
    bildirimGoster('Duyuru silindi.', 'hata'); duyurulariYukle();
}

// ── ANKETLER ──
// Not: aynı anda yalnızca 1 anket aktif olabilsin diye Supabase tarafında da
// `anketler(aktif) where aktif` üzerinde bir partial unique index var — bu yüzden bir anketi
// aktif ederken önce diğer tüm aktif anketleri pasif yapıyoruz (bkz. anketKaydet / anketDurumDegistir).
let anketSoruState = [];
let tumAnketler = [];

function anketSoruEkle() {
    anketSoruState.push({ id: null, soru_metni: '', soru_tipi: 'coktan_secmeli', secenekler: ['', ''], zorunlu: false });
    anketSorulariRenderla();
}
function anketSoruSil(i) {
    anketSoruState.splice(i, 1);
    anketSorulariRenderla();
}
function anketSoruMetniGuncelle(i, deger) { anketSoruState[i].soru_metni = deger; }
function anketSoruZorunluGuncelle(i, deger) { anketSoruState[i].zorunlu = (deger === 'true'); }
function anketSoruTipiGuncelle(i, deger) {
    anketSoruState[i].soru_tipi = deger;
    if (deger === 'coktan_secmeli' && (!anketSoruState[i].secenekler || !anketSoruState[i].secenekler.length)) {
        anketSoruState[i].secenekler = ['', ''];
    }
    anketSorulariRenderla();
}
function anketSecenekEkle(i) {
    anketSoruState[i].secenekler.push('');
    anketSorulariRenderla();
}
function anketSecenekSil(i, j) {
    if (anketSoruState[i].secenekler.length <= 1) return;
    anketSoruState[i].secenekler.splice(j, 1);
    anketSorulariRenderla();
}
function anketSecenekGuncelle(i, j, deger) { anketSoruState[i].secenekler[j] = deger; }

function anketSorulariRenderla() {
    const cont = document.getElementById('anket-sorular-container');
    cont.innerHTML = anketSoruState.length ? anketSoruState.map((soru, i) => `
        <div class="duyuru-kutu-row">
            <div class="form-row-admin">
                <div class="form-group-admin" style="flex:3"><label>Soru ${i+1}</label><input type="text" value="${escAttr(soru.soru_metni)}" placeholder="Soru metni..." data-nk-input="anketSoruMetniGuncelle" data-nk-input-arg0="#${i}" data-nk-input-arg1="@value"></div>
                <div class="form-group-admin" style="flex:0 0 170px"><label>Tip</label>
                    <select data-nk-change="anketSoruTipiGuncelle" data-nk-change-arg0="#${i}" data-nk-change-arg1="@value">
                        <option value="coktan_secmeli" ${soru.soru_tipi==='coktan_secmeli'?'selected':''}>🔘 Çoktan Seçmeli</option>
                        <option value="yorum" ${soru.soru_tipi==='yorum'?'selected':''}>✏️ Yorum Yazma</option>
                    </select>
                </div>
                <div class="form-group-admin" style="flex:0 0 110px"><label>Zorunlu</label>
                    <select data-nk-change="anketSoruZorunluGuncelle" data-nk-change-arg0="#${i}" data-nk-change-arg1="@value">
                        <option value="false" ${!soru.zorunlu?'selected':''}>Hayır</option>
                        <option value="true" ${soru.zorunlu?'selected':''}>Evet</option>
                    </select>
                </div>
                <div class="form-group-admin" style="flex:0 0 60px;display:flex;align-items:flex-end;"><button type="button" class="btn btn-kirmizi" style="width:100%;" data-nk-click="anketSoruSil" data-nk-click-arg0="#${i}">✕</button></div>
            </div>
            ${soru.soru_tipi === 'coktan_secmeli' ? `
            <div style="margin-top:6px;">
                <label style="font-size:0.78em;color:var(--muted);font-weight:600;">Seçenekler</label>
                ${soru.secenekler.map((sec, j) => `
                    <div style="display:flex;gap:6px;margin-top:6px;">
                        <input type="text" style="flex:1;padding:7px 10px;background:var(--bg);border:1px solid var(--border);border-radius:5px;color:var(--text);font-family:'Poppins',sans-serif;font-size:0.85em;" value="${escAttr(sec)}" placeholder="Seçenek ${j+1}" data-nk-input="anketSecenekGuncelle" data-nk-input-arg0="#${i}" data-nk-input-arg1="#${j}" data-nk-input-arg2="@value">
                        <button type="button" class="btn btn-kirmizi" data-nk-click="anketSecenekSil" data-nk-click-arg0="#${i}" data-nk-click-arg1="#${j}" ${soru.secenekler.length<=1?'disabled':''}>✕</button>
                    </div>`).join('')}
                <button type="button" class="btn btn-gri" style="margin-top:6px;font-size:0.8em;padding:5px 10px;" data-nk-click="anketSecenekEkle" data-nk-click-arg0="#${i}">➕ Seçenek Ekle</button>
            </div>` : ''}
        </div>
    `).join('') : '<p style="font-size:0.82em;color:var(--muted);">Henüz soru eklenmedi.</p>';
}

async function anketKaydet() {
    const hataEl = document.getElementById('anket-form-hata');
    hataEl.textContent = '';
    const duzenlemeId = document.getElementById('anket-duzenleme-id').value;
    const baslik = document.getElementById('anket-baslik').value.trim();
    const aciklama = document.getElementById('anket-aciklama').value.trim();
    const aktif = document.getElementById('anket-aktif').value === 'true';

    if (!baslik) { hataEl.textContent = 'Başlık zorunlu.'; return; }
    if (!anketSoruState.length) { hataEl.textContent = 'En az 1 soru eklemelisin.'; return; }
    for (const s of anketSoruState) {
        if (!s.soru_metni.trim()) { hataEl.textContent = 'Tüm soruların metni doldurulmalı.'; return; }
        if (s.soru_tipi === 'coktan_secmeli' && s.secenekler.filter(sec => sec.trim()).length < 2) {
            hataEl.textContent = `"${s.soru_metni}" sorusunda en az 2 seçenek olmalı.`; return;
        }
    }

    try {
        // Soru id'lerini (varsa) koruyarak tek bir RPC'ye gönderiyoruz — ekle/güncelle/sil
        // diff'i artık sunucu tarafında (admin_anket_kaydet içinde) yapılıyor. Id'lerin
        // korunması önemli: her yanıt hangi soruya ait olduğunu soru_id ile tutuyor, id'ler
        // her düzenlemede sıfırdan üretilseydi geçmiş yanıtlar hiçbir soruyla eşleşmezdi.
        const soruPayload = anketSoruState.map(s => ({
            id: s.id != null ? s.id : null,
            soru_metni: s.soru_metni.trim(),
            soru_tipi: s.soru_tipi,
            secenekler: s.soru_tipi === 'coktan_secmeli' ? s.secenekler.map(x => x.trim()).filter(Boolean) : null,
            zorunlu: !!s.zorunlu
        }));

        const { data: sonuc, error } = await sb.rpc('admin_anket_kaydet', {
            p_admin_token: adminToken(),
            p_id: duzenlemeId || null,
            p_baslik: baslik,
            p_aciklama: aciklama || null,
            p_aktif: aktif,
            p_sorular: soruPayload
        });
        if (error) throw error;
        if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;

        bildirimGoster(duzenlemeId ? 'Anket güncellendi.' : 'Anket yayınlandı.', 'basari');
        anketDuzenlemeIptal();
        anketleriYukle();
    } catch (e) {
        hataEl.textContent = 'Hata: ' + e.message;
    }
}

function anketDuzenlemeIptal() {
    document.getElementById('anket-duzenleme-id').value = '';
    document.getElementById('anket-baslik').value = '';
    document.getElementById('anket-aciklama').value = '';
    document.getElementById('anket-aktif').value = 'false';
    anketSoruState = [];
    anketSorulariRenderla();
    document.getElementById('anket-form-baslik').textContent = '➕ Yeni Anket Oluştur';
    document.getElementById('anket-submit-btn').textContent = '📊 Anketi Yayınla';
    document.getElementById('anket-iptal-btn').style.display = 'none';
    document.getElementById('anket-form-hata').textContent = '';
}

async function anketleriYukle() {
    const icerik = document.getElementById('anket-tablo-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    // v6: anket_yanitlari artık anon'a kapalı, embedded "anket_yanitlari(count)" ile birlikte
    // gelmiyor — yanıt sayıları ayrı bir admin RPC'sinden (tüm anketler için tek seferde) çekilip
    // anket id'sine göre eşleniyor.
    const [{ data, error }, { data: yanitSayilariData, error: yanitSayiHata }] = await Promise.all([
        sb.from('anketler')
            .select('id, baslik, aktif, olusturulma_tarihi, anket_sorulari(count)')
            .order('olusturulma_tarihi', { ascending: false }),
        sb.rpc('admin_anket_yanit_sayilari', { p_admin_token: adminToken() })
    ]);
    if (error) { icerik.innerHTML = `<div class="bos-mesaj">Hata: ${escHtml(error.message)}</div>`; return; }
    if (yanitSayiHata && oturumSuresiDolduMuKontrolEt(yanitSayiHata.message)) return;
    const yanitSayisiMap = new Map((yanitSayilariData || []).map(r => [String(r.anket_id), r.sayi]));
    tumAnketler = data || [];
    if (!tumAnketler.length) { icerik.innerHTML = '<div class="bos-mesaj">Henüz anket yok.</div>'; return; }

    icerik.innerHTML = `<table><thead><tr><th>Başlık</th><th>Soru</th><th>Yanıt</th><th>Durum</th><th>Tarih</th><th>İşlem</th></tr></thead><tbody>
        ${tumAnketler.map(a => {
            const soruSayisi = a.anket_sorulari?.[0]?.count ?? 0;
            const yanitSayisi = yanitSayisiMap.get(String(a.id)) ?? 0;
            return `<tr>
                <td><strong>${escHtml(a.baslik)}</strong></td>
                <td>${soruSayisi}</td>
                <td>${yanitSayisi}</td>
                <td><span class="rozet ${a.aktif?'rozet-yesil':'rozet-sari'}">${a.aktif?'✅ Aktif':'⏸️ Pasif'}</span></td>
                <td style="font-size:0.8em;color:var(--muted)">${a.olusturulma_tarihi?.slice(0,10)}</td>
                <td><div class="btn-grup">
                    <button class="btn btn-mor" data-nk-click="anketYanitlariGoster" data-nk-click-arg0="${a.id}" title="Yanıtları Gör">📊</button>
                    <button class="btn btn-mor" data-nk-click="anketDuzenle" data-nk-click-arg0="${a.id}" title="Düzenle">✏️</button>
                    <button class="btn ${a.aktif?'btn-turuncu':'btn-yesil'}" data-nk-click="anketDurumDegistir" data-nk-click-arg0="${a.id}" data-nk-click-arg1="?${!a.aktif}" title="${a.aktif?'Pasif yap':'Aktif et'}">${a.aktif?'⏸️':'✅'}</button>
                    <button class="btn btn-kirmizi" data-nk-click="anketSil" data-nk-click-arg0="${a.id}" title="Sil">✕</button>
                </div></td>
            </tr>`;
        }).join('')}
    </tbody></table>`;
}

async function anketDuzenle(id) {
    const { data: anket, error } = await sb.from('anketler').select('*').eq('id', id).single();
    if (error || !anket) return;
    const { data: sorular } = await sb.from('anket_sorulari').select('*').eq('anket_id', id).order('sira');

    document.getElementById('anket-duzenleme-id').value = anket.id;
    document.getElementById('anket-baslik').value = anket.baslik || '';
    document.getElementById('anket-aciklama').value = anket.aciklama || '';
    document.getElementById('anket-aktif').value = anket.aktif ? 'true' : 'false';
    anketSoruState = (sorular || []).map(s => ({
        id: s.id,
        soru_metni: s.soru_metni,
        soru_tipi: s.soru_tipi,
        secenekler: Array.isArray(s.secenekler) && s.secenekler.length ? s.secenekler.slice() : ['', ''],
        zorunlu: !!s.zorunlu
    }));
    anketSorulariRenderla();
    document.getElementById('anket-form-baslik').textContent = '✏️ Anketi Düzenle';
    document.getElementById('anket-submit-btn').textContent = '💾 Güncelle';
    document.getElementById('anket-iptal-btn').style.display = 'inline-block';
    document.getElementById('bolum-anketler').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function anketDurumDegistir(id, aktif) {
    const { data: sonuc, error } = await sb.rpc('admin_anket_durum_degistir', { p_admin_token: adminToken(), p_id: id, p_aktif: aktif });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster(aktif ? 'Anket aktif edildi.' : 'Anket pasif yapıldı.', 'basari');
    anketleriYukle();
}

async function anketSil(id) {
    if (!confirm('Bu anketi silmek istediğine emin misin? Soruları ve toplanan yanıtları da silinecek.')) return;
    const { data: sonuc, error } = await sb.rpc('admin_anket_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    if (document.getElementById('anket-duzenleme-id').value === String(id)) anketDuzenlemeIptal();
    bildirimGoster('Anket silindi.', 'hata');
    anketleriYukle();
}

async function anketYanitlariGoster(id) {
    const wrapper = document.getElementById('anket-yanit-wrapper');
    const icerik = document.getElementById('anket-yanit-icerik');
    const baslikEl = document.getElementById('anket-yanit-baslik');
    wrapper.style.display = 'block';
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    wrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });

    const anket = tumAnketler.find(a => String(a.id) === String(id));
    baslikEl.textContent = '📊 Yanıtlar' + (anket ? ' — ' + anket.baslik : '');

    try {
        const { data: sorular, error: soruHata } = await sb.from('anket_sorulari').select('*').eq('anket_id', id).order('sira');
        if (soruHata) throw soruHata;

        const tumYanitlar = [];
        const pageSize = 1000;
        for (let sayfa = 0; sayfa < 100; sayfa++) {
            const { data, error } = await sb.rpc('admin_anket_yanitlari_getir', {
                p_admin_token: adminToken(), p_anket_id: id, p_limit: pageSize, p_offset: sayfa*pageSize
            });
            if (error) { if (oturumSuresiDolduMuKontrolEt(error.message)) return; throw error; }
            if (!data || !data.length) break;
            tumYanitlar.push(...data);
            if (data.length < pageSize) break;
        }

        if (!tumYanitlar.length) { icerik.innerHTML = '<div class="bos-mesaj">Henüz yanıt yok.</div>'; return; }

        icerik.innerHTML = `<p style="font-size:0.85em;color:var(--muted);margin-bottom:14px;">Toplam <strong>${tumYanitlar.length}</strong> yanıt.</p>` +
            (sorular || []).map(soru => {
                const cevaplar = tumYanitlar
                    .map(y => (y.yanitlar || []).find(c => String(c.soru_id) === String(soru.id)))
                    .filter(Boolean);
                if (soru.soru_tipi === 'coktan_secmeli') {
                    const sayaclar = {};
                    (soru.secenekler || []).forEach(sec => { sayaclar[sec] = 0; });
                    cevaplar.forEach(c => { sayaclar[c.cevap] = (sayaclar[c.cevap] || 0) + 1; });
                    const toplam = cevaplar.length || 1;
                    return `<div style="margin-bottom:22px;">
                        <div style="font-weight:700;font-size:0.9em;margin-bottom:8px;">${escHtml(soru.soru_metni)} <span style="color:var(--muted);font-weight:400;">(${cevaplar.length} yanıt)</span></div>
                        ${Object.entries(sayaclar).map(([sec, sayi]) => {
                            const oran = ((sayi/toplam)*100).toFixed(0);
                            return `<div style="margin-bottom:6px;">
                                <div style="display:flex;justify-content:space-between;font-size:0.82em;margin-bottom:3px;"><span>${escHtml(sec)}</span><span>${sayi} · %${oran}</span></div>
                                <div style="background:var(--bg);border-radius:4px;height:8px;overflow:hidden;"><div style="background:var(--accent);height:100%;width:${oran}%;"></div></div>
                            </div>`;
                        }).join('')}
                    </div>`;
                }
                return `<div style="margin-bottom:22px;">
                    <div style="font-weight:700;font-size:0.9em;margin-bottom:8px;">${escHtml(soru.soru_metni)} <span style="color:var(--muted);font-weight:400;">(${cevaplar.length} yanıt)</span></div>
                    <div style="max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;">
                        ${cevaplar.length ? cevaplar.map(c => `<div style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px;font-size:0.85em;">${escHtml(c.cevap)}</div>`).join('') : '<span style="font-size:0.82em;color:var(--muted);">Yorum yapılmamış.</span>'}
                    </div>
                </div>`;
            }).join('');
    } catch (e) {
        icerik.innerHTML = `<div class="bos-mesaj">Hata: ${escHtml(e.message)}</div>`;
    }
}

// ── FAKÜLTE & BÖLÜM ──
async function fakulteSelectDoldur() {
    const { data } = await sb.from('fakulteler').select('id, ad').order('ad');
    if (!data) return;
    ['bolum-fakulte-sec','bolum-filtre-fakulte'].forEach(id => {
        const sel = document.getElementById(id);
        const ilk = sel.options[0];
        sel.innerHTML = ''; sel.appendChild(ilk);
        data.forEach(f => { const o = document.createElement('option'); o.value = f.id; o.textContent = f.ad; sel.appendChild(o); });
    });
}

async function fakulteleriYukle() {
    const icerik = document.getElementById('fakulte-tablo-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const { data } = await sb.from('fakulteler').select('id, ad').order('ad');
    if (!data || !data.length) { icerik.innerHTML = '<div class="bos-mesaj">Fakülte yok.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Fakülte Adı</th><th>Sil</th></tr></thead><tbody>
        ${data.map(f => `<tr><td>${escHtml(f.ad)}</td><td><button class="btn btn-kirmizi" data-nk-click="fakulteSil" data-nk-click-arg0="${f.id}">✕</button></td></tr>`).join('')}
    </tbody></table>`;
}

async function fakulteEkle() {
    const ad = document.getElementById('yeni-fakulte-adi').value.trim();
    if (!ad) { bildirimGoster('Fakülte adı boş olamaz.', 'hata'); return; }
    const { data: sonuc, error } = await sb.rpc('admin_fakulte_ekle', { p_admin_token: adminToken(), p_ad: ad });
    if (error) { bildirimGoster('Hata: '+error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    document.getElementById('yeni-fakulte-adi').value = '';
    bildirimGoster('Fakülte eklendi ✓', 'basari'); fakulteleriYukle(); fakulteSelectDoldur();
}

async function fakulteSil(id) {
    if (!confirm('Bu fakülteyi silmek istediğine emin misin? Bağlı tüm bölümler ve dersler de silinir!')) return;
    const { data: sonuc, error } = await sb.rpc('admin_fakulte_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Fakülte silindi.', 'hata'); fakulteleriYukle(); fakulteSelectDoldur();
}

async function bolumleriYukle() {
    const icerik = document.getElementById('bolum-tablo-icerik');
    icerik.innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    const filtreFakulte = document.getElementById('bolum-filtre-fakulte').value;
    let query = sb.from('bolumler').select('id, ad, fakulteler(ad)').order('ad');
    if (filtreFakulte) query = query.eq('fakulte_id', filtreFakulte);
    const { data } = await query;
    if (!data || !data.length) { icerik.innerHTML = '<div class="bos-mesaj">Bölüm yok.</div>'; return; }
    icerik.innerHTML = `<table><thead><tr><th>Bölüm Adı</th><th>Fakülte</th><th>Sil</th></tr></thead><tbody>
        ${data.map(b => `<tr>
            <td>${escHtml(b.ad)}</td>
            <td style="font-size:0.82em;color:var(--muted)">${escHtml(b.fakulteler?.ad||'—')}</td>
            <td><button class="btn btn-kirmizi" data-nk-click="bolumSil" data-nk-click-arg0="${b.id}">✕</button></td>
        </tr>`).join('')}
    </tbody></table>`;
}

async function bolumEkle() {
    const fakulteId = document.getElementById('bolum-fakulte-sec').value;
    const ad = document.getElementById('yeni-bolum-adi').value.trim();
    if (!fakulteId) { bildirimGoster('Fakülte seçin.', 'hata'); return; }
    if (!ad) { bildirimGoster('Bölüm adı boş olamaz.', 'hata'); return; }
    const { data: sonuc, error } = await sb.rpc('admin_bolum_ekle', { p_admin_token: adminToken(), p_ad: ad, p_fakulte_id: fakulteId });
    if (error) { bildirimGoster('Hata: '+error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    document.getElementById('yeni-bolum-adi').value = '';
    bildirimGoster('Bölüm eklendi ✓', 'basari'); bolumleriYukle();
}

async function bolumSil(id) {
    if (!confirm('Bu bölümü silmek istediğine emin misin?')) return;
    const { data: sonuc, error } = await sb.rpc('admin_bolum_sil', { p_admin_token: adminToken(), p_id: id });
    if (error) { bildirimGoster('Hata: ' + error.message, 'hata'); return; }
    if (adminYetkisizIseGirisEkraninaDon(sonuc)) return;
    bildirimGoster('Bölüm silindi.', 'hata'); bolumleriYukle();
}

// ── CSV EXPORT ──
function csvSatirOlustur(obj) {
    return Object.values(obj).map(v => {
        if (v === null || v === undefined) return '';
        // jsonb sütunlar (ör. anket_yanitlari.yanitlar) supabase-js'ten dizi/obje olarak gelir;
        // String() bunları "[object Object]" gibi anlamsız bir metne çevirir — onun yerine
        // geçerli bir JSON metni yazalım ki hücrede gerçek veri görünsün.
        const s = (typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/"/g, '""');
        return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s}"` : s;
    }).join(',');
}
function csvIndir(icerik, dosyaAdi) {
    const blob = new Blob(['\uFEFF' + icerik], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = dosyaAdi; a.click();
    URL.revokeObjectURL(url);
}
async function csvExport(tablo) {
    const mesaj = document.getElementById('csv-mesaj');
    mesaj.textContent = '⏳ Veriler çekiliyor...';
    try {
        // tumSatirlariCek'teki gibi bir üst sınır: tablo sürekli büyüyen bir log tablosuysa
        // (ör. hesaplama_loglari) bu döngü sınırsız büyüyüp tarayıcı belleğini zorlamasın.
        // v6: hesaplama_loglari / anket_yanitlari (ve paylasim_loglari / sayfa_goruntuleme)
        // artık anon'a kapalı, admin_tablo_dump RPC'si üzerinden okunuyor. ders_verileri ve
        // duyurular hâlâ herkese açık okunabildiği için onlar doğrudan tablo sorgusuyla kalıyor.
        const KILITLI_TABLOLAR = ['hesaplama_loglari', 'anket_yanitlari', 'paylasim_loglari', 'sayfa_goruntuleme'];
        let tumVeri = [], sayfa = 0, limit = 1000;
        while (sayfa < 200) {
            let data, error;
            if (KILITLI_TABLOLAR.includes(tablo)) {
                ({ data, error } = await sb.rpc('admin_tablo_dump', {
                    p_admin_token: adminToken(), p_tablo: tablo, p_limit: limit, p_offset: sayfa*limit
                }));
            } else {
                ({ data, error } = await sb.from(tablo).select('*').range(sayfa*limit, (sayfa+1)*limit-1));
            }
            if (error) { if (oturumSuresiDolduMuKontrolEt(error.message)) return; throw error; }
            if (!data || !data.length) break;
            tumVeri = tumVeri.concat(data);
            if (data.length < limit) break;
            sayfa++;
        }
        if (!tumVeri.length) { mesaj.textContent = '⚠️ Veri bulunamadı.'; return; }
        const basliklar = Object.keys(tumVeri[0]).join(',');
        const satirlar = tumVeri.map(csvSatirOlustur).join('\n');
        csvIndir(basliklar + '\n' + satirlar, `${tablo}_${new Date().toISOString().slice(0,10)}.csv`);
        mesaj.textContent = `✅ ${tumVeri.length.toLocaleString('tr-TR')} kayıt indirildi.`;
        setTimeout(() => { mesaj.textContent = ''; }, 3000);
    } catch(e) { mesaj.textContent = '❌ Hata: ' + e.message; }
}
// admin_ano_gruplari_getir'i sayfalayarak TÜM ANO gruplarını (ders adlarıyla birlikte) çeken
// ortak yardımcı — v5'ten sonra ano_hesaplama_gruplari/ano_ders_loglari anon'a kapalı olduğu
// için hem istatistik ekranı hem CSV export artık bu RPC üzerinden okuyor.
async function tumAnoGruplariniCek() {
    let tumVeri = [], sayfa = 0, limit = 1000;
    while (sayfa < 200) {
        const { data, error } = await sb.rpc('admin_ano_gruplari_getir', {
            p_admin_token: adminToken(), p_limit: limit, p_offset: sayfa * limit
        });
        if (error) {
            if (oturumSuresiDolduMuKontrolEt(error.message)) throw new Error('yetkisiz');
            throw error;
        }
        if (!data || !data.length) break;
        tumVeri = tumVeri.concat(data);
        if (data.length < limit) break;
        sayfa++;
    }
    return tumVeri;
}

async function csvExportAno() {
    const mesaj = document.getElementById('csv-mesaj');
    mesaj.textContent = '⏳ ANO verileri çekiliyor...';
    try {
        const tumVeri = await tumAnoGruplariniCek();
        if (!tumVeri.length) { mesaj.textContent = '⚠️ Veri bulunamadı.'; return; }
        const satirlar = tumVeri.map(g => {
            // ders_adi serbest metin olduğu için içinde çift tırnak geçebilir — CSV'de bunu
            // ikiye katlamazsak (RFC 4180) hücre sınırı bozulur, sonraki sütunlar kayar.
            const dersler = (g.dersler||[]).join(' | ').replace(/"/g, '""');
            return [g.id, g.ano_degeri, g.toplam_kredi, g.olusturulma_tarihi, `"${dersler}"`].join(',');
        });
        csvIndir('id,ano_degeri,toplam_kredi,olusturulma_tarihi,dersler\n' + satirlar.join('\n'), `ano_gruplari_${new Date().toISOString().slice(0,10)}.csv`);
        mesaj.textContent = `✅ ${tumVeri.length.toLocaleString('tr-TR')} kayıt indirildi.`;
        setTimeout(() => { mesaj.textContent = ''; }, 3000);
    } catch(e) { mesaj.textContent = '❌ Hata: ' + e.message; }
}

// ── ANO DERS ANALİZİ ──
// Tasarım: "Toplam Hesaplama", "Ort. ANO", "Benzersiz Ders", "Top 15 Ders" gibi tüm özet
// istatistikler TÜM kayıtlar üzerinden hesaplanır (join'siz, tek sütunlu, sayfalanmış sorgularla —
// böylece 18 binin üzerindeki kayıt sayısında bile ne zaman aşımı ne de ağır bir sayfa yükü olur).
// Aşağıdaki tablo ise sadece en son 10 hesaplamayı (ders adlarıyla birlikte) gösteren kısa bir
// "Son Hesaplamalar" listesidir — tüm kayıtları tek tabloda basmak hem gereksiz hem yavaş olurdu.
let anoDersSonKayitlar = [];
let anoGercekToplamHesaplama = 0;
let anoDersGercekToplam = 0;
let anoDersOrtAno = '—';
let anoDersBenzersizSayisi = 0;
let anoDersAdliGrupSayisi = 0;
let anoDersFrekans = {};

// range() ile sayfalayarak bir tablonun TÜM satırlarını çeken küçük yardımcı.
// pageSize=1000 (Supabase'in tipik sayfa üst sınırı), guvenlikAmacliUstSinir ise sonsuz döngüye
// karşı bir emniyet (örn. 100 sayfa = 100.000 satır — bu sınıra normal şartlarda hiç ulaşılmaz).
async function tumSatirlariCek(tabloAdi, secim) {
    const sonuc = [];
    const pageSize = 1000;
    for (let sayfa = 0; sayfa < 100; sayfa++) {
        const { data, error } = await sb.from(tabloAdi).select(secim).range(sayfa*pageSize, (sayfa+1)*pageSize - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        sonuc.push(...data);
        if (data.length < pageSize) break;
    }
    return sonuc;
}

async function anoDersAnalizYukle() {
    document.getElementById('ano-ders-stat-kartlar').innerHTML = '<div style="color:var(--muted);font-size:0.9em;padding:8px;">Yükleniyor...</div>';
    document.getElementById('ano-ders-tablo-icerik').innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    try {
        // 0) Gerçek TOPLAM ANO hesaplaması sayısı — ders adı girilsin girilmesin, hesaplanan HER ANO
        //    burada (hesaplama_loglari, sekme='ano') loglanıyor. ano_hesaplama_gruplari ise SADECE
        //    en az bir ders adı girilen hesaplamalarda ayrıca bir kayıt alıyor (script.js'te
        //    anoDersGrupLogKaydet yalnızca dersAdlari.length > 0 iken çağrılıyor) — bu yüzden bu iki
        //    sayı KASITLI olarak farklı: biri "tüm ANO hesaplamaları", diğeri "ders adı da girilenler".
        const { data: gercekAnoToplamSayi, error: anoToplamErr } = await sb.rpc('admin_log_sayisi', {
            p_admin_token: adminToken(), p_tablo: 'hesaplama_loglari', p_filtre: { sekme: 'ano' }
        });
        if (anoToplamErr) { if (oturumSuresiDolduMuKontrolEt(anoToplamErr.message)) return; throw anoToplamErr; }
        anoGercekToplamHesaplama = gercekAnoToplamSayi || 0;

        // v5: ano_hesaplama_gruplari / ano_ders_loglari artık anon'a kapalı (sadece admin
        // RPC'siyle okunabiliyor). Sayaç ucuz bir RPC'den, geri kalan tüm istatistikler
        // (ortalama ANO, ders frekansı, son 10 kayıt) TEK bir tumAnoGruplariniCek() sonucundan
        // çıkarılıyor.
        const { data: toplamGrup, error: countErr } = await sb.rpc('admin_ano_grup_sayisi', { p_admin_token: adminToken() });
        if (countErr) { if (oturumSuresiDolduMuKontrolEt(countErr.message)) return; throw countErr; }
        anoDersGercekToplam = toplamGrup || 0;

        const tumGruplar = await tumAnoGruplariniCek();

        let toplamAno = 0, anoAdedi = 0;
        const frekans = {}; const benzersizSet = new Set(); const grupIdSet = new Set();
        tumGruplar.forEach(g => {
            if (g.ano_degeri != null) { toplamAno += g.ano_degeri; anoAdedi++; }
            (g.dersler || []).forEach(dersAdi => {
                if (!dersAdi) return;
                const key = dersAdi.trim().toLowerCase();
                if (!frekans[key]) frekans[key] = { goruntu: dersAdi.trim(), sayi: 0 };
                frekans[key].sayi++;
                benzersizSet.add(key);
                grupIdSet.add(g.id);
            });
        });
        anoDersOrtAno = anoAdedi ? (toplamAno/anoAdedi).toFixed(2) : '—';
        anoDersFrekans = frekans;
        anoDersBenzersizSayisi = benzersizSet.size;
        anoDersAdliGrupSayisi = grupIdSet.size;

        // Son 10 hesaplama — tumAnoGruplariniCek() zaten id'ye göre azalan sırada döndüğü için
        // ilk 10 kayıt en yeni kayıtlardır.
        anoDersSonKayitlar = tumGruplar.slice(0, 10).map(g => ({
            id: g.id, ano: g.ano_degeri, kredi: g.toplam_kredi,
            tarih: g.olusturulma_tarihi, dersler: g.dersler || []
        }));

        anoDersStat();
        anoDersGrafik();
        anoDersTablo(anoDersSonKayitlar);
    } catch(e) {
        const zamanAsimiMi = /timeout/i.test(e.message || '');
        const mesaj = zamanAsimiMi
            ? 'Bu sorgu veritabanında zaman aşımına uğruyor (statement timeout).'
            : `Hata: ${e.message}`;
        document.getElementById('ano-ders-stat-kartlar').innerHTML = '';
        document.getElementById('ano-ders-tablo-icerik').innerHTML = `<div class="bos-mesaj">${mesaj}</div>`;
    }
}

// ── DERİN ANALİZ ──
// Mevcut anonim loglardan çapraz analizler. Tüm ağır hesap tek bir RPC'de (admin_derin_analiz,
// bkz. migrations/016) yapılır; panele yalnızca toplu özetler gelir, ham satır gelmez.
// Önemli yorum notu: loglar kullanıcıların GİRDİĞİ notlardır — gerçek notlar ile "şunu alırsam
// ne olur" denemeleri ayırt edilemez. Bu yüzden her grafikte örneklem sayısı (n) gösterilir.
const DERIN_CHART_IDS = ['derinVizeDilimChart','derinFarkChart','derinFinalHistChart','derinVizeHistChart','derinAnoChart','derinBasarisizChart','derinStdChart','derinOrtStdChart'];
const DERIN_GUN_ADLARI = ['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'];
const DERIN_GUN_KISA = ['Paz','Pzt','Sal','Çar','Per','Cum','Cmt'];
let derinIstekSayaci = 0;

function derinSayi(v) { return Number(v || 0).toLocaleString('tr-TR'); }
function derinOndalik(v, basamak = 1) {
    return v == null || isNaN(Number(v)) ? '—' : Number(v).toLocaleString('tr-TR', { minimumFractionDigits: basamak, maximumFractionDigits: basamak });
}
function derinYuzde(pay, payda, basamak = 1) {
    return Number(payda) > 0 ? derinOndalik((Number(pay || 0) / Number(payda)) * 100, basamak) : '—';
}
function derinKorelasyonYorumu(r) {
    if (r == null) return 'hesaplanamadı';
    const m = Math.abs(Number(r));
    const guc = m < 0.2 ? 'çok zayıf' : m < 0.4 ? 'zayıf' : m < 0.6 ? 'orta' : m < 0.8 ? 'güçlü' : 'çok güçlü';
    return `${guc}, ${Number(r) >= 0 ? 'pozitif' : 'negatif'}`;
}
function derinFarkEtiketi(b) {
    if (b <= -5) return '≤ −41';
    if (b >= 4) return '≥ +40';
    const alt = b * 10, ust = b * 10 + 9;
    const yaz = x => x > 0 ? `+${x}` : x < 0 ? `−${Math.abs(x)}` : '0';
    return `${yaz(alt)}…${yaz(ust)}`;
}
function derinGrafikTemizle() {
    DERIN_CHART_IDS.forEach(id => { if (chartInstances[id]) { chartInstances[id].destroy(); delete chartInstances[id]; } });
}
function derinBarCiz(id, etiketler, veriler, renkler, ipucu, ek = {}) {
    const tuval = document.getElementById(id);
    if (!tuval) return;
    const veriSetleri = [{ label: ek.etiket || 'Hesaplama', data: veriler, backgroundColor: renkler, borderRadius: ek.kose == null ? 4 : ek.kose, order: 2 }];
    if (ek.cizgi) veriSetleri.push({ type: 'line', label: ek.cizgi.etiket, data: ek.cizgi.veri, borderColor: '#a1a1aa', borderDash: [5, 4], borderWidth: 2, pointRadius: 0, fill: false, order: 1 });
    chartInstances[id] = new Chart(tuval, {
        type: 'bar',
        data: { labels: etiketler, datasets: veriSetleri },
        options: {
            plugins: {
                legend: { display: !!ek.cizgi, labels: { color: '#71717a', boxWidth: 12, font: { family: 'Poppins', size: 11 } } },
                tooltip: { callbacks: { label: ipucu } }
            },
            scales: {
                x: { ticks: { color: '#71717a', maxTicksLimit: ek.xEtiketSiniri || 20, autoSkip: true }, grid: { display: false }, title: { display: !!ek.xBaslik, text: ek.xBaslik, color: '#71717a', font: { size: 11 } } },
                y: { ticks: { color: '#71717a' }, grid: { color: '#e4e4e7' }, beginAtZero: true, max: ek.yEnBuyuk, title: { display: !!ek.yBaslik, text: ek.yBaslik, color: '#71717a', font: { size: 11 } } }
            }
        }
    });
}
// Isı haritası hücresi: yoğunluk arka plan saydamlığıyla gösterilir; tam değer title'da.
function derinIsiHucresi(n, enBuyuk, aciklama, sayiGoster) {
    const oran = enBuyuk > 0 ? n / enBuyuk : 0;
    const stil = n > 0 ? ` style="background:rgba(0,111,238,${(0.08 + oran * 0.92).toFixed(3)})"` : '';
    return `<td${oran > 0.5 ? ' class="koyu"' : ''}${stil} title="${escAttr(aciklama)}">${sayiGoster && n > 0 ? derinSayi(n) : ''}</td>`;
}
function derinBosMesaj(id, mesaj) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = `<div class="bos-mesaj">${escHtml(mesaj)}</div>`;
}
function derinNotYaz(id, html) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
}

async function derinAnalizYukle() {
    const buIstek = ++derinIstekSayaci;
    const kartlar = document.getElementById('derin-kartlar');
    const uyari = document.getElementById('derin-uyari');
    if (!kartlar) return;
    kartlar.innerHTML = '<div style="color:var(--muted);font-size:0.9em;padding:8px;">Yükleniyor...</div>';
    uyari.innerHTML = '';

    const gun = parseInt(document.getElementById('derin-aralik').value, 10) || 0;
    let baslangic = null;
    if (gun > 0) { const d = new Date(); d.setDate(d.getDate() - gun); baslangic = d.toISOString(); }

    const { data, error } = await sb.rpc('admin_derin_analiz', { p_admin_token: adminToken(), p_baslangic: baslangic, p_bitis: null });
    if (buIstek !== derinIstekSayaci) return;
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        const eksik = ['42883', 'PGRST202'].includes(error.code);
        const zamanAsimi = /timeout/i.test(error.message || '');
        derinGrafikTemizle();
        kartlar.innerHTML = '';
        ['derin-vf-isi', 'derin-zaman-isi', 'derin-kitle', 'derin-ders-ciftleri', 'derin-dusuk-ano', 'derin-yuksek-ano',
         'derin-vize-dilim-not', 'derin-final-hist-not', 'derin-vize-hist-not', 'derin-can-not'].concat(DERIN_REHBER_IDLERI).forEach(id => derinNotYaz(id, ''));
        uyari.innerHTML = `<div class="bos-mesaj">${eksik ? 'Derin Analiz için 016 migrationını Supabase SQL Editor’de çalıştırın.' : zamanAsimi ? 'Sorgu zaman aşımına uğradı; daha kısa bir tarih aralığı seçin.' : 'Derin analiz şu anda alınamadı.'}</div>`;
        return;
    }

    const d = data || {};
    const vf = d.vize_final || {}, nh = d.not_histogram || {}, ano = d.ano || {}, can = d.can || {}, dersler = d.dersler || {};
    const isi = Array.isArray(d.isi_haritasi) ? d.isi_haritasi : [];
    const kitle = Array.isArray(d.kitle) ? d.kitle : [];
    const hatalar = d.hatalar || {};
    if (d.sureler) console.info('[derin-analiz] Bölüm süreleri (ms):', d.sureler);
    const hataliBolumler = Object.keys(hatalar);
    if (hataliBolumler.length) {
        console.warn('[derin-analiz] Hesaplanamayan bölümler:', hatalar);
        uyari.innerHTML = `<div class="derin-uyari-kutu">⚠️ Şu bölümler veritabanında hesaplanamadı: <strong>${escHtml(hataliBolumler.join(', '))}</strong>. Ayrıntı tarayıcı konsolunda.</div>`;
    }

    // Isı haritasından en yoğun gün/saat
    let zirve = null, isiToplam = 0;
    isi.forEach(([g, s, n]) => { isiToplam += Number(n); if (!zirve || Number(n) > zirve.n) zirve = { g, s, n: Number(n) }; });

    // ── KARTLAR ──
    kartlar.innerHTML = `
        <div class="stat-karti"><div class="stat-karti-baslik">🔗 Vize–Final Korelasyonu</div>
            <div class="stat-karti-deger">${vf.korelasyon == null ? '—' : derinOndalik(vf.korelasyon, 2)}</div>
            <div class="stat-karti-alt">${escHtml(derinKorelasyonYorumu(vf.korelasyon))} · n = ${derinSayi(vf.n)}</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">↕️ Ort. Final − Vize</div>
            <div class="stat-karti-deger" style="color:${Number(vf.ort_fark) < 0 ? 'var(--red)' : 'var(--green)'}">${vf.ort_fark == null ? '—' : (Number(vf.ort_fark) > 0 ? '+' : '') + derinOndalik(vf.ort_fark, 1)}</div>
            <div class="stat-karti-alt">Finali vizeden yüksek: %${derinYuzde(vf.final_yuksek, vf.n, 0)} · düşük: %${derinYuzde(vf.final_dusuk, vf.n, 0)}</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">🎯 5'in Katı Final Girişi</div>
            <div class="stat-karti-deger" style="color:var(--orange)">%${derinYuzde(nh.bes_kat, nh.n, 1)}</div>
            <div class="stat-karti-alt">Rastgele olsaydı ≈ %20,8 · 10'un katı: %${derinYuzde(nh.on_kat, nh.n, 1)}</div>
            <div class="stat-karti-alt">İlk hesaplamada %${derinYuzde(nh.ilk_bes_kat, nh.ilk_n, 1)} · tekrarlarda %${derinYuzde(nh.tekrar_bes_kat, nh.tekrar_n, 1)}</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">🎓 Medyan ANO</div>
            <div class="stat-karti-deger" style="color:var(--purple)">${derinOndalik(ano.p50, 2)}</div>
            <div class="stat-karti-alt">Ort. ${derinOndalik(ano.ort, 2)} · std ${derinOndalik(ano.std, 2)} · n = ${derinSayi(ano.n)}</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">🏅 ANO ≥ 3,00</div>
            <div class="stat-karti-deger" style="color:var(--green)">%${derinYuzde(ano.ust_3, ano.n, 1)}</div>
            <div class="stat-karti-alt">≥ 3,50: %${derinYuzde(ano.ust_3_5, ano.n, 1)} · &lt; 2,00: %${derinYuzde(ano.alt_2, ano.n, 1)}</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">📐 ANO Yüzdelikleri</div>
            <div class="stat-karti-deger" style="font-size:1.05em">${derinOndalik(ano.p25, 2)} – ${derinOndalik(ano.p75, 2)}</div>
            <div class="stat-karti-alt">Orta %50'nin aralığı · P10 ${derinOndalik(ano.p10, 2)} · P90 ${derinOndalik(ano.p90, 2)}</div>
            <div class="stat-karti-alt">Ort. ${derinOndalik(ano.ort_ders, 1)} ders · ${derinOndalik(ano.ort_kredi, 1)} kredi</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">🔔 Medyan Std. Sapma</div>
            <div class="stat-karti-deger">${derinOndalik(can.medyan_std, 1)}</div>
            <div class="stat-karti-alt">Medyan sınıf ort. ${derinOndalik(can.medyan_ortalama, 1)} · n = ${derinSayi(can.n)}</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">🕐 En Yoğun Zaman</div>
            <div class="stat-karti-deger" style="font-size:1.05em">${zirve ? `${DERIN_GUN_ADLARI[zirve.g]} ${String(zirve.s).padStart(2, '0')}:00` : '—'}</div>
            <div class="stat-karti-alt">${zirve ? `${derinSayi(zirve.n)} hesaplama · payı %${derinYuzde(zirve.n, isiToplam, 1)}` : 'Kayıt yok'}</div></div>`;

    derinGrafikTemizle();

    // ── 1. Vize dilimine göre ortalama final ──
    const dilimler = Array.isArray(vf.dilimler) ? vf.dilimler : [];
    const dilimEtiket = Array.from({ length: 10 }, (_, i) => i === 9 ? '90–100' : `${i * 10}–${i * 10 + 9}`);
    const dilimHarita = {}; dilimler.forEach(x => { dilimHarita[x.dilim] = x; });
    derinBarCiz('derinVizeDilimChart', dilimEtiket,
        dilimEtiket.map((_, i) => dilimHarita[i] ? Number(dilimHarita[i].ort_final) : null), '#006FEE',
        i => i.dataset.type === 'line' ? ` Final = vize olsaydı: ${i.raw}` : ` Ort. final: ${derinOndalik(i.raw, 1)} (n = ${derinSayi(dilimHarita[i.dataIndex]?.n)})`,
        { etiket: 'Ort. final', yEnBuyuk: 100, xBaslik: 'Vize notu dilimi', yBaslik: 'Ortalama final',
          cizgi: { etiket: 'Final = vize çizgisi', veri: dilimEtiket.map((_, i) => i === 9 ? 95 : i * 10 + 4.5) } });
    derinNotYaz('derin-vize-dilim-not', vf.egim == null ? '' :
        `Doğrusal eğilim: <strong>final ≈ ${derinOndalik(vf.sabit, 1)} + ${derinOndalik(vf.egim, 2)} × vize</strong>. Eğim 1'den küçükse düşük vizeliler finalde yükseliyor, yüksek vizeliler düşüyor demektir (ortalamaya dönüş).`);

    // ── 2. Final − vize farkı ──
    const farkBantlar = Array.from({ length: 10 }, (_, i) => i - 5);
    const fark = vf.fark || {};
    derinBarCiz('derinFarkChart', farkBantlar.map(derinFarkEtiketi), farkBantlar.map(b => Number(fark[b] || 0)),
        farkBantlar.map(b => b < 0 ? '#f31260' : '#17c964'),
        i => ` ${derinSayi(i.raw)} hesaplama (%${derinYuzde(i.raw, vf.n, 1)})`, { xBaslik: 'Final − vize (puan)' });

    // ── 3–4. Not histogramları (yuvarlak sayı yanlılığı) ──
    const notlar = Array.from({ length: 101 }, (_, i) => i);
    const notRenk = notlar.map(n => n % 10 === 0 ? '#f5a524' : n % 5 === 0 ? '#7828c8' : 'rgba(0,111,238,0.55)');
    const finalDagilim = nh.final_dagilim || {}, vizeDagilim = nh.vize_dagilim || {};
    derinBarCiz('derinFinalHistChart', notlar, notlar.map(n => Number(finalDagilim[n] || 0)), notRenk.map((renk, n) => n === 45 ? '#f31260' : renk),
        i => ` Final ${i.label}: ${derinSayi(i.raw)} giriş (%${derinYuzde(i.raw, nh.n, 2)})`, { kose: 1, xEtiketSiniri: 21, xBaslik: 'Girilen final notu' });
    derinBarCiz('derinVizeHistChart', notlar, notlar.map(n => Number(vizeDagilim[n] || 0)), notRenk,
        i => ` Vize ${i.label}: ${derinSayi(i.raw)} giriş (%${derinYuzde(i.raw, nh.vize_n, 2)})`, { kose: 1, xEtiketSiniri: 21, xBaslik: 'Girilen vize notu' });
    const enCokFinal = Object.entries(finalDagilim).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, s]) => `${n} (${derinSayi(s)})`).join(', ');
    derinNotYaz('derin-final-hist-not', `<span class="derin-renk" style="background:#f31260"></span>45 (final barajı) <span class="derin-renk" style="background:#f5a524"></span>10'un katı <span class="derin-renk" style="background:#7828c8"></span>5'in katı. ${enCokFinal ? `En çok girilen finaller: <strong>${escHtml(enCokFinal)}</strong>. ` : ''}Yuvarlak sayılardaki sivri tepeler "şunu alırsam" denemelerinin izidir.`);
    derinNotYaz('derin-vize-hist-not', `Vizede 5'in katı oranı: <strong>%${derinYuzde(nh.vize_bes_kat, nh.vize_n, 1)}</strong>. Vize çoğunlukla bilinen gerçek not olduğundan bu oranın finaldekinden düşük çıkması beklenir.`);

    // ── 5. ANO dağılımı ──
    const anoBantlar = Array.from({ length: 16 }, (_, i) => i);
    const anoDagilim = ano.dagilim || {};
    derinBarCiz('derinAnoChart', anoBantlar.map(b => derinOndalik(b * 0.25, 2)), anoBantlar.map(b => Number(anoDagilim[b] || 0)),
        anoBantlar.map(b => b < 8 ? '#f31260' : b < 12 ? '#f5a524' : b < 14 ? '#006FEE' : '#17c964'),
        i => ` ${derinOndalik(i.dataIndex * 0.25, 2)}–${derinOndalik((i.dataIndex + 1) * 0.25, 2)}: ${derinSayi(i.raw)} hesaplama (%${derinYuzde(i.raw, ano.n, 1)})`,
        { xBaslik: 'ANO (0,25\'lik bandın alt sınırı)' });

    // ── 6. Başarısız ders sayısına göre ANO ──
    const basarisiz = Array.isArray(ano.basarisiz) ? ano.basarisiz : [];
    derinBarCiz('derinBasarisizChart', basarisiz.map(x => Number(x.adet) >= 3 ? '3+' : String(x.adet)), basarisiz.map(x => Number(x.ort_ano)), '#7828c8',
        i => ` Ort. ANO: ${derinOndalik(i.raw, 2)} (n = ${derinSayi(basarisiz[i.dataIndex]?.n)})`,
        { etiket: 'Ort. ANO', yEnBuyuk: 4, xBaslik: 'Başarısız ders sayısı', yBaslik: 'Ortalama ANO' });

    // ── 7–8. Çan sertliği ──
    const stdBantlar = can.std_bantlar || {};
    const stdEtiket = ['0–5', '5–10', '10–15', '15–20', '20–25', '25+'];
    derinBarCiz('derinStdChart', stdEtiket, stdEtiket.map((_, i) => Number(stdBantlar[i] || 0)), '#006FEE',
        i => ` ${derinSayi(i.raw)} hesaplama (%${derinYuzde(i.raw, can.n, 1)})`, { xBaslik: 'Girilen standart sapma' });
    const ortStd = Array.isArray(can.ortalamaya_gore_std) ? can.ortalamaya_gore_std : [];
    const ortStdHarita = {}; ortStd.forEach(x => { ortStdHarita[x.dilim] = x; });
    derinBarCiz('derinOrtStdChart', dilimEtiket, dilimEtiket.map((_, i) => ortStdHarita[i] ? Number(ortStdHarita[i].ort_std) : null), '#17c964',
        i => ` Ort. std: ${derinOndalik(i.raw, 1)} (n = ${derinSayi(ortStdHarita[i.dataIndex]?.n)})`,
        { etiket: 'Ort. std', xBaslik: 'Sınıf ortalaması dilimi', yBaslik: 'Ortalama std. sapma' });
    derinNotYaz('derin-can-not', can.korelasyon == null ? '' :
        `Sınıf ortalaması ile standart sapma arasındaki korelasyon: <strong>${derinOndalik(can.korelasyon, 2)}</strong> (${escHtml(derinKorelasyonYorumu(can.korelasyon))}). Standart sapma küçüldükçe çan sertleşir: ortalamadan birkaç puan sapma bile harfi değiştirir.`);

    // ── Vize × final ısı haritası ──
    const vfIsi = Array.isArray(vf.isi) ? vf.isi : [];
    if (!vfIsi.length) derinBosMesaj('derin-vf-isi', 'Bu aralıkta vize ve finali birlikte girilmiş hesaplama yok.');
    else {
        const izgara = Array.from({ length: 10 }, () => Array(10).fill(0));
        let enBuyuk = 0;
        vfIsi.forEach(([v, f, n]) => { if (izgara[f] && v >= 0 && v < 10) { izgara[f][v] = Number(n); enBuyuk = Math.max(enBuyuk, Number(n)); } });
        let html = '<table class="derin-isi"><tbody>';
        for (let f = 9; f >= 0; f--) {
            html += `<tr><th scope="row">${dilimEtiket[f]}</th>${izgara[f].map((n, v) => derinIsiHucresi(n, enBuyuk, `Vize ${dilimEtiket[v]}, final ${dilimEtiket[f]}: ${derinSayi(n)} hesaplama`, true)).join('')}</tr>`;
        }
        html += `<tr><th></th>${dilimEtiket.map(e => `<th scope="col">${e}</th>`).join('')}</tr></tbody></table>`;
        document.getElementById('derin-vf-isi').innerHTML = html;
    }

    // ── Gün × saat ısı haritası ──
    if (!isi.length) derinBosMesaj('derin-zaman-isi', 'Bu aralıkta hesaplama kaydı yok.');
    else {
        const izgara = Array.from({ length: 7 }, () => Array(24).fill(0));
        isi.forEach(([g, s, n]) => { if (izgara[g] && s >= 0 && s < 24) izgara[g][s] = Number(n); });
        const enBuyuk = zirve ? zirve.n : 0;
        const gunSirasi = [1, 2, 3, 4, 5, 6, 0]; // Pazartesi'den başlat
        let html = `<table class="derin-isi derin-isi-zaman"><thead><tr><th></th>${Array.from({ length: 24 }, (_, s) => `<th scope="col">${s}</th>`).join('')}</tr></thead><tbody>`;
        gunSirasi.forEach(g => {
            html += `<tr><th scope="row">${DERIN_GUN_KISA[g]}</th>${izgara[g].map((n, s) => derinIsiHucresi(n, enBuyuk, `${DERIN_GUN_ADLARI[g]} ${String(s).padStart(2, '0')}:00–${String(s).padStart(2, '0')}:59 — ${derinSayi(n)} hesaplama`, false)).join('')}</tr>`;
        });
        document.getElementById('derin-zaman-isi').innerHTML = html + '</tbody></table>';
    }

    // ── Mobil / masaüstü karşılaştırması ──
    if (!kitle.length) derinBosMesaj('derin-kitle', 'Bu aralıkta cihaz bilgisi olan kayıt yok.');
    else {
        const sirali = [...kitle].sort((a, b) => Number(b.mobil) - Number(a.mobil));
        document.getElementById('derin-kitle').innerHTML = `<table><thead><tr><th>Cihaz</th><th>Hesaplama</th><th>Sekme payı (Harf · Gerekli · Senaryo · ANO)</th><th>Ort. vize</th><th>Ort. final</th><th>FF oranı</th><th>AA oranı</th><th>Ort. ANO</th><th>Oturum başı tekrar</th><th>Medyan süre</th></tr></thead><tbody>${sirali.map(k => `<tr>
            <td><strong>${k.mobil ? '📱 Mobil' : '🖥️ Masaüstü'}</strong></td>
            <td>${derinSayi(k.n)}</td>
            <td>%${derinYuzde(k.harf_n, k.n, 0)} · %${derinYuzde(k.gerekli_n, k.n, 0)} · %${derinYuzde(k.senaryo_n, k.n, 0)} · %${derinYuzde(k.ano_n, k.n, 0)}</td>
            <td>${derinOndalik(k.ort_vize, 1)}</td><td>${derinOndalik(k.ort_final, 1)}</td>
            <td>%${derinYuzde(k.ff, k.harfli, 1)}</td><td>%${derinYuzde(k.aa, k.harfli, 1)}</td>
            <td>${derinOndalik(k.ort_ano, 2)}</td><td>${derinOndalik(k.ort_tekrar, 2)}</td>
            <td>${k.medyan_sure == null ? '—' : derinSayi(k.medyan_sure) + ' sn'}</td></tr>`).join('')}</tbody></table>`;
    }

    // ── Dersler ──
    const ciftler = Array.isArray(dersler.ciftler) ? dersler.ciftler : [];
    document.getElementById('derin-ders-ciftleri').innerHTML = ciftler.length
        ? `<table><thead><tr><th>Ders</th><th>Birlikte girildiği ders</th><th>Hesaplama</th></tr></thead><tbody>${ciftler.map(c => `<tr><td>${escHtml(c.a)}</td><td>${escHtml(c.b)}</td><td>${derinSayi(c.n)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="bos-mesaj">En az 3 hesaplamada birlikte girilen ders çifti yok.</div>';
    const dersTablosu = liste => liste.length
        ? `<table><thead><tr><th>Ders</th><th>Ort. ANO</th><th>Hesaplama</th></tr></thead><tbody>${liste.map(x => `<tr><td>${escHtml(x.ders)}</td><td><strong>${derinOndalik(x.ort_ano, 2)}</strong></td><td>${derinSayi(x.n)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="bos-mesaj">En az 3 hesaplamada görülen ders yok.</div>';
    document.getElementById('derin-dusuk-ano').innerHTML = dersTablosu(Array.isArray(dersler.dusuk_ano_dersleri) ? dersler.dusuk_ano_dersleri : []);
    document.getElementById('derin-yuksek-ano').innerHTML = dersTablosu(Array.isArray(dersler.yuksek_ano_dersleri) ? dersler.yuksek_ano_dersleri : []);

    derinRehberleriYaz({ vf, nh, ano, can, kitle, zirve, isiToplam, basarisiz });
}

// ── DERİN ANALİZ: SADE DİLLİ YORUM REHBERLERİ ──
// Her grafiğin altında üç şey gösterilir: (1) bu sayı nedir, (2) şu anki değer ne söylüyor,
// (3) değer başka bir aralıkta olsaydı ne söylerdi. Eşikler mümkün olan her yerde KTÜ
// "Başarı Notunun Değerlendirilmesine Dair Usul ve Esaslar"dan (Senato 24.03.2026, 363-8;
// 2026-2027'den itibaren geçerli) alınır: final/bütünleme barajı (m.8), Tablo-1 T-skoru
// aralıkları (m.9), DC'nin 2,00 şartı (m.13) ve Tablo-3 mutlak aralıkları.
const DERIN_REHBER_IDLERI = ['derin-rehber-vf', 'derin-rehber-fark', 'derin-rehber-isi', 'derin-rehber-final', 'derin-rehber-ano',
    'derin-rehber-basarisiz', 'derin-rehber-std', 'derin-rehber-can', 'derin-rehber-zaman', 'derin-rehber-kitle', 'derin-rehber-dersler'];
// Tablo-1: [sınıf ortalamasının üst sınırı, sınıf düzeyi, CC için en düşük T, AA için en düşük T]
const DERIN_SINIF_DUZEYLERI = [[42.5, 'Kötü', 51, 71], [47.5, 'Zayıf', 49, 69], [52.5, 'Orta', 47, 67], [57.5, 'Ortanın Üstü', 45, 65],
    [62.5, 'İyi', 43, 63], [70, 'Çok İyi', 41, 61], [79.999, 'Mükemmel', 39, 59]];

function derinAralikta(v, alt, ust) { return v != null && !isNaN(Number(v)) && Number(v) >= alt && Number(v) < ust; }
// araliklar: [[aralık etiketi, anlamı, şu anki değer bu aralıkta mı], ...]
function derinRehber(id, { nedir, simdi, baslik, araliklar, ek }) {
    const el = document.getElementById(id);
    if (!el) return;
    const satirlar = (araliklar || []).map(([etiket, anlam, aktif]) =>
        `<tr${aktif ? ' class="aktif"' : ''}><td>${etiket}${aktif ? ' <span class="derin-burada">◀ şu an burada</span>' : ''}</td><td>${anlam}</td></tr>`).join('');
    el.innerHTML = `<details class="derin-rehber" open><summary>💡 Bu ne anlama geliyor?</summary>
        <p>${nedir}</p>
        ${simdi ? `<p class="derin-simdi"><strong>Şu anki veride:</strong> ${simdi}</p>` : ''}
        ${satirlar ? `<table class="derin-aralik"><thead><tr><th>${baslik || 'Değer şu aralıkta olsaydı'}</th><th>Şunu söylerdi</th></tr></thead><tbody>${satirlar}</tbody></table>` : ''}
        ${ek ? `<p>${ek}</p>` : ''}</details>`;
}

function derinRehberleriYaz({ vf, nh, ano, can, kitle, zirve, isiToplam, basarisiz }) {
    const sayiMi = v => v != null && !isNaN(Number(v));
    const az = n => Number(n || 0) < 100 ? ' <em>Örneklem 100\'ün altında; bu sonuç tek başına güvenilir değil.</em>' : '';

    // ── Vize–final korelasyonu ──
    const r = sayiMi(vf.korelasyon) ? Number(vf.korelasyon) : null;
    derinRehber('derin-rehber-vf', {
        nedir: 'Korelasyon, "vizesi yüksek olanın finali de yüksek mi?" sorusunu −1 ile +1 arasında tek sayıyla özetler. +1\'e yaklaştıkça ikisi birlikte artar, 0 civarında birbirinden bağımsızdır, eksi değerde biri artarken diğeri azalır. Grafikteki mavi sütunlar her vize dilimindekilerin ortalama finalini, kesikli çizgi ise "final vizeyle aynı olsaydı" durumunu gösterir.',
        simdi: r == null ? null : `korelasyon <strong>${derinOndalik(r, 2)}</strong>. ${sayiMi(vf.egim) ? `Vizesi 10 puan yüksek olanın finali ortalama <strong>${derinOndalik(Number(vf.egim) * 10, 1)} puan</strong> yüksek.` : ''}${az(vf.n)}`,
        baslik: 'Korelasyon şu aralıkta olsaydı',
        araliklar: [
            ['0,80 – 1,00', 'Çok güçlü: finali vizeden neredeyse tahmin edebilirsin. Girilenlerin çoğu gerçek ve tutarlı notlardır.', derinAralikta(r, 0.8, 1.01)],
            ['0,60 – 0,80', 'Güçlü: vize finalin iyi bir habercisi, sürpriz az.', derinAralikta(r, 0.6, 0.8)],
            ['0,40 – 0,60', 'Orta: vize finali kabaca haber veriyor ama tek başına yetmiyor; düşük vizeli de yüksek final giriyor.', derinAralikta(r, 0.4, 0.6)],
            ['0,20 – 0,40', 'Zayıf: vizeye bakarak finali tahmin etmek zor. Girişlerin önemli kısmı "şunu alırsam" denemesi olabilir.', derinAralikta(r, 0.2, 0.4)],
            ['−0,20 – 0,20', 'İlişki yok: finaller vizeden bağımsız yazılıyor; neredeyse tamamı deneme.', derinAralikta(r, -0.2, 0.2)],
            ['−0,20\'nin altı', 'Ters ilişki: vizesi düşük olanlar finale yüksek not yazıyor. "Kaç alırsam kurtarırım" aramasının izidir.', derinAralikta(r, -1.01, -0.2)]
        ],
        ek: 'Sütunlar kesikli çizginin <strong>üstündeyse</strong> o vize dilimindekiler finale vizelerinden yüksek, <strong>altındaysa</strong> düşük not giriyor. Düşük vizelilerin çizginin üstünde, yüksek vizelilerin altında kalması normaldir (uçlar ortalamaya yaklaşır).'
    });

    // ── Final − vize farkı ──
    const fark = sayiMi(vf.ort_fark) ? Number(vf.ort_fark) : null;
    derinRehber('derin-rehber-fark', {
        nedir: 'Her hesaplamada final notundan vize notu çıkarılır. Artı değer finalin vizeden yüksek, eksi değer düşük girildiğini gösterir. Sütunlar bu farkın kaç hesaplamada görüldüğünü sayar.',
        simdi: fark == null ? null : `ortalama fark <strong>${fark > 0 ? '+' : fark < 0 ? '−' : ''}${derinOndalik(Math.abs(fark), 1)} puan</strong>; final vizeden yüksek olan hesaplamalar %${derinYuzde(vf.final_yuksek, vf.n, 0)}, düşük olanlar %${derinYuzde(vf.final_dusuk, vf.n, 0)}.${az(vf.n)}`,
        baslik: 'Ortalama fark şu aralıkta olsaydı',
        araliklar: [
            ['+10 ve üzeri', 'Belirgin iyimserlik: insanlar finale vizelerinden çok daha yüksek not yazıyor. Çoğu "en iyi ihtimalle ne olur" denemesidir.', derinAralikta(fark, 10, 101)],
            ['+3 ile +10', 'Hafif iyimser: finaller vizeden biraz yüksek giriliyor; hedef belirleme ağırlıklı kullanım.', derinAralikta(fark, 3, 10)],
            ['−3 ile +3', 'Dengeli: finaller vizelerle aynı seviyede. Girişler büyük olasılıkla gerçek notlara yakın.', derinAralikta(fark, -3, 3)],
            ['−3\'ün altı', 'Kötümser: finaller vizeden düşük. Ya finaller gerçekten zor geçiyor ya da "en kötü ihtimal" deneniyor.', derinAralikta(fark, -101, -3)]
        ]
    });

    // ── Baraj (ısı haritası) ──
    const fd = nh.final_dagilim || {};
    const finalN = Number(nh.n || 0);
    let baraj45Alti = 0, baraj50Alti = 0;
    Object.entries(fd).forEach(([not, adet]) => { if (Number(not) < 45) baraj45Alti += Number(adet); if (Number(not) < 50) baraj50Alti += Number(adet); });
    const barajOran = finalN ? (baraj45Alti / finalN) * 100 : null;
    derinRehber('derin-rehber-isi', {
        nedir: 'Her kutu bir "vize dilimi + final dilimi" eşleşmesidir; kutu ne kadar koyuysa o eşleşme o kadar çok girilmiştir. Sol alttan sağ üste giden köşegen "vize = final" çizgisidir. <strong>Yönetmelik (m.8):</strong> vize ne olursa olsun finalden (bütünlemede de) en az 45 alınmadan dersten geçilemez; Sağlık Bilimleri\'nde bu sınır 50, Eczacılık\'ta 60\'tır. Yani 0–9\'dan 30–39\'a kadar olan alt dört satır ve 40–49 satırının bir kısmı, sütun ne olursa olsun "kaldı" bölgesidir.',
        simdi: barajOran == null ? null : `finali 45'in altında girilen hesaplamalar: <strong>%${derinOndalik(barajOran, 1)}</strong>. Bunlarda vize kaç olursa olsun sonuç başarısız. Finali 50'nin altında olanlar: %${derinYuzde(baraj50Alti, finalN, 1)}.${az(finalN)}`,
        baslik: '45 altı final oranı şu aralıkta olsaydı',
        araliklar: [
            ['%10\'un altı', 'Barajın altı pek denenmiyor; kullanıcılar çoğunlukla geçme senaryolarına bakıyor.', derinAralikta(barajOran, 0, 10)],
            ['%10 – %25', 'Olağan: bir kısım kullanıcı gerçekten baraja takılmış ya da "kötü geçerse" diye bakıyor.', derinAralikta(barajOran, 10, 25)],
            ['%25 ve üzeri', 'Her dört hesaplamadan en az biri kesin kalma durumu. Finaller zor geçiyor ya da site en çok baraj korkusu olanlarca kullanılıyor.', derinAralikta(barajOran, 25, 101)]
        ],
        ek: 'Sağ alt köşe (yüksek vize, 45 altı final) özellikle önemlidir: bunlar vizesi iyi olduğu hâlde yalnızca baraj yüzünden kalan senaryolardır.'
    });

    // ── Final histogramı ve yuvarlak sayılar ──
    const besOran = finalN ? (Number(nh.bes_kat || 0) / finalN) * 100 : null;
    const tam = not => Number(fd[not] || 0);
    const ilkOran = Number(nh.ilk_n) ? (Number(nh.ilk_bes_kat || 0) / Number(nh.ilk_n)) * 100 : null;
    const tekrarOran = Number(nh.tekrar_n) ? (Number(nh.tekrar_bes_kat || 0) / Number(nh.tekrar_n)) * 100 : null;
    derinRehber('derin-rehber-final', {
        nedir: 'Her sütun, o final notunun kaç kez girildiğini gösterir. Gerçek sınav notları 0–100 arasına düzgün yayılır: 5\'e bölünen sayılar (0, 5, 10 … 100) tüm sayıların yaklaşık %21\'idir. İnsanlar deneme yaparken ise 50, 60, 70 gibi yuvarlak sayılar yazar. Bu yüzden 5\'in katlarının payı, "girişlerin ne kadarı gerçek not, ne kadarı deneme" sorusunun kaba bir ölçüsüdür. <strong>45, 50 ve 60 ayrıca özeldir:</strong> bunlar final/bütünleme barajlarıdır (genel 45, Sağlık Bilimleri 50, Eczacılık 60); yeni mutlak tabloda 50 aynı zamanda CC\'nin, 45 de DC\'nin alt sınırıdır.',
        simdi: besOran == null ? null : `5'in katı olan final girişleri: <strong>%${derinOndalik(besOran, 1)}</strong>. Tam 45 girilenler %${derinYuzde(tam(45), finalN, 1)}, tam 50 girilenler %${derinYuzde(tam(50), finalN, 1)}, tam 60 girilenler %${derinYuzde(tam(60), finalN, 1)}.${ilkOran != null && tekrarOran != null ? ` Oturumdaki ilk hesaplamada bu oran %${derinOndalik(ilkOran, 1)}, sonraki denemelerde %${derinOndalik(tekrarOran, 1)}.` : ''}${az(finalN)}`,
        baslik: '5\'in katı oranı şu aralıkta olsaydı',
        araliklar: [
            ['%18 – %27', 'Rastgele beklenen düzey: insanlar büyük ölçüde açıklanmış gerçek notlarını giriyor.', derinAralikta(besOran, 0, 27)],
            ['%27 – %45', 'Karışık: gerçek notlarla denemeler bir arada.', derinAralikta(besOran, 27, 45)],
            ['%45 – %65', 'Çoğunluk deneme: site daha çok "şu kadar alırsam ne olur" diye kullanılıyor. Ortalama final gibi rakamları gerçek sınav ortalaması sanma.', derinAralikta(besOran, 45, 65)],
            ['%65 ve üzeri', 'Neredeyse tamamı deneme: bu veriden gerçek not dağılımı çıkarılamaz, yalnızca öğrencilerin merak ettiği senaryolar okunur.', derinAralikta(besOran, 65, 101)]
        ],
        ek: 'İlk hesaplamadaki oran sonraki denemelerden belirgin düşükse şu okunur: insanlar önce gerçek (ya da tahmini) notunu giriyor, sonra yuvarlak sayılarla oynuyor. Tam 45\'teki sivri tepe "barajı ucu ucuna geçersem ne gelir" sorusunun karşılığıdır.'
    });

    // ── ANO ──
    const medyan = sayiMi(ano.p50) ? Number(ano.p50) : null;
    const alt2Oran = Number(ano.n) ? (Number(ano.alt_2 || 0) / Number(ano.n)) * 100 : null;
    const dcMetni = Number(ano.dc_var) > 0
        ? ` İçinde DC olan ${derinSayi(ano.dc_var)} hesaplamadan ortalaması 2,00'nin altında kalanlar: <strong>%${derinYuzde(ano.dc_var_alt_2, ano.dc_var, 1)}</strong>; bunlarda DC'ler geçer not sayılmıyor.` : '';
    derinRehber('derin-rehber-ano', {
        nedir: 'ANO (dönem ortalaması) 0 ile 4 arasındadır. <strong>Medyan</strong>, hesaplayanları tam ortadan ikiye böler: yarısı bunun altında, yarısı üstündedir. Ortalamadan farkı, birkaç çok düşük ya da çok yüksek değerden etkilenmemesidir. <strong>P25–P75</strong> ortadaki yarının aralığıdır; <strong>P10</strong> en düşük %10\'un, <strong>P90</strong> en yüksek %10\'un sınırıdır. Örneğin P90 = 3,50 ise her 10 kişiden yalnızca biri 3,50\'yi geçiyordur. <strong>Yönetmelik (m.13):</strong> DC alınan ders ancak o yarıyılın ortalaması 2,00 ve üzerindeyse başarılı sayılır; bu yüzden 2,00 bu grafiğin en önemli çizgisidir.',
        simdi: medyan == null ? null : `medyan <strong>${derinOndalik(medyan, 2)}</strong>; hesaplamaların ortadaki yarısı ${derinOndalik(ano.p25, 2)} ile ${derinOndalik(ano.p75, 2)} arasında. 2,00'nin altında kalanlar: <strong>%${derinOndalik(alt2Oran, 1)}</strong>.${dcMetni}${az(ano.n)}`,
        baslik: 'Medyan ANO şu aralıkta olsaydı',
        araliklar: [
            ['3,25 ve üzeri', 'Siteyi ağırlıklı olarak başarılı öğrenciler kullanıyor; yüksek ortalamasını takip edenler.', derinAralikta(medyan, 3.25, 4.01)],
            ['2,75 – 3,25', 'İyi seviye: tipik kullanıcı DC şartından rahatça uzakta.', derinAralikta(medyan, 2.75, 3.25)],
            ['2,25 – 2,75', 'Orta: tipik kullanıcı 2,00 sınırının üstünde ama bir iki kötü dersle sınıra inebilir.', derinAralikta(medyan, 2.25, 2.75)],
            ['2,00 – 2,25', 'Sınırda: kullanıcıların yarısına yakını DC\'lerinin sayılıp sayılmayacağını hesaplıyor.', derinAralikta(medyan, 2.0, 2.25)],
            ['2,00\'nin altı', 'Çoğunluk şartın altında: tipik kullanıcının DC\'leri başarısız sayılıyor. Site "kurtarma hesabı" için kullanılıyor.', derinAralikta(medyan, -0.01, 2.0)]
        ],
        ek: 'Bu rakamlar üniversitenin değil, <em>siteyi kullananların</em> ortalamasıdır; ortalamasını merak edip hesaplayanlar genel öğrenci kitlesinden farklı olabilir. Ayrıca 2026-2027\'den itibaren mutlak tabloda sınırlar düştü (CC 60\'tan 50\'ye, AA 90\'dan 86\'ya); yeni dönemin ortalamaları eski dönemle doğrudan kıyaslanamaz.'
    });

    // ── Başarısız ders sayısı ──
    const b0 = basarisiz.find(x => Number(x.adet) === 0), b1 = basarisiz.find(x => Number(x.adet) === 1);
    derinRehber('derin-rehber-basarisiz', {
        nedir: 'Hesaplamalar, içindeki başarısız ders sayısına göre gruplanır ve her grubun ortalama ANO\'su gösterilir. Sütunların soldan sağa alçalması beklenir; asıl bilgi ne kadar hızlı alçaldığıdır.',
        simdi: b0 && b1 ? `hiç başarısız dersi olmayanların ortalaması ${derinOndalik(b0.ort_ano, 2)}, bir başarısız dersi olanların ${derinOndalik(b1.ort_ano, 2)}. İlk başarısız ders ortalamayı yaklaşık <strong>${derinOndalik(Number(b0.ort_ano) - Number(b1.ort_ano), 2)} puan</strong> aşağı çekiyor.` : null,
        baslik: 'İlk başarısız dersin etkisi şu aralıkta olsaydı',
        araliklar: b0 && b1 ? [
            ['0,60 ve üzeri', 'Sert düşüş: kalan ders yalnızca kendi kredisiyle değil, genel olarak zayıf bir dönemle birlikte geliyor.', derinAralikta(Number(b0.ort_ano) - Number(b1.ort_ano), 0.6, 5)],
            ['0,30 – 0,60', 'Olağan: 6–8 derslik bir dönemde bir FF\'nin beklenen etkisi bu kadardır.', derinAralikta(Number(b0.ort_ano) - Number(b1.ort_ano), 0.3, 0.6)],
            ['0,30\'un altı', 'Hafif: kalan dersler düşük kredili ya da kalanlar diğer derslerinde iyi.', derinAralikta(Number(b0.ort_ano) - Number(b1.ort_ano), -5, 0.3)]
        ] : null,
        ek: 'Bir başarısız dersle ortalama 2,00\'nin altına iniyorsa, o dönemdeki DC\'ler de başarısız sayılır; yani tek bir FF zincirleme olarak birkaç dersi daha düşürebilir.'
    });

    // ── Standart sapma ──
    const ss = sayiMi(can.medyan_std) ? Number(can.medyan_std) : null;
    derinRehber('derin-rehber-std', {
        nedir: 'Standart sapma, sınıftaki notların ortalamadan ne kadar dağıldığını gösterir. Kabaca: sınıfın üçte ikisi "ortalama ± standart sapma" aralığındadır. Ortalama 50, sapma 10 ise çoğunluk 40–60 arasında; sapma 20 ise 30–70 arasındadır. Çan sisteminde harfi belirleyen T-skoru şudur: <strong>T = 50 + 10 × (senin notun − sınıf ortalaması) ÷ standart sapma</strong>. Yani sapma küçüldükçe ortalamadan her puanlık fark daha çok T puanı eder.',
        simdi: ss == null ? null : `girilen standart sapmaların medyanı <strong>${derinOndalik(ss, 1)}</strong>. Bu sınıfta ortalamanın 5 puan üstünde olmak <strong>${derinOndalik(50 / ss, 1)} T puanı</strong> kazandırır; Tablo-1'de harfler 5 T puanı arayla değiştiği için bu yaklaşık ${derinOndalik(10 / ss, 1)} harf basamağı eder.${az(can.n)}`,
        baslik: 'Standart sapma şu aralıkta olsaydı',
        araliklar: [
            ['8\'in altı', 'Sınıf birbirine çok yakın, çan sert: 4 puanlık fark bir harf basamağı eder. Küçük bir hata büyük harf kaybına dönüşür.', derinAralikta(ss, 0, 8)],
            ['8 – 14', 'Sıkı sınıf: yaklaşık 4–7 puanlık fark bir harf basamağı.', derinAralikta(ss, 8, 14)],
            ['14 – 20', 'Tipik sınıf: yaklaşık 7–10 puanlık fark bir harf basamağı.', derinAralikta(ss, 14, 20)],
            ['20 ve üzeri', 'Çok dağınık sınıf (genelde çok iyi ve çok kötü iki küme): harf atlamak için 10 puandan fazlası gerekir; ortalamanın biraz altında kalmak fazla ceza getirmez.', derinAralikta(ss, 20, 101)]
        ]
    });

    // ── Çan: Tablo-1 ile somut okuma ──
    const ortM = sayiMi(can.medyan_ortalama) ? Number(can.medyan_ortalama) : null;
    let canSimdi = null;
    if (ortM != null && ss != null) {
        if (ortM >= 80) canSimdi = `girilen sınıf ortalamalarının medyanı <strong>${derinOndalik(ortM, 1)}</strong>. Ortalama 80 ve üzerinde olduğunda çan uygulanmaz; harfler doğrudan mutlak tablodan (Tablo-3) verilir.`;
        else {
            const [, duzey, ccT, aaT] = DERIN_SINIF_DUZEYLERI.find(x => ortM <= x[0]);
            const ccHbn = ortM + ((ccT - 50) / 10) * ss, aaHbn = ortM + ((aaT - 50) / 10) * ss;
            canSimdi = `girilen sınıf ortalamalarının medyanı <strong>${derinOndalik(ortM, 1)}</strong>; bu, Tablo-1'de <strong>"${duzey}"</strong> sınıf düzeyidir. Bu düzeyde CC için T en az ${ccT}, AA için en az ${aaT} olmalı. Medyan standart sapmayla (${derinOndalik(ss, 1)}) bu, ham başarı notunda CC için yaklaşık <strong>${derinOndalik(ccHbn, 1)}</strong>, AA için yaklaşık <strong>${derinOndalik(aaHbn, 1)}</strong> demektir. ${ccHbn >= 50 ? 'Çanla CC sınırı 50\'nin üstünde çıktığı için bu tipik sınıfta çan CC\'ye yardım etmiyor: harf mutlak karşılığından düşük olamayacağından (m.9) ham notu 50 olan zaten CC alır.' : `Mutlak tabloda CC 50'den başladığı için çan bu tipik sınıfta ham notu ${derinOndalik(ccHbn, 1)} ile 50 arasında olanlara yarıyor.`}`;
        }
    }
    derinRehber('derin-rehber-can', {
        nedir: 'Bu grafik, sınıf ortalaması düştükçe ya da yükseldikçe notların dağınıklığının nasıl değiştiğini gösterir. Yönetmelikte sınıf ortalaması aynı zamanda sınıfın "düzeyini" belirler: ortalama düştükçe aynı harf için daha yüksek T-skoru istenir (Tablo-1). Yani kötü bir sınıfta ortalamanın üstünde olmak tek başına yetmez.',
        simdi: canSimdi,
        baslik: 'Sınıf ortalaması şu aralıkta olsaydı',
        araliklar: [
            ['80 ve üzeri', 'Üstün Başarı: çan yok, harfler mutlak tablodan (86 AA, 78 BA, 70 BB, 60 CB, 50 CC).', derinAralikta(ortM, 80, 101)],
            ['70 – 80', 'Mükemmel: CC için T ≥ 39, AA için T ≥ 59. Ortalamanın 1 standart sapma altı bile CC alır.', derinAralikta(ortM, 70.0001, 80)],
            ['62,5 – 70', 'Çok İyi: CC için T ≥ 41, AA için T ≥ 61.', derinAralikta(ortM, 62.5001, 70.0001)],
            ['57,5 – 62,5', 'İyi: CC için T ≥ 43, AA için T ≥ 63.', derinAralikta(ortM, 57.5001, 62.5001)],
            ['52,5 – 57,5', 'Ortanın Üstü: CC için T ≥ 45, AA için T ≥ 65.', derinAralikta(ortM, 52.5001, 57.5001)],
            ['47,5 – 52,5', 'Orta: CC için T ≥ 47, AA için T ≥ 67.', derinAralikta(ortM, 47.5001, 52.5001)],
            ['42,5 – 47,5', 'Zayıf: CC için T ≥ 49, AA için T ≥ 69. Neredeyse tam ortalamada olmak gerekir.', derinAralikta(ortM, 42.5001, 47.5001)],
            ['42,5 ve altı', 'Kötü: CC için T ≥ 51, AA için T ≥ 71. Ortalamanın üstünde olmayan CC alamaz.', derinAralikta(ortM, -0.01, 42.5001)]
        ],
        ek: 'Üç kural çanın üstündedir: (1) final ya da bütünleme barajın altındaysa harf ne çıkarsa çıksın ders başarısızdır; (2) ham başarı notu 30\'un altındaysa doğrudan FF verilir; (3) harf, ham notun mutlak tablodaki karşılığından düşük olamaz. Yeni yönetmelikte 1–29 kişilik sınıfların tamamında yüzdelik dilim tablosu (Tablo-2) kullanılır; eskiden 10 kişi ve altı doğrudan mutlak tabloyla değerlendiriliyordu.'
    });

    // ── Zaman ──
    const zirveOran = zirve && isiToplam ? (zirve.n / isiToplam) * 100 : null;
    derinRehber('derin-rehber-zaman', {
        nedir: 'Haftanın 7 günü ile günün 24 saati 168 kutuya bölünür. Kullanım tamamen eşit dağılsaydı her kutuya hesaplamaların %0,6\'sı düşerdi. Koyu kutular sitenin en çok kullanıldığı gün ve saatlerdir.',
        simdi: zirve ? `en yoğun kutu <strong>${DERIN_GUN_ADLARI[zirve.g]} ${String(zirve.s).padStart(2, '0')}:00</strong>; bu tek saatin tüm hesaplamalardaki payı %${derinOndalik(zirveOran, 1)}. Bu, eşit dağılımın ${derinOndalik(zirveOran / (100 / 168), 1)} katı.` : null,
        baslik: 'En yoğun kutunun payı şu aralıkta olsaydı',
        araliklar: [
            ['%1,5\'in altı', 'Yayılmış kullanım: site haftanın her anında benzer yoğunlukta, belirli bir olaya bağlı değil.', derinAralikta(zirveOran, 0, 1.5)],
            ['%1,5 – %4', 'Belirgin saatler var: genelde akşam ve gece, ders çalışma saatleri.', derinAralikta(zirveOran, 1.5, 4)],
            ['%4 ve üzeri', 'Tek bir ana yığılma: büyük olasılıkla notların açıklandığı ya da kalabalık bir sınavın bittiği an. Tarih aralığını daraltınca hangi gün olduğu görülür.', derinAralikta(zirveOran, 4, 101)]
        ],
        ek: 'Kısa bir tarih aralığında (ör. son 7 gün) tek bir olay haritayı tamamen belirler; alışkanlığı görmek için uzun aralık, olayı görmek için kısa aralık seçin.'
    });

    // ── Mobil / masaüstü ──
    const mobil = kitle.find(k => k.mobil === true), masaustu = kitle.find(k => k.mobil === false);
    const finalFarki = mobil && masaustu && sayiMi(mobil.ort_final) && sayiMi(masaustu.ort_final) ? Number(mobil.ort_final) - Number(masaustu.ort_final) : null;
    derinRehber('derin-rehber-kitle', {
        nedir: 'Aynı ölçüler telefondan ve bilgisayardan girenler için ayrı ayrı hesaplanır. Amaç iki kitlenin farklı davranıp davranmadığını görmektir. "Oturum başı tekrar", bir kişinin sayfayı kapatmadan kaç hesaplama yaptığıdır; "medyan süre" ise tipik bir hesaplamanın sayfa açıldıktan kaç saniye sonra yapıldığıdır.',
        simdi: finalFarki == null ? null : `mobilde ortalama final masaüstüne göre <strong>${derinOndalik(Math.abs(finalFarki), 1)} puan ${finalFarki >= 0 ? 'yüksek' : 'düşük'}</strong>. Mobilin toplam hesaplamadaki payı %${derinYuzde(mobil.n, Number(mobil.n) + Number(masaustu.n), 0)}.`,
        baslik: 'İki grup arasındaki not farkı şu aralıkta olsaydı',
        araliklar: [
            ['2 puandan az', 'Fark yok sayılır: iki kitle aynı davranıyor, cihaza göre ayrı yorum yapmaya gerek yok.', finalFarki != null && Math.abs(finalFarki) < 2],
            ['2 – 5 puan', 'Küçük ama gerçek olabilecek fark. Her iki grupta da binlerce hesaplama varsa ciddiye alınır.', finalFarki != null && Math.abs(finalFarki) >= 2 && Math.abs(finalFarki) < 5],
            ['5 puan ve üzeri', 'Belirgin fark: iki cihazda siteyi farklı amaçla kullanan farklı kitleler var (ör. telefonda hızlı "kaldım mı" kontrolü, bilgisayarda uzun planlama).', finalFarki != null && Math.abs(finalFarki) >= 5]
        ],
        ek: 'FF oranı mobilde daha yüksekse genelde şu okunur: notlar açıklanınca telefondan hemen bakılıyor, bilgisayarda ise daha çok senaryo ve dönem planı yapılıyor. Bir grubun hesaplama sayısı birkaç yüzün altındaysa farklara güvenmeyin.'
    });

    // ── Dersler ──
    derinRehber('derin-rehber-dersler', {
        nedir: 'Bu üç tablo, ANO hesaplarken kullanıcıların yazdığı ders adlarından üretilir. "Birlikte girilen dersler" aynı dönemde alınan dersleri gösterir. Alttaki iki tablo, bir dersin geçtiği hesaplamalardaki <em>dönem ortalamasını</em> verir; o dersten alınan notu değil.',
        ek: '<strong>Dikkat:</strong> Bir dersin "düşük ANO" listesinde olması o dersin zor olduğunu kanıtlamaz; o dersi alan dönemin genel olarak ağır olduğunu ya da o dersi yazanların ortalamasının düşük olduğunu gösterir. Ders adları serbest yazıldığı için aynı ders farklı yazımlarla ("mat 1", "matematik-1") ayrı satırlara bölünebilir. Kişilerin tek tek görünmemesi için yalnızca en az 3 hesaplamada geçen dersler listelenir.'
    });
}

// ── NOT YAKALA (OYUN) İSTATİSTİKLERİ ──
function oyunEscapeHtml(str) {
    const d = document.createElement('div');
    d.textContent = str == null ? '' : String(str);
    return d.innerHTML;
}
async function oyunIstatistikYukle() {
    document.getElementById('oyun-stat-kartlar').innerHTML = '<div style="color:var(--muted);font-size:0.9em;padding:8px;">Yükleniyor...</div>';
    document.getElementById('oyun-oyuncu-tablo-icerik').innerHTML = '<div class="yukleniyor">Yükleniyor...</div>';
    try {
        const { data, error } = await sb.rpc('ny_admin_istatistik', { p_admin_token: adminToken() });
        if (error) { if (oturumSuresiDolduMuKontrolEt(error.message)) return; throw error; }
        if (adminYetkisizIseGirisEkraninaDon(data)) return;

        const toplamOyun = (data && data.toplam_oyun) || 0;
        const kayitliOyuncu = (data && data.kayitli_oyuncu_sayisi) || 0;
        const misafirOyun = (data && data.misafir_oyun_sayisi) || 0;
        const oyuncular = (data && data.oyuncular) || [];

        document.getElementById('oyun-stat-kartlar').innerHTML = `
            <div class="stat-karti"><div class="stat-karti-baslik">🎮 Toplam Oynanma</div><div class="stat-karti-deger">${toplamOyun.toLocaleString('tr-TR')}</div><div class="stat-karti-alt">kayıtlı + misafir, tüm oynanışlar</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">👤 Kayıtlı Oyuncu</div><div class="stat-karti-deger">${kayitliOyuncu.toLocaleString('tr-TR')}</div><div class="stat-karti-alt">hesap açmış oyuncu sayısı</div></div>
            <div class="stat-karti"><div class="stat-karti-baslik">🕶️ Misafir Oynanma</div><div class="stat-karti-deger">${misafirOyun.toLocaleString('tr-TR')}</div><div class="stat-karti-alt">giriş yapmadan oynanan oyunlar</div></div>`;

        if (!oyuncular.length) {
            document.getElementById('oyun-oyuncu-tablo-icerik').innerHTML = '<div class="bos-mesaj">Henüz kayıtlı bir oyuncu skor göndermemiş.</div>';
            return;
        }
        const satirlar = oyuncular.map(o => `<tr><td>${oyunEscapeHtml(o.kullanici_adi)}</td><td>${(o.oyun_sayisi||0).toLocaleString('tr-TR')}</td><td>${(o.en_yuksek_skor||0).toLocaleString('tr-TR')}</td></tr>`).join('');
        document.getElementById('oyun-oyuncu-tablo-icerik').innerHTML =
            `<table><thead><tr><th>Kullanıcı Adı</th><th>Oynama Sayısı</th><th>En Yüksek Skor</th></tr></thead><tbody>${satirlar}</tbody></table>`;
    } catch (e) {
        document.getElementById('oyun-stat-kartlar').innerHTML = '';
        document.getElementById('oyun-oyuncu-tablo-icerik').innerHTML = `<div class="bos-mesaj">Hata: ${oyunEscapeHtml(e.message)}</div>`;
    }
}
function anoDersStat() {
    const girilenOran = anoGercekToplamHesaplama ? ((anoDersAdliGrupSayisi/anoGercekToplamHesaplama)*100).toFixed(0) : 0;
    document.getElementById('ano-ders-stat-kartlar').innerHTML = `
        <div class="stat-karti"><div class="stat-karti-baslik">Toplam ANO Hesaplaması</div><div class="stat-karti-deger">${anoGercekToplamHesaplama.toLocaleString('tr-TR')}</div><div class="stat-karti-alt">ders adı girilsin girilmesin, tüm ANO hesaplamaları</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">Ders Adı Girilen</div><div class="stat-karti-deger">${anoDersAdliGrupSayisi.toLocaleString('tr-TR')}</div><div class="stat-karti-alt">%${girilenOran} — en az 1 ders adı girilen hesaplamalar</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">Benzersiz Ders</div><div class="stat-karti-deger">${anoDersBenzersizSayisi.toLocaleString('tr-TR')}</div><div class="stat-karti-alt">farklı ders adı, ders girilen kayıtlarda</div></div>
        <div class="stat-karti"><div class="stat-karti-baslik">Ort. ANO (Ders Girilenler)</div><div class="stat-karti-deger">${anoDersOrtAno}</div><div class="stat-karti-alt">yalnızca ders adı girilen ${anoDersGercekToplam.toLocaleString('tr-TR')} hesaplama üzerinden</div></div>`;
}
function anoDersGrafik() {
    const sirali = Object.values(anoDersFrekans).sort((a,b) => b.sayi-a.sayi).slice(0,15);
    if (chartInstances['anoDersChart']) chartInstances['anoDersChart'].destroy();
    chartInstances['anoDersChart'] = new Chart(document.getElementById('anoDersChart'), {
        type: 'bar',
        data: { labels: sirali.map(d=>d.goruntu), datasets: [{ label:'Kullanım', data: sirali.map(d=>d.sayi), backgroundColor:'#006FEE', borderRadius:4 }] },
        options: { indexAxis:'y', plugins:{ legend:{display:false}, tooltip:{ callbacks:{ label: i => ` ${i.raw} kez girildi` } } },
            scales:{ x:{ticks:{color:'#71717a'},grid:{color:'#e4e4e7'},beginAtZero:true}, y:{ticks:{color:'#18181b',font:{size:11}},grid:{display:false}} } }
    });
}
function anoDersTablo(veri) {
    if (!veri.length) { document.getElementById('ano-ders-tablo-icerik').innerHTML = '<div class="bos-mesaj">Henüz veri yok.</div>'; return; }
    const satirlar = veri.map(g => {
        const tarih = g.tarih ? new Date(g.tarih).toLocaleString('tr-TR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';
        const dersMetin = g.dersler.length > 0
            ? g.dersler.map(d=>`<span style="display:inline-block;background:var(--surface2);border:1px solid var(--border);border-radius:4px;padding:1px 7px;font-size:0.78em;margin:2px 2px 2px 0;">${escHtml(d)}</span>`).join('')
            : '<span style="color:var(--muted);font-size:0.82em;">—</span>';
        const anoStyle = !g.ano?'':g.ano>=3.0?'color:var(--green)':g.ano>=2.0?'color:var(--orange)':'color:var(--red)';
        return `<tr>
            <td style="font-weight:700;${anoStyle}">${g.ano!=null?parseFloat(g.ano).toFixed(2):'—'}</td>
            <td>${g.kredi!=null?g.kredi+' kr':'—'}</td>
            <td>${dersMetin}</td>
            <td style="white-space:nowrap;color:var(--muted);font-size:0.82em;">${tarih}</td>
        </tr>`;
    }).join('');
    document.getElementById('ano-ders-tablo-icerik').innerHTML = `
        <table><thead><tr><th>ANO</th><th>Kredi</th><th>Dersler</th><th>Tarih</th></tr></thead><tbody>${satirlar}</tbody></table>`;
}

// ── AYARLAR ──
async function sifreDegistir() {
    const mevcut = document.getElementById('mevcut-sifre').value;
    const yeni = document.getElementById('yeni-sifre').value;
    const yeniTekrar = document.getElementById('yeni-sifre-tekrar').value;
    const mesajEl = document.getElementById('sifre-mesaj');
    if (!mevcut || !yeni || !yeniTekrar) { mesajEl.style.color='var(--red)'; mesajEl.textContent='Tüm alanları doldurun.'; return; }
    if (yeni !== yeniTekrar) { mesajEl.style.color='var(--red)'; mesajEl.textContent='Yeni şifreler eşleşmiyor.'; return; }
    if (yeni.length < 6) { mesajEl.style.color='var(--red)'; mesajEl.textContent='Şifre en az 6 karakter olmalı.'; return; }
    // Aynı şekilde şifre değişimi de artık tek bir RPC çağrısıyla sunucu tarafında doğrulanıp
    // güncelleniyor — mevcut şifre hiçbir zaman düz metin olarak client'a dönmüyor.
    const { data: basariliMi, error } = await sb.rpc('change_admin_password', { p_admin_token: adminToken(), current_attempt: mevcut, new_password: yeni });
    if (error) { if (oturumSuresiDolduMuKontrolEt(error.message)) return; mesajEl.style.color='var(--red)'; mesajEl.textContent='❌ Şifre güncellenemedi: ' + error.message; return; }
    if (basariliMi !== true) { mesajEl.style.color='var(--red)'; mesajEl.textContent='❌ Mevcut şifre yanlış.'; return; }
    mesajEl.style.color='var(--green)'; mesajEl.textContent='✓ Şifre güncellendi!';
    document.getElementById('mevcut-sifre').value='';
    document.getElementById('yeni-sifre').value='';
    document.getElementById('yeni-sifre-tekrar').value='';
}

// ── BİLDİRİM ──
function bildirimGoster(mesaj, tur) {
    const el = document.createElement('div');
    el.className = `bildirim bildirim-${tur==='basari'?'basari':'hata'}`;
    el.textContent = mesaj;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3000);
}

document.addEventListener('keydown', e => { if (e.key==='Escape') modalKapat(); });

function rekorlariCiz(veri) {
    const sayi = n => Number(n).toLocaleString('tr-TR');
    // SQL yerel takvim alanlarını döndürüyor. Tarayıcının saat dilimi günü değiştirmesin.
    function etiket(tur, satir) {
        if (satir.tarih) {
            const tarih = new Date(satir.tarih.slice(0,10) + 'T00:00:00Z');
            const ad = tarih.toLocaleDateString('tr-TR', {
                day: tur === 'ay' ? undefined : 'numeric', month:'long', year:'numeric', timeZone:'UTC'
            });
            const gun = tarih.toLocaleDateString('tr-TR', { weekday:'long', timeZone:'UTC' });
            if (tur === 'saat') {
                const saat = satir.tarih.slice(11,13);
                return [ad, `${gun} · ${saat}:00–${saat}:59`];
            }
            return [ad, tur === 'ay' ? '' : gun];
        }
        const ders = [satir.ders_kodu, satir.ders_adi].filter(Boolean).join(' — ');
        const detay = [satir.bolum];
        if (tur === 'doldur') {
            detay.push(`${satir.yil} ${satir.donem}`, satir.can_turu === 'but' ? 'Bütünleme' : 'Final', '#' + satir.veri_id);
        }
        return [ders, detay.join(' · ')];
    }
    function kart(tur, baslik, birim, liste = veri[tur]) {
        const satirlar = liste.map((r, i) => {
            const [ad, detay] = etiket(tur, r);
            return `<li>
                <span class="rekor-sira">${i+1}</span>
                <div class="rekor-ad">${escHtml(ad)}${detay ? '<small>'+escHtml(detay)+'</small>' : ''}</div>
                <div class="rekor-sayi">${sayi(r.adet)}<small>${birim}</small></div>
            </li>`;
        }).join('');
        return `<section class="rekor-kart"><h3>${baslik}</h3>${satirlar
            ? '<ol>'+satirlar+'</ol>' : '<p>Henüz kayıt yok.</p>'}</section>`;
    }
    const fark = veri.onceki - veri.bugun;
    const mesaj = !veri.onceki ? 'Henüz karşılaştırılacak geçmiş gün yok.'
        : fark < 0 ? `Yeni rekor! Önceki rekor ${sayi(-fark)} hesaplamayla geçildi.`
        : fark === 0 ? 'Günlük rekor yakalandı. Bir hesaplama daha yeni rekor demek!'
        : `Rekoru geçmek için ${sayi(fark+1)} hesaplama daha gerekiyor.`;
    const zaman = new Date(veri.zaman).toLocaleString('tr-TR', {
        timeZone:'Europe/Istanbul', dateStyle:'medium', timeStyle:'short'
    });
    return `<div class="rekor-ozet">
        <div>Bugünkü hesaplama<strong>${sayi(veri.bugun)}</strong></div>
        <div>Günlük rekor<strong>${sayi(Math.max(veri.onceki, veri.bugun))}</strong></div>
        <div class="rekor-ilerleme">${mesaj}
            <progress aria-label="Bugünkü hesaplamaların rekora oranı" max="${Math.max(1,veri.onceki,veri.bugun)}" value="${Number(veri.bugun)}"></progress>
        </div>
    </div>
    <div class="rekor-bilgi">Tüm zamanlar · Her kategoride ilk 3 · Türkiye saatiyle ${zaman}</div>
    <div class="rekor-grid">
        ${kart('gun','En çok hesaplama yapılan günler','hesaplama')}
        ${kart('saat','En yoğun saatler','hesaplama')}
        ${kart('ay','En yoğun aylar','hesaplama')}
        ${kart('goruntuleme','En çok sayfa görüntülenen günler','görüntüleme')}
        ${kart('ders','Çan verileri en çok incelenen dersler','görüntüleme')}
        ${kart('doldur','Forma en çok aktarılan çanlar','aktarım')}
    </div>
    <h3 class="rekor-arac-baslik">Her araç için en yoğun 3 gün</h3>
    <div class="rekor-grid rekor-araclar">
        ${Object.entries({harf:'Harf Notu', gerekli:'Gerekli Final', senaryo:'Senaryolar', agno:'AGNO'})
            .map(([tur, ad]) => kart(tur, ad, 'hesaplama', veri.araclar?.[tur] || [])).join('')}
    </div>
    <p class="rekor-bilgi">AGNO toplamına eski ANO, hızlı hesap ve dönem dönem oluşturulan transkriptler dahildir. Her yeni transkript ilk hesaplandığı gün bir kez sayılır. Aynı transkriptteki not değişiklikleri sayıyı artırmaz.</p>
    <p class="rekor-bilgi">Sıralamalar kayıtlı işlemleri sayar. Aynı kişinin tekrarları dahildir. Eşit sayılarda daha yakın tarih önce gelir. Ders ve çan sayıları, sayaçların devreye girdiği tarihten itibaren geçerlidir.</p>`;
}

function tierRaporu(veri, adlar) {
    const t = veri.toplam;
    const say = n => Number(n || 0).toLocaleString('tr-TR');
    const bugun = veri.gunler[0];
    const bolum = b => escHtml(adlar.get(b) || b);
    const tablo = (baslik, sutunlar, satirlar) =>
        '<section class="rekor-kart"><h3>'+baslik+'</h3><div class="tier-tablo"><table><thead><tr>'+
        sutunlar.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+
        satirlar.map(row=>'<tr>'+row.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+
        '</tbody></table>'+(satirlar.length?'':'<p>Henüz veri yok.</p>')+'</div></section>';
    const adimlar = [
        ['Sayfa açılışı', t.ziyaret], ['Hesaplayıcıdan gelen', t.hesaplama], ['Plan bağlantısından gelen',t.davet],
        ['Küçük ekran (≤768 px)',t.mobil], ['Ders planı yüklenen',t.plan], ['Hızlı sıralamayı açan',t.hizli],
        ['En az bir ders yerleştiren',t.basla], ['Elle yerleştiren',t.elle], ['Ders atlayan',t.atla], ['Özel ders ekleyen',t.ozel],
        ['Listeyi bitiren',t.bitir], ['Oy gönderen veya güncelleyen',t.gonder], ['Oyunu geri çeken',t.geri],
        ['Bölüm sıralamasını açan',t.bolum], ['Liste PNG indiren',t.liste], ['Hikâye PNG indiren',t.hikaye],
        ['Görsel paylaşan',t.paylas], ['Plan bağlantısını kopyalayan veya paylaşan',t.baglanti]
    ];
    return '<div class="rekor-ozet">'+[['Bugün gelen',bugun.tekil],['Başlayan',bugun.basla],['Bitiren',bugun.bitir]]
        .map(([ad,n])=>'<div>'+ad+'<strong>'+say(n)+'</strong></div>').join('')+'</div>'+
        '<p class="rekor-bilgi">Bugün ve günlük tabloda her adım için aynı tarayıcı günde bir kez sayılır. Bunlar tahmini sayılardır. Önceki taslağını bitiren biri bugün başlamamış olabilir.</p>'+
        '<div class="rekor-grid">'+
        tablo('Tüm zamanlar',['Ölçüm','Değer'],[
            ['Bitiren ziyaretlerin oranı',t.ziyaret?'%'+say(Math.round(1000*(t.bitir||0)/t.ziyaret)/10):'—'],
            ['Bitirilen liste başına ders',say(veri.ortalama)],['Güncel oy listesi',say(veri.oylar)]
        ])+
        tablo('En çok oy alan dersler · en az 3 oy',['Ders / Bölüm','Oy'],veri.dersler.map(r=>[escHtml(r.ders)+'<small>'+bolum(r.bolum)+'</small>',say(r.n)]))+
        tablo('Kullanım · tüm zamanlar',['Adım','Ziyaret'],adimlar.map(([ad,n])=>[ad,say(n)]))+
        tablo('Son 30 gün · tarayıcı tahmini',['Gün','Gelen','Başlayan','Bitiren'],veri.gunler.map(r=>[r.gun.slice(5).split('-').reverse().join('.'),say(r.tekil),say(r.basla),say(r.bitir)]))+
        tablo('Bölümlere göre · tüm zamanlar',['Bölüm','Başlayan','Bitiren','Aktif liste'],veri.bolumler.map(r=>[bolum(r.bolum),say(r.basla),say(r.bitir),say(r.oy)]))+
        '</div><p class="rekor-bilgi">Her sayfa açılışında her adım bir kez sayılır ve ilk gerçekleştiği bölüme yazılır. Bitirmek için en az bir dersle bitirme ekranına geçmek, kişisel görseli indirmek veya paylaşmak yeterli. Aktif listeler geri çekilmemiş son oylardır.</p>';
}

function tierVerisiniOku(data) {
    const oku = x => typeof x === 'string' ? JSON.parse(x) : x;
    let rapor = oku(data);
    if (Array.isArray(rapor)) rapor = rapor[0];
    rapor = oku(rapor?.admin_tier_istatistik ?? rapor);
    const gunler = oku(rapor?.gunler);
    if (!Array.isArray(gunler) || !gunler.length) throw new Error('gunler');
    const sonuc = {...rapor, gunler, toplam:oku(rapor.toplam) || {}};
    for (const alan of ['dersler','bolumler']) {
        sonuc[alan] = oku(rapor[alan]) ?? [];
        if (!Array.isArray(sonuc[alan])) throw new Error(alan);
    }
    return sonuc;
}

async function tierBolumAdlari() {
    const adlar = new Map();
    try {
        const yanit = await fetch('mufredat/index.json');
        if (!yanit.ok) return adlar;
        const katalog = await yanit.json();
        for (const f of katalog.fakulteler || []) for (const b of f.bolumler || []) {
            const id = b?.planlar?.[0]?.id;
            if (typeof id === 'string' && b.ad) adlar.set(id.split('--').slice(0,2).join('--'),b.ad);
        }
    } catch { /* Dizin olmadan da bölüm kodlarıyla göster. */ }
    return adlar;
}

async function tierIstatistikYukle() {
    const alan = document.getElementById('tier-icerik');
    const yenile = document.getElementById('tier-yenile');
    if (yenile.disabled) return;
    yenile.disabled = true;
    const onceki = alan.querySelector('.rekor-ozet');
    if (!onceki) alan.textContent = 'Yükleniyor…';
    let asama = 'Sorgu';
    try {
        const oku = istatistikOkuyucu(() => true);
        const adlar = tierBolumAdlari();
        const {data,error} = await oku('admin_tier_istatistik',{p_admin_token:adminToken()});
        if (error) throw error;
        asama = 'Yanıt biçimi';
        const rapor = tierVerisiniOku(data);
        asama = 'Gösterim';
        alan.innerHTML = tierRaporu(rapor,new Map());
        const ilk = alan.firstElementChild;
        adlar.then(map => {
            if (map.size && ilk === alan.firstElementChild) alan.innerHTML = tierRaporu(rapor,map);
        });
    } catch(e) {
        if (oturumSuresiDolduMuKontrolEt(e.message)) return;
        const kod = /^[A-Z0-9]{5,10}$/.test(e.code || '') ? e.code : e.name || 'Ağ';
        const neden = {
            PGRST202:'Supabase rapor fonksiyonunu bulamadı.',
            '42883':'Veritabanında gerekli bir fonksiyon bulunamadı.',
            '42501':'Rapor için veritabanı izni eksik.',
            '57014':'Rapor sorgusu zaman aşımına uğradı.',
            '42P01':'Raporun kullandığı tablo bulunamadı.',
            '42703':'Raporun kullandığı sütun bulunamadı.',
            '42702':'Sorguda aynı ada sahip sütunlar var.'
        }[kod] || (/fetch|network/i.test(e.message) ? 'Sunucuya bağlanılamadı.' : 'Tier List raporu alınamadı.');
        const hata = document.createElement('p');
        hata.className = 'tier-hata';
        hata.textContent = neden+' ('+asama+' · '+kod+') '+(onceki?'Son başarılı rapor gösteriliyor.':'');
        if (!onceki) alan.replaceChildren(hata);
        else { alan.querySelector('.tier-hata')?.remove(); alan.prepend(hata); }
    } finally {
        yenile.disabled = false;
    }
}

async function rekorlariYukle() {
    const alan = document.getElementById('rekor-icerik');
    const yenile = document.getElementById('rekor-yenile');
    if (yenile.disabled) return;
    yenile.disabled = true;
    alan.innerHTML = '<div class="yukleniyor">Rekorlar hesaplanıyor…</div>';
    try {
        const oku = istatistikOkuyucu(() => true);
        const {data, error} = await oku('admin_rekorlar', {p_admin_token:adminToken()});
        if (error) throw error;
        alan.innerHTML = rekorlariCiz(data);
    } catch (e) {
        if (oturumSuresiDolduMuKontrolEt(e.message)) return;
        alan.textContent = ['42883','PGRST202'].includes(e.code)
            ? 'Rekorlar için Supabase’de 025_hesaplama_rekorlari.sql dosyasını çalıştırın.'
            : 'Rekorlar yüklenemedi. Yenile düğmesiyle tekrar deneyin.';
    } finally {
        yenile.disabled = false;
    }
}

async function canKullanimYukle() {
    const alan = document.getElementById('can-kullanim');
    alan.innerHTML = '<div class="yukleniyor">Yükleniyor…</div>';
    const { data, error } = await sb.rpc('admin_can_kullanim', { p_admin_token: adminToken() });
    if (error) {
        if (oturumSuresiDolduMuKontrolEt(error.message)) return;
        alan.innerHTML = '<div class="bos-mesaj">' + (['42883','PGRST202'].includes(error.code)
            ? 'Çan sayaçları için 023 migrationını çalıştırın.' : 'Çan istatistikleri yüklenemedi.') + '</div>';
        return;
    }
    if (!data?.length) {
        alan.innerHTML = '<div class="bos-mesaj">Henüz görüntüleme veya forma doldurma yok.</div>';
        return;
    }

    const fakulteler = new Map();
    function grup(liste, id, ad, secim) {
        if (!liste.has(id)) liste.set(id, { ad, secim: secim || 0, bakis: 0, dolum: 0, alt: new Map() });
        return liste.get(id);
    }
    for (const r of data) {
        const f = grup(fakulteler, r.fid, r.fakulte, r.fakulte_secim);
        if (!r.bolum_secim && !r.goruntuleme && !r.doldurma) continue;
        const b = grup(f.alt, r.bid, r.bolum, r.bolum_secim);
        if (!r.goruntuleme && !r.doldurma) continue;
        const d = grup(b.alt, r.did, [r.ders_kodu, r.ders_adi].filter(Boolean).join(' — '));
        d.bakis = r.goruntuleme || 0;
        if (r.vid != null) d.alt.set(r.vid, r);
    }
    // Her dersin görüntülenmesini, paylaşım sayısından bağımsız olarak bir kez topla.
    function topla(liste, seviye = 0) {
        for (const g of liste.values()) {
            if (seviye < 2) {
                topla(g.alt, seviye + 1);
                for (const alt of g.alt.values()) {
                    g.bakis += alt.bakis;
                    g.dolum += alt.dolum;
                }
            } else {
                for (const v of g.alt.values()) g.dolum += v.doldurma || 0;
            }
        }
    }
    topla(fakulteler);
    const sayi = n => Number(n || 0).toLocaleString('tr-TR');
    function ciz(liste, seviye = 0) {
        if (!liste.size) return '<div class="ck-satir">Henüz alt kayıt yok.</div>';
        if (seviye === 3) return [...liste.values()].sort((a,b) => b.doldurma - a.doldurma).map(v => {
            const ad = `#${v.vid} · ${v.yil} ${v.donem} · ${v.can_turu === 'but' ? 'Bütünleme' : 'Final'} · HBN ${v.ortalama ?? '—'} · Std. sapma ${v.std_sapma ?? '—'}`;
            return `<div class="ck-satir"><span>${escHtml(ad)}</span><strong>${sayi(v.doldurma)} doldurma</strong></div>`;
        }).join('');
        return [...liste.values()].sort((a,b) => b.bakis-a.bakis || b.secim-a.secim || b.dolum-a.dolum).map(g =>
            `<details><summary>${escHtml(g.ad)}<span>${seviye < 2 ? sayi(g.secim)+' seçim · ' : ''}${sayi(g.bakis)} görüntüleme · ${sayi(g.dolum)} doldurma</span></summary>${ciz(g.alt, seviye+1)}</details>`
        ).join('');
    }
    alan.innerHTML = '<p>Her fakülte ve bölüm seçimi ayrı sayılır. Dersin çan verileri her gösterildiğinde görüntüleme sayısı bir artar. Hangi kaydın forma aktarıldığını görmek için ders satırını açın.</p>' + ciz(fakulteler);
}
