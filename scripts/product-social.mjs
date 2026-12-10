import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {scanFacebook,publishFacebook} from './product-social-facebook.mjs';
import {scanInstagram,publishInstagram} from './product-social-instagram.mjs';

const REPO='sapiverpress-studio/SapiverPress_comic_public';
const API='https://graph.facebook.com/v24.0/';
const FEED='https://raw.githubusercontent.com/sapiverpress-studio/SapiverForge/main/data/etsy-public-catalog.json';
const LEDGER='social/product-social/receipts.json';
const ASSETS='social/product-social/assets';
const SATPIN=['4636854573','4636854750','4636853809','4636852344'];
const CHANNELS=['facebook','instagram'];
const KNOWN_PAGE='997877693401171'; // Existing Sapiver Press Page, verified by prior publishing receipts.
const isId=s=>typeof s==='string'&&/^\d{8,20}$/.test(s);
const ensure=(ok,code)=>{if(!ok)throw Error(code);};
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const sha=v=>createHash('sha256').update(v).digest('hex');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();

export function canonicalId(value){
 try{const u=new URL(value);return u.protocol==='https:'&&['www.etsy.com','etsy.com'].includes(u.hostname)&&!u.username&&!u.password&&!u.port?u.pathname.match(/^\/(?:uk\/)?listing\/(\d{8,20})(?:\/|$)/)?.[1]||null:null;}catch{return null;}
}
export function validatedImage(value){
 try{const u=new URL(value);return u.protocol==='https:'&&u.hostname==='i.etsystatic.com'&&!u.username&&!u.password&&!u.port&&/\.jpe?g$/i.test(u.pathname)?u.href:null;}catch{return null;}
}
function checkedLedger(ledger){
 ensure(ledger?.version===1&&ledger.receipts&&typeof ledger.receipts==='object'&&!Array.isArray(ledger.receipts),'invalid_ledger');
 for(const [k,v] of Object.entries(ledger.receipts)){
  ensure(/^(facebook|instagram):\d{8,20}$/.test(k)&&v&&['reserved','published','existing'].includes(v.state),'invalid_receipt');
 }
 return ledger;
}
export function selectMissing({feed,pins,ledger,seen,scope='satpin',limit=4,now=Date.now()}){
 ensure(feed?.schemaVersion===1&&feed.shop==='SapiverPrints'&&Array.isArray(feed.items)&&feed.items.length,'invalid_etsy_feed');
 const lag=now-Date.parse(feed.generatedAt);
 ensure(Number.isFinite(lag)&&lag>=-60000&&lag<=6*3600000,'stale_etsy_feed');
 ensure(pins?.schemaVersion===1&&pins.boardName==='Sapiver Prints'&&pins.byListingId&&!Array.isArray(pins.byListingId),'invalid_pin_receipts');
 checkedLedger(ledger);
 ensure(scope==='satpin'||scope==='all_missing','invalid_scope');
 ensure(Number.isInteger(limit)&&limit>=1&&limit<=4,'invalid_batch_limit');
 const eligible=new Map();
 for(const v of feed.items){
  const id=String(v.id);
  ensure(isId(id)&&canonicalId(v.url)===id&&!eligible.has(id)&&typeof v.title==='string'&&v.title.trim().length>0,'invalid_or_duplicate_product');
  eligible.set(id,{id,title:v.title.trim(),image:validatedImage(v.image),url:'https://www.etsy.com/listing/'+id});
 }
 const ids=scope==='satpin'?SATPIN:[...eligible.keys()].sort((a,b)=>Number(b)-Number(a));
 if(scope==='satpin')ensure(ids.every(id=>eligible.has(id)),'first_four_books_not_all_active');
 const selected=[],reserved=[],alreadyObserved=[];
 for(const id of ids){
  const product=eligible.get(id),pin=pins.byListingId[id];
  if(!isId(pin?.pinId)||canonicalId(pin.link)!==id||!product.image)continue;
  const channels=[];
  for(const channel of CHANNELS){
   const key=channel+':'+id,receipt=ledger.receipts[key],live=seen[channel].get(id);
   if(live&&!['published','existing'].includes(receipt?.state))alreadyObserved.push({key,live});
   if(receipt?.state==='reserved'&&!live)reserved.push(key);
   if(!live&&!receipt)channels.push(channel);
  }
  if(channels.length&&selected.length<limit)selected.push({...product,channels});
 }
 return {selected,reserved,alreadyObserved};
}
const contentById={
 '4636854573':'Start sounding out first words with Hen & Bea. First Sounds pairs short reading and handwriting activities with five colouring scenes, plus phone-friendly practice via the book’s QR.',
 '4636854750':'Practise the next set of SATPIN words with Hen & Bea. Sounds Side by Side mixes word-building, handwriting and five colouring scenes, with phone-friendly practice via the book’s QR.',
 '4636853809':'Build confidence one word at a time. One More Letter gives early readers SATPIN exercises, handwriting practice and five colouring scenes, with more practice via the book’s QR.',
 '4636852344':'Ready for a SATPIN challenge? Word Explorers gives early readers more words to build, read and write, with five colouring scenes and phone-friendly practice via the book’s QR.'
};
function caption(item,channel){
 const hook=contentById[item.id]||item.title+'. From Sapiver Prints.';
 const cta=channel==='facebook'?'See it on Etsy: ':'Find this title in the SapiverPrints Etsy shop. Listing: ';
 return hook+'\n\n'+cta+item.url;
}
async function safeFetch(url,options){return fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000),...options});}
function graphFor(getToken){
 return async(path,{method='GET',query={},params={}}={})=>{
  ensure(/^(?:me|\d{4,30})(?:\/(?:media|media_publish|photos|posts))?$/.test(path),'invalid_meta_route');
  ensure(['GET','POST'].includes(method),'invalid_meta_method');
  const url=new URL(path,API);
  for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
  const res=await safeFetch(url,{method,headers:{Authorization:'Bearer '+getToken(),...(method==='POST'?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(method==='POST'?{body:new URLSearchParams(params)}:{})});
  if(!res.ok){
   let code;try{code=(await res.json()).error?.code;}catch{}
   throw Error('meta_http_'+res.status+(Number.isInteger(code)?'_code_'+code:''));
  }
  return res.json();
 };
}
async function readAccounts(env){
 const {META_SYSTEM_TOKEN:system,FB_PAGE_FALLBACK:fallback,FB_PAGE_TARGET:pageId,IG_ACCOUNT_TARGET:igId}=env;
 ensure(pageId===KNOWN_PAGE&&isId(igId),'meta_target_mismatch');
 let pageToken=fallback||'';
 if(system){
  const response=await graphFor(()=>system)(pageId,{query:{fields:'id,access_token,instagram_business_account'}});
  ensure(response.id===pageId&&response.instagram_business_account?.id===igId&&response.access_token,'meta_target_mismatch');
  pageToken=response.access_token;
 }
 ensure(pageToken,'existing_meta_credentials_unavailable');
 const graph=graphFor(()=>pageToken);
 const [page,ig]=await Promise.all([graph('me',{query:{fields:'id,instagram_business_account'}}),graph(igId,{query:{fields:'id,username'}})]);
 ensure(page.id===pageId&&page.instagram_business_account?.id===igId&&ig.id===igId&&typeof ig.username==='string','meta_target_mismatch');
 return {graph,pageId,igId};
}
function writeLedger(ledger,message){
 fs.mkdirSync('social/product-social',{recursive:true});
 fs.writeFileSync(LEDGER,JSON.stringify(ledger,null,2)+'\n');
 persist([LEDGER],message);
}
function persist(files,message){
 git('add','--',...files);
 git('commit','-m',message+' [skip ci]');
 // Fail closed. A local write-ahead reservation is never enough to start a Meta write.
 git('push','origin','HEAD:refs/heads/main');
}
async function prepareImage(item){
 const res=await safeFetch(item.image);
 ensure(res.ok&&/^image\/jpeg(?:;|$)/i.test(res.headers.get('content-type')||''),'invalid_public_jpeg');
 const source=Buffer.from(await res.arrayBuffer());
 ensure(source.length>1000&&source.length<=8*1024*1024&&source[0]===255&&source[1]===216,'invalid_public_jpeg');
 const stem='/tmp/etsy-social-'+item.id+'-'+process.pid;
 const inFile=stem+'-source.jpg',outFile=stem+'-photo.jpg';
 fs.writeFileSync(inFile,source);
 try{
  // Fit on a 4:5 canvas; do not crop a workbook cover or the artwork.
  const converter=process.env.SOCIAL_MAGICK==='convert'?'convert':'magick';
  execFileSync(converter,[inFile,'-auto-orient','-strip','-colorspace','sRGB','-resize','1024x1280','-background','#ffffff','-gravity','center','-extent','1080x1350','-quality','89',outFile],{stdio:'ignore',timeout:25000});
  const bytes=fs.readFileSync(outFile);
  ensure(bytes.length>1000&&bytes.length<8*1024*1024,'invalid_prepared_jpeg');
  return bytes;
 }finally{for(const p of [inFile,outFile])fs.rmSync(p,{force:true});}
}
async function stageImages(items){
 const urls=new Map(),paths=[];
 fs.mkdirSync(ASSETS,{recursive:true});
 for(const item of items){
  const bytes=await prepareImage(item),target=ASSETS+'/'+item.id+'-'+sha(bytes).slice(0,16)+'.jpg';
  if(!fs.existsSync(target)){fs.writeFileSync(target,bytes);paths.push(target);}
  else ensure(sha(fs.readFileSync(target))===sha(bytes),'asset_hash_collision');
  urls.set(item.id,{target,hash:sha(bytes)});
 }
 if(paths.length)persist(paths,'Stage approved Etsy product images for Meta');
 const commit=git('rev-parse','HEAD');
 for(const [id,asset] of urls){
  const url='https://raw.githubusercontent.com/'+REPO+'/'+commit+'/'+asset.target;
  let verified=false;
  for(let i=0;i<3&&!verified;i++){
   const res=await safeFetch(url);
   if(res.ok){verified=sha(Buffer.from(await res.arrayBuffer()))===asset.hash;break;}
   if(res.status!==404)break;
   await new Promise(resolve=>setTimeout(resolve,1500));
  }
  ensure(verified,'published_image_not_yet_verified'); urls.set(id,url);
 }
 return urls;
}
function safeReceipt(value){
 ensure(typeof value?.id==='string'&&/^\d+(?:_\d+)?$/.test(value.id),'meta_post_id_not_verified');
 const url=typeof value.url==='string'&&/^https:\/\/www\.(?:facebook|instagram)\.com\//.test(value.url)?value.url:null;
 return {id:value.id,...(url?{url}:{})};
}
function report(v){
 console.log('PRODUCT_SOCIAL '+JSON.stringify(v));
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'\n```json\n'+JSON.stringify(v,null,2)+'\n```\n');
}
export async function run(env=process.env){
 const mode=env.SOCIAL_MODE||'plan',scope=env.SOCIAL_SCOPE||'satpin';
 ensure(mode==='plan'||mode==='publish','invalid_mode');
 if(mode==='publish')ensure(env.SOCIAL_CONFIRM==='PUBLISH_PRODUCTS'&&env.GITHUB_REPOSITORY===REPO&&env.GITHUB_REF==='refs/heads/main'&&String(env.GITHUB_RUN_ATTEMPT)==='1','explicit_product_approval_required');
 const [accounts,response]=await Promise.all([readAccounts(env),safeFetch(FEED)]);
 ensure(response.ok,'etsy_feed_unavailable');
 const feed=await response.json(),pins=json('social/sapiver-prints/pinterest-receipts.json');
 const ledger=checkedLedger(fs.existsSync(LEDGER)?json(LEDGER):{version:1,receipts:{}});
 const [facebook,instagram]=await Promise.all([scanFacebook(accounts),scanInstagram(accounts)]);
 const plan=selectMissing({feed,pins,ledger,seen:{facebook,instagram},scope});
 const out={mode,scope,active:feed.items.length,existingFound:plan.alreadyObserved.length,reservedNeedsReview:plan.reserved,selected:plan.selected.map(p=>({id:p.id,title:p.title,channels:p.channels}))};
 if(mode==='plan'){
  for(const item of plan.selected)await prepareImage(item);
  report({...out,metaReadback:'page_and_professional_account_verified',checkedImages:plan.selected.length,publicPosts:0});return;
 }
 for(const {key,live} of plan.alreadyObserved)ledger.receipts[key]={state:'existing',...safeReceipt(live),at:new Date().toISOString()};
 if(plan.alreadyObserved.length)writeLedger(ledger,'Record existing Etsy product social posts');
 if(!plan.selected.length){report({...out,published:[]});return;}
 const urls=await stageImages(plan.selected),published=[],failed=[];
 for(const product of plan.selected)for(const channel of product.channels){
  const key=channel+':'+product.id;
  ledger.receipts[key]={state:'reserved',at:new Date().toISOString(),run:env.GITHUB_RUN_ID};
  writeLedger(ledger,'Reserve '+channel+' product publication '+product.id);
  try{
   const result=await (channel==='facebook'?publishFacebook:publishInstagram)({...accounts,caption:caption(product,channel),imageUrl:urls.get(product.id)});
   ledger.receipts[key]={state:'published',...safeReceipt(result),at:new Date().toISOString()};
  }catch(e){
   const reason=String(e.message).match(/^(?:meta_http_\d+(?:_code_\d+)?|[a-z_]{3,80})$/)?.[0]||'provider_result_unverified';
   failed.push({key,reason});continue; // Keep reservation; a lost provider response can never cause an automatic duplicate.
  }
  writeLedger(ledger,'Save '+channel+' product publication '+product.id);
  published.push({key,...ledger.receipts[key]});
 }
 report({...out,published,failed});
 if(failed.length||plan.reserved.length)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run().catch(e=>{
 const reason=String(e.message).match(/^(?:meta_http_\d+(?:_code_\d+)?|[a-z_]{3,80})$/)?.[0]||'product_social_step_failed';
 console.error('::error::'+reason);process.exitCode=1;
});
