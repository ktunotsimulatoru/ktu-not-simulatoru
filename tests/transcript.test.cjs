const test=require('node:test');
const assert=require('node:assert/strict');

const yukle=()=>import('../src/scripts/modules/transcript-core.mjs');
const ders=(ad,kredi,not,ek={})=>({ad,kredi,not,...ek});

test('Tekrar edilen dersin eski notu kendi yarıyıl ortalamasında kalır, genel ortalamadan düşer',async()=>{
    const {transkriptHesapla}=await yukle();
    const r=transkriptHesapla({donemler:[
        {dersler:[ders('Fizik I',4,'FF'),ders('Matematik I',4,'BB'),ders('Kimya',3,'CC')]},
        {dersler:[ders('fizik  i',4,'CC'),ders('Matematik II',4,'BA')]}
    ]});
    const [d1,d2]=r.donemler;
    // 1. yarıyıl: (0*4 + 3*4 + 2*3) / 11 = 1.636 -> 1.64
    assert.equal(d1.ano,1.64); assert.equal(d1.agno,1.64); assert.equal(d1.anoKredi,11);
    // 2. yarıyıl ANO: (2*4 + 3.5*4) / 8 = 2.75
    assert.equal(d2.ano,2.75);
    // AGNO: FF düştü -> (3*4 + 2*3 + 2*4 + 3.5*4) / 15 = 40/15 = 2.67
    assert.equal(d2.agno,2.67); assert.equal(d2.agnoKredi,15);
    assert.deepEqual(d1.dersler[0].yerineGecen,{donemSira:2,not:'CC'});
    // Tekrarsız olsaydı: (0*4 + 3*4 + 2*3 + 3.5*4) / 15 = 32/15 = 2.13; tekrarla 2.67 -> +0.54
    assert.deepEqual(d2.dersler[0].tekrar,{donemSira:1,not:'FF',oncekiBasari:'kaldi',agnoTekrarsiz:2.13,agno:2.67,fark:0.54,tekBasina:true});
    assert.deepEqual(d2.tekrarEtkisi,{adet:1,agnoTekrarsiz:2.13,agno:2.67,fark:0.54}); assert.equal(d1.tekrarEtkisi,null);
    assert.equal(r.agno,2.67); assert.equal(r.tekrarAlinacaklar.length,0);
});

test('Not yükseltmede en son not geçerlidir; düşük gelse bile',async()=>{
    const {transkriptHesapla}=await yukle();
    const r=transkriptHesapla({donemler:[
        {dersler:[ders('Statik',3,'CC'),ders('Dinamik',3,'AA')]},
        {dersler:[ders('Statik',3,'FF')]}
    ]});
    assert.equal(r.donemler[0].agno,3);
    assert.equal(r.agno,2); assert.equal(r.agnoKredi,6);
    assert.deepEqual(r.tekrarAlinacaklar.map(d=>d.ad),['Statik']);
    // CC -> FF: tekrarsız 3.00, tekrarla 2.00
    assert.equal(r.donemler[1].dersler[0].tekrar.fark,-1);
    assert.equal(r.tamamlananKredi,3);
});

test('Pasif ders hiçbir ortalamaya girmez ve alınmamışlar listesinde görünür',async()=>{
    const {transkriptHesapla}=await yukle();
    const r=transkriptHesapla({donemler:[
        {dersler:[ders('Termodinamik',4,'AA',{pasif:true}),ders('Malzeme',3,'BB')]},
        {dersler:[ders('Akışkanlar',3,'CC')]}
    ]});
    assert.equal(r.donemler[0].ano,3); assert.equal(r.donemler[0].anoKredi,3);
    assert.deepEqual(r.alinmayanlar.map(d=>d.ad),['Termodinamik']);
    assert.deepEqual(r.donemler[1].eklenebilir.map(d=>[d.ad,d.neden]),[['Termodinamik','alinmadi']]);
    const sonra=transkriptHesapla({donemler:[
        {dersler:[ders('Termodinamik',4,'',{pasif:true}),ders('Malzeme',3,'BB')]},
        {dersler:[ders('Termodinamik',4,'BA')]}
    ]});
    assert.equal(sonra.alinmayanlar.length,0);
    assert.equal(sonra.donemler[1].dersler[0].tekrar,null);
    assert.equal(sonra.agnoKredi,7);
});

test('DC yarıyıl ortalaması 2,00 ve üzerindeyse geçer, altındaysa tekrar listesine girer',async()=>{
    const {transkriptHesapla}=await yukle();
    const gecen=transkriptHesapla({donemler:[{dersler:[ders('A',3,'DC'),ders('B',3,'CB')]}]});
    assert.equal(gecen.donemler[0].ano,2); assert.equal(gecen.donemler[0].dersler[0].basari,'gecti');
    assert.equal(gecen.tekrarAlinacaklar.length,0);
    const kalan=transkriptHesapla({donemler:[{dersler:[ders('A',3,'DC'),ders('B',3,'CC')]}]});
    assert.equal(kalan.donemler[0].ano,1.75); assert.equal(kalan.donemler[0].dersler[0].dcKosulu,'kaldi');
    assert.deepEqual(kalan.tekrarAlinacaklar.map(d=>d.ad),['A']);
    // DC her durumda 1,5 katsayıyla ortalamaya girer
    assert.equal(kalan.agnoKredi,6);
});

test('G ve K ortalamaya girmez; K tekrar listesine, G tamamlanan krediye sayılır; D sıfırla girer',async()=>{
    const {transkriptHesapla}=await yukle();
    const r=transkriptHesapla({donemler:[{dersler:[
        ders('Staj I','', 'G'),ders('Staj II',2,'K'),ders('Fizik',3,'D'),ders('Türk Dili',2,'AA')
    ]}]});
    assert.equal(r.donemler[0].anoKredi,5); assert.equal(r.donemler[0].ano,1.6);
    assert.deepEqual(r.tekrarAlinacaklar.map(d=>d.ad).sort(),['Fizik','Staj II']);
    assert.equal(r.tamamlananKredi,2);
});

test('Kalınan dersler sonraki yarıyılların ekleme listesinde çıkar; eklenince listeden düşer',async()=>{
    const {transkriptHesapla}=await yukle();
    const r=transkriptHesapla({donemler:[
        {dersler:[ders('Fizik I',4,'FF'),ders('Kimya',3,'DD'),ders('Mat',4,'AA')]},
        {dersler:[ders('Fizik I',4,'')]},
        {dersler:[]}
    ]});
    assert.deepEqual(r.donemler[0].eklenebilir,[]);
    assert.deepEqual(r.donemler[1].eklenebilir.map(d=>d.ad),['Kimya']);
    // Geçilen ve AA olmayan dersler yükseltme listesinde; AA olan Mat listede yok
    const y=transkriptHesapla({donemler:[{dersler:[ders('Mat',4,'AA'),ders('Statik',3,'CB'),ders('Staj','', 'G'),ders('Fizik',4,'FF')]},{dersler:[]}]}).donemler[1];
    assert.deepEqual(y.yukseltilebilir.map(d=>[d.ad,d.not]),[['Statik','CB']]);
    assert.deepEqual(r.donemler[2].eklenebilir.map(d=>d.ad).sort(),['Fizik I','Kimya']);
    assert.equal(r.tekrarAlinacaklar.find(d=>d.ad==='Fizik I').planlandi,true);
    assert.equal(r.tekrarAlinacaklar.find(d=>d.ad==='Kimya').planlandi,false);
});

test('Hedef: planlanan tekrar eski notu çıkarır; gereken ortalama doğru hesaplanır',async()=>{
    const {transkriptHesapla}=await yukle();
    // Mevcut: Fizik FF(4), Mat BB(4) -> AGNO 1.50. Plan: Fizik tekrar (4) + Yeni (4).
    const r=transkriptHesapla({hedefAgno:2.5,donemler:[
        {dersler:[ders('Fizik',4,'FF'),ders('Mat',4,'BB')]},
        {dersler:[ders('Fizik',4,''),ders('Yeni',4,'')]}
    ]});
    assert.equal(r.agno,1.5); assert.equal(r.planKredi,8);
    // Korunan: Mat 12 puan / 4 kredi. Gereken = (2.5*12 - 12) / 8 = 2.25
    assert.equal(r.hedef.gerekenAno,2.25); assert.equal(r.hedef.durum,'ulasilabilir');
    assert.equal(transkriptHesapla({hedefAgno:3.9,donemler:[
        {dersler:[ders('Mat',20,'CC')]},{dersler:[ders('Yeni',3,'')]}
    ]}).hedef.durum,'ulasilamaz');
    assert.equal(transkriptHesapla({hedefAgno:3,donemler:[{dersler:[ders('Mat',4,'AA')]}]}).hedef.durum,'plan_yok');
    assert.throws(()=>transkriptHesapla({hedefAgno:5,donemler:[]}),/Hedef AGNO/);
});

test('Onur eşikleri, 1,80 uyarısı, yuvarlama ve boş/eksik satırlar',async()=>{
    const {transkriptHesapla,yuvarla2}=await yukle();
    assert.equal(yuvarla2(2.675),2.68); assert.equal(yuvarla2(1.005),1.01); assert.equal(yuvarla2(3.504),3.5);
    const onur=n=>transkriptHesapla({donemler:[{dersler:n}]}).donemler[0].onur;
    assert.equal(onur([ders('A',3,'BB')]),'onur');
    assert.equal(onur([ders('A',3,'BA')]),'onur');
    assert.equal(onur([ders('A',3,'AA')]),'yuksek_onur');
    assert.equal(onur([ders('A',3,'CB')]),null);
    const dusuk={dersler:[ders('',3,'DD')]};
    const r=transkriptHesapla({donemler:[dusuk,dusuk,dusuk,dusuk,dusuk]});
    assert.deepEqual(r.donemler.map(d=>d.ustYariyilEngeli),[false,false,false,true,false]);
    // Adsız satırlar birbirinin tekrarı sayılmaz
    assert.equal(r.agnoKredi,15);
    const bos=transkriptHesapla({donemler:[{dersler:[{},ders('Kredisiz','', 'AA'),ders('X',3,'AA')]}]});
    assert.deepEqual(bos.donemler[0].dersler.map(d=>d.tur),['bos','eksik','notlu']);
    assert.equal(bos.agno,4);
    assert.equal(transkriptHesapla({donemler:[]}).agno,null);
});

test('Dönem dönem modu kendi anonim özetini üretir; ders adı içermez, hızlı hesap kaydına yazmaz',async()=>{
    const {transkriptHesapla,transkriptIstatistikOzeti}=await yukle();
    const r=transkriptHesapla({donemler:[
        {dersler:[ders('Fizik',4,'FF'),ders('Mat',4,'BB'),ders('Kimya',3,'CB'),ders('Termo',4,'',{pasif:true}),ders('Dil',2,'DD')]},
        {dersler:[ders('Fizik',4,'CC'),ders('Kimya',3,'BA')]},
        {dersler:[ders('Statik',3,'')]}
    ]});
    assert.deepEqual(transkriptIstatistikOzeti(r),{yariyilSayisi:2,notluDers:6,agno:r.agno,agnoKredi:13,
        donemAnolari:[r.donemler[0].ano,r.donemler[1].ano],tekrarSayi:1,yukseltmeSayi:1,tekrarAlinacak:1,pasifSayi:1});
    assert.equal(transkriptIstatistikOzeti(transkriptHesapla({donemler:[{dersler:[ders('X',3,'')]}]})),null);
    const kaynak=require('node:fs').readFileSync('src/scripts/modules/transcript.mjs','utf8');
    const govde=kaynak.slice(kaynak.indexOf('function istatistikPlanla'),kaynak.indexOf('// ---------- Çizim'));
    assert.match(govde,/rpc\('agno_donem_log_kaydet'/);
    assert.ok(!kaynak.includes('hesaplamaLogKaydet'),'yeni mod hızlı hesabın ANO kaydına yazmamalı');
    assert.ok(!/\.ad\b|ders_adi/.test(govde),'ders adı istatistiğe gitmemeli');
    assert.ok(!/localStorage|sessionStorage/.test(govde),'oturum kimliği saklanmamalı');
});

test('Plandan gelen ders anahtarla eşleşir: seçmeli yuvasına farklı ders alınsa da tekrar sayılır',async()=>{
    const {transkriptHesapla}=await yukle();
    const r=transkriptHesapla({donemler:[
        {dersler:[ders('Teknik Seçmeli - I',3,'FF',{anahtar:'yuva:5.7',akts:4}),ders('Statik',3,'DD',{anahtar:'MM2001',akts:5}),ders('Isı Transferi',4,'AA',{anahtar:'MM3001',akts:6})]},
        {dersler:[ders('Robotik',3,'BB',{anahtar:'yuva:5.7',akts:4}),ders('statik',3,'CC')]}
    ]});
    assert.deepEqual(r.donemler[1].dersler.map(d=>d.tekrar&&d.tekrar.not),['FF','DD']);
    // Aynı yarıyıldaki iki tekrarın etkisi ayrı ayrı hesaplanır: tekrarsız (16+0+6)/10=2.20 ve (16+9+3)/10=2.80
    assert.deepEqual(r.donemler[1].dersler.map(d=>d.tekrar.fark),[0.9,0.3]);
    // İki tekrar birlikte: hiçbiri olmasaydı (16+0+3)/10=1.90, şimdi 3.10; tek tek etkiler ayrı başlangıçlara göre
    assert.deepEqual(r.donemler[1].tekrarEtkisi,{adet:2,agnoTekrarsiz:1.9,agno:3.1,fark:1.2});
    assert.deepEqual(r.donemler[1].dersler.map(d=>d.tekrar.tekBasina),[false,false]);
    // AGNO: Isı 16 + Robotik 9 + Statik 6 = 31 / 10
    assert.equal(r.agno,3.1); assert.equal(r.agnoKredi,10);
    assert.equal(r.tekrarAlinacaklar.length,0);
    // Elle yazılan tekrarın AKTS'si yok; anahtarlı olanlarınki sayılır
    assert.equal(r.tamamlananAkts,10);
    const ek=transkriptHesapla({donemler:[{dersler:[ders('Statik',3,'FF',{anahtar:'MM2001',akts:5})]},{dersler:[]}]}).donemler[1].eklenebilir[0];
    assert.deepEqual([ek.anahtar,ek.akts,ek.neden],['MM2001',5,'kaldi']);
});

test('Müfredat derleyicisi krediyi korur, katalogda T/U/L saatlerinden türetip işaretler',()=>{
    const {dersCevir,planEtiketi,KIMLIK}=require('../tools/mufredat-derle.cjs');
    assert.deepEqual(dersCevir({kod:'PHYS 1001',ad:' Physics  - I ',t:3,u:0,l:1,kredi:3.5,akts:5,tur:null}),{a:'Physics - I',k:'PHYS1001',kr:3.5,ak:5});
    assert.deepEqual(dersCevir({kod:null,ad:'Teknik Seçmeli-I',tur:'secmeli',t:3,u:0,l:0,kredi:null,akts:4}),{a:'Teknik Seçmeli-I',kr:3,t:1,ak:4,s:1});
    assert.deepEqual(dersCevir({kod:'X1',ad:'Staj',t:0,u:0,l:0,kredi:null,akts:null}),{a:'Staj',k:'X1'});
    assert.equal(dersCevir({ad:'  '}),null);
    assert.equal(planEtiketi({plan_turu:'katalog_akademik_yil',akademik_yillar:['2024-2025','2025-2026'],program_varyanti:'%30 İngilizce'},'katalog-2024-2025'),'2024-2025 – 2025-2026 ders planı · %30 İngilizce');
    assert.equal(planEtiketi({plan_turu:'bolum_sayfasi',plan_basligi:'2024-2025 Yılından İtibaren',program_varyanti:'I. Öğretim'},'2024-2025'),'2024-2025 Yılından İtibaren · I. Öğretim');
    // Bilgi paketinde kredisi olmayan ders, kodu bölüm planlarında tek krediyle geçiyorsa onu alır
    const {krediSozluguKur,benzerlik}=require('../tools/mufredat-derle.cjs');
    const sozluk=krediSozluguKur([{yariyillar:[{dersler:[{kod:'MM 4001',kredi:1},{kod:'MAT1',kredi:4}]}]},{yariyillar:[{dersler:[{kod:'MAT1',kredi:5}]}]}]);
    assert.deepEqual([...sozluk],[['MM4001',1]]);
    assert.deepEqual(dersCevir({kod:'MM4001',ad:'Bitirme',t:0,u:4,l:0,kredi:null},sozluk),{a:'Bitirme',k:'MM4001',kr:1});
    // Aynı plan iki kaynakta farklı yazılsa (ad biçimi, kısaltma, kod harfi, yuva adı) da aynı sayılır
    const {dersKumesi}=require('../tools/mufredat-derle.cjs');
    const uret=(n,f)=>[{y:1,d:Array.from({length:n},(_,i)=>f(i))}];
    const bolum=dersKumesi(uret(20,i=>i<2?{a:`Teknik Seçmeli - ${i}`,s:1}:{a:`Ders ${i} Giriş`,k:`AİTB${1000+i}`}));
    const paket=dersKumesi(uret(20,i=>i<2?{a:`SEC-T5${i} Teknik Seçmeli Dersler`,s:1}:{a:`Ders ${i} Gir.`,k:`AITB${1000+i}`}));
    assert.equal(benzerlik(bolum,paket),1);                                    // kodlar aynı, adlar kısaltılmış
    const kodsuz=dersKumesi(uret(20,i=>i<2?{a:`Bölüm Seçmeli ${i}`}:{a:`DERS ${i}  GİRİŞ`}));
    assert.equal(benzerlik(bolum,kodsuz),1);                                   // kod yok, zorunlu ders adları aynı
    const baska=dersKumesi(uret(20,i=>({a:`Bambaşka ${i}`,k:`YZM${2000+i}`})));
    assert.equal(benzerlik(bolum,baska),0);
    assert.ok(KIMLIK.test('makine-muhendisligi')); assert.ok(!KIMLIK.test('../x')); assert.ok(!KIMLIK.test('_araclar'));
});

test('Kredisi 0 olan ders ortalamaya girmez ama geçme durumu, tekrarı ve AKTS değeri izlenir',async()=>{
    const {transkriptHesapla}=await yukle();
    const r=transkriptHesapla({donemler:[
        {dersler:[ders('Türk Dili I',0,'FF',{anahtar:'TDB1005',akts:2}),ders('Staj',0,'AA',{akts:3}),ders('Fizik',4,'BB',{akts:5}),ders('Boş kredi','', 'AA')]},
        {dersler:[ders('Türk Dili I','0','CC',{anahtar:'TDB1005',akts:2})]}
    ]});
    assert.deepEqual(r.donemler[0].dersler.map(d=>[d.tur,d.kredisiz]),[['notlu',true],['notlu',true],['notlu',false],['eksik',false]]);
    assert.equal(r.donemler[0].ano,3); assert.equal(r.donemler[0].anoKredi,4);
    assert.equal(r.donemler[1].ano,null); assert.equal(r.donemler[1].agno,3);
    assert.deepEqual(r.donemler[1].eklenebilir,[]);
    assert.deepEqual(r.donemler[0].dersler[0].yerineGecen,{donemSira:2,not:'CC'});
    assert.equal(r.tekrarAlinacaklar.length,0); assert.equal(r.tamamlananAkts,10); assert.equal(r.agnoKredi,4);
    const {dersCevir,krediSozluguKur}=require('../tools/mufredat-derle.cjs');
    assert.deepEqual(dersCevir({kod:'TDB 1005',ad:'Türk Dili – I',t:2,u:0,l:0,kredi:0,akts:2}),{a:'Türk Dili – I',k:'TDB1005',kr:0,ak:2});
    // Bölümden bölüme 0 ya da 2 olan dersin kredisi sözlükten alınmaz
    assert.equal(krediSozluguKur([{yariyillar:[{dersler:[{kod:'TDB1005',kredi:0}]}]},{yariyillar:[{dersler:[{kod:'TDB1005',kredi:2}]}]}]).has('TDB1005'),false);
});
