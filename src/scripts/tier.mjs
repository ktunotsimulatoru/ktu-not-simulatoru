import {quickRound,levels,names,colors,department,heading,courses,restore,move,ballot,community,comparison} from './modules/tier-core.mjs';
import {poster} from './modules/tier-image.mjs';
import {getSupabase} from './modules/api.mjs';

const $=id=>document.getElementById(id);
function el(tag,text,cls){
    const node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text!=null) node.textContent=text;
    return node;
}
function button(text,action,cls){
    const b=el('button',text,cls);
    b.type='button';
    b.onclick=action;
    return b;
}
const read=key=>{try{return JSON.parse(localStorage.getItem('tier:'+key));}catch{return null;}};
function store(key,value){
    try{localStorage.setItem('tier:'+key,JSON.stringify(value));return true;}
    catch{return false;}
}
let timer;
function notice(text){
    clearTimeout(timer);
    $('toast').hidden=false;
    $('toast').textContent=text;
    timer=setTimeout(()=>$('toast').hidden=true,2600);
}
let faculties=[],dept=null,plan='',catalog=new Map(),draft,shared=false,summary=null,previous=null,request=0;
let filter='',busy=false,loading=false;
const modal=$('modal'),content=$('content');

// Sayfa başına bir kez. Günlük tarayıcı tahmini için yalnızca tarih cihazda kalır.
const recorded=new Set();
async function track(event,count=0){
    const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Istanbul'});
    const key=day+':'+event;
    if(recorded.has(key))return;
    recorded.add(key);
    const marker='day:'+event;
    const first=['ziyaret','basla','bitir'].includes(event)&&read(marker)!==day&&store(marker,day);
    try{
        const {error}=await getSupabase().rpc('tier_etkinlik',{
            p_olay:event,p_bolum:plan?department(plan):'',p_ilk:first,p_ders:count
        });
        if(error)throw error;
    }catch{
        recorded.delete(key);
        if(first&&read(marker)===day)store(marker,null);
    }
}
function completed(){
    const count=draft.rows.flat().length;
    if(!shared&&count)track('bitir',count);
}

let urls=[],generation=0;
function release(){
    generation++;
    urls.forEach(url=>URL.revokeObjectURL(url));
    urls=[];
}
modal.onclose=()=>{if(!modal.open)release();};
$('close').onclick=()=>modal.close();
function open(title){
    release();
    $('modalTitle').textContent=title;
    content.replaceChildren();
    if(!modal.open) modal.showModal();
    $('close').focus({preventScroll:true});
}
const key=()=> 'draft:'+(plan||'custom');
const tokenKey=()=> 'key:'+department(plan);
const state=()=>shared?summary:draft;
function save(){
    $('saved').textContent=store(key(),draft)?'Bu tarayıcıya kaydedildi.':'Tarayıcıya kaydedilemedi. Çıkmadan önce görseli indir.';
}
function remember(){
    previous=JSON.stringify(draft);
}
function changed(){
    $('result').textContent='';
    save();
    render();
}
function syncCustom(){
    for(const id of catalog.keys()) if(id.startsWith('custom:')) catalog.delete(id);
    for(const d of draft.custom) catalog.set(d.id,d);
}
function load(list){
    const data=read(key());
    catalog=new Map(list.map(d=>[d.id,d]));
    const custom=Array.isArray(data?.custom)?data.custom.filter(d=>typeof d?.id==='string'&&d.id.startsWith('custom:')&&typeof d.name==='string'&&d.name.length<=64).slice(0,60):[];
    draft={...restore(data,[...list,...custom]),custom,quick:data?.quick,skipped:Array.isArray(data?.skipped)?data.skipped:[]};
    syncCustom();
    filter='';previous=null;summary=null;shared=false;
    $('saved').textContent=data?'Bu tarayıcıdan yüklendi.':'Liste bu tarayıcıda saklanır.';
    $('result').textContent='';
    render();
}
function populate(select,label,items){
    select.replaceChildren(...(label?[new Option(label,'')]:[]),...items.map((item,i)=>new Option(item.ad,item.id??i)));
    select.disabled=!items.length;
}
function updateDept(){
    const f=faculties[$('faculty').value];
    populate($('dept'),'Bölüm seç',f?.bolumler||[]);
}
function updatePlans(){
    const b=faculties[$('faculty').value]?.bolumler[$('dept').value];
    populate($('plan'),b?null:'Önce bölüm seç',b?.planlar||[]);
}
async function getJson(url){
    const r=await fetch('mufredat/'+url+'.json');
    if(!r.ok) throw Error('mufredat');
    return r.json();
}
async function selectPlan(){
    const seq=++request;
    const selected=$('plan').value;
    loading=true;
    $('shortcuts').hidden=true;
    $('status').textContent=selected?'Dersler yükleniyor…':'';
    for(const id of ['workspace','personal','add','all','export']) $(id).inert=true;
    try{
        const list=selected?courses(await getJson(selected)):[];
        if(seq!==request) return;
        plan=selected;
        dept=faculties[$('faculty').value]?.bolumler[$('dept').value];
        store('last',plan);
        $('status').textContent='';
        load(list);
        if(plan)track('plan');
    }catch{
        if(seq!==request)return;
        dept=null;plan='';load([]);
        $('status').replaceChildren('Ders planı yüklenemedi. ',button('Tekrar dene',selectPlan));
    }finally{
        if(seq===request){
            loading=false;
            for(const id of ['workspace','personal','add','all','export']) $(id).inert=false;
        }
    }
}
async function init(){
    load([]);
    try{
        faculties=(await getJson('index')).fakulteler;
        populate($('faculty'),'Fakülte seç',faculties);
        const linked=new URLSearchParams(location.search).get('plan');
        const last=linked||read('last');
        const f=faculties.findIndex(f=>f.bolumler.some(b=>b.planlar.some(p=>p.id===last)));
        if(linked&&f<0)$('status').textContent='Bağlantıdaki ders planı bulunamadı. Bölümünü seçebilirsin.';
        if(f>=0&&!modal.open){
            $('faculty').value=f;updateDept();
            $('dept').value=faculties[f].bolumler.findIndex(b=>b.planlar.some(p=>p.id===last));
            updatePlans();$('plan').value=last;
            await selectPlan();
        }
    }catch{
        $('faculty').replaceChildren(new Option('Yüklenemedi',''));
        $('status').replaceChildren('Kendi derslerini ekleyebilirsin. ',button('Tekrar dene',init));
    }
}
function changePlan(){
    if(new URLSearchParams(location.search).has('plan'))history.replaceState(null,'',location.pathname);
    selectPlan();
}
$('faculty').onchange=()=>{updateDept();updatePlans();changePlan();};
$('dept').onchange=()=>{updatePlans();changePlan();};
$('plan').onchange=changePlan;
function place(id,index,before=null){
    if(!catalog.has(id)||shared||loading)return;
    remember();
    draft.skipped=draft.skipped.filter(k=>k!==id);
    move(draft.rows,id,index,before);
    if(index>=0){track('basla');track('elle');}
    changed();
    notice(index<0?'Ders havuza döndü.':levels[index]+' · '+draft.titles[index]+' seviyesine eklendi.');
}
function targetButtons(id){
    const d=catalog.get(id);
    open(d.name);
    const grid=el('div',null,'targets');
    levels.forEach((level,i)=>{
        const b=button(level+' · '+draft.titles[i],()=>{modal.close();place(id,i);});
        b.style.setProperty('--tint',colors[i]);
        b.disabled=draft.rows[i].includes(id);
        grid.append(b);
    });
    content.append(grid);
    if(draft.rows.flat().includes(id)) content.append(button('Havuza geri gönder',()=>{modal.close();place(id,-1);}));
    if(id.startsWith('custom:')) content.append(button('Dersi sil',()=>{
        remember();move(draft.rows,id,-1);
        draft.custom=draft.custom.filter(d=>d.id!==id);
        catalog.delete(id);modal.close();changed();
    }));
}
// Kısa adları büyük tut, uzun kelimeleri mümkün olduğunca bölmeden sığdır.
const measure=document.createElement('canvas').getContext('2d');
const tileSizes=new ResizeObserver(entries=>{
    measure.font='600 16px Poppins, sans-serif';
    for(const {target,contentRect} of entries){
        const longest=Math.max(...target.lastElementChild.textContent.split(/\s+/).map(word=>measure.measureText(word).width));
        const size=Math.max(12,Math.min(16,Math.floor(contentRect.width*16/longest)));
        target.style.fontSize=size+'px';
    }
});
function chip(d,inPool=false){
    const node=button('',shared?()=>distribution(d):()=>targetButtons(d.id),inPool?'course':'chip');
    if(!shared){
        node.dataset.course=d.id;
        const grip=el('span','⠿','grip');
        grip.setAttribute('aria-hidden','true');
        node.append(grip);
    }
    const label=el('span',d.name);
    if(shared){
        node.title=summary.stats.get(d.id).n+' oy';
        node.setAttribute('aria-label',d.name+' · '+node.title+' · Oy dağılımı');
    }
    else if(inPool) label.append(el('small',d.term?[d.code,d.term+'. yarıyıl'].filter(Boolean).join(' · '):'Kendi dersim'));
    node.append(label);
    if(!inPool) tileSizes.observe(node);
    if(inPool) node.append(el('span','＋'));
    return node;
}
function picker(container,target){
    const panel=el('div',null,'picker');
    const form=el('form'),input=el('input');
    input.maxLength=64;input.placeholder='Ders adını yaz';
    input.setAttribute('aria-label','Ders adı');
    const create=el('button','＋ Ekle');create.type='submit';
    form.append(input,create);
    const msg=el('p');msg.setAttribute('role','status');
    const term=el('select');term.setAttribute('aria-label','Yarıyıl filtresi');
    term.add(new Option('Tüm yarıyıllar',''));
    const terms=[...new Set([...catalog.values()].map(d=>d.term).filter(Boolean))].sort((a,b)=>a-b);
    for(const t of terms) term.add(new Option(t+'. yarıyıl',t));
    term.hidden=!terms.length;
    term.value=filter;
    const list=el('div',null,'list');
    function refresh(){
        const scroll=list.scrollTop;
        const ranked=new Set(draft.rows.flat());
        list.replaceChildren();
        for(const d of catalog.values()){
            if(ranked.has(d.id)||(filter&&d.term&&String(d.term)!==filter)) continue;
            const b=chip(d,true);
            if(target!=null){
                delete b.dataset.course;b.querySelector('.grip').remove();
                b.onclick=()=>{place(d.id,target);msg.textContent=d.name+' eklendi.';refresh();};
            }
            list.append(b);
        }
        if(!list.childElementCount) list.append(el('p',!plan?'Bölüm seçerek müfredatı yükleyebilir veya kendi dersini yazabilirsin.':'Bu seçimde sıralanacak ders kalmadı.'));
        list.scrollTop=scroll;
    }
    term.onchange=()=>{filter=term.value;refresh();};
    form.onsubmit=e=>{
        e.preventDefault();
        const name=input.value.trim().replace(/\s+/g,' ');
        if(!name){msg.textContent='Ders adını yaz.';input.focus();return;}
        let d=[...catalog.values()].find(c=>c.name.toLocaleLowerCase('tr')===name.toLocaleLowerCase('tr'));
        if(!d){
            if(draft.custom.length>=60){msg.textContent='En fazla 60 özel ders ekleyebilirsin.';return;}
            remember();
            d={id:'custom:'+crypto.randomUUID(),name};
            catalog.set(d.id,d);
            draft.custom.unshift(d);track('ozel');
            changed();
        }
        input.value='';
        if(target!=null){
            place(d.id,target);msg.textContent=name+' eklendi.';refresh();
        }else targetButtons(d.id);
    };
    panel.append(form,msg,term,list);container.replaceChildren(panel);
    refresh();
}
function selectCourse(target){
    open(target==null?'Ders ekle':levels[target]+' · '+draft.titles[target]);
    picker(content,target);
    if(target!=null) content.append(button('Tamam',()=>modal.close(),'primary'));
}
function render(){
    $('mine').setAttribute('aria-pressed',String(!shared));
    $('all').setAttribute('aria-pressed',String(shared));
    $('personal').hidden=$('pool').hidden=$('add').hidden=shared;
    $('workspace').classList.toggle('wide',shared);
    $('title').textContent=heading(dept?.ad);
    tileSizes.disconnect();
    $('board').replaceChildren();
    const current=state();
    const count=current?.rows.flat().length||0;
    $('shortcuts').hidden=!plan&&!draft.custom.length;
    $('invite').hidden=!plan;
    const round=quickRound(catalog,draft);
    const remaining=round.queue.length;
    $('guide').hidden=shared||!remaining;
    const resume=round.resume||(!round.review&&(count||draft.skipped.length));
    $('guide').querySelector('p').textContent=resume?
        'Sıradaki ders: '+catalog.get(round.queue[0]).name+' · '+remaining+' ders kaldı':
        round.review?'Atladığın dersleri tekrar gözden geçirebilirsin.':
        'Dersler tek tek karşına gelsin. Zorluk seviyesini seç, almadığın dersleri atla.';
    $('quick').textContent=resume?'Hızlı sıralamaya devam et →':
        round.review?'Atladığın dersleri sırala · '+remaining:'Hızlı sıralamaya başla →';
    $('total').textContent=count+' ders';
    $('export').disabled=!count;
    if(!current)return;
    $('help').textContent=shared?'Oy dağılımını görmek için derse dokun. Tüm planlarda en az 3 oy alan dersler ortalamalarına göre sıralanır.':
        plan?'Satırdaki + ile ders ekle. Taşımak için derse dokun veya ⠿ işaretinden sürükle.':'Fakülte ve bölüm seç ya da + ile kendi dersini ekle. Her liste ayrı kaydedilir.';
    if(shared&&!count){
        $('board').append(el('p','Henüz üç oy alan ders yok. Kendi listeni bitirdiğinde oylarını gönderebilirsin.','box'));
        return;
    }
    current.rows.forEach((row,i)=>{
        const lane=el('div',null,'lane');
        lane.dataset.index=i;
        const rank=el('div',null,'rank');
        lane.style.setProperty('--tint',colors[i]);
        rank.append(el('b',levels[i]));
        rank.title=current.titles[i];
        if(current.titles[i]!==names[i])rank.append(el('span',current.titles[i]));
        const slots=el('div',null,'slots');
        for(const id of row)slots.append(chip(catalog.get(id)));

        lane.append(rank,slots);
        if(!shared){
            const plus=button('＋',()=>selectCourse(i),'plus');
            plus.setAttribute('aria-label',levels[i]+' seviyesine ders ekle');
            lane.append(plus);
        }
        $('board').append(lane);
    });
    if(shared)return;
    $('left').textContent=catalog.size-count+' kaldı';
    $('undo').disabled=!previous;
    $('reset').disabled=!count&&!draft.quick&&!draft.skipped.length&&!draft.custom.length&&draft.titles.every((n,i)=>n===names[i]);
    $('contribute').hidden=!plan;
    $('withdraw').hidden=!read(tokenKey());
    $('withdraw').disabled=busy;
    $('submit').disabled=busy||!Object.keys(votes()).length;
    const y=$('library').querySelector('.list')?.scrollTop||0;
    picker($('library'),null);
    $('library').querySelector('.list').scrollTop=y;
}

$('add').onclick=()=>selectCourse(null);
$('undo').onclick=()=>{
    if(!previous)return;
    draft=JSON.parse(previous);previous=null;syncCustom();changed();
};
$('reset').onclick=()=>{
    if(!confirm('Bu taslaktaki sıralama, özel dersler ve seviye adları sıfırlansın mı? Gönderilen oylar korunur.'))return;
    remember();draft={...restore(null,[]),custom:[],skipped:[]};filter='';syncCustom();changed();
};
$('edit').onclick=()=>{
    open('Seviye adları');
    const scroll=el('div',null,'scroll');
    const fields=draft.titles.map((name,i)=>{
        const label=el('label',levels[i]),input=el('input');
        input.maxLength=24;input.value=name;input.placeholder=names[i];
        label.append(input);scroll.append(label);
        return input;
    });
    content.append(scroll,button('Kaydet',()=>{
        remember();draft.titles=fields.map((input,i)=>input.value.trim()||names[i]);
        modal.close();changed();
    },'primary'));
};

function votes(){
    return ballot(draft.rows.map(row=>row.filter(id=>!id.startsWith('custom:'))));
}

function levelBadge(i){
    const badge=el('b',levels[i],'level-badge');
    badge.style.backgroundColor=colors[i];
    return badge;
}

$('quick').onclick=()=>{
    const {queue,offset,review}=quickRound(catalog,draft);
    if(!queue.length)return;
    track('hizli');
    const history=[];
    const show=()=>{
        const i=history.length;
        draft.quick=i<queue.length?{remaining:queue.slice(i),offset:offset+i,review}:null;
        save();
        if(i===queue.length){finish(back);return;}
        const d=catalog.get(queue[i]);
        open('Hızlı sıralama');
        const pane=el('div',null,'scroll quick-pane');
        const progress=el('progress');
        progress.max=offset+queue.length;progress.value=offset+i+1;
        progress.setAttribute('aria-label','Ders sırası');
        const head=el('div',null,'heading');
        head.append(el('p',d.term?[d.code,d.term+'. yarıyıl'].filter(Boolean).join(' · '):'Kendi dersim'),el('span',progress.value+' / '+progress.max));
        const card=el('h3',d.name,'quick-name');
        card.setAttribute('aria-live','polite');
        const options=el('div',null,'targets');
        function choose(to){
            remember();
            track(to<0?'atla':'basla');
            history.push(previous);
            draft.skipped=draft.skipped.filter(id=>id!==d.id);
            if(to<0)draft.skipped.push(d.id);
            else move(draft.rows,d.id,to);
            $('result').textContent='';
            show();
        }
        levels.forEach((level,j)=>{
            const b=button(level+' · '+draft.titles[j],()=>choose(j));
            b.style.setProperty('--tint',colors[j]);options.append(b);
        });
        const nav=el('div',null,'quick-nav');
        const prev=button('← Geri',back);
        prev.disabled=!i;
        nav.append(prev,button('Dersi almadım',()=>choose(-1)));
        const actions=el('div',null,'quick-nav');
        actions.append(button('Ara ver',()=>modal.close()),button('Şimdi bitir',()=>finish(show),'primary'));
        pane.append(head,progress,card,options,nav,actions);
        content.append(pane);
    };
    function back(){
        if(!history.length){show();return;}
        draft=JSON.parse(history.pop());previous=history.at(-1)||null;show();
    }
    modal.addEventListener('close',()=>{if(!shared)render();},{once:true});
    show();
};

function invite(){
    if(!plan)return;
    const url=new URL(location.pathname,location.origin);
    url.searchParams.set('plan',plan);
    open('Planı arkadaşınla paylaş');
    const field=el('input');
    field.value=url.href;field.readOnly=true;field.setAttribute('aria-label','Ders planı bağlantısı');
    field.onfocus=()=>field.select();
    const message=el('p');message.setAttribute('role','status');
    const copy=button('Bağlantıyı kopyala',async()=>{
        try{await navigator.clipboard.writeText(url.href);track('baglanti');message.textContent='Bağlantı kopyalandı.';}
        catch{field.focus();field.select();message.textContent='Seçili bağlantıyı kopyalayabilirsin.';}
    },'primary');
    content.append(el('h3',dept.ad),el('p',$('plan').selectedOptions[0].textContent),
        el('p','Arkadaşın aynı ders planıyla kendi listesini oluşturabilir. Bağlantıda senin sıralaman yer almaz.'),field,copy);
    if(navigator.share)content.append(button('Paylaş',async()=>{
        try{await navigator.share({title:heading(dept.ad),text:dept.ad+' derslerini sen nasıl sıralardın?',url:url.href});track('baglanti');}
        catch(e){if(e.name!=='AbortError')message.textContent='Bağlantıyı kopyalayarak paylaşabilirsin.';}
    }));
    content.append(message);
}
$('invite').onclick=invite;

function distribution(course){
    const stat=summary.stats.get(course.id);
    open(course.name);
    content.append(el('p',stat.n+' oy · Bölüm seviyesi '+levels[Math.round(stat.avg)]));
    if(!Array.isArray(stat.counts)||stat.counts.length!==levels.length){
        content.append(el('p','Oy dağılımı şu an kullanılamıyor.'));return;
    }
    const chart=el('div',null,'scroll');
    stat.counts.forEach((n,i)=>{
        const row=el('div',null,'vote-row');
        const bar=el('div',null,'vote-bar');
        const fill=el('div');
        fill.style.backgroundColor=colors[i];fill.style.width=(100*n/stat.n)+'%';
        bar.append(fill);
        row.append(levelBadge(i),bar,el('span',n+' oy · %'+(100*n/stat.n).toLocaleString('tr-TR',{maximumFractionDigits:1})));
        chart.append(row);
    });
    content.append(chart);
}

function finish(back){
    completed();
    const own=votes();
    const n=Object.keys(own).length;
    open('Sıralaman hazır mı?');
    const scroll=el('div',null,'scroll');
    const total=draft.rows.flat().length;
    scroll.append(el('h3',total+' ders sıraladın'));
    if(n){
        scroll.append(el('p','Onaylarsan '+dept.ad+' için aşağıdaki '+n+' oy gönderilir. Elle yazılan dersler ve seviye adları paylaşılmaz. Bu tarayıcıdaki önceki bölüm oylarının yerini bu liste alır.'));
        draft.rows.forEach((ids,i)=>{
            const text=ids.filter(id=>Object.hasOwn(own,id)).map(id=>catalog.get(id).name).join(' · ');
            if(!text)return;
            const row=el('div',null,'review-row');
            row.append(levelBadge(i),el('span',text));scroll.append(row);
        });
    }else scroll.append(el('p','Karşılaştırma için müfredattan en az bir ders sıralamalısın. Kendi listeni göndermeden de indirebilirsin.'));
    content.append(scroll);
    if(n)content.append(button('Oyları gönder ve karşılaştır',()=>send(false,own),'primary'));
    const nav=el('div',null,'quick-nav');
    if(back)nav.append(button(draft.quick?'Hızlı sıralamaya devam et':'← Geri',back));
    nav.append(button('Listeme dön',()=>modal.close()));
    content.append(nav);
}

function comparisonResult(own,stats){
    const {matches,same,percent}=comparison(own,stats);
    open('Bölümünle karşılaştırma');
    const panel=el('div',null,'scroll');
    panel.append(el('p','Oyların kaydedildi. Karşılaştırma için kendi oyun hariç en az üç oy gerekir.'));
    if(percent==null){
        panel.append(el('h3','Henüz yeterli oy yok'),el('p','Seçtiğin derslere başka öğrenciler de oy verdiğinde tekrar karşılaştırabilirsin.'));
    }else{
        panel.append(el('strong','%'+percent+' uyum','score'),el('p',matches.length+' ortak dersin '+same+' tanesinde bölüm ortalamasına en yakın seviyeyi seçtin.'));
        const differences=matches.filter(r=>r.gap).slice(0,3);
        if(differences.length){
            panel.append(el('h3','En çok ayrıştığın dersler'));
            const head=el('div',null,'diff-row');
            head.append(el('b','Ders'),el('b','Sen'),el('b','Bölüm'));panel.append(head);
            for(const m of differences){
                const line=el('div',null,'diff-row');
                line.append(el('span',catalog.get(m.id).name),levelBadge(m.mine),levelBadge(m.others));
                panel.append(line);
            }
        }
    }
    content.append(panel,button('Bölüm sıralamasını gör',()=>{modal.close();$('all').click();},'primary'),button('Planı arkadaşınla paylaş',invite));
}

async function send(remove,own){
    if(!plan||busy||shared)return;
    if(remove&&!confirm('Bu bölümdeki oyların geri çekilsin mi? Kişisel listen korunur.'))return;
    const token=read(tokenKey())||crypto.randomUUID();
    if(!store(tokenKey(),token)){
        $('result').textContent='Oylarını güncelleyebilmek için tarayıcı depolamasına izin vermelisin.';
        modal.close();return;
    }
    const selected=plan;
    busy=true;
    $('submit').disabled=$('withdraw').disabled=true;
    $('result').textContent='Gönderiliyor…';
    open(remove?'Oyların geri çekiliyor':'Oyların gönderiliyor');
    const seq=generation;
    const active=()=>plan===selected&&seq===generation&&modal.open;
    let saved=false;
    try{
        const {data,error}=await getSupabase().rpc('tier_katki',{p_bolum:department(selected),p_anahtar:token,p_oy:remove?{}:own});
        if(error||data!==true)throw error;
        saved=true;
        track(remove?'geri':'gonder');
        if(remove)store('key:'+department(selected),null);
        if(plan===selected)$('result').textContent=remove?'Oyların geri çekildi.':'Oyların kaydedildi.';
        if(!active())return;
        if(remove){modal.close();return;}
        $('modalTitle').textContent='Bölüm sonuçları yükleniyor…';
        const stats=await getSupabase().rpc('tier_siralama',{p_bolum:department(selected)});
        if(stats.error||!stats.data)throw stats.error;
        if(active())comparisonResult(own,stats.data);
    }catch{
        const message=saved?'Oyların kaydedildi. Karşılaştırma şu anda yüklenemedi.':'İşlem tamamlanamadı. Biraz sonra tekrar dene.';
        if(plan===selected)$('result').textContent=message;
        if(active()){open('İşlem sonucu');content.append(el('p',message));}
    }finally{
        busy=false;$('withdraw').disabled=false;
        if(!shared)render();
    }
}
$('submit').onclick=()=>finish();
$('withdraw').onclick=()=>send(true);

let personalCatalog;
$('mine').onclick=()=>{
    if(!shared)return;
    request++;shared=false;catalog=personalCatalog;render();
};
$('all').onclick=async()=>{
    if(!plan){
        $('status').textContent='Bölüm sıralaması için önce fakülte ve bölüm seç.';
        $( $('faculty').value===''?'faculty':'dept').focus();
        return;
    }
    const seq=++request;
    if(!shared)personalCatalog=catalog;
    track('bolum');
    shared=true;summary=null;render();
    $('help').textContent='Bölüm sıralaması yükleniyor…';
    try{
        const [res,...plans]=await Promise.all([
            getSupabase().rpc('tier_siralama',{p_bolum:department(plan)}),
            ...dept.planlar.filter(p=>p.id!==plan).map(p=>getJson(p.id))
        ]);
        if(seq!==request)return;
        if(res.error||!res.data)throw res.error;
        const combined=new Map();
        for(const d of [...personalCatalog.values(),...plans.flatMap(courses)]){
            if(!d.id.startsWith('custom:')&&!combined.has(d.id))combined.set(d.id,d);
        }
        catalog=combined;
        summary=community([...catalog.values()],res.data);
        render();
    }catch{
        if(seq!==request)return;
        $('help').textContent='Bölüm sıralaması şu an yüklenemedi. Kişisel listeni kullanmaya devam edebilirsin.';
        $('board').replaceChildren(button('Tekrar dene',()=>$('all').click()));
    }
};

// Dokunmatik ekranda yalnızca tutamaç sürüklemeyi başlatır, diğer alanlar kaydırılır.
let drag=null;
document.addEventListener('pointerdown',e=>{
    const item=e.target.closest('[data-course]');
    if(!item||drag||modal.open||shared||loading||e.button!==0||!e.isPrimary)return;
    if(e.pointerType!=='mouse'&&!e.target.closest('.grip'))return;
    drag={item,id:e.pointerId,x:e.clientX,y:e.clientY,course:item.dataset.course};
});
function highlight(){
    if(!drag?.ghost)return;
    const hit=document.elementFromPoint(drag.x,drag.y);
    const target=hit?.closest('.lane,#pool');
    drag.before=hit?.closest('.lane [data-course]')?.dataset.course;
    if(target!==drag.target){
        drag.target?.classList.remove('over');
        drag.target=target;
        target?.classList.add('over');
    }
}
function autoscroll(){
    if(!drag?.ghost)return;
    if(drag.y<65||drag.y>innerHeight-92){
        window.scrollBy({top:drag.y<65?-10:10,behavior:'instant'});
        highlight();
    }
    requestAnimationFrame(autoscroll);
}
document.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!drag.ghost){
        if(Math.hypot(drag.x-e.clientX,drag.y-e.clientY)<7)return;
        drag.item.setPointerCapture(e.pointerId);
        drag.ghost=el('div',catalog.get(drag.course).name,'ghost');
        document.body.append(drag.ghost);requestAnimationFrame(autoscroll);
    }
    drag.x=e.clientX;drag.y=e.clientY;
    drag.ghost.style.left=drag.x+'px';drag.ghost.style.top=drag.y+'px';
    highlight();
});
function endDrag(e){
    if(!drag||e.pointerId!=null&&drag.id!==e.pointerId)return;
    const d=drag;drag=null;
    if(!d.ghost)return;
    d.ghost.remove();d.target?.classList.remove('over');
    const stop=ev=>{ev.preventDefault();ev.stopImmediatePropagation();};
    d.item.addEventListener('click',stop,{capture:true,once:true});
    setTimeout(()=>d.item.removeEventListener('click',stop,true),100);
    if(e.type==='pointerup'&&d.target)place(d.course,d.target.id==='pool'?-1:Number(d.target.dataset.index),d.before);
}
document.addEventListener('pointerup',endDrag);
document.addEventListener('pointercancel',endDrag);
window.addEventListener('blur',endDrag);

$('export').onclick=()=>{
    open('Görseli paylaş');
    const format=el('select'),preview=el('div',null,'preview'),actions=el('div',null,'scroll');
    format.setAttribute('aria-label','Görsel boyutu');
    format.add(new Option('Liste · Otomatik yükseklik','list'));
    format.add(new Option('Hikâye · 1080 × 1920','story'));
    content.append(format,preview,actions);
    format.onchange=async()=>{
        release();
        const seq=generation;
        preview.textContent='Görsel hazırlanıyor…';actions.replaceChildren();
        try{
            const file=await poster(state(),catalog,dept?.ad,shared,format.value==='story');
            if(seq!==generation||!modal.open)return;
            preview.replaceChildren();
            const url=URL.createObjectURL(file);urls.push(url);
            const img=el('img');img.src=url;img.alt='Sıralama önizlemesi';
            preview.append(img);
            const link=el('a','PNG indir');
            link.href=url;link.download=file.name;
            actions.append(button('PNG olarak indir',()=>{link.click();completed();track(format.value==='story'?'hikaye':'liste');},'primary'));
            const files=[file];
            if(navigator.canShare?.({files}))actions.append(button('Paylaş',async()=>{
                try{await navigator.share({files});completed();track('paylas');}
                catch(err){if(err.name!=='AbortError')actions.append(el('p','Paylaşım açılamadı. PNG olarak indirebilirsin.'));}
            }));
        }catch{if(seq===generation)preview.textContent='Görsel oluşturulamadı. Diğer boyutu deneyebilirsin.';}
    };
    format.onchange();
};
track('ziyaret');
if(matchMedia('(max-width: 768px)').matches)track('mobil');
const source=new URLSearchParams(location.search);
if(source.has('plan'))track('davet');
else if(source.get('kaynak')==='hesaplama')track('hesaplama');
init();
