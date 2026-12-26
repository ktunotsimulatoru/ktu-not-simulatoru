const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Çan sayaçları hedefleri doğrular, yönetici görünümü dersleri çift saymaz', async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const db = new PGlite();
    try {
        await db.exec(`
            create role anon; create role authenticated;
            create function public._admin_token_gecerli_mi(text) returns boolean language sql as $$select $1='admin'$$;
            create function public._anonim_yazma_siniri() returns trigger language plpgsql as $$begin return new; end$$;
            create table fakulteler(id int, ad text);
            create table bolumler(id int, fakulte_id int, ad text);
            create table dersler(id int, bolum_id int, ders_adi text, ders_kodu text, onaylandi boolean);
            create table ders_verileri(id int, ders_id int, veri_turu text, ortalama real, std_sapma real, yil int, donem text, can_turu text);
            insert into fakulteler values(1,'Mühendislik');
            insert into bolumler values(2,1,'Makine');
            insert into dersler values(3,2,'Dinamik','ME2005',true),(4,2,'Gizli',null,false);
            insert into ders_verileri values (5,3,'can',45,10,2025,'Güz','final'),(6,3,null,60,8,2025,'Güz','but'),
                (7,4,'can',40,8,2025,'Güz','final'),(8,3,'vize',65,10,2025,'Güz',null);
        `);
        await db.exec(fs.readFileSync('migrations/023_can_kullanim.sql','utf8'));
        await db.exec(`set role anon;
            select can_kullanim_say('fakulte',1), can_kullanim_say('bolum',2);
            select can_kullanim_say('ders',3), can_kullanim_say('ders',3), can_kullanim_say('ders',4);
            select can_kullanim_say('doldur',6), can_kullanim_say('doldur',7), can_kullanim_say('doldur',8);`);
        await assert.rejects(db.query('select * from can_kullanim'), /permission denied/);
        await assert.rejects(db.query("select admin_can_kullanim('x')"), /yetkisiz/);
        const data = (await db.query("select admin_can_kullanim('admin') as result")).rows[0].result;
        assert.equal(data.length,2);
        assert.equal(data.find(r=>r.vid===6).doldurma,1);
        const alan = {};
        const js = fs.readFileSync('src/scripts/admin-panel.js','utf8');
        await vm.runInNewContext(js.slice(js.indexOf('async function canKullanimYukle()'))+'\ncanKullanimYukle()', {
            document:{getElementById:()=>alan}, sb:{rpc:async()=>({data})}, adminToken:()=>'', escHtml:String
        });
        assert.equal(alan.innerHTML.split('2 görüntüleme · 1 doldurma').length-1,3);
        assert.match(alan.innerHTML, /#6 · 2025 Güz · Bütünleme/);
        await db.exec('reset role');
        assert.equal((await db.query('select * from can_kullanim')).rows.length,4);
    } finally { await db.close(); }
});

test('Paylaşım rozetleri sunucunun sayfa sınırını aşan kayıtları toplar', async () => {
    const { paylasimSayilari } = await import('../src/scripts/modules/course-picker.mjs');
    const db = {from(){return this},select(){return this},eq(){return this},or(){return this},order(){return this},
        range(offset) {
            return { count:3, data:[{ders_id:offset===2?10:9,dersler:{bolum_id:offset===2?5:4,bolumler:{fakulte_id:1}}}] };
        }};
    const sonuc = await paylasimSayilari(db);
    assert.equal(sonuc['modal-fakulte'].get('1'),3);
    assert.equal(sonuc['modal-bolum'].get('4'),2);
    assert.equal(sonuc['modal-ders'].get('10'),1);
});
