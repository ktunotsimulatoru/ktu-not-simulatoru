const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {buildSync} = require('esbuild');

test('İki temanın logo kaynakları aynı oranda ve PNG dosyalarından küçüktür', () => {
    for (const yer of ['header','footer']) {
        const html = fs.readFileSync('src/templates/'+yer+'-logo.html','utf8');
        const resimler = [...html.matchAll(/<img [^>]+>/g)];
        assert.equal(resimler.length,2);
        for (const [img] of resimler) {
            assert.match(img,/width="160" height="53"/);
            const kaynak = fs.statSync('public/'+img.match(/src="([^"]+)"/)[1]);
            const adaylar = [...img.matchAll(/([\w-]+\.webp) (\d+)w/g)];
            assert.equal(adaylar.length,3);
            for (const [,ad,w] of adaylar) {
                const veri = fs.readFileSync('public/'+ad);
                assert.ok(veri.length < kaynak.size);
                assert.equal(veri.toString('ascii',12,16),'VP8L');
                const boyut = veri.readUInt32LE(21);
                assert.equal((boyut & 16383)+1,Number(w));
                assert.equal(((boyut>>>14) & 16383)+1,Number(w)*53/160);
            }
        }
    }
});

test('Erken duyuru isteği, önbellek, kapatma, boş liste ve hata durumları', async () => {
    const paket = dosya => buildSync({entryPoints:[dosya],bundle:true,write:false,format:'iife',globalName:'modul'}).outputFiles[0].text;
    const baslat = paket('src/scripts/calculator-boot.mjs');
    const duyuru = paket('src/scripts/modules/announcements.mjs');
    for (const durum of ['normal','bos','kapali','hata','onbellek']) {
        const liste = durum==='bos' ? [] : [{id:'42',baslik:'Deneme',icerik:'Metin'}];
        let istek=0, yedek=0;
        const wrapper={innerHTML:''};
        const dataset={uyelik:'kapali'};
        const db={from(){return this},select(){return this},eq(){return this},order(){yedek++;return {data:liste}}};
        const ctx=vm.createContext({
            AbortController,clearTimeout,setTimeout:()=>0,
            document:{documentElement:{dataset,classList:{add(){}},setAttribute(){}},getElementById:()=>wrapper,addEventListener(){}},
            window:{addEventListener(){},setTimeout(){},supabase:{createClient:()=>db}},
            localStorage:{getItem:k=>durum==='kapali' && k.endsWith(':misafir') ? '["42"]' : null},
            sessionStorage:{getItem:k=>durum==='onbellek' && k==='ktuDuyurularOnbellek' ? JSON.stringify({zaman:Date.now(),veri:liste}) : null,setItem(){}},
            fetch:async()=>{istek++;if(durum==='hata')throw Error('offline');return {ok:true,json:()=>liste}}
        });
        vm.runInContext(baslat,ctx);
        vm.runInContext(duyuru,ctx);
        await ctx.modul.dinamikDuyurulariYukle();
        assert.equal(istek,durum==='onbellek'?0:1,durum);
        assert.equal(yedek,durum==='hata'?1:0,durum);
        assert.equal(wrapper.innerHTML.includes('Deneme'),!['bos','kapali'].includes(durum),durum);
        assert.equal(dataset.duyuruBekleniyor,undefined);
    }
});
