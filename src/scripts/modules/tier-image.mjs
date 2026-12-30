import {levels,colors,names,heading} from './tier-core.mjs';

// Çok uzun tek kelimeleri de kesmeden, ölçülen genişliğe göre sar.
function wrap(ctx,text,width) {
    const lines=[];
    let line='';
    for(const word of text.trim().split(/\s+/)){
        const next=line?line+' '+word:word;
        if(ctx.measureText(next).width<=width){line=next;continue;}
        if(line) lines.push(line);
        line='';
        for(const c of word){
            if(line && ctx.measureText(line+c).width>width){lines.push(line);line='';}
            line+=c;
        }
    }
    if(line) lines.push(line);
    return lines;
}

// Aynı seviyedeki derslerin sırasını koru. Örneğin 9 dersi 4+4+1 yerine 3+3+3 diz.
export function splitTier(row,columns){
    const lines=[];
    for(let offset=0;offset<row.length;){
        const remaining=row.length-offset;
        const count=Math.ceil(remaining/Math.ceil(remaining/columns));
        lines.push(row.slice(offset,offset+count));
        offset+=count;
    }
    return lines;
}

export async function poster({rows,titles},catalog,department,shared,story){
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    const font=(size,weight=700)=>{ctx.font=weight+' '+size+'px Poppins, sans-serif';};
    await Promise.all([600,700].map(w=>document.fonts.load(w+' 30px Poppins','KTÜ öğrenci'))).catch(()=>{});
    const title=heading(department);
    font(56);
    const size=Math.max(40,Math.min(56,Math.floor(56*984/ctx.measureText(title).width)));
    font(size);
    const headingLines=wrap(ctx,title,990);
    const count=rows.flat().length;
    const dense=count>24;
    const start=(story?180:130)+(headingLines.length-1)*62;
    const available=1920-start-144;
    const rankWidth=dense?120:166;
    const left=28, gap=3;
    const x0=left+rankWidth+gap;
    const width=1080-left-x0;
    font(22);
    const labels=titles.map((t,i)=>t===names[i]?[]:wrap(ctx,t,rankWidth-12));

    // Ölçüleri bir kez al. Hikâye boyutunda en büyük okunabilir düzeni ara.
    font(32,600);
    const courses=new Map(rows.flat().map(id=>{
        const text=catalog.get(id).name.trim();
        const parts=text.split(/\s+/);
        const last=text.match(/\S+\s*[-–]\s*(?:I{1,3}|IV|V|VI{1,3})$/u);
        const longest=Math.max(...parts.map(word=>ctx.measureText(word).width));
        return [id,{text,longest,tail:last?.[0],length:ctx.measureText(text).width}];
    }));
    function layout(columns,base){
        let total=gap;
        let score=0;
        const tiers=rows.map((row,i)=>{
            const lines=splitTier(row,columns).map(ids=>{
                // Tüm satırlar aynı ızgarada. Boş sütunları en uzun adlara ver.
                const stride=(width+gap)/columns;
                const spans=ids.map(()=>1);
                for(let extra=columns-ids.length;extra>0;extra--){
                    const weights=ids.map((id,j)=>courses.get(id).length/spans[j]);
                    spans[weights.indexOf(Math.max(...weights))]++;
                }
                let column=0;
                const items=ids.map((id,j)=>{
                    const {text,longest,tail}=courses.get(id);
                    const x=column*stride,w=spans[j]*stride-gap;
                    column+=spans[j];
                    const textWidth=w-Math.max(10,base*.55);
                    const limit=Math.floor(base*.66);
                    let fontSize=Math.max(limit,Math.min(base,Math.floor(32*textWidth/longest)));
                    font(fontSize,600);
                    let words=wrap(ctx,text,textWidth);
                    if(tail){
                        const fit=Math.floor(fontSize*textWidth/ctx.measureText(tail).width);
                        if(fit>=limit){
                            fontSize=Math.min(fontSize,fit);
                            font(fontSize,600);
                            words=wrap(ctx,text.slice(0,-tail.length),textWidth);
                            if(words.length && ctx.measureText(words.at(-1)+' '+tail).width<=textWidth)words[words.length-1]+=' '+tail;
                            else words.push(tail);
                        }else{
                            const suffix=text.match(/[-–]\s*[IV]+$/u)[0];
                            words=wrap(ctx,text.slice(0,-suffix.length),textWidth);
                            if(ctx.measureText(words.at(-1)+' '+suffix).width<=textWidth)words[words.length-1]+=' '+suffix;
                            else words.push(suffix);
                        }
                    }
                    score+=fontSize;
                    return {words,fontSize,step:Math.ceil(fontSize*1.18),x,w};
                });
                const height=Math.max(base*2.65,...items.map(a=>a.words.length*a.step))+Math.ceil(base*.7);
                return {items,height};
            });
            const h=Math.max(70+labels[i].length*28,Math.ceil(base*3.35),lines.reduce((sum,l)=>sum+l.height+gap,0)-gap);
            total+=h+gap;
            return {lines,h};
        });
        return {tiers,total,score:score/Math.max(1,columns/4)};
    }
    const maxRow=Math.max(...rows.map(r=>r.length));
    const columns=maxRow<=2?2:dense?4:3;
    const base=columns===2?46:columns===3?38:32;
    let best=layout(columns,base);
    if(story && best.total>available){
        best=null;
        for(let cols=3;cols<=6;cols++){
            let low=5,high=base;
            while(low<=high){
                const mid=Math.floor((low+high)/2);
                const candidate=layout(cols,mid);
                if(candidate.total<=available){
                    if(!best || candidate.score>best.score)best=candidate;
                    low=mid+1;
                }else high=mid-1;
            }
        }
        if(!best)throw Error('Hikâye boyutuna sığmıyor.');
    }

    const {tiers,total}=best;
    const extra=story?Math.min(68,Math.floor((available-total)/tiers.length)):0;
    const boardHeight=total+tiers.length*extra;
    const H=story?1920:Math.ceil(start+boardHeight+114);
    // Normal PNG uzun listelerde büyür. Mobil tarayıcılarda tuval sınırını aşma.
    const scale=story?1:Math.min(1.5,4096/H);
    canvas.width=Math.round(1080*scale);
    canvas.height=Math.round(H*scale);
    ctx.scale(canvas.width/1080,canvas.height/H);
    function box(x,y,w,h,color){
        ctx.fillStyle=color;
        ctx.fillRect(x,y,w,h);
    }
    function write(text,x,y,size,color,align='center',weight=700){
        font(size,weight);ctx.textBaseline='middle';ctx.textAlign=align;
        ctx.fillStyle=color;ctx.fillText(text,x,y);
    }
    box(0,0,1080,H,'#101010');
    let y=start+(story?(available-boardHeight)/2:0);
    headingLines.forEach((line,i)=>write(line,540,y-66-(headingLines.length-1-i)*62,size,'white'));
    box(left-gap,y-gap,1080-2*left+2*gap,boardHeight,'black');
    tiers.forEach(({lines,h},i)=>{
        const height=h+extra;
        const center=y+height/2;
        const x=left+rankWidth/2;
        box(left,y,rankWidth,height,colors[i]);
        box(x0,y,width,height,'#1a1a1a');
        write(levels[i],x,center-14*labels[i].length,52,'black','center',400);
        labels[i].forEach((line,k)=>write(line,x,center-14*labels[i].length+43+k*28,22,'black'));
        let offset=y;
        const fill=(height+gap-lines.reduce((n,l)=>n+l.height+gap,0))/(lines.length||1);
        for(const line of lines){
            const tileHeight=line.height+fill;
            line.items.forEach(item=>{
                const tileX=x0+item.x;
                const w=item.w;
                box(tileX,offset,w,tileHeight,'#f2f2f2');
                item.words.forEach((word,k)=>write(word,tileX+w/2,offset+tileHeight/2+(k-(item.words.length-1)/2)*item.step,item.fontSize,'#151515','center',600));
            });
            offset+=tileHeight+gap;
        }
        y+=height+gap;
    });
    write('ktunotsimulatoru.com',left,y+55,29,'#ededed','left');
    write((shared?'Bölüm sıralaması · ':'')+count+' ders',1080-left,y+55,27,'#bdbdbd','right',600);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw Error('png');
    return new File([blob],story?'ktu-ders-hikaye.png':'ktu-ders-tier-list.png',{type:'image/png'});
}
