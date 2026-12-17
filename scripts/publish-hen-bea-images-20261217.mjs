import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pinterestToken} from './post-sapiver-prints.mjs';
const env=process.env;
let destination,title,description,caption;
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const targetBoard='1038924276479981121';
const safeFetch=(url,opts)=>fetch(url,{redirect:'error',signal:AbortSignal.timeout(25000),...opts});
function meta(token){
 return async(path,{method='GET',query={},params={}}={})=>{
  assert.match(path,/^(?:me|\d{4,30}(?:_\d{4,30})?)(?:\/(?:photos|feed|posts|media|media_publish))?$/);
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
 return {graph,pageId,igId,token};
}
async function pinterest(imageUrl,getToken){
 const token=await getToken();
 const api=async(path,body)=>{
  const res=await safeFetch('https://api.pinterest.com/v5/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...body&&{body:JSON.stringify(body)}});
  if(!res.ok)throw Error('pinterest_http_'+res.status);
  return res.json();
 };
 const b=await api('boards/'+targetBoard);
 assert(b.id===targetBoard&&b.name==='Sapiver Prints');
 const pin=await api('pins',{board_id:targetBoard,title,description,link:destination,alt_text:title,media_source:{source_type:'image_url',url:imageUrl,is_standard:true}});
 assert(/^\d+$/.test(pin.id)&&pin.board_id===targetBoard);
 const observed=await api('pins/'+pin.id);
 assert(observed.id===pin.id&&observed.board_id===targetBoard&&observed.link===destination);
 return {id:pin.id,url:'https://www.pinterest.com/pin/'+pin.id+'/'};
}
async function facebook({graph,pageId},slides){
 const attached=[];
 for(const url of slides){
  const image=await graphPost(graph,pageId+'/photos',{url,published:'false'});
  assert(digits(image.id)); attached.push({media_fbid:image.id});
 }
 const result=await graphPost(graph,pageId+'/feed',{message:caption,attached_media:JSON.stringify(attached)});
 assert(digits(result.id)&&result.id.startsWith(pageId+'_'));
 const observed=await graph(result.id,{query:{fields:'id,permalink_url,is_published'}});
 assert(observed.id===result.id && observed.is_published===true && /^https:\/\/(?:www\.)?facebook\.com\//.test(observed.permalink_url));
 return {id:result.id,url:observed.permalink_url};
}
async function instagram({graph,igId},slides){
 const ids=[];
 for(const url of slides){
  const child=await graphPost(graph,igId+'/media',{image_url:url,is_carousel_item:'true'});
  assert(digits(child.id)); ids.push(child.id);
 }
 async function wait(id){
  let ready=false;
  for(let attempt=0;attempt<15;attempt++){
   const status=(await graph(id,{query:{fields:'status_code'}})).status_code;
   if(status==='FINISHED'){ready=true;break;}
   assert(status==='IN_PROGRESS');
   await new Promise(r=>setTimeout(r,2000));
  }
  assert(ready);
 }
 for(const id of ids)await wait(id);
 const container=await graphPost(graph,igId+'/media',{media_type:'CAROUSEL',children:ids.join(','),caption:caption});
 assert(digits(container.id));
 await wait(container.id);
 const result=await graphPost(graph,igId+'/media_publish',{creation_id:container.id});
 assert(digits(result.id));
 const observed=await graph(result.id,{query:{fields:'id,media_type,permalink'}});
 assert(observed.id===result.id && observed.media_type==='CAROUSEL_ALBUM' && /^https:\/\/www\.instagram\.com\/p\//.test(observed.permalink));
 return {id:result.id,url:observed.permalink};
}

const digits=s=>/^\d+(?:_\d+)?$/.test(String(s||''));
const graphPost=(graph,path,params)=>graph(path,{method:'POST',params});
const date='2026-12-17';
const origin='https://suite.sapiverpress.co.uk';
const root='social/hen-bea-images/'+date;
const campaigns={
 phonics:['phonics/sounds-side-by-side'],
 activity:['activity/woodland-tracks','activity/float-or-sink']
};
const files=['01.jpg','02.jpg','03.jpg','04.jpg','pin.jpg'];
const channels=['facebook','instagram','pinterest'];
const paths=role=>campaigns[role].map(path=>origin+'/shop/'+path+'/');
function validate(req,role){
 assert(campaigns[role] && req.campaign===role && req.command==='PUBLISH_APPROVED_HEN_BEA_STILLS');
 for(const [key,max] of [['title',100],['description',450],['caption',1600]]){
  assert(typeof req[key]==='string' && req[key].length>=10 && req[key].length<=max && !/https?:\/\//i.test(req[key]));
 }
 assert.deepEqual(req.links,paths(role));
 assert.deepEqual(Object.keys(req.sha256).sort(),files.slice().sort());
 for(const name of files)assert(/^[a-f0-9]{64}$/.test(req.sha256[name]));
}
export {validate,paths};
async function run(){
 const commit=git('rev-parse','HEAD');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London'}).format(new Date());
 assert(today===date && env.GITHUB_REPOSITORY==='sapiverpress-studio/SapiverPress_comic_public' && env.GITHUB_SHA===commit && env.GITHUB_RUN_ATTEMPT==='1' && env.GITHUB_ACTOR_ID==='240132468');
 const added=git('diff','--diff-filter=A','--name-only',env.GITHUB_EVENT_BEFORE||'HEAD^','HEAD','--',root).split('\n');
 for(const role of Object.keys(campaigns))assert(added.includes(root+'/'+role+'/request.json'));
 // A receipt means don't retry a possibly successful post. Video is handled separately.
 assert(!fs.existsSync('social/hen-bea-phonics/'+date+'/receipt.json'));
 const plans=[];
 for(const role of Object.keys(campaigns)){
  const dir=root+'/'+role;
  const receipt=dir+'/receipt.json';
  assert(!fs.existsSync(receipt));
  const req=JSON.parse(fs.readFileSync(dir+'/request.json','utf8'));
  validate(req,role);
  const age=Date.now()-Date.parse(req.requestedAt);
  assert(age>=-60000 && age<=30*60000);
  for(const url of req.links){
   const slug=new URL(url).pathname.split('/').filter(Boolean).at(-1);
   const [page,status]=await Promise.all([safeFetch(url),safeFetch(origin+'/api/phonics-live?action=status&pack='+encodeURIComponent(slug))]);
   assert(page.ok&&/Buy|checkout/i.test(await page.text())&&status.ok&&(await status.json()).ready===true);
  }
  const urls={};
  for(const name of files){
   const path=dir+'/'+name;
   const bytes=fs.readFileSync(path);
   assert(bytes[0]===255&&bytes[1]===216&&bytes.length<=2000000&&sha(bytes)===req.sha256[name]);
   const url='https://raw.githubusercontent.com/sapiverpress-studio/SapiverPress_comic_public/'+commit+'/'+path;
   const response=await safeFetch(url);
   assert(response.ok&&sha(Buffer.from(await response.arrayBuffer()))===req.sha256[name]);
   urls[name]=url;
  }
  plans.push({role,req,receipt,urls,state:Object.fromEntries(channels.map(k=>[k,{status:'reserved'}]))});
 }
 git('fetch','origin','main');assert(git('rev-parse','origin/main')===commit);
 function save(list,message){
  for (const {receipt,state} of list){fs.writeFileSync(receipt,JSON.stringify(state,null,2)+'\n');git('add','--',receipt);}
  git('commit','-m',message+' [skip ci] [skip netlify]');
  git('push','origin','HEAD:refs/heads/main');
 }
 save(plans,'Reserve separate Hen & Bea photo campaigns for '+date);
 let accounts, failed=false;
 let pinToken;
 // The shared Pinterest refresh token is refreshed at most once in this run.
 for(const plan of plans){
  const {role,req,urls,state}=plan;
  ({title,description}=req);
  destination=req.links[0];
  caption=req.caption+'\n\n'+req.links.join('\n');
  const slides=files.slice(0,4).map(name=>urls[name]);
  const post={
   facebook:async()=>facebook(accounts??=await targets(),slides),
   instagram:async()=>instagram(accounts??=await targets(),slides),
   pinterest:()=>pinterest(urls['pin.jpg'],()=>pinToken??=pinterestToken(safeFetch,env))
  };
  for(const name of channels){
   try{
    const done=await post[name]();assert(done.id&&done.url);
    state[name]={status:'published',...done};
    console.log('HEN_BEA_IMAGES_RECEIPT '+role+' '+name+' '+done.url);
   }catch(e){
    failed=true;
    const reason=/^(?:pinterest|meta)_http_\d+$/.test(e.message)?e.message:'provider_result_needs_verification';
    state[name]={status:'check_required',reason};
    console.log('HEN_BEA_IMAGES_CHECK '+role+' '+name+' '+reason);
   }
   save([plan],'Record '+role+' image result for '+name);
  }
 }
 if(failed)process.exitCode=1;
}
if(env.GITHUB_ACTIONS==='true')run().catch(()=>{console.error('HEN_BEA_IMAGES_ABORTED: verify campaign, checkout, source assets or reservation');process.exitCode=1;});
