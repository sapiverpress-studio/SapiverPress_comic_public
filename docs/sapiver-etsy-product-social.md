# Sapiver Prints product posts

This is a separate on-demand Facebook Page and Instagram professional-account pipeline.
It does not publish to Pinterest and does not change the Daily Brief or Comic publishers.
It reads the live Etsy catalogue feed and the existing Sapiver Prints Pin receipts;
only still-active products with their own verified Pin receipt and product image qualify.

## Operator use

- **Plan** is the default. It reads the already-configured Meta Page and its linked
  Instagram account, checks existing posts, lists missing destinations, and validates
  the prepared cover images without publishing or staging files publicly.
- **Publish** is only for a newly and explicitly approved batch: run the workflow
  on main as the owner with the exact confirmation PUBLISH_PRODUCTS. The Dot can
  also submit one new, owner-authored request file at
  social/product-social/requests/<24 lowercase hex characters>.json. Its JSON fields
  are command (PUBLISH_PRODUCTS), scope (satpin or all_missing) and requestedAt
  (current ISO 8601 UTC timestamp). The push must add that one file and change
  nothing else. Merges of this workflow run only the read-only plan.
- satpin is the default, scoped to the four Dec 10 releases. The explicit
  all_missing setting handles at most four active products in a batch, not the
  whole backlog. No scheduled public runs. Run the Etsy audit and sync first if
  the listing feed is stale. Select Facebook and Instagram only.
- The workflow reuses the existing, verified Sapiver Press Meta Page and its
  configured linked Instagram professional account. No new credentials are
  stored. A photo is fitted against a 4:5 white canvas without cropping.
- A destination is skipped when an owned post already includes the exact Etsy
  listing URL, or a receipt exists. Before any Meta publish call the worker must
  commit a per-destination reservation to main. If the publish response is
  uncertain, inspect the actual Page or account: never clear a reservation or
  repeat a POST without manually verifying that the first attempt did not go live.
  Instagram captions include the Etsy reference but don't rely on a clickable caption link.
