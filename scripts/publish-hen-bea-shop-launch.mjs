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
const expectedYouTubeChannel='UCeNL_HfBioRpq6N0rUhdhlQ';
async function youtube(bytes){
 const {YOUTUBE_CLIENT_ID,YOUTUBE_CLIENT_SECRET,YOUTUBE_REFRESH_TOKEN}=env;
 assert(YOUTUBE_CLIENT_ID&&YOUTUBE_CLIENT_SECRET&&YOUTUBE_REFRESH_TOKEN);
 const resp=await safeFetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:YOUTUBE_CLIENT_ID,client_secret:YOUTUBE_CLIENT_SECRET,refresh_token:YOUTUBE_REFRESH_TOKEN,grant_type:'refresh_token'})});
 if(!resp.ok)throw Error('youtube_http_'+resp.status);
 const {access_token}=await resp.json(); assert(access_token);
 const metadata={snippet:{title,description:caption+'\n\n'+destination+'\n\n#Shorts',categoryId:'27',defaultLanguage:'en-GB'},status:{privacyStatus:'public',selfDeclaredMadeForKids:true}};
 // The established upload-only credential cannot change an uploaded video's privacy.
 // Confirming the response channel protects the receipt; the credential used here is
 // the same verified Sapiver Press credential used by the Daily Brief.
 const res=await safeFetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{method:'POST',headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json','X-Upload-Content-Type':'video/mp4','X-Upload-Content-Length':String(bytes.length)},body:JSON.stringify(metadata)});
 if(!res.ok)throw Error('youtube_http_'+res.status);
 const url=new URL(res.headers.get('location')); assert(url.origin==='https://www.googleapis.com' && url.pathname==='/upload/youtube/v3/videos');
 const uploaded=await safeFetch(url,{method:'PUT',headers:{'Content-Type':'video/mp4','Content-Length':String(bytes.length)},body:bytes,signal:AbortSignal.timeout(120000)});
 if(!uploaded.ok)throw Error('youtube_http_'+uploaded.status);
 const video=await uploaded.json();
 assert(/^[\w-]{11}$/.test(video.id||''));
 console.log('PHONICS_YOUTUBE_ACCEPTED '+video.id);
 assert(video.snippet?.channelId===expectedYouTubeChannel && video.status?.privacyStatus==='public' && video.status?.selfDeclaredMadeForKids===true && ['uploaded','processed'].includes(video.status?.uploadStatus));
 return {id:video.id,url:'https://www.youtube.com/shorts/'+video.id};
}
const dir='social/hen-bea-shop-launch/2026-12-17';
const receipt=dir+'/receipt.json';
const names=['01.jpg','02.jpg','03.jpg','04.jpg','pin.jpg','Hen-and-Bea-Shop-Tour.mp4'];
const channels=['facebook','instagram','pinterest','youtube'];
async function run(){
 const commit=git('rev-parse','HEAD');
 assert(env.GITHUB_REPOSITORY==='sapiverpress-studio/SapiverPress_comic_public' && env.GITHUB_SHA===commit && env.GITHUB_RUN_ATTEMPT==='1' && env.GITHUB_ACTOR_ID==='240132468');
 const added=git('diff','--diff-filter=A','--name-only',env.GITHUB_EVENT_BEFORE||'HEAD^','HEAD','--',dir).split('\n');
 assert(added.includes(dir+'/request.json') && !fs.existsSync(receipt));
 const req=JSON.parse(fs.readFileSync(dir+'/request.json','utf8'));
 assert(req.command==='PUBLISH_APPROVED_HEN_BEA_SHOP_LAUNCH' && Date.now()-Date.parse(req.requestedAt)>=-60000 && Date.now()-Date.parse(req.requestedAt)<3600000);
 ({title,description,caption,destination}=req);
 assert(destination==='https://suite.sapiverpress.co.uk/shop/' && title.length<=100 && description.length<=450 && caption.length<=1800 && !/https?:\/\//i.test(title+description+caption));
 const shop=await safeFetch(destination);
 const html=await shop.text();
 assert(shop.ok && html.includes('music-house-piano.webp') && html.includes('/shop/phonics-packs/') && html.includes('/shop/activity-packs/') && html.includes('/shop/merch/library-bag/') && html.includes('henandbeas-musichouse.netlify.app/keyboard/'));
 const urls={};
 for(const name of names){
  const bytes=fs.readFileSync(dir+'/'+name);assert(sha(bytes)===req.sha256[name] && bytes.length<2000000);
  if(name.endsWith('.jpg'))assert(bytes[0]===255&&bytes[1]===216);
  else assert(bytes.subarray(4,8).toString()==='ftyp');
  const url='https://raw.githubusercontent.com/sapiverpress-studio/SapiverPress_comic_public/'+commit+'/'+dir+'/'+name;
  const remote=await safeFetch(url);
  assert(remote.ok&&sha(Buffer.from(await remote.arrayBuffer()))===req.sha256[name]);
  urls[name]=url;
 }
 const originalCaption=caption;
 caption=caption+'\n\n'+destination;
 git('fetch','origin','main');assert(git('rev-parse','origin/main')===commit);
 const state=Object.fromEntries(channels.map(k=>[k,{status:'reserved'}]));
 function save(message){
  fs.writeFileSync(receipt,JSON.stringify(state,null,2)+'\n');git('add','--',receipt);
  git('commit','-m',message+' [skip ci] [skip netlify]');git('push','origin','HEAD:refs/heads/main');
 }
 save('Reserve Hen & Bea shop launch');
 const slides=names.slice(0,4).map(x=>urls[x]);let accounts,fail=false;
 const post={
  facebook:async()=>facebook(accounts??=await targets(),slides),
  instagram:async()=>instagram(accounts??=await targets(),slides),
  pinterest:()=>pinterest(urls['pin.jpg'],()=>pinterestToken(safeFetch,env)),
  youtube:()=>{caption=originalCaption;return youtube(fs.readFileSync(dir+'/Hen-and-Bea-Shop-Tour.mp4'));}
 };
 for(const name of channels){
  try{const result=await post[name]();state[name]={status:'published',...result};console.log('SHOP_LAUNCH_RECEIPT '+name+' '+result.url);}
  catch(e){fail=true;const reason=/^(?:pinterest|meta|youtube)_http_\d+$/.test(e.message)?e.message:'provider_result_needs_verification';state[name]={status:'check_required',reason};console.log('SHOP_LAUNCH_CHECK '+name+' '+reason);}
  save('Record Hen & Bea shop launch '+name);
 }
 if(fail)process.exitCode=1;
}
run().catch(()=>{console.error('SHOP_LAUNCH_ABORTED: verify gate, live page, media and receipt');process.exitCode=1;});
