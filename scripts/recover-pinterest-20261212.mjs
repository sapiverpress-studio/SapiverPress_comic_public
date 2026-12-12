import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pinterestToken} from './post-sapiver-prints.mjs';
const dir='social/hen-bea-phonics/2026-12-12';
const board='1038924276479981121';
const original='0e8895862599c73087b6288a9fd036ca90b4e900';
const req=JSON.parse(fs.readFileSync(dir+'/request.json'));
const rec=JSON.parse(fs.readFileSync(dir+'/receipt.json'));
const request=dir+'/recover-pinterest.json';
const now=Date.now();
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']}).trim();
function save(message){
 fs.writeFileSync(dir+'/receipt.json',JSON.stringify(rec,null,2)+'\n');
 git('add','--',dir+'/receipt.json');
 git('commit','-m',message+' [skip ci] [skip netlify]');
 git('push','origin','HEAD:refs/heads/main');
}
const safeFetch=(url,opts)=>fetch(url,{redirect:'error',signal:AbortSignal.timeout(25000),...opts});
async function recover(){
 const head=git('rev-parse','HEAD');
 const {requestedAt,command}=JSON.parse(fs.readFileSync(request));
 const ts=Date.parse(requestedAt);
 assert(process.env.GITHUB_SHA===head&&process.env.GITHUB_ACTOR_ID==='240132468'&&process.env.GITHUB_RUN_ATTEMPT==='1');
 assert(command==='RECOVER_ONE_MORE_LETTER_PIN_20261212'&&now-ts>=-60e3&&now-ts<30*60e3);
 assert(git('diff','--diff-filter=A','--name-only','HEAD^','HEAD','--',request)===request);
 assert(rec.pinterest.status==='check_required'&&['facebook','instagram','youtube'].every(k=>rec[k].status==='published'));
 assert(req.title==='One ant, two ants: add the final s | Hen & Bea Phonics'&&req.destination==='https://hen-bea-satpin.netlify.app/books/one-more-letter/');
 git('fetch','origin','main');assert(git('rev-parse','origin/main')===head);
 const image='https://raw.githubusercontent.com/sapiverpress-studio/SapiverPress_comic_public/'+original+'/'+dir+'/pin.jpg';
 const check=await safeFetch(image);
 assert(check.ok&&createHash('sha256').update(Buffer.from(await check.arrayBuffer())).digest('hex')===req.sha256['pin.jpg']);
 const token=await pinterestToken(safeFetch,process.env);
 async function api(path,body){
  const x=await safeFetch('https://api.pinterest.com/v5/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...body&&{body:JSON.stringify(body)}});
  if(!x.ok)throw Error('pinterest_http_'+x.status);
  return x.json();
 }
 const b=await api('boards/'+board); assert(b.id===board&&b.name==='Sapiver Prints');
 const matches=(p)=>p.title===req.title&&p.link===req.destination;
 let cursor, found, scanned=false;
 for(let page=0;page<10;page++){
  const data=await api('boards/'+board+'/pins?page_size=100'+(cursor?'&bookmark='+encodeURIComponent(cursor):''));
  assert(Array.isArray(data.items));
  found=data.items.find(matches);
  if(found||!data.bookmark){scanned=true;break;}
  assert(data.bookmark!==cursor);cursor=data.bookmark;
 }
 assert(scanned);
 if(!found){
  rec.pinterest={status:'reserved',recovery:'image_pin'};
  save('Reserve one Pinterest image fallback after checking for existing Pin');
  found=await api('pins',{board_id:board,title:req.title,description:req.description,link:req.destination,alt_text:req.title,media_source:{source_type:'image_url',url:image,is_standard:true}});
 }
 assert(/^\d+$/.test(found.id));
 const p=await api('pins/'+found.id);
 assert(p.id===found.id&&p.board_id===board&&matches(p));
 rec.pinterest={status:'published',id:p.id,url:'https://www.pinterest.com/pin/'+p.id+'/',format:p.media?.media_type||'pin'};
 save('Verify Pinterest for One More Letter; leave all other channels unchanged');
 console.log('PIN_RECOVERY '+rec.pinterest.url);
}
recover().catch(e=>{console.error('PIN_RECOVERY_FAILED '+(/^pinterest_http_\d+$/.test(e.message)?e.message:'verification_required'));process.exitCode=1;});
