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
    const ara = document.createElement('input');
    ara.type = 'search';
    ara.placeholder = label.textContent.replace(':', '') + ' ara…';
    ara.setAttribute('aria-label', ara.placeholder);
    const liste = document.createElement('div');
    liste.className = 'dv-liste';
    panel.append(ara, liste);
    sel.hidden = true;
    sel.after(btn, panel);
    let sayilar;
    const adet = opt => opt.value && sayilar ? sayilar.get(opt.value) || 0 : null;

    function kapat() {
        panel.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
    }
    function doldur() {
        const aranan = ara.value.trim().toLocaleLowerCase('tr-TR');
        const options = Array.from(sel.options).filter(o => o.value && o.text.toLocaleLowerCase('tr-TR').includes(aranan));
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
                btn.focus();
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            };
            liste.append(item);
        }
        if (!options.length) liste.textContent = 'Sonuç bulunamadı.';
    }
    function guncelle(map) {
        sayilar = map;
        btn.disabled = sel.disabled;
        const opt = sel.selectedOptions[0];
        btn.replaceChildren(...satir(opt.text.replace(/^-- | --$/g, ''), adet(opt)));
        if (btn.disabled) kapat();
        else if (!panel.hidden) doldur();
    }
    kapat();
    guncelle();
    btn.onclick = () => {
        if (!panel.hidden) return kapat();
        ara.value = '';
        ara.hidden = sel.options.length <= 9;
        doldur();
        panel.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        panel.scrollIntoView({ block: 'nearest' });
        if (!ara.hidden) ara.focus({ preventScroll: true });
    };
    ara.oninput = doldur;
    panel.onkeydown = e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = e.key === 'ArrowDown'
                ? (e.target === ara ? liste.firstElementChild : e.target.nextElementSibling)
                : (e.target.previousElementSibling || ara);
            next?.focus();
        }
    };
    const group = sel.parentElement;
    group.addEventListener('keydown', e => {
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
