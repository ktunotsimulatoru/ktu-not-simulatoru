const levels = ['S','A','B','C','D','E'];
const names = ['Kâbus','Çok zor','Zor','Orta','Kolay','Bedava'];
const colors = ['#ff7f7f','#ffbf7f','#ffdf7f','#ffff7f','#bfff7f','#7fff7f'];
const department = plan => plan.split('--').slice(0,2).join('--');
const heading = name => name ? 'KTÜ ' + name : 'KTÜ Ders Sıralaması';

// Aynı bölümün farklı müfredatlarında ortak kodları birleştir.
// Kod içermeyen planlarda ders adına, genel seçmeli havuzlarında öğrencinin kendi listesine güven.
function courses(plan) {
    const seen = new Map();
    for (const term of plan.yariyillar) for (const d of term.d) {
        if (!d.a || d.s) continue;
        const id = d.k || '@' + d.a.trim().toLocaleUpperCase('tr').replace(/\s+/g,' ');
        if (!seen.has(id)) seen.set(id,{id, name:d.a, code:d.k || '', term:term.y});
    }
    return [...seen.values()];
}
function restore(data, list) {
    const valid = new Set(list.map(d=>d.id));
    const rows = levels.map((_,i)=>Array.isArray(data?.rows?.[i])
        ? data.rows[i].filter(id=>valid.delete(id)) : []);
    const titles = names.map((name,i)=>typeof data?.titles?.[i]==='string'
        ? data.titles[i].trim().slice(0,24) || name : name);
    return {rows,titles};
}
function move(rows,id,to,before=null) {
    if (id === before) return;
    for (const row of rows) {
        const pos=row.indexOf(id);
        if (pos>=0) row.splice(pos,1);
    }
    if (to<0) return;
    const at=rows[to].indexOf(before);
    if (at<0) rows[to].push(id);
    else rows[to].splice(at,0,id);
}
function ballot(rows) {
    return Object.fromEntries(rows.flatMap((row,i)=>row.map(id=>[id,i])));
}
function community(list,summary) {
    const rows=levels.map(()=>[]);
    const stats=new Map();
    for(const course of list) {
        const v=summary?.[course.id];
        if (!v || v.n<3 || !Number.isFinite(v.avg) || v.avg<0 || v.avg>5) continue;
        rows[Math.round(v.avg)].push(course.id);
        stats.set(course.id,v);
    }
    for(const row of rows) row.sort((a,b)=>stats.get(a).avg-stats.get(b).avg || stats.get(b).n-stats.get(a).n);
    return {rows,titles:names,stats};
}

function comparison(own,stats) {
    const matches=[];
    for(const [id,mine] of Object.entries(own)){
        const stat=stats?.[id];
        // Gönderim sonrası toplamdan kendi oyunu çıkar. En az üç başka oy gerekli.
        if(!stat || stat.n<4 || !Number.isFinite(stat.avg))continue;
        const others=Math.round((Math.round(stat.n*stat.avg)-mine)/(stat.n-1));
        if(others<0||others>5)continue;
        matches.push({id,mine,others,gap:Math.abs(mine-others)});
    }
    matches.sort((a,b)=>b.gap-a.gap);
    const same=matches.filter(m=>!m.gap).length;
    return {matches,same,percent:matches.length?Math.round(100*same/matches.length):null};
}
// Yarım kalan turda "Dersi almadım" denilenleri yeniden sorma.
export function quickRound(catalog,draft){
    const placed=new Set(draft.rows.flat());
    const pending=[...catalog.keys()].filter(id=>!placed.has(id));
    const skipped=new Set(draft.skipped);
    const fresh=pending.filter(id=>!skipped.has(id));
    const pool=fresh.length?fresh:pending;
    const saved=draft.quick;
    const resume=Array.isArray(saved?.remaining)&&saved.review===(!fresh.length);
    const allowed=new Set(pool);
    const rest=resume?saved.remaining.filter(id=>allowed.delete(id)):[];
    if(rest.length){
        if(fresh.length)rest.push(...allowed);
        const offset=Number.isInteger(saved.offset)?Math.max(0,Math.min(saved.offset,catalog.size-rest.length)):0;
        return {queue:rest,offset,review:saved.review,resume:true};
    }
    return {queue:pool,offset:0,review:!fresh.length,resume:false};
}

export { levels, names, colors, department, heading, courses, restore, move, ballot, community, comparison };
