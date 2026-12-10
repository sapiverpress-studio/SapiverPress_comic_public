import {setTimeout as delay} from 'node:timers/promises';

const numericId = value => typeof value === 'string' && /^[1-9][0-9]{0,29}$/.test(value);

function listingIds(caption) {
  if (typeof caption !== 'string') return [];
  const ids = new Set();
  for (const match of caption.matchAll(/https:\/\/[^\s<>"')\]]+/gi)) {
    let url;
    try { url = new URL(match[0].replace(/[.,;!?]+$/, '')); } catch { continue; }
    if (url.username || url.password || url.port || !/(?:^|\.)etsy\.com$/i.test(url.hostname)) continue;
    const id = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?listing\/([1-9][0-9]{0,19})(?:\/|$)/i.exec(url.pathname)?.[1];
    if (id) ids.add(id);
  }
  return ids;
}

function permalink(value) {
  let url;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['www.instagram.com', 'instagram.com'].includes(url.hostname) ||
      !/^\/(?:p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return undefined;
  return `https://www.instagram.com${url.pathname}`;
}

/** No resumptions from provider URLs; only use the cursor on the same verified account edge. */
export async function scanInstagram({graph, igId}) {
  if (!numericId(igId)) throw new Error('Invalid Instagram account ID');
  const seen = new Set();
  const found = new Map();
  let after;
  for (let page = 0; page < 30; page++) {
    const response = await graph(igId + '/media', {
      query: {fields: 'id,caption,permalink', limit: '100', ...(after ? {after} : {})}
    });
    if (!Array.isArray(response?.data) || (response.paging && typeof response.paging !== 'object')) {
      throw new Error('Instagram history response is incomplete');
    }
    for (const post of response.data) {
      if (!numericId(post?.id)) throw new Error('Instagram history contains an invalid media ID');
      const url = permalink(post.permalink);
      for (const id of listingIds(post.caption)) if (!found.has(id)) {
        found.set(id, {id: post.id, ...(url ? {url} : {})});
      }
    }
    if (!response.paging?.next) return found;
    after = response.paging.cursors?.after;
    if (typeof after !== 'string' || !after || after.length > 4096 || seen.has(after)) {
      throw new Error('Instagram history pagination cannot be verified');
    }
    seen.add(after);
  }
  throw new Error('Instagram history exceeded its safe scan limit');
}

/** The caller must durably claim the listing before calling this function. */
export async function publishInstagram({graph, igId, caption, imageUrl, sleep = delay}) {
  if (!numericId(igId) || typeof caption !== 'string' || !caption.trim() ||
      Array.from(caption).length > 2200) throw new Error('Invalid Instagram publication inputs');
  let image;
  try { image = new URL(imageUrl); } catch { throw new Error('Invalid Instagram image URL'); }
  if (image.protocol !== 'https:' || image.username || image.password || image.port ||
      !/\.jpe?g$/i.test(image.pathname)) throw new Error('Instagram needs a public HTTPS JPEG');

  const container = await graph(igId + '/media', {
    method: 'POST', params: {image_url: image.href, caption}
  });
  if (!numericId(container?.id)) throw new Error('Instagram did not return a media container ID');
  let finished = false;
  for (let check = 0; check < 6; check++) {
    const status = await graph(container.id, {query: {fields: 'id,status_code'}});
    if (status?.id !== container.id) throw new Error('Instagram container read-back did not match');
    if (status.status_code === 'FINISHED') { finished = true; break; }
    if (status.status_code !== 'IN_PROGRESS') {
      throw new Error('Instagram media container is not safe to publish');
    }
    if (check < 5) await sleep(10_000);
  }
  if (!finished) throw new Error('Instagram media processing did not complete in time');

  // Never retry this POST automatically, even if no response came back.
  const post = await graph(igId + '/media_publish', {
    method: 'POST', params: {creation_id: container.id}
  });
  if (!numericId(post?.id) || post.id === container.id) {
    throw new Error('Instagram publication not safely confirmed');
  }
  const observed = await graph(post.id, {query: {fields: 'id,media_type,permalink'}});
  if (observed?.id !== post.id || observed.media_type !== 'IMAGE') {
    throw new Error('Instagram published media could not be verified');
  }
  const url = permalink(observed.permalink);
  return {id: post.id, ...(url ? {url} : {})};
}
