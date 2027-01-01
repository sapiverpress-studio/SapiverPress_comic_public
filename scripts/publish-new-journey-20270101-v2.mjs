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
 const metadata={snippet:{title,description:videoCaption??description+'\n\nGrown-ups: find the printable pack in the Hen & Bea shop:\n'+destination+'\n\n#Shorts #SATPIN #Phonics',categoryId:'27',defaultLanguage:'en-GB'},status:{privacyStatus:'public',selfDeclaredMadeForKids:true,containsSyntheticMedia:true}};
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
 dir='social/music-discovery/2027-01-01-new-journey-v2';receipt=dir+'/receipt.json';
 const request=dir+'/request.json';
 const added=git('diff','--diff-filter=A','--name-only',env.GITHUB_EVENT_BEFORE||'HEAD^','HEAD','--',dir).split('\n');
 assert(added.includes(request)&&!fs.existsSync(receipt));
 const req=JSON.parse(fs.readFileSync(request,'utf8'));
 assert(req.command==='PUBLISH_APPROVED_NEW_HEN_BEA_WEBSITE_AD'&&Date.now()-Date.parse(req.requestedAt)>=-60000&&Date.now()-Date.parse(req.requestedAt)<3600000);
 ({destination,title,description,caption,videoCaption}=req);
 assert(destination==='https://henandbeas-musichouse.netlify.app/'&&title.length<=100&&description.length<=450&&videoCaption.length<1800);
 assert((videoCaption.match(/#[\w]+/g)||[]).length===5&&videoCaption.includes(destination));
 const shop=await safeFetch(destination);const html=await shop.text();
 assert(shop.ok&&/Discover music together/i.test(html)&&html.includes('/free-music/')&&html.includes('/phonics-house/')&&html.includes('/colouring/')&&html.includes('/grown-up-gate/')); const ph=await safeFetch(destination+'phonics-house/');assert(ph.ok&&/Phonics House/i.test(await ph.text()));
 const book=await safeFetch('https://henandbeas-musichouse.netlify.app/play-along/');assert(book.ok&&/Play Along/i.test(await book.text()));
 const videoPath=dir+'/advert.mp4';const bytes=fs.readFileSync(videoPath);
 assert(sha(bytes)===req.sha256&&req.sha256==='c6ae43764d9d70c638a903e9738ea3206f85feb5b9833d702a046a46dee379a3'&&bytes.length===3549356);
 const videoURL='https://raw.githubusercontent.com/sapiverpress-studio/SapiverPress_comic_public/'+commit+'/'+videoPath;
 const remote=await safeFetch(videoURL);assert(remote.ok&&sha(Buffer.from(await remote.arrayBuffer()))===req.sha256);
 const v=JSON.parse(execFileSync('ffprobe',['-v','error','-show_format','-show_streams','-of','json',videoPath],{encoding:'utf8'}));const stream=v.streams.find(s=>s.codec_type==='video');
 assert(stream?.codec_name==='h264'&&stream.width===1080&&stream.height===1920&&stream.pix_fmt==='yuv420p'&&+v.format.duration>=8&&+v.format.duration<=30&&v.streams.some(s=>s.codec_type==='audio'&&s.codec_name==='aac'));
 const accounts=await targets();
 // Existing provider reads check all recent posts for the exact new release link, without touching prior posts.
 const [fb,ig]=await Promise.all([accounts.graph(accounts.pageId+'/posts',{query:{fields:'id,message,permalink_url',limit:'25'}}),accounts.graph(accounts.igId+'/media',{query:{fields:'id,caption,permalink',limit:'25'}})]);
 assert(!fb.data?.some(x=>String(x.message).trim()===videoCaption.trim())&&!ig.data?.some(x=>String(x.caption).trim()===videoCaption.trim()),'Duplicate detected');
 git('fetch','origin','main');assert(git('rev-parse','origin/main')===commit);
 const state=Object.fromEntries(channels.map(k=>[k,{status:'reserved'}]));
 const cover=dir+'/cover.jpg';
 execFileSync('ffmpeg',['-v','error','-ss','1.5','-i',videoPath,'-frames:v','1','-q:v','3',cover],{stdio:'pipe'});
 function save(message,includeCover=false){
  fs.writeFileSync(receipt,JSON.stringify(state,null,2)+'\n');git('add','--',receipt,...includeCover?[cover]:[]);git('commit','-m',message+' [skip ci] [skip netlify]');git('push','origin','HEAD:refs/heads/main');
 }
 save('Reserve four-channel free Music House ad',true);
 const coverUrl='https://raw.githubusercontent.com/sapiverpress-studio/SapiverPress_comic_public/'+git('rev-parse','HEAD')+'/'+cover;
 const c=await safeFetch(coverUrl);assert(c.ok&&sha(Buffer.from(await c.arrayBuffer()))===sha(fs.readFileSync(cover)));
 const posts={
  facebook:()=>facebookVideo(accounts,videoURL),
  instagram:()=>instagramVideo(accounts,videoURL),
  pinterest:async()=>{const old=videoCaption;videoCaption=req.pinCaption;try{return await pinterest(coverUrl,bytes)}finally{videoCaption=old}},
  youtube:()=>youtube(bytes)
 };
 let failed=false;
 for(const name of channels){
  try{const result=await posts[name]();assert(result.id&&result.url);state[name]={status:'published',...result};console.log('MUSIC_AD_RECEIPT '+name+' '+result.url)}
  catch(e){failed=true;const reason=/^(?:pinterest|meta|youtube)_http_\d+$/.test(e.message)?e.message:'unverified_provider_result';state[name]={status:'check_required',reason};console.log('MUSIC_AD_CHECK '+name+' '+reason);}
  try{save('Record free Music House ad result '+name)}catch{console.log('MUSIC_AD_RECEIPTS_PUSH_FAILED');failed=true;break}
 }
 if(failed)process.exitCode=1
}
run().catch(e=>{if(e.code==='ERR_ASSERTION')console.error('ASSERTION_LOCATION '+String(e.stack||'').split('\n').find(x=>x.includes('publish-new-journey')));console.error('MUSIC_AD_ABORTED: '+(e.code==='ERR_ASSERTION'?'verification gate failed':(/^meta_http_\d+$/.test(e.message)?e.message:'preflight failed')));process.exitCode=1});
