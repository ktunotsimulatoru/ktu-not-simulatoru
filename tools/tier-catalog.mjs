import fs from 'node:fs';
import {courses,department} from '../src/scripts/modules/tier-core.mjs';
const read=id=>JSON.parse(fs.readFileSync('public/mufredat/'+id+'.json','utf8'));
const entries=read('index').fakulteler.flatMap(f=>f.bolumler.map(b=>{
    const key=department(b.planlar[0].id);
    const ids=new Set(b.planlar.flatMap(p=>courses(read(p.id)).map(c=>c.id)));
    if (!ids.size || b.planlar.some(p=>department(p.id)!==key)) throw Error(key);
    return [key,[...ids].sort()];
}));
const quote=v=>"'"+v.replaceAll("'","''")+"'";
console.log('insert into public.tier_katalog(bolum,dersler) values');
console.log(entries.map(([key,ids])=>'('+quote(key)+','+quote(JSON.stringify(ids))+'::jsonb)').join(',\n'));
console.log('on conflict(bolum) do update set dersler=excluded.dersler;');
