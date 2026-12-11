import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {publishFacebook} from './product-social-facebook.mjs';
import {publishInstagram} from './product-social-instagram.mjs';
import {pinterestToken} from './post-sapiver-prints.mjs';
const env=process.env;
const dir='social/hen-bea-phonics-20261211';
const receipt=dir+'/receipt.json', request=dir+'/request.json';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const destination='https://hen-bea-satpin.netlify.app/books/first-sounds/';
const targetBoard='1038924276479981121';
const title='Free SATPIN Phonics Games and Colouring | Hen & Bea';
const description='Try the free First Sounds page with Hen & Bea. Sound out the word tap, build it with letters, then print a practice or colouring sheet. Four free companion pages to explore.';
const caption="Can they turn t–a–p into ‘tap’? Try it together on Hen & Bea’s free First Sounds page. Say each sound, blend them into a word, then build it on screen. Fancy taking it off screen? Print the practice sheet or colour Hen filling his watering can.\n\nFirst Sounds is one of four free phonics pages at hen-bea-satpin.netlify.app. No account needed to play or print.\n\n#SATPIN #Phonics #EarlyReading #PrintableActivities";
const safeFetch=(url,opts)=>fetch(url,{redirect:'error',signal:AbortSignal.timeout(25000),...opts});
function meta(token){
 return async(path,{method='GET',query={},params={}}={})=>{
  assert.match(path,/^(?:me|\d{4,30})(?:\/(?:photos|posts|media|media_publish))?$/);
  const url=new URL(path,'https://graph.facebook.com/v24.0/');
  for(const [k,v] of Object.entries(query))url.searchParams.set(k,v);
  const form=method==='POST';
  const res=await safeFetch(url,{method,headers:{Authorization:'Bearer '+token,...form&&{'Content-Type':'application/x-www-form-urlencoded'}},...form&&{body:new URLSearchParams(params)}});
  if(!res.ok)throw Error('meta_http_'+res.status);
  return res.json();
 };
}
async function targets(){
 const {META_SYSTEM_TOKEN:system,FB_PAGE_FALLBACK:fallback,FB_PAGE_TARGET:pageId,IG_ACCOUNT_TARGET:igId}=env;
 assert(pageId==='997877693401171'&&/^\d{8,20}$/.test(igId));
 let token=fallback;
 if(system){
  const m=await meta(system)(pageId,{query:{fields:'id,access_token,instagram_business_account'}});
  assert(m.id===pageId&&m.instagram_business_account?.id===igId&&m.access_token);
  token=m.access_token;
 }
 assert(token);
 const graph=meta(token);
 const [p,i]=await Promise.all([graph('me',{query:{fields:'id,instagram_business_account'}}),graph(igId,{query:{fields:'id,username'}})]);
 assert(p.id===pageId&&p.instagram_business_account?.id===igId&&i.id===igId&&i.username.toLowerCase()==='sapiverpress');
 return {graph,pageId,igId};
}
async function pinterest(imageUrl){
 const token=await pinterestToken(safeFetch,env);
 const api=async(path,body)=>{
  const res=await safeFetch('https://api.pinterest.com/v5/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...body&&{body:JSON.stringify(body)}});
  if(!res.ok)throw Error('pinterest_http_'+res.status);
  return res.json();
 };
 const b=await api('boards/'+targetBoard);
 assert(b.id===targetBoard&&b.name==='Sapiver Prints');
 const pin=await api('pins',{board_id:targetBoard,title,description,link:destination,alt_text:'Free phonics to play and print. Hen fills a watering can at a garden tap, with the letters t, a and p below.',media_source:{source_type:'image_url',url:imageUrl,is_standard:true}});
 assert(/^\d+$/.test(pin.id)&&pin.board_id===targetBoard);
 const observed=await api('pins/'+pin.id);
 assert(observed.id===pin.id&&observed.board_id===targetBoard&&observed.title===title&&observed.link===destination);
 return {id:pin.id,url:'https://www.pinterest.com/pin/'+pin.id+'/'};
}
async function run(){
 const commit=git('rev-parse','HEAD');
 assert(env.GITHUB_SHA===commit&&env.GITHUB_RUN_ATTEMPT==='1'&&env.GITHUB_ACTOR_ID==='240132468');
 assert(git('diff','--diff-filter=A','--name-only','HEAD^','HEAD','--',request)===request);
 const req=JSON.parse(fs.readFileSync(request,'utf8'));
 const age=Date.now()-Date.parse(req.requestedAt);
 assert(req.command==='POST_HEN_BEA_FREE_PHONICS_20261211'&&age>=-60e3&&age<30*60e3&&!fs.existsSync(receipt));
 const publicPage=await safeFetch(destination);
 assert(publicPage.ok);
 const html=await publicPage.text();
 assert(html.includes('First Sounds')&&html.includes('Print a colouring sheet')&&html.includes('Build it'));
 let urls={};
 for(const key of ['meta','pin']){
  const path=dir+'/'+key+'.jpg';
  const image=fs.readFileSync(path);
  assert(image[0]===255&&image[1]===216&&sha(image)===req.sha256[key]);
  const url='https://raw.githubusercontent.com/sapiverpress-studio/SapiverPress_comic_public/'+commit+'/'+path;
  const remote=await safeFetch(url);
  assert(remote.ok&&sha(Buffer.from(await remote.arrayBuffer()))===req.sha256[key]);
  urls[key]=url;
 }
 git('fetch','origin','main');
 assert(git('rev-parse','origin/main')===commit);
 const state=Object.fromEntries(['pinterest','facebook','instagram'].map(k=>[k,{status:'reserved'}]));
 function save(message){
  fs.writeFileSync(receipt,JSON.stringify(state,null,2)+'\n');
  git('add','--',receipt); git('commit','-m',message+' [skip ci]');git('push','origin','HEAD:refs/heads/main');
 }
 save('Reserve the approved three-channel free phonics spotlight');
 let accounts,metaFailed=false;
 try{accounts=await targets();}catch{metaFailed=true;}
 let failed=false;
 for(const [name,post] of [
  ['pinterest',()=>pinterest(urls.pin)],
  ['facebook',()=>{if(metaFailed)throw Error('meta_preflight_failed');return publishFacebook({...accounts,caption:caption+'\n\n'+destination,imageUrl:urls.meta});}],
  ['instagram',()=>{if(metaFailed)throw Error('meta_preflight_failed');return publishInstagram({...accounts,caption,imageUrl:urls.meta});}],
 ]){
  try{
   const done=await post();assert(done.id&&done.url);
   state[name]={status:'published',...done};
   console.log('PHONICS_RECEIPT '+name+' '+done.url);
  }catch(e){
   failed=true;
   const safe=/^(?:pinterest_http_\d+|meta_http_\d+|meta_preflight_failed)$/.test(e.message)?e.message:'unverified_provider_result';
   state[name]={status:'check_required',reason:safe};
   console.log('PHONICS_CHECK '+name+' '+safe);
  }
  try{save('Record free phonics spotlight result for '+name);}catch{console.log('PHONICS_RECEIPTS_PUSH_FAILED');failed=true;break;}
 }
 if(failed)process.exitCode=1;
}
run().catch(()=>{console.error('PHONICS_ABORTED_BEFORE_PUBLICATION');process.exitCode=1;});
