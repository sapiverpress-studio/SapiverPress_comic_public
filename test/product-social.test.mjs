import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canonicalId,validatedImage,selectMissing} from '../scripts/product-social.mjs';
const ids=['4636854573','4636854750','4636853809','4636852344'];
const now=Date.parse('2026-12-10T09:52:00Z');
function fixture(){
 const items=ids.map(id=>({id:Number(id),url:'https://www.etsy.com/listing/'+id,title:'A book '+id,image:'https://i.etsystatic.com/a.jpg'}));
 return {feed:{schemaVersion:1,shop:'SapiverPrints',generatedAt:new Date(now-1000).toISOString(),items},pins:{schemaVersion:1,boardName:'Sapiver Prints',byListingId:Object.fromEntries(items.map(i=>[i.id,{pinId:'1048924207814142429',link:i.url}]))},ledger:{version:1,receipts:{}},seen:{facebook:new Map(),instagram:new Map()},now};
}
test('plans only missing destinations independently; and holds ambiguous writes',()=>{
 const f=fixture();
 f.ledger.receipts['facebook:'+ids[0]]={state:'published'};
 f.ledger.receipts['instagram:'+ids[1]]={state:'reserved'};
 f.seen.facebook.set(ids[1],{id:'123_456'});
 f.seen.instagram.set(ids[2],{id:'123456'});
 const p=selectMissing({...f,limit:3});
 assert.deepEqual(p.selected.map(x=>[x.id,x.channels]),[[ids[0],['instagram']],[ids[2],['facebook']],[ids[3],['facebook','instagram']]]);
 assert.deepEqual(p.reserved,['instagram:'+ids[1]]);
 assert.equal(p.alreadyObserved.length,2);
});
test('an unpinned product or untrusted photo never enters the plan',()=>{
 const f=fixture();delete f.pins.byListingId[ids[0]];f.feed.items[1].image='https://evil.test/a.jpg';
 assert.deepEqual(selectMissing(f).selected.map(p=>p.id),ids.slice(2));
});
test('fails closed on stale snapshot, repeat IDs, wrong shop or above four',()=>{
 let f=fixture(); f.feed.generatedAt='2026-12-09T00:00:00Z';assert.throws(()=>selectMissing(f),/stale/);
 f=fixture();f.feed.items.push(f.feed.items[0]);assert.throws(()=>selectMissing(f),/duplicate/);
 f=fixture();f.feed.shop='AnotherStore';assert.throws(()=>selectMissing(f),/invalid_etsy_feed/);
 assert.throws(()=>selectMissing({...fixture(),limit:5}),/invalid_batch_limit/);
});
test('canonical listing and media reject auth, ports and lookalike domains',()=>{
 assert.equal(canonicalId('https://www.etsy.com/uk/listing/4636854573/name'),ids[0]);
 assert.equal(canonicalId('https://www.etsy.com.fake/listing/4636854573'),null);
 assert.equal(validatedImage('https://i.etsystatic.com:444/a.jpg'),null);
 assert.equal(validatedImage('https://i.etsystatic.com/a.jpg'),'https://i.etsystatic.com/a.jpg');
});
