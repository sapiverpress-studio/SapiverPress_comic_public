import {pinterestToken} from './post-sapiver-prints.mjs';
const token=await pinterestToken(fetch,process.env);
const base='https://api.pinterest.com/v5';
async function list(route){let all=[],book='';for(let i=0;i<100;i++){let q=new URLSearchParams({page_size:'100'});if(book)q.set('bookmark',book);const r=await fetch(base+route+'?'+q,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('Pinterest list HTTP '+r.status+' '+route.split('/').at(-1));let j=await r.json();if(!Array.isArray(j.items))throw Error('Unexpected page');all.push(...j.items);book=j.bookmark||'';if(!book)return all}throw Error('Pagination incomplete')}
const extract=s=>{let arr=[];for(const raw of String(s||'').match(/https?:\/\/[^\s<>"']+/g)||[]){try{let u=new URL(raw.replace(/[),.;]+$/,''));if(/(^|\.)amazon\.(co\.uk|com|de|fr|es|it|ca)$|(^|\.)amzn\.(to|eu)$|^a\.co$|^link\.amazon$/i.test(u.hostname)){arr.push({url:u.origin+u.pathname,tag:u.searchParams.getAll('tag')})}}catch{}}return arr};
const boards=await list('/boards');let total=0,all=[];
for(let b of boards){let pins=await list('/boards/'+b.id+'/pins');total+=pins.length;for(let p of pins){let targets=extract(p.link),desc=extract(p.description);if(targets.length||desc.length){all.push({id:String(p.id),board:b.name,title:String(p.title||'').slice(0,130),owner:p.is_owner??null,targets,descriptionLinks:desc});}}
}
console.log('PINTEREST_AUDIT '+JSON.stringify({boards:boards.length,pins:total,relevant:all}));