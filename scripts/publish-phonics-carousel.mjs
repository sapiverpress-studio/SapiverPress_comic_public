import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pinterestToken} from './post-sapiver-prints.mjs';
const env=process.env;
const folder='social/hen-bea-phonics';
let dir,receipt,destination,title,description,caption,videoCaption;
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
async function pinterest(imageUrl,bytes){
 const token=await pinterestToken(safeFetch,env);
 const api=async(path,body)=>{
  const res=await safeFetch('https://api.pinterest.com/v5/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...body&&{body:JSON.stringify(body)}});
  if(!res.ok)throw Error('pinterest_http_'+res.status);
  return res.json();
 };
 const b=await api('boards/'+targetBoard);
 assert(b.id===targetBoard&&b.name==='Sapiver Prints');
 const media=await (async()=>{
 const registered=await api('media',{media_type:'video'});
 assert(digits(registered.media_id));
 const upload=new URL(registered.upload_url);
 assert(upload.origin==='https://pinterest-media-upload.s3-accelerate.amazonaws.com' && upload.pathname==='/' && !upload.username && !upload.password);
 const form=new FormData();
 assert(registered.upload_parameters && typeof registered.upload_parameters==='object');
 for(const [k,v] of Object.entries(registered.upload_parameters)){
  assert(typeof v==='string' && k!=='file'); form.append(k,v);
 }
 form.append('file',new Blob([bytes],{type:'video/mp4'}),'phonics.mp4');
 const added=await safeFetch(upload,{method:'POST',body:form,signal:AbortSignal.timeout(60000)});
 if(!added.ok)throw Error('pinterest_http_'+added.status);
 let ready=false;
 for(let n=0;n<54;n++){
  const state=await api('media/'+registered.media_id);
  if(state.status==='succeeded'){ready=true;break;}
  assert(['registered','processing'].includes(state.status));
  await new Promise(r=>setTimeout(r,5000));
 }
 if(!ready) throw Error('video_processing_timeout');
 return {source_type:'video_id',cover_image_url:imageUrl,media_id:registered.media_id};
 })().catch(e=>{
  console.log('PHONICS_PIN_VIDEO_PREP_FAILED '+(/^pinterest_http_\d+$|^video_processing_timeout$/.test(e.message)?e.message:'verification_required'));
if(videoCaption)throw e;
  return {source_type:'image_url',url:imageUrl,is_standard:true};
 });
 // Never fall back after a POST /pins attempt: it could already have posted.
 const pin=await api('pins',{board_id:targetBoard,title,description:videoCaption??description,link:destination,alt_text:title,media_source:media});
 assert(/^\d+$/.test(pin.id)&&pin.board_id===targetBoard);
 const observed=await api('pins/'+pin.id);
 assert(observed.id===pin.id&&observed.board_id===targetBoard&&observed.title===title&&observed.link===destination);
 return {id:pin.id,url:'https://www.pinterest.com/pin/'+pin.id+'/',format:media.source_type==='video_id'?'video':'image'};
}

const digits=(s)=> /^\d+(?:_\d+)?$/.test(String(s||''));
const graphPost=(graph,path,params)=>graph(path,{method:'POST',params});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function facebookVideo({graph,pageId,token},url){
 const endpoint='https://graph-video.facebook.com/v24.0/'+pageId+'/videos';
 const res=await safeFetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+token},body:new URLSearchParams({file_url:url,description:videoCaption,published:'true'}),signal:AbortSignal.timeout(90000)});
 if(!res.ok)throw Error('meta_http_'+res.status);
 const video=await res.json();assert(digits(video.id));
 for(let i=0;i<30;i++){
  const x=await graph(video.id,{query:{fields:'id,permalink_url,published,status'}});
  assert(x.id===video.id);
  if(x.published===true && x.status?.video_status==='ready' && x.permalink_url){
   const permalink=new URL(x.permalink_url,'https://www.facebook.com');
   assert(['https://www.facebook.com','https://facebook.com'].includes(permalink.origin));
   return {id:x.id,url:permalink.href,format:'video'};
  }
  assert(x.status?.video_status!=='error');
  await sleep(3000);
 }
 throw Error('facebook_video_not_verified');
}
async function instagramVideo({graph,igId},url){
 const draft=await graphPost(graph,igId+'/media',{media_type:'REELS',video_url:url,share_to_feed:'true',caption:videoCaption});
 assert(digits(draft.id));
 let ready=false;
 for(let i=0;i<30;i++){
  const status=(await graph(draft.id,{query:{fields:'status_code'}})).status_code;
  if(status==='FINISHED'){ready=true;break;}
  assert(status==='IN_PROGRESS');await sleep(4000);
 }
 assert(ready);
 const result=await graphPost(graph,igId+'/media_publish',{creation_id:draft.id});assert(digits(result.id));
 const x=await graph(result.id,{query:{fields:'id,media_product_type,media_type,permalink'}});
 assert(x.id===result.id&&x.media_type==='VIDEO'&&x.media_product_type==='REELS'&&/^https:\/\/www\.instagram\.com\/reel\//.test(x.permalink));
 return {id:x.id,url:x.permalink,format:'video'};
}
const expectedYouTubeChannel='UCeNL_HfBioRpq6N0rUhdhlQ';
async function facebook({graph,pageId},slides){
 const attached=[];
 for(const url of slides){
  const image=await graphPost(graph,pageId+'/photos',{url,published:'false'});
  assert(digits(image.id)); attached.push({media_fbid:image.id});
 }
 const result=await graphPost(graph,pageId+'/feed',{message:caption+'\n\n'+destination,attached_media:JSON.stringify(attached)});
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
 const container=await graphPost(graph,igId+'/media',{media_type:'CAROUSEL',children:ids.join(','),caption:caption+'\n\n'+destination});
 assert(digits(container.id));
 await wait(container.id);
 const result=await graphPost(graph,igId+'/media_publish',{creation_id:container.id});
 assert(digits(result.id));
 const observed=await graph(result.id,{query:{fields:'id,media_type,permalink'}});
 assert(observed.id===result.id && observed.media_type==='CAROUSEL_ALBUM' && /^https:\/\/www\.instagram\.com\/p\//.test(observed.permalink));
 return {id:result.id,url:observed.permalink};
}
async function youtube(bytes){
 const {YOUTUBE_CLIENT_ID,YOUTUBE_CLIENT_SECRET,YOUTUBE_REFRESH_TOKEN}=env;
 assert(YOUTUBE_CLIENT_ID&&YOUTUBE_CLIENT_SECRET&&YOUTUBE_REFRESH_TOKEN);
 const resp=await safeFetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:YOUTUBE_CLIENT_ID,client_secret:YOUTUBE_CLIENT_SECRET,refresh_token:YOUTUBE_REFRESH_TOKEN,grant_type:'refresh_token'})});
 if(!resp.ok)throw Error('youtube_http_'+resp.status);
 const {access_token}=await resp.json(); assert(access_token);
 const metadata={snippet:{title,description:videoCaption??description+'\n\nGrown-ups: find the printable pack in the Hen & Bea shop:\n'+destination+'\n\n#Shorts #SATPIN #Phonics',categoryId:'27',defaultLanguage:'en-GB'},status:{privacyStatus:'public',selfDeclaredMadeForKids:true}};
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
const channels=['pinterest','facebook','instagram','youtube'];
async function run(){
 const commit=git('rev-parse','HEAD');
 assert(env.GITHUB_REPOSITORY==='sapiverpress-studio/SapiverPress_comic_public' && env.GITHUB_SHA===commit && env.GITHUB_RUN_ATTEMPT==='1' && env.GITHUB_ACTOR_ID==='240132468');
 const added=git('diff','--diff-filter=A','--name-only',env.GITHUB_EVENT_BEFORE||'HEAD^','HEAD','--',folder).split('\n').filter(n=>/^social\/hen-bea-phonics\/\d{4}-\d{2}-\d{2}\/request\.json$/.test(n));
 assert(added.length===1);
 const request=added[0]; dir=request.replace(/\/request\.json$/,''); receipt=dir+'/receipt.json';
 const date=dir.split('/').at(-1);
 const req=JSON.parse(fs.readFileSync(request,'utf8'));
 const age=Date.now()-Date.parse(req.requestedAt);
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London'}).format(new Date());
 assert(req.command==='PUBLISH_HEN_BEA_PHONICS_CAROUSEL' && date===today && date>='2026-12-12' && age>=-60e3 && age<30*60e3 && !fs.existsSync(receipt));
 ({destination,title,description,caption}=req);
 if(req.videoCaption!==undefined){
  assert(date==='2026-12-16' && destination==='https://suite.sapiverpress.co.uk/shop/phonics/first-sounds/' && req.videoCaption==="Can your little reader spot Hen’s tap? 💧 Say the sounds, blend the word, then find it in the picture. First Sounds is our £2.24 printable phonics pack for early readers to read, trace and colour.\n\nGet First Sounds: https://suite.sapiverpress.co.uk/shop/phonics/first-sounds/\n\n#Phonics #SATPIN #EarlyReading #PrintableActivities #HenAndBea");
  videoCaption=req.videoCaption;
 }
 const shopProduct=destination.match(/^https:\/\/suite\.sapiverpress\.co\.uk\/shop\/phonics\/(first-sounds|sounds-side-by-side|one-more-letter|satpin-word-explorers|complete-satpin-bundle)\/$/);
 assert(shopProduct,'Choose an exact Hen & Bea direct-shop product link');
 const checkoutStatusURL='https://suite.sapiverpress.co.uk/api/phonics-live?action=status'+(shopProduct[1]==='first-sounds'?'':'&pack='+shopProduct[1]);
 assert(typeof title==='string' && title.length>=10 && title.length<=100 && typeof description==='string' && description.length>=20 && description.length<=450 && typeof caption==='string' && caption.length>=20 && caption.length<=1800 && !/https?:\/\//i.test(title+' '+description+' '+caption));
 const [publicPage,checkoutStatus]=await Promise.all([safeFetch(destination),safeFetch(checkoutStatusURL)]);
 assert(publicPage.ok && /Buy|checkout/i.test(await publicPage.text()),'Direct-shop product page is not ready');
 assert(checkoutStatus.ok && (await checkoutStatus.json()).ready===true,'Direct-shop checkout is not ready; no posts were sent');
 const files=['01.jpg','02.jpg','03.jpg','04.jpg','pin.jpg','short.mp4'];
 const urls={};
 for(const name of files){
  const path=dir+'/'+name, image=fs.readFileSync(path);
  assert(sha(image)===req.sha256[name]);
  if(name.endsWith('.jpg'))assert(image[0]===255&&image[1]===216&&image.length<=2_000_000);
  else assert(image.length<=12_000_000);
  if(name==='short.mp4'&&!videoCaption)continue;
  const url='https://raw.githubusercontent.com/sapiverpress-studio/SapiverPress_comic_public/'+commit+'/'+path;
  const remote=await safeFetch(url);
  assert(remote.ok&&sha(Buffer.from(await remote.arrayBuffer()))===req.sha256[name]);
  urls[name]=url;
 }
 const video=JSON.parse(execFileSync('ffprobe',['-v','error','-show_format','-show_streams','-of','json',dir+'/short.mp4'],{encoding:'utf8'}));
 const v=video.streams.find(s=>s.codec_type==='video');
 assert(v?.codec_name==='h264'&&v.width===1080&&v.height===1920&&v.pix_fmt==='yuv420p'&&+video.format.duration>=8&&+video.format.duration<=30);
 if(videoCaption)assert(video.streams.some(s=>s.codec_type==='audio'&&s.codec_name==='aac'));
 git('fetch','origin','main'); assert(git('rev-parse','origin/main')===commit);
 const state=Object.fromEntries(channels.map(k=>[k,{status:'reserved'}]));
 function save(message){
  fs.writeFileSync(receipt,JSON.stringify(state,null,2)+'\n');
  git('add','--',receipt);git('commit','-m',message+' [skip ci] [skip netlify]');git('push','origin','HEAD:refs/heads/main');
 }
 save('Reserve four-channel phonics carousel for '+date);
 const slides=files.slice(0,4).map(name=>urls[name]);
 let accounts;
 const posts={
  pinterest:()=>pinterest(urls['pin.jpg'],fs.readFileSync(dir+'/short.mp4')),
  facebook:async()=>(videoCaption?facebookVideo(accounts??=await targets(),urls['short.mp4']):facebook(accounts??=await targets(),slides)),
  instagram:async()=>(videoCaption?instagramVideo(accounts??=await targets(),urls['short.mp4']):instagram(accounts??=await targets(),slides)),
  youtube:()=>youtube(fs.readFileSync(dir+'/short.mp4')),
 };
 let failed=false;
 for(const name of channels){
  try{
   const done=await posts[name]();assert(done.id&&done.url);
   state[name]={status:'published',...done};
   console.log('PHONICS_RECEIPT '+name+' '+done.url);
  }catch(e){
   failed=true;
   const reason=/^(?:pinterest|meta|youtube)_http_\d+$/.test(e.message)?e.message:'unverified_provider_result';
   state[name]={status:'check_required',reason};
   console.log('PHONICS_CHECK '+name+' '+reason);
  }
  try{save('Record phonics carousel result for '+name);}catch{console.log('PHONICS_RECEIPTS_PUSH_FAILED');failed=true;break;}
 }
 if(failed)process.exitCode=1;
}
run().catch(()=>{console.error('PHONICS_CAROUSEL_ABORTED: date, publication gate, assets, or receipt could not be verified');process.exitCode=1;});

