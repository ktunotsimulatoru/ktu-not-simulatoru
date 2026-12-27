import './theme-boot.js';
import { SUPABASE_URL, SUPABASE_KEY } from './modules/api.mjs';
import { sbOnbellekOku, DUYURU_DEPO, DUYURU_SURE, DUYURU_KAPATMA_ANAHTARI, kapaliDuyuruIdleri } from './modules/cache.mjs';

// Başlık çizilirken herkese açık duyuruları iste. Üyelik açıksa oturumlu
// istemciyi bekle. Ağ hatasında normal duyuru sorgusu devreye girer.
if (document.documentElement.dataset.uyelik === 'kapali') {
    const kayit = sbOnbellekOku(DUYURU_DEPO, DUYURU_SURE);
    const kapali = kapaliDuyuruIdleri(DUYURU_KAPATMA_ANAHTARI + ':misafir');
    // İlk ziyarette en fazla iki bantlık yer tahmin et. Bu değer gösterilecek
    // duyuruları sınırlamaz. Sonraki sayfalarda gerçek sayıyı kullan.
    const adet = Array.isArray(kayit)
        ? kayit.filter(d => !kapali.includes(String(d.id))).length
        : Math.max(0, 2 - kapali.length);
    if (adet) {
        document.documentElement.dataset.duyuruBekleniyor = String(Math.min(2, adet));
        setTimeout(() => { delete document.documentElement.dataset.duyuruBekleniyor; }, 4000);
    }
    if (kayit === null) {
        const denetleyici = new AbortController();
        const zaman = setTimeout(() => denetleyici.abort(), 4000);
        window.ktuDuyuruIstegi = fetch(
            SUPABASE_URL + '/rest/v1/duyurular?select=*&aktif=eq.true&order=olusturulma_tarihi.desc',
            { headers: { apikey: SUPABASE_KEY }, signal: denetleyici.signal }
        ).then(r => r.ok ? r.json() : null)
            .catch(() => null)
            .finally(() => clearTimeout(zaman));
    }
}
