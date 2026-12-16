# Hen & Bea phonics carousel

The existing morning task creates one new, checked idea. This workflow publishes
one Facebook multi-photo Page post, one Instagram feed carousel, one Pinterest
video Pin and one YouTube Short (Made for Kids). It does not touch Daily Brief,
Etsy, email, Stories, TikTok, or paid advertising.

## Prepare and publish

1. Choose a verified Hen & Bea companion book and a real artwork crop. Prepare
   a JSON file with four `slides` plus a separate `pin` cover. Each item has
   `eyebrow`, `title`, and `body`; a slide may include a short practice
   `symbol` in place of the artwork. Add top-level `footer` (short website
   address and book title), `title`, `description`, `caption`, and
   `destination` (exact matching live paid product URL on `https://suite.sapiverpress.co.uk/shop/phonics/`). Use the companion book only to check the lesson and artwork. The publisher checks the exact shop route and that checkout is accepting orders before attempting any post. Do not put links in the
   title, description or caption themselves; the publisher appends the checked link.
2. Install Pillow and FFmpeg in the rendering environment. Extract the original
   Andika Regular/Bold 7.000 files. Run
   `python scripts/render-phonics-carousel.py --spec spec.json --art crop.png --fonts font-folder --out output`.
3. Proof four PNGs, the cover, and the entire 14-second video for phone
   legibility, correct phonics and an accurate call to action. Save the PNGs,
   MP4 and caption to the private Socials Drive folder first. Add only the
   intended public files (`01.jpg`–`04.jpg`, `pin.jpg`, `short.mp4`, and
   `request.json`) in one fresh commit under
   `social/hen-bea-phonics/YYYY-MM-DD/`, using the London date. Refresh
   `requestedAt` after review within 30 minutes of the workflow run. Use
   `[skip netlify]` in the request commit. Do not commit assets for reviews
   or tests. Only an exact new request from the configured owner triggers the workflow.
4. Check the date's durable `receipt.json` and verify the provider links. A
   reservation or check-required status is not proof of failure or publication.
   Never repeat a whole campaign to recover one uncertain channel. The
   YouTube upload response is not proof of completed processing: check the
   actual Short on Sapiver Press before reporting it live.

YouTube does not make URLs in Shorts descriptions clickable. The workflow
includes the exact link in the description and the renderer puts the site
address on screen. Facebook and Pinterest posts link directly to the matching shop product. The Instagram carousel and YouTube Short also show `suite.sapiverpress.co.uk/shop` so viewers can find it without a tappable link.

If Pinterest cannot prepare its video, the workflow uses the reviewed cover as a regular image Pin with the same link. It attempts the Pin creation only once.
