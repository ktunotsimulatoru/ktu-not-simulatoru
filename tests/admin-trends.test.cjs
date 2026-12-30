const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/scripts/admin-panel.js','utf8');
const helpers = source.slice(source.indexOf('const GUN_MS ='), source.indexOf('async function istatistikleriYukle()'));
function panel(rpc) {
    return vm.runInNewContext(helpers+'\n({grafikAraligi,gunlukSeri})', {sb:{rpc},adminToken:()=> 'test'});
}
const simdi = Date.parse('2026-12-26T21:05:00Z');
test('Grafikler Türkiye gününe göre biter ve seçilen geçmiş aralığı korur',()=>{
    const {grafikAraligi} = panel();
    const son = grafikAraligi('0','','',simdi);
    assert.equal(son.gunler.length,30);
    assert.equal(son.gunler.at(-1),'2026-12-27');
    const ozel = grafikAraligi('ozel','2026-04-01','2026-04-05',simdi);
    assert.equal(ozel.gunler.length,5);
    assert.equal(ozel.ilk,Date.parse('2026-03-31T21:00:00Z'));
    assert.equal(ozel.son,Date.parse('2026-04-05T20:59:59.999Z'));
    assert.equal(grafikAraligi('1','','',simdi).ilk,simdi-86400000);
    assert.throws(()=>grafikAraligi('ozel','2026-01-02','2026-01-01',simdi));
});
for(const tablo of ['hesaplama_loglari','sayfa_goruntuleme']) {
    test(tablo+' ilk bin kayıttan sonra devam eder, Türkiye gece yarısında gün değişir', async()=>{
        const offsets=[];
        const {grafikAraligi,gunlukSeri}=panel((name,params)=>{
            if(name==='admin_log_sayisi') {
                assert.equal(params.p_tablo,tablo);
                return {data:1002};
            }
            assert.equal(name,tablo==='hesaplama_loglari'?'admin_hesaplama_tarihleri':'admin_sayfa_tarihleri');
            return {order(){return this},range(offset){
                offsets.push(offset);
                return {data:Array(offset?2:1000).fill({olusturulma_tarihi:offset?'2026-12-26T21:00:00Z':'2026-12-26T20:59:59Z'})};
            }};
        });
        const s=await gunlukSeri(tablo,grafikAraligi('7','','',simdi),()=>true);
        assert.deepEqual(offsets,[0,1000]);
        assert.equal(s['2026-12-26'],1000);
        assert.equal(s['2026-12-27'],2);
        assert.equal(s['2026-12-25'],0);
    });
}
test('Eksik tarih sonuçları günlük sayılarla tamamlanır',async()=>{
    const {grafikAraligi,gunlukSeri}=panel((name,p)=>{
        if(name==='admin_log_sayisi') return {data:Date.parse(p.p_bitis)-Date.parse(p.p_baslangic)>86400000?6:2};
        return {order(){return this},range(){return {data:[]}}};
    });
    const s=await gunlukSeri('hesaplama_loglari',grafikAraligi('ozel','2026-02-01','2026-02-03',simdi),()=>true);
    assert.deepEqual(Object.values(s),[2,2,2]);
});

test('Panel filtre değişiminde eski grafikleri kaldırır ve iki seriyi aynı günlere çizer',async()=>{
    const elements = {}, chartInstances = {};
    const document = {getElementById(id){return elements[id] ??= {value:'',previousElementSibling:{}};}};
    document.getElementById('istat-aralik').value='7';
    const context = {
        document, chartInstances, istatistikIstekSayaci:0, adminToken:()=> 'test',
        adminYetkisizIseGirisEkraninaDon:()=>false, oturumSuresiDolduMuKontrolEt:()=>false,
        escHtml:String,console,
        Chart:class {constructor(el,cfg){this.data=cfg.data;}destroy(){this.destroyed=true;}},
        sb:{rpc(name){return Promise.resolve({data:name==='admin_hesaplama_ozeti'?{toplam:6,harf:1,gerekli:1,senaryo:1,ano:1,transkript:2,mobil:4,masaustu:2,gunler:{'2025-12-01':6}}:name==='admin_log_sayisi'?0:name==='istatistik_ozet'?{}:[]})}}
    };
    const yukle=vm.runInNewContext(source.slice(source.indexOf('const GUN_MS ='),source.indexOf('async function dersleriYukle()'))+'\nistatistikleriYukle',context);
    await yukle();
    const eski=chartInstances.ziyaretciTrendChart;
    assert.equal(eski.data.labels.length,7);
    elements['istat-aralik'].value='ozel';
    elements['istat-baslangic'].value='2025-11-30';
    elements['istat-bitis-tarih'].value='2025-12-01';
    await yukle();
    assert.equal(eski.destroyed,true);
    assert.deepEqual([...chartInstances.gunlukChart.data.datasets[0].data],[0,6]);
    assert.deepEqual([...chartInstances.sekmeChart.data.datasets[0].data],[1,1,1,3]);
    assert.match(elements['stat-kartlar'].innerHTML,/AGNO: 3/);
    for(const id of ['gunlukChart','ziyaretciTrendChart']) assert.deepEqual([...chartInstances[id].data.labels],['30.11','01.12']);
});

test('İlk açılışta üçten fazla okuma çalışmaz ve yalnızca zaman aşımına uğrayan sorgu tekrarlanır',async()=>{
    let aktif=0, enFazla=0;
    const denemeler = new Map();
    const sb = {async rpc(ad) {
        aktif++;
        enFazla=Math.max(enFazla,aktif);
        await new Promise(resolve=>setImmediate(resolve));
        aktif--;
        denemeler.set(ad,(denemeler.get(ad)||0)+1);
        if(ad===0 && denemeler.get(ad)===1) return {error:{code:'57014',message:'statement timeout'}};
        if(ad===1) return {error:{code:'42501',message:'yetkisiz'}};
        return {data:ad};
    }};
    const oku=vm.runInNewContext(helpers+'\nistatistikOkuyucu(()=>true)',{sb,setTimeout:setImmediate});
    const sonuc=await Promise.all(Array.from({length:28},(_,i)=>oku(i,{})));
    assert.equal(enFazla,3);
    assert.equal(denemeler.get(0),2);
    assert.equal(sonuc[0].data,0);
    assert.equal(denemeler.get(1),1);
    assert.equal(sonuc[1].error.code,'42501');
    assert.equal(denemeler.get(27),1);
});

test('Günlük ziyaretçi grafiği zaman aşımında diğer grafikler ve kartlar korunur',async()=>{
    const elements={}, chartInstances={};
    const document={getElementById(id){return elements[id]??={value:'',previousElementSibling:{}};}};
    document.getElementById('istat-aralik').value='0';
    let deneme=0;
    const context={
        document,chartInstances,istatistikIstekSayaci:0,adminToken:()=> 'test',
        adminYetkisizIseGirisEkraninaDon:()=>false,oturumSuresiDolduMuKontrolEt:()=>false,
        escHtml:String,console:{error(){}},setTimeout:setImmediate,
        Chart:class{constructor(el,cfg){this.data=cfg.data;}},
        sb:{async rpc(name,p){
            if(name==='admin_log_sayisi' && p.p_tablo==='sayfa_goruntuleme' && p.p_baslangic){
                deneme++;
                return {error:{code:'57014',message:'statement timeout'}};
            }
            return {data:name==='admin_hesaplama_ozeti'?{toplam:6,harf:1,gerekli:1,senaryo:1,ano:1,transkript:2,mobil:4,masaustu:2,gunler:{'2025-12-01':6}}:name==='admin_log_sayisi'?0:name==='istatistik_ozet'?{}:[]};
        }}
    };
    await vm.runInNewContext(source.slice(source.indexOf('const GUN_MS ='),source.indexOf('async function dersleriYukle()'))+'\nistatistikleriYukle()',context);
    assert.equal(deneme,3);
    assert.match(elements['stat-kartlar'].innerHTML,/stat-karti/);
    assert.ok(chartInstances.gunlukChart);
    assert.match(elements.ziyaretciTrendChart.previousElementSibling.textContent,/yüklenemedi/);
});
