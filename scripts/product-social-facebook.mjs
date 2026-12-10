// Meta Page Posts and Photos edges:
// https://developers.facebook.com/docs/graph-api/reference/page/posts/
// https://developers.facebook.com/docs/graph-api/reference/page/photos/
const MAX_PAGES = 30;
const NUMERIC_ID = /^[1-9][0-9]{0,24}$/;
const SELECT = 'id,from{id},is_published,message,permalink_url,attachments{url}';

function assertPage(pageId) {
  if (typeof pageId !== 'string' || !NUMERIC_ID.test(pageId)) {
    throw new Error('Expected an exact numeric Facebook Page ID');
  }
}

function isPagePost(id, pageId) {
  return typeof id === 'string' && id.startsWith(pageId + '_') &&
    NUMERIC_ID.test(id.slice(pageId.length + 1));
}

function facebookPermalink(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && ['facebook.com', 'www.facebook.com', 'm.facebook.com'].includes(url.hostname) &&
      !url.port && !url.username && !url.password) return url.href;
  } catch {}
}

function getListingIds(text) {
  if (typeof text !== 'string') return [];
  const ids = new Set();
  for (const raw of text.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
    try {
      const url = new URL(raw.replace(/[),.;!?\]}]+$/, ''));
      // A Meta link redirect or a different seller's shortened link is not proof.
      if (!/^(?:[a-z0-9-]+\.)*etsy\.com$/i.test(url.hostname) ||
          url.port || url.username || url.password) continue;
      const match = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?listing\/([1-9][0-9]{0,24})(?=\/|$)/i.exec(url.pathname);
      if (match) ids.add(match[1]);
    } catch {}
  }
  return ids;
}

/**
 * Return Etsy IDs already present on the target Page. Never follow Meta's
 * paging.next URL (it may contain an access token); use its opaque cursor only.
 * On an incomplete scan, throw rather than reporting an empty backlog.
 */
export async function scanFacebook({ graph, pageId }) {
  assertPage(pageId);
  const seen = new Map();
  const cursors = new Set();
  let after;
  for (let index = 0; index < MAX_PAGES; index++) {
    const query = { fields: SELECT, limit: '100', ...(after ? { after } : {}) };
    const page = await graph(pageId + '/posts', { query });
    if (!Array.isArray(page?.data)) throw new Error('Facebook posts scan returned no page data');
    for (const post of page.data) {
      if (!post || typeof post !== 'object') throw new Error('Facebook posts scan returned an invalid post');
      // The Page /posts edge is Page-authored; additionally reject explicit
      // sender mismatches. Composite IDs independently bind posts to the Page.
      if (post.is_published === false || (post.from?.id != null && post.from.id !== pageId)) continue;
      if (!isPagePost(post.id, pageId)) throw new Error('Facebook posts scan returned an unrecognised Page post ID');
      const links = Array.isArray(post.attachments?.data) ? post.attachments.data.map(a => a?.url) : [];
      const listingIds = new Set([post.message, ...links].flatMap(value => [...getListingIds(value)]));
      const url = facebookPermalink(post.permalink_url);
      for (const id of listingIds) if (!seen.has(id)) seen.set(id, { id: post.id, ...(url ? { url } : {}) });
    }
    if (!page.paging?.next) return seen;
    const cursor = page.paging?.cursors?.after;
    if (typeof cursor !== 'string' || !cursor || cursor.length > 4096 || cursors.has(cursor)) {
      throw new Error('Facebook posts scan could not finish safely');
    }
    cursors.add(cursor);
    after = cursor;
  }
  throw new Error('Facebook posts scan exceeded its limit; publication skipped');
}

/** Post one already-approved image. Call exactly once; caller owns dedup and receipts. */
export async function publishFacebook({ graph, pageId, caption, imageUrl }) {
  assertPage(pageId);
  const r = await graph(pageId + '/photos', {
    method: 'POST',
    params: { url: imageUrl, caption, published: 'true' },
  });
  // The endpoint also returns a photo ID: that is not proof of a feed post.
  if (!isPagePost(r?.post_id, pageId)) throw new Error('Facebook did not return a verified Page post ID; inspect before retrying');
  return { id: r.post_id, url: 'https://www.facebook.com/' + pageId + '/posts/' + r.post_id.slice(pageId.length + 1) };
}
