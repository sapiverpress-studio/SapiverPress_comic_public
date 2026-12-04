// Approved paperback Pins only. Reuse the existing Sapiver Prints board and token rotation.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {pinterestToken,BOARD_NAME,boardForPrints} from './post-sapiver-prints.mjs';
const ORIGIN='https://suite.sapiverpress.co.uk',API='https://api.pinterest.com/v5';
export const FEED=ORIGIN+'/api/book-launch-feed',STATE='social/hen-bea-books/pinterest-receipts.json';
const BOOK=/^hb-[a-f0-9]{32}$/,PIN=/^\d+$/;
const linkFor=id=>ORIGIN+'/activity-books/?book='+id;
const imageFor=id=>ORIGIN+'/activity-books/'+id+'/pages/00.jpg';
export function validateFeed(feed,now=Date.now()){
 const date=Date.parse(feed?.generatedAt);
 if(feed?.schemaVersion!==1||!Array.isArray(feed.items)||feed.items.length>1000||!Number.isFinite(date)||Math.abs(now-date)>300000)throw Error('Invalid or stale paperback feed');
 const seen=new Set();
 return feed.items.map(i=>{
  if(!BOOK.test(i?.bookId||'')||seen.has(i.bookId)||i.link!==linkFor(i.bookId)||i.image!==imageFor(i.bookId)||typeof i.title!=='string'||!i.title.trim()||i.title.length>100||typeof i.description!=='string'||!i.description.startsWith('Ad — ')||i.description.length>490||typeof i.altText!=='string'||!i.altText.trim()||i.altText.length>500)throw Error('Invalid paperback Pin metadata');
  seen.add(i.bookId);return i;
 });
}
async function api(fetchImpl,token,route,options={}){
 const r=await fetchImpl(API+route,{...options,redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('Pinterest API HTTP '+r.status);
 return r.json();
}
async function existingPins(fetchImpl,token,boardId){
 let bookmark='',out=new Map();
 for(let p=0;p<20;p++){
  const qs=new URLSearchParams({page_size:'100'});if(bookmark)qs.set('bookmark',bookmark);
  const data=await api(fetchImpl,token,'/boards/'+boardId+'/pins?'+qs);
  if(!Array.isArray(data.items))throw Error('Incomplete Pinterest board scan');
  for(const pin of data.items){
   const m=/^https:\/\/suite\.sapiverpress\.co\.uk\/activity-books\/\?book=(hb-[a-f0-9]{32})$/.exec(pin.link||'');
   if(m&&PIN.test(String(pin.id||'')))out.set(m[1],String(pin.id));
  }
  bookmark=data.bookmark||'';if(!bookmark)return out;
 }
 throw Error('Pinterest board scan incomplete: refusing duplicates');
}
export async function runBookPublisher({fetchImpl=fetch,env=process.env,now=Date.now(),stateFile=STATE}={}){
 const target=env.BOOK_PIN_TARGET||'';
 if(target&&!BOOK.test(target))throw Error('Invalid requested paperback ID');
 const res=await fetchImpl(FEED,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
 // Deploy order is independent; no work until the new endpoint exists.
 if(res.status===404)return {phase:'feed_not_installed',created:0};
 if(!res.ok)throw Error('Paperback feed HTTP '+res.status);
 const items=validateFeed(await res.json(),now);
 let state;
 try{state=JSON.parse(await fs.readFile(stateFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;state={schemaVersion:1,boardName:BOARD_NAME,byBookId:{}};}
 if(state.schemaVersion!==1||state.boardName!==BOARD_NAME||!state.byBookId||typeof state.byBookId!=='object'||Array.isArray(state.byBookId))throw Error('Invalid paperback receipts');
 for(const [id,r] of Object.entries(state.byBookId))if(!BOOK.test(id)||!PIN.test(r?.pinId||'')||r.link!==linkFor(id))throw Error('Invalid saved paperback receipt');
 const pending=items.filter(i=>!state.byBookId[i.bookId]&&(!target||i.bookId===target));
 if(target&&!items.some(i=>i.bookId===target))return {phase:'target_not_approved',created:0};
 if(!pending.length)return {phase:'up_to_date',created:0};
 // Confirm the actual customer landing page includes exactly this book and its affiliate button.
 // Fetch before touching Pinterest credentials. A wrong or unavailable destination cannot be posted.
 const i=pending[0];
 const page=await fetchImpl(i.link,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
 if(!page.ok)throw Error('Book library landing page unavailable');
 const html=await page.text(),cards=[...html.matchAll(/data-book-id="(hb-[a-f0-9]{32})"/g)].map(m=>m[1]);
 if(cards.length!==1||cards[0]!==i.bookId||!html.includes('Buy paperback on Amazon UK')||!html.includes('Ad · Amazon affiliate link')||!html.includes('tag=sapiverpres03-21'))throw Error('Library landing page does not contain the exact approved paperback');
 const token=await pinterestToken(fetchImpl,env),board=await boardForPrints(fetchImpl,token);
 if(!PIN.test(String(board.id)))throw Error('Invalid board identity');
 const remote=await existingPins(fetchImpl,token,board.id);
 let pinId=remote.get(i.bookId),created=0;
 if(!pinId){
  const payload={board_id:board.id,title:i.title,description:i.description,alt_text:i.altText,link:i.link,media_source:{source_type:'image_url',url:i.image,is_standard:true}};
  const made=await api(fetchImpl,token,'/pins',{method:'POST',body:JSON.stringify(payload)});
  if(!PIN.test(String(made?.id||'')))throw Error('Pinterest did not return a valid Pin ID');
  pinId=String(made.id);created=1;
 }
 const actual=await api(fetchImpl,token,'/pins/'+pinId);
 if(String(actual?.id)!==pinId||String(actual.board_id)!==String(board.id)||actual.link!==i.link)throw Error('Pinterest Pin readback mismatch; inspect before retry');
 state.byBookId[i.bookId]={pinId,boardId:String(board.id),link:i.link,postedAt:new Date(now).toISOString(),origin:created?'created':'recovered'};
 await fs.mkdir(path.dirname(stateFile),{recursive:true});await fs.writeFile(stateFile,JSON.stringify(state,null,2)+'\n');
 console.log('Verified paperback Pin '+pinId+' for '+i.bookId);
 return {phase:'verified',created,pending:pending.length-1};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)runBookPublisher().then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error('Paperback Pin publishing stopped: '+e.message);process.exitCode=1;});
