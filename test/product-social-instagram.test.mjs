import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scanInstagram, publishInstagram} from '../scripts/product-social-instagram.mjs';

const igId = '1234';
const imageUrl = 'https://example.com/art.jpg';
const caption = 'Find it at https://www.etsy.com/listing/4636854573';
const sleep = async () => {};

test('Instagram scans every page, keeping exact Etsy links and the newest own media', async () => {
  const seen = [];
  const found = await scanInstagram({igId, graph: async (path, opts) => {
    assert.equal(path, '1234/media');
    assert.equal(opts.query.fields, 'id,caption,permalink');
    seen.push(opts.query.after);
    if (!opts.query.after) return {data: [
      {id: '2', caption: caption + '. https://etsy.com.evil.test/listing/111 https://etsy.com/listing/22x',
        permalink: 'https://www.instagram.com/p/X2/?tracking=discard'},
      {id: '3', caption: 'https://example.com/?next=https://etsy.com/listing/3333'}
    ], paging: {next: 'https://graph.facebook.com/next', cursors: {after: 'cursor'}}};
    return {data: [
      {id: '1', caption},
      {id: '4', caption: 'https://sapiverprints.etsy.com/uk/listing/4636854750/sounds',
        permalink: 'https://instagram.evil.test/p/X4/'}
    ]};
  }});
  assert.deepEqual(seen, [undefined, 'cursor']);
  assert.deepEqual([...found], [
    ['4636854573', {id: '2', url: 'https://www.instagram.com/p/X2/'}],
    ['4636854750', {id: '4'}]
  ]);
});

test('Instagram fails closed on malformed or repeated pagination', async () => {
  await assert.rejects(scanInstagram({igId, graph: async () => ({data: [], paging: {
    next: 'https://graph.facebook.com/next', cursors: {after: 'cursor'}
  }})}), /pagination cannot be verified/);
  await assert.rejects(scanInstagram({igId, graph: async () => ({})}), /response is incomplete/);
});

test('Instagram publishes the same checked container once and verifies the image', async () => {
  const calls = [];
  const results = [
    {id: '41'}, {id: '41', status_code: 'IN_PROGRESS'}, {id: '41', status_code: 'FINISHED'},
    {id: '42'}, {id: '42', media_type: 'IMAGE', permalink: 'https://www.instagram.com/p/XYZ/'}
  ];
  const result = await publishInstagram({igId, imageUrl, caption, sleep, graph: async (path, options) => {
    calls.push([path, options]); return results.shift();
  }});
  assert.deepEqual(result, {id: '42', url: 'https://www.instagram.com/p/XYZ/'});
  assert.deepEqual(calls, [
    ['1234/media', {method: 'POST', params: {image_url: imageUrl, caption}}],
    ['41', {query: {fields: 'id,status_code'}}], ['41', {query: {fields: 'id,status_code'}}],
    ['1234/media_publish', {method: 'POST', params: {creation_id: '41'}}],
    ['42', {query: {fields: 'id,media_type,permalink'}}]
  ]);
});

test('Instagram does not activate invalid containers or resend uncertain publication', async () => {
  let posts = [];
  await assert.rejects(publishInstagram({igId, imageUrl, caption, sleep, graph: async (path, options) => {
    if (options.method === 'POST') { posts.push(path); return {id: '41'}; }
    return {id: '41', status_code: 'EXPIRED'};
  }}), /not safe/);
  assert.deepEqual(posts, ['1234/media']);
  posts = [];
  await assert.rejects(publishInstagram({igId, imageUrl, caption, sleep, graph: async (path, options) => {
    if (options.method === 'POST') posts.push(path);
    if (path.endsWith('/media_publish')) throw new Error('response lost');
    if (path.endsWith('/media')) return {id: '41'};
    return {id: '41', status_code: 'FINISHED'};
  }}), /response lost/);
  assert.deepEqual(posts, ['1234/media', '1234/media_publish']);
});
