const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const core=import('../src/scripts/modules/tier-core.mjs');
test('Hızlı sıralama kaldığı dersi korur ve atlanan derslerin ikinci turunu sürdürebilir',async()=>{
    const {quickRound}=await core;
    const catalog=new Map(['A','B','C','D'].map(id=>[id,{}]));
    const draft={rows:[['A']],skipped:['B'],quick:{remaining:['C','D'],review:false,offset:2}};
    assert.deepEqual(quickRound(catalog,draft),{queue:['C','D'],review:false,offset:2,resume:true});
    draft.rows[0].push('C');
    assert.deepEqual(quickRound(catalog,draft).queue,['D']);
    draft.skipped.push('D');
    assert.deepEqual(quickRound(catalog,draft).queue,['B','D']);
    draft.quick={remaining:['D'],review:true,offset:1};
    assert.deepEqual(quickRound(catalog,draft).queue,['D']);
    draft.rows[0].push('B','D');
    assert.deepEqual(quickRound(catalog,draft).queue,[]);
});
test('Uyum oranı kendi oyunu çıkarır, en az üç başka oy ister ve farkları sıralar',async()=>{
    const {comparison}=await core;
    const own={a:0,b:1,c:4,d:2};
    const stats={a:{n:4,avg:0.5},b:{n:4,avg:1},c:{n:4,avg:1},d:{n:3,avg:2}};
    const result=comparison(own,stats);
    assert.equal(result.percent,33);
    assert.equal(result.same,1);
    assert.deepEqual(result.matches.map(m=>[m.id,m.others]),[['c',0],['a',1],['b',1]]);
    assert.equal(comparison({d:2},stats).percent,null);
});
test('Görsel satırları her dersi bir kez ve aynı sırada taşır',async()=>{
    const {splitTier}=await import('../src/scripts/modules/tier-image.mjs');
    for(const n of [0,1,7,9,51,149]){
        const ids=Array.from({length:n},(_,i)=>i);
        for(const columns of [2,3,4,5,6]){
            const lines=splitTier(ids,columns);
            assert.deepEqual(lines.flat(),ids);
            assert.equal(lines.length,Math.ceil(n/columns));
            assert.ok(lines.every(line=>line.length<=columns&&line.length>=lines[0].length-1));
        }
    }
});
const read=id=>JSON.parse(fs.readFileSync('public/mufredat/'+id+'.json','utf8'));
const migration=fs.readFileSync('migrations/026_ders_siralamasi.sql','utf8');
test('Taşıma, silme, özel başlık ve bozuk taslakta tekillik',async()=>{
    const {move,restore,ballot,community}=await core;
    const list=[{id:'A'},{id:'B'}];
    const {rows,titles}=restore({rows:[['A','A','eski'],['A','B']],titles:['Çetin']},list);
    assert.deepEqual(rows,[['A'],['B'],[],[],[],[]]);
    assert.equal(titles[0],'Çetin');
    move(rows,'A',1,'B');
    assert.deepEqual(rows[1],['A','B']);
    move(rows,'B',-1);
    assert.deepEqual(ballot(rows),{A:1});
    const res=community(list,{A:{avg:3.6,n:4},B:{avg:0,n:2},hayali:{avg:0,n:8}});
    assert.deepEqual(res.rows,[[],[],[],[],['A'],[]]);
});
test('SQL kataloğu tüm bölüm ve müfredatlardaki sıralanabilir dersleri içerir',async()=>{
    const {courses,department}=await core;
    for(const f of read('index').fakulteler)for(const b of f.bolumler){
        const key=department(b.planlar[0].id);
        const line=migration.split('\n').find(l=>l.startsWith("('"+key+"','"));
        assert.ok(line,key);
        const allowed=JSON.parse(line.slice(line.indexOf('['),line.indexOf("'::jsonb")).replaceAll("''","'"));
        for(const plan of b.planlar){
            const ds=courses(read(plan.id));
            assert.ok(ds.length,plan.id);
            for(const d of ds)assert.ok(allowed.includes(d.id),d.id);
        }
    }
});
test('Katkılar gizli kalır, aynı tarayıcı günceller, üç katkı eşiği ve geri çekme çalışır',async()=>{
    const {PGlite}=await import('@electric-sql/pglite');
    const db=new PGlite();
    try{
        await db.exec('create role anon;create role authenticated;');
        await db.exec(migration);
        await db.exec(migration);
        await db.exec("create function _admin_token_gecerli_mi(text) returns boolean language sql as $$ select $1='test' $$");
        await db.exec('set role anon');
        const report=async()=> (await db.query("select admin_tier_istatistik('test') as s")).rows[0].s;
        await assert.rejects(db.query("select admin_tier_istatistik('bad')"),/yetkisiz/);
        await assert.rejects(db.query("select * from tier_istatistik"),/permission denied/);
        await assert.rejects(db.query("select tier_etkinlik('foo')"),/gecersiz_etkinlik/);
        await assert.rejects(db.query("select tier_etkinlik('plan','foo')"),/gecersiz_etkinlik/);
        await db.exec("select tier_etkinlik('ziyaret','',true);select tier_etkinlik('ziyaret');select tier_etkinlik('bitir','muhendislik--makine-muhendisligi',true,5)");
        const stats=await report();
        const admin=fs.readFileSync('src/scripts/admin-panel.js','utf8');
        const {tierVerisiniOku,tierRaporu}=require('node:vm').runInNewContext(
            admin.slice(admin.indexOf('function tierRaporu('),admin.indexOf('async function tierBolumAdlari('))+
            '\n({tierVerisiniOku,tierRaporu})',{escHtml:String});
        for(const response of [stats,JSON.stringify(stats),[{admin_tier_istatistik:stats}]]){
            const html=tierRaporu(tierVerisiniOku(response),new Map());
            assert.match(html,/Bugün gelen/);
            assert.match(html,/muhendislik--makine-muhendisligi/);
        }
        assert.throws(()=>tierVerisiniOku({}),/gunler/);
        assert.equal(stats.toplam.ziyaret,2);
        assert.equal(stats.gunler.length,30);
        assert.equal(stats.gunler[0].tekil,1);
        assert.equal(stats.ortalama,5);
        assert.equal(stats.bolumler[0].bitir,1);
        const key='muhendislik--makine-muhendisligi';
        const vote=(n,values,dept=key)=>db.query('select tier_katki($1,$2,$3)',[dept,'00000000-0000-4000-8000-00000000000'+n,JSON.stringify(values)]);
        const get=async()=> (await db.query('select tier_siralama($1) as s',[key])).rows[0].s;
        await assert.rejects(db.query('select * from tier_oy'),/permission denied/);
        await assert.rejects(db.query('select * from tier_katalog'),/permission denied/);
        for(const bad of [{'custom:1':2},{PHYS1001:6},{PHYS1001:-1},{PHYS1001:'2'},{PHYS1001:null},[]])
            await assert.rejects(vote(1,bad),/gecersiz_oy/);
        await assert.rejects(vote(1,{PHYS1001:1},'bad'),/gecersiz_bolum/);
        await vote(1,{PHYS1001:0,KIM1029:2});
        await vote(2,{PHYS1001:2});
        await vote(2,{PHYS1001:3});
        assert.deepEqual(await get(),{});
        await vote(3,{PHYS1001:0});
        assert.deepEqual(await get(),{PHYS1001:{n:3,avg:1,counts:[2,0,0,1,0,0]}});
        assert.equal((await report()).dersler[0].n,3);
        await vote(3,{});
        assert.equal((await report()).oylar,2);
        assert.deepEqual(await get(),{});
    }finally{await db.close();}
});
