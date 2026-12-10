import test from 'node:test';
import assert from 'node:assert/strict';
import { scanFacebook, publishFacebook } from '../scripts/product-social-facebook.mjs';

const pageId = '123456789';

test('Facebook scan binds posts to the Page and finds exact Etsy IDs in text or attachment links', async () => {
  const calls = [];
  const graph = async (path, options) => {
    calls.push([path, options]);
    if (!options.query.after) return {
      data: [
        { id: pageId + '_101', from: { id: pageId }, is_published: true,
          message: 'PDF: https://www.etsy.com/uk/listing/4636854573/first-sounds.',
          permalink_url: 'https://www.facebook.com/sapiver/posts/101' },
        { id: pageId + '_102', from: { id: '999' }, message: 'https://etsy.com/listing/123450' },
        { id: pageId + '_103', is_published: false, message: 'https://etsy.com/listing/123451' },
        { id: pageId + '_104',
          message: '(https://notetsy.com/listing/123452) https://etsy.com.evil.example/listing/123453 https://www.etsy.com/listing/123454bad' },
        { id: pageId + '_105',
          message: 'Download',
          attachments: { data: [{ url: 'https://sapiverprints.etsy.com/listing/4636854750?ref=facebook' }] },
          permalink_url: 'https://notfacebook.example/105' },
      ],
      paging: { next: 'https://graph.facebook.com/me?access_token=unused', cursors: { after: 'cursor' } },
    };
    return { data: [
      { id: pageId + '_106', message: 'Duplicate https://etsy.com/listing/4636854573?ref=somewhere' },
      { id: pageId + '_107', message: 'Another https://www.etsy.com/listing/4636853809/' },
    ], paging: { cursors: { after: 'terminal' } } };
  };
  assert.deepEqual([...await scanFacebook({ graph, pageId })], [
    ['4636854573', { id: pageId + '_101', url: 'https://www.facebook.com/sapiver/posts/101' }],
    ['4636854750', { id: pageId + '_105' }],
    ['4636853809', { id: pageId + '_107' }],
  ]);
  assert.deepEqual(calls.map(([path, options]) => [path, options.query.after]), [
    [pageId + '/posts', undefined],
    [pageId + '/posts', 'cursor'],
  ]);
});

test('Facebook scan fails closed on invalid data, a missing or looping cursor, or a foreign post ID', async () => {
  const fail = (result, pattern) => assert.rejects(scanFacebook({ pageId, graph: async () => result }), pattern);
  await fail(null, /no page data/);
  await fail({ data: [], paging: { next: 'partial' } }, /could not finish safely/);
  await fail({ data: [], paging: { next: 'partial', cursors: { after: 'same' } } }, /could not finish safely/);
  await fail({ data: [{ id: '999_123' }] }, /unrecognised Page post/);
  await assert.rejects(scanFacebook({ pageId, graph: async () => { throw Error('read denied'); } }), /read denied/);
});
test('Facebook scan caps pagination and never treats an incomplete scan as empty', async () => {
  let count = 0;
  await assert.rejects(scanFacebook({ pageId, graph: async () => ({
    data: [], paging: { next: 'more', cursors: { after: String(++count) } },
  }) }), /exceeded its limit/);
  assert.equal(count, 30);
});
test('Facebook publish uses the approved URL and caption exactly once and requires post_id not just photo id', async () => {
  const calls = [];
  const caption = 'An actual Etsy printable\nhttps://www.etsy.com/listing/4636854573';
  const imageUrl = 'https://i.etsystatic.com/photo.jpg';
  const graph = async (...args) => { calls.push(args); return { id: '5462', post_id: pageId + '_542' }; };
  assert.deepEqual(await publishFacebook({ graph, pageId, caption, imageUrl }), {
    id: pageId + '_542', url: 'https://www.facebook.com/' + pageId + '/posts/542',
  });
  assert.deepEqual(calls, [[pageId + '/photos', { method: 'POST', params: { url: imageUrl, caption, published: 'true' } }]]);
  await assert.rejects(publishFacebook({ graph: async () => ({ id: '5462' }), pageId, caption, imageUrl }), /inspect before retrying/);
});
test('invalid Page identifiers cannot change API route; an ambiguous POST is not retried', async () => {
  let count = 0;
  const graph = async () => { ++count; throw Error('expected test error'); };
  await assert.rejects(scanFacebook({ graph, pageId: '../me' }), /numeric Facebook Page ID/);
  await assert.rejects(publishFacebook({ graph, pageId: 'me' }), /numeric Facebook Page ID/);
  assert.equal(count, 0);
  await assert.rejects(publishFacebook({ graph, pageId, caption: 'approved', imageUrl: 'https://example.com/img.jpg' }), /expected test error/);
  assert.equal(count, 1);
});
