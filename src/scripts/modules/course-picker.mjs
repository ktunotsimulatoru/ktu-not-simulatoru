// Only fetch identifiers. Follow the API's actual page size, even on capped servers.
async function paylasimSayilari(db) {
    const sayilar = { 'modal-fakulte': new Map(), 'modal-bolum': new Map(), 'modal-ders': new Map() };
    let offset = 0;
    while (true) {
        const { data, error, count } = await db.from('ders_verileri')
            .select('ders_id,dersler!inner(bolum_id,bolumler!inner(fakulte_id))', { count: 'exact' })
            .eq('dersler.onaylandi', true)
            .or('veri_turu.eq.can,and(veri_turu.is.null,ortalama.not.is.null),and(veri_turu.eq."",ortalama.not.is.null)')
            .order('id').range(offset, offset + 999);
        if (error || !data || count == null) throw error || new Error('Sayım tamamlanamadı');
        for (const { ders_id, dersler } of data) {
            arttir(sayilar['modal-fakulte'], dersler.bolumler.fakulte_id);
            arttir(sayilar['modal-bolum'], dersler.bolum_id);
            arttir(sayilar['modal-ders'], ders_id);
        }
        offset += data.length;
        if (offset >= count) return sayilar;
        if (!data.length) throw new Error('Eksik sayfa');
    }
}

function arttir(map, id) {
    const key = String(id);
    map.set(key, (map.get(key) || 0) + 1);
}

function satir(ad, adet) {
    const metin = document.createElement('span');
    metin.textContent = ad;
    if (adet == null) return [metin];
    const rozet = document.createElement('span');
    rozet.className = 'dv-adet' + (adet ? '' : ' dv-sifir');
    rozet.textContent = adet.toLocaleString('tr-TR') + ' paylaşım';
    return [metin, rozet];
}

// Keep the original select values and change events for the sharing form.
function secimKutusu(sel) {
    const label = sel.labels[0];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dv-sec';
    btn.id = sel.id + '-sec';
    label.htmlFor = btn.id;
    label.id = sel.id + '-etiket';
    btn.setAttribute('aria-labelledby', label.id + ' ' + btn.id);
    const panel = document.createElement('div');
    panel.id = sel.id + '-panel';
    panel.className = 'dv-panel';
    btn.setAttribute('aria-controls', panel.id);
    const group = sel.parentElement;
    const icerik = sel.closest('.modal-icerik');
    const liste = document.createElement('div');
    liste.className = 'dv-liste';
    panel.append(liste);
    sel.hidden = true;
    const alan = document.createElement('div');
    alan.className = 'dv-alan';
    alan.append(btn, panel);
    sel.after(alan);
    let sayilar;
    const adet = opt => opt.value && sayilar ? sayilar.get(opt.value) || 0 : null;

    function kapat() {
        panel.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
    }
    function doldur() {
        const options = Array.from(sel.options).filter(o => o.value);
        // Preserve alphabetical order within each group.
        options.sort((a, b) => Number(!!adet(b)) - Number(!!adet(a)));
        liste.replaceChildren();
        for (const opt of options) {
            const item = document.createElement('button');
            item.type = 'button';
            item.setAttribute('aria-pressed', String(opt.selected));
            item.append(...satir(opt.text, adet(opt)));
            item.onclick = () => {
                sel.value = opt.value;
                kapat();
                guncelle(sayilar);
                btn.focus({ preventScroll: true });
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            };
            liste.append(item);
        }
        if (!options.length) liste.textContent = 'Sonuç bulunamadı.';
    }
    function konumlandir() {
        if (panel.hidden) return;
        const alan = icerik.getBoundingClientRect();
        const secim = btn.getBoundingClientRect();
        const ust = secim.top - alan.top;
        const alt = alan.bottom - secim.bottom;
        const yukari = alt < 280 && ust > alt;
        panel.classList.toggle('dv-yukari', yukari);
        panel.style.maxHeight = Math.max(0, Math.min(274, (yukari ? ust : alt) - 12)) + 'px';
    }
    function guncelle(map) {
        sayilar = map;
        btn.disabled = sel.disabled;
        const opt = sel.selectedOptions[0];
        btn.replaceChildren(...satir(opt.text.replace(/^-- | --$/g, ''), adet(opt)));
        if (btn.disabled) kapat();
        else if (!panel.hidden) {
            doldur();
            konumlandir();
        }
    }
    kapat();
    guncelle();
    btn.onclick = () => {
        if (!panel.hidden) return kapat();
        doldur();
        panel.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        konumlandir();
        const secili = liste.querySelector('[aria-pressed=true]');
        panel.scrollTop = secili ? secili.offsetTop - (panel.clientHeight - secili.offsetHeight) / 2 : 0;
    };
    window.addEventListener('resize', konumlandir);
    icerik.addEventListener('scroll', kapat);
    group.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (panel.hidden) btn.click();
            const ileri = e.key === 'ArrowDown';
            const next = e.target === btn
                ? liste.querySelector('[aria-pressed=true]') || (ileri ? liste.firstElementChild : liste.lastElementChild)
                : (ileri ? e.target.nextElementSibling : e.target.previousElementSibling);
            if (next) {
                next.focus({ preventScroll: true });
                if (next.offsetTop < panel.scrollTop) panel.scrollTop = next.offsetTop;
                else if (next.offsetTop + next.offsetHeight > panel.scrollTop + panel.clientHeight)
                    panel.scrollTop = next.offsetTop + next.offsetHeight - panel.clientHeight;
            }
        }
        if (e.key === 'Escape' && !panel.hidden) {
            e.stopPropagation();
            kapat();
            btn.focus();
        }
    });
    document.addEventListener('click', e => {
        if (!group.contains(e.target)) kapat();
    });
    document.addEventListener('keyup', e => {
        if (e.key === 'Tab' && !group.contains(document.activeElement)) kapat();
    });
    return { guncelle, kapat };
}

export { paylasimSayilari, secimKutusu };
