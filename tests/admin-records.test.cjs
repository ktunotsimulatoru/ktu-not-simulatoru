const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Rekorlar yalnız yöneticilere açılır ve Türkiye takviminde ilk üçü getirir',async()=>{
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
        await db.exec(`
            create role anon; create role authenticated;
            create function _admin_token_gecerli_mi(text) returns boolean language sql as $$select $1='admin'$$;
            create table hesaplama_loglari(olusturulma_tarihi timestamptz);
            create table sayfa_goruntuleme(olusturulma_tarihi timestamptz);
            create table can_kullanim(tur text,hedef_id bigint,adet bigint);
            create table bolumler(id int,ad text);
            create table dersler(id int,bolum_id int,ders_adi text,ders_kodu text,onaylandi boolean);
            create table ders_verileri(id int,ders_id int,yil int,donem text,can_turu text);
        `);
        const migration = fs.readFileSync('migrations/024_admin_rekorlar.sql','utf8');
        await db.exec(migration);
        await db.exec(migration);
        await db.exec('set role anon');
        await assert.rejects(db.query("select admin_rekorlar('x')"), /yetkisiz/);
        await assert.rejects(db.query("select admin_rekorlar(null)"), /yetkisiz/);
        const oku = async()=> (await db.query("select admin_rekorlar('admin') as r")).rows[0].r;
        const bos=await oku();
        assert.deepEqual(bos.gun,[]);
        assert.equal(bos.bugun,0);
        assert.equal(bos.onceki,0);
        await db.exec(`reset role;
            insert into hesaplama_loglari select '2024-01-31 21:00:00Z' from generate_series(1,1200);
            insert into hesaplama_loglari select '2024-02-01 03:30:00Z' from generate_series(1,5);
            insert into hesaplama_loglari select '2024-01-31 20:59:59Z' from generate_series(1,9);
            insert into hesaplama_loglari select '2024-03-01 02:11:00Z' from generate_series(1,9);
            insert into hesaplama_loglari values ('2024-03-02 13:00Z'),(now()),(now()+interval '1 day');
            insert into sayfa_goruntuleme values ('2024-04-30 21:30Z'),('2024-05-01 12:00Z');
            insert into bolumler values(1,'Makine');
            insert into dersler values(2,1,'Dinamik','ME2005',true),(3,1,'Gizli',null,false);
            insert into ders_verileri values(11,2,2024,'Güz','but'),(12,2,2025,'Güz','final');
            insert into can_kullanim values('ders',2,20),('ders',3,100),('doldur',11,12),('doldur',12,8),('bolum',1,200);
            set role authenticated;`);
        const r=await oku();
        assert.deepEqual(r.gun.map(x=>x.adet),[1205,9,9]);
        assert.deepEqual(r.gun.map(x=>x.tarih),['2024-02-01','2024-03-01','2024-01-31']);
        assert.equal(r.saat[0].tarih,'2024-02-01T00:00:00');
        assert.equal(r.saat[0].adet,1200);
        assert.equal(r.ay[1].adet,10);
        assert.equal(r.bugun,1);
        assert.equal(r.onceki,1205);
        assert.deepEqual(r.goruntuleme,[{tarih:'2024-05-01',adet:2}]);
        assert.equal(r.ders.length,1);
        assert.equal(r.ders[0].adet,20);
        assert.deepEqual(r.doldur.map(v=>v.veri_id),[11,12]);
    } finally {await db.close();}
});

test('Panelde fark, aşılması gereken sayı ve çan dönemi açıkça gösterilir',()=>{
    const source=fs.readFileSync('src/scripts/admin-panel.js','utf8');
    const ciz=vm.runInNewContext(source.match(/function escHtml\(s\).*$/m)[0]+'\n'+
        source.slice(source.indexOf('function rekorlariCiz'),source.indexOf('async function rekorlariYukle'))+'\nrekorlariCiz');
    const veri={bugun:998,onceki:1000,zaman:'2024-01-31T21:10:00Z',gun:[],saat:[],ay:[],goruntuleme:[],ders:[],
        doldur:[{ders_adi:'<img>',bolum:'Makine',yil:2024,donem:'Güz',can_turu:'but',veri_id:11,adet:12}]};
    const html=ciz(veri);
    assert.match(html,/3 hesaplama daha/);
    assert.match(html,/Bütünleme · #11/);
    assert.match(html,/&lt;img&gt;/);
    assert.match(ciz({...veri,bugun:1000}),/rekor yakalandı/);
    assert.match(ciz({...veri,bugun:1001}),/Yeni rekor/);
});
