import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {FEED,validateFeed,runBookPublisher} from '../scripts/post-hen-bea-books.mjs';
const id='hb-'+'a'.repeat(32),base='https://suite.sapiverpress.co.uk/activity-books/',link=base+'?book='+id;
const item={bookId:id,title:'Winter activity book | Ages 5-6',description:'Ad — Paperback activity book',altText:'Illustrated cover',link,image:base+id+'/pages/00.jpg'};
const now=Date.parse('2026-12-02T12:00:00Z'),feed={schemaVersion:1,generatedAt:new Date(now).toISOString(),items:[item]};
test('rejects affiliate URLs, other book images and duplicate IDs',()=>{
 assert.equal(validateFeed(feed,now).length,1);
 for(const bad of [{...item,link:'https://www.amazon.co.uk/dp/B012345678?tag=sapiverpres03-21'},{...item,image:base+'hb-'+'b'.repeat(32)+'/pages/00.jpg'}])assert.throws(()=>validateFeed({...feed,items:[bad]},now));
 assert.throws(()=>validateFeed({...feed,items:[item,item]},now));
 assert.throws(()=>validateFeed(feed,now+600001));
});
function mock({existing=false,badLibrary=false,failPost=false}={}){
 const writes=[],calls=[];
 const ok=x=>({ok:true,status:200,json:async()=>x});
 return {writes,calls,fetchImpl:async(url,o={})=>{
  calls.push(url);
  if(url===FEED)return ok(feed);
  if(url===link)return {ok:true,text:async()=>badLibrary?'Wrong edition':'<article data-book-id="'+id+'">Buy paperback on Amazon UK Ad · Amazon affiliate link tag=sapiverpres03-21</article>'};
  if(url.endsWith('/oauth/token'))return ok({access_token:'mock',refresh_token:'pinr-mock'});
  if(url.includes('/boards?'))return ok({items:[{id:'555',name:'Sapiver Prints'}]});
  if(url.includes('/boards/555/pins?'))return ok({items:existing?[{id:'987',link}]:[]});
  if(url.endsWith('/pins')&&o.method==='POST'){writes.push(JSON.parse(o.body));return failPost?{ok:false,status:429}:ok({id:'987'});}
  if(url.endsWith('/pins/987'))return ok({id:'987',board_id:'555',link});
  throw Error('Unexpected test request '+url);
 }};
}
const env=out=>({PINTEREST_REFRESH_TOKEN:'pinr-test',PINTEREST_CLIENT_ID:'test',PINTEREST_CLIENT_SECRET:'test',PINTEREST_REFRESH_TOKEN_OUT:out,GH_TOKEN:'test'});
test('publishes library destination and verifies readback; retry never reposts',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'book-pin-'));
 try{const m=mock(),stateFile=path.join(temp,'receipt.json'),args={fetchImpl:m.fetchImpl,env:env(path.join(temp,'rotate')),now,stateFile};const r=await runBookPublisher(args);assert.equal(r.created,1);assert.equal(m.writes[0].link,link);assert.equal(m.writes[0].media_source.url,item.image);assert.equal(JSON.parse(await fs.readFile(stateFile,'utf8')).byBookId[id].pinId,'987');assert.equal((await runBookPublisher({...args,env:{}})).created,0);assert.equal(m.writes.length,1);}finally{await fs.rm(temp,{recursive:true,force:true});}
});
test('recovers remote Pin, rejects unavailable library, and does not record failed posts',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'book-pin-'));
 try{
  const args={env:env(path.join(temp,'rotate')),now};
  const found=mock({existing:true});assert.equal((await runBookPublisher({...args,fetchImpl:found.fetchImpl,stateFile:path.join(temp,'found')})).created,0);assert.equal(found.writes.length,0);
  const bad=mock({badLibrary:true});await assert.rejects(runBookPublisher({...args,fetchImpl:bad.fetchImpl,stateFile:path.join(temp,'bad')}),/landing page/);assert.equal(bad.calls.length,2);
  const failed=mock({failPost:true});await assert.rejects(runBookPublisher({...args,fetchImpl:failed.fetchImpl,stateFile:path.join(temp,'failed')}),/429/);await assert.rejects(fs.readFile(path.join(temp,'failed')),{code:'ENOENT'});
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});

test('immediate dispatch processes only the approved requested ID; no unrelated posts',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'book-pin-target-'));
 try{
  const m=mock(),stateFile=path.join(temp,'receipt.json'),args={fetchImpl:m.fetchImpl,now,stateFile};
  assert.deepEqual(await runBookPublisher({...args,env:{BOOK_PIN_TARGET:'hb-'+'b'.repeat(32)}}),{phase:'target_not_approved',created:0});
  assert.equal(m.calls.length,1);assert.equal(m.writes.length,0);
  await assert.rejects(runBookPublisher({...args,env:{BOOK_PIN_TARGET:'invalid'}}),/Invalid requested/);
  assert.equal(m.calls.length,1);
  const other='hb-'+'c'.repeat(32),otherItem={...item,bookId:other,link:base+'?book='+other,image:base+other+'/pages/00.jpg'};
  const exact=await runBookPublisher({...args,env:{...env(path.join(temp,'rotate')),BOOK_PIN_TARGET:id},fetchImpl:async(url,o)=>url===FEED?{ok:true,json:async()=>({...feed,items:[otherItem,item]})}:m.fetchImpl(url,o)});
  assert.equal(exact.created,1);assert.equal(m.writes[0].link,link);
  assert.equal((await runBookPublisher({...args,env:{BOOK_PIN_TARGET:id}})).created,0);assert.equal(m.writes.length,1);
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});
