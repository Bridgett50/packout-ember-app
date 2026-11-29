# Product-match research (PackOut Ember)

Researched Nov 27, 2026 (CT) for Loving Grace / PackOut Ember. The question: how can each inventory item get a direct product page link, a price, a store name, and a date, using only free, terms-allowed methods, with no paid API keys and no scraping that breaks a site's terms?

This note is in our own words. No third-party source code is copied into the product. Where a project is useful, we describe the idea and link to it.

Owner decision (Bridgett, t2152u, Nov 27, 2026, CT): matches should work like Scanlily. A match is auto-accepted. The reviewer only rejects or changes one. A rejected match triggers a new lookup or a manual URL.



## Shipped approach after owner Go t2158s9830 (Nov 27, 2026, CT)

The fictional `product-catalog.json` demo catalog was removed from the app, the Review UI, and fixtures used on the demo path. MOCK remains only for fictional customer and claim names.

Live lookup, when `PRODUCT_LOOKUP=serper` or `live` and `SERPER_API_KEY` is set, follows this pipeline (R1: only Muse Ember is the AI):

1. Muse Ember writes a short search phrase (brand and model when readable, otherwise plain words).
2. Serper Shopping (`POST https://google.serper.dev/shopping`) returns the top 5 results.
3. Muse Ember picks one result in a text-only call, with a reason.
4. Code checks for an https link and a numeric price, resolves a Google redirect when Serper returns one (and records which), does one live page check, and saves source, price, and a price-as-of timestamp.
5. A passing match is auto-accepted with an "Auto-matched: similar item" label, and Ember's match reason is shown next to it. The label means a similar replacement, not a claim that the exact item was found. A rejection triggers a new lookup. Edit history is kept.
6. When there is no match, the UI shows "No store match yet, add a link" and cost stays blank. The app never invents a product, link, or price.

An optional Best Buy Products API adapter runs only when `BESTBUY_API_KEY` is set and is skipped when unset. When it is enabled, the UI shows the Best Buy logo and does not keep Best Buy prices longer than 72 hours (Best Buy API terms, https://developer.bestbuy.com/legal). Serper results are attributed as "Results via Serper (Google Shopping)".

Default replay and CI leave `PRODUCT_LOOKUP` unset. Tests inject shopping payloads and a picker; they do not call the live APIs.

## What we need

PackOut already has an Ember description, category, optional brand and model, and a photo. We usually do not have a barcode. The demo must stay fictional and $0. Checkers and default replay must not call the network.

## Projects and sources reviewed

### 1. Homebox

- URL: https://github.com/sysadminsmedia/homebox
- License: GNU Affero General Public License v3.0 (https://github.com/sysadminsmedia/homebox/blob/main/LICENSE)
- How it finds a product: it looks up a scanned barcode. It calls UPCitemdb's free trial lookup, optional Barcode Spider (needs a token), and Open Food Facts / Open Beauty Facts / Open Products Facts (no key, identified User-Agent recommended). See `backend/app/api/handlers/v1/v1_ctrl_product_search.go` and v0.25.0 release notes (https://github.com/sysadminsmedia/homebox/releases/tag/v0.25.0).
- Price and link: UPCitemdb can return merchant offers with a price, a link, and an update time. The Open*Facts path returns name, brand, and a product page, not a reliable current shelf price.
- Free / terms: the project itself is AGPL. We must not copy its code into this MIT repo without a license change and attribution we are not making. The idea — call a documented barcode API, do not scrape HTML — is reusable in our own words.
- Limit for us: our Gate 2 items are household photos without barcodes, so a barcode-only path will usually miss.

### 2. Grocy

- URL: https://github.com/grocy/grocy
- License: MIT (https://github.com/grocy/grocy/blob/master/LICENSE.md)
- How it finds a product: it is a household stock and grocery app. Barcodes attach to products the household already knows. Prices are entered or stored as part of stock, not fetched from a store page.
- Free / terms: yes, self-hosted, MIT.
- What we can reuse: not a shopping-search engine. It does not solve "photo or description to a retailer product page."

### 3. Snipe-IT

- URL: https://github.com/grokability/snipe-it
- License: GNU Affero General Public License v3.0
- How it finds a product: IT asset management. Barcodes and QR codes identify *our* assets, not a retail listing. There is no shopping-price lookup.
- What we can reuse: asset history and check-in/out are a useful *pattern* for edit history, not a product-match implementation. We will not copy AGPL code.

### 4. "Shelf" home-inventory apps

No single clear open-source "Shelf" project was found that already does description-to-retailer-page matching with a documented free API and a reusable license. Nothing is copied from a project we could not identify.

### 5. UPCitemdb (free Explorer / trial API)

- URLs: https://www.upcitemdb.com/api , plan comparison https://www.upcitemdb.com/wp/docs/main/development/plan/ , terms https://www.upcitemdb.com/terms
- License / terms: a limited, non-exclusive, terminable license. Not an open-data license. They may throttle or cut off use.
- How it finds a product and price: documented HTTP API. Lookup by UPC/EAN; text search on the trial search endpoint. The free plan needs no signup and no key. Responses can include title, brand, model, and offers with merchant, price, link, and `updated_t`.
- Free / allowed: yes, if we stay on the published trial endpoints and rate limits (100 combined requests per day, 20 searches per day, burst limits). Free-plan offer links are often redirected through upcitemdb.com, not always a raw merchant URL. Paid plans require a key and a fee; we will not use them.
- What we can reuse: call the documented trial search/lookup, parse JSON, pick a safe https offer, record merchant, price, and date. Do not scrape their website. Do not call this from default replay, CI, or checkers (rate limits and $0 / no-network rules).
- Limit: 20 searches/day is too small for a 118-photo holdout or a public demo that hits the network on every page load.

### 6. Open Products Facts, Open Food Facts, Open Beauty Facts

- URLs: https://world.openproductsfacts.org/data (and the food / beauty sisters), API notes https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/
- License: Open Database License (ODbL) for the database; CC-BY-SA for many photos. Public reuse requires attribution and share-alike for adapted databases.
- How it finds a product: barcode lookup on a documented JSON API (`/api/v3/product/{code}.json`) with a descriptive User-Agent. Full-text search exists on the legacy `/cgi/search.pl` endpoint and is not recommended for new integrations. Structured v2 search is not full-text. Prices are not a core, current retail field.
- Free / allowed: yes, no key, but 1 API call should be 1 real user action; bulk use should go through the published dumps, not API scraping. Rate limits apply (on the order of 10–15 reads per minute per IP).
- What we can reuse: if we ever have a barcode, look up the official product page and name, and attribute Open Products Facts. We will not copy dumps into this repo.
- Limit: our demo photos are furniture and household items, not groceries, and they have no barcode in the fixture. This path will usually miss.

### 7. Wikidata Query Service

- URLs: https://www.wikidata.org/wiki/Wikidata:Data_access , https://www.wikidata.org/wiki/Wikidata:Licensing , price property https://www.wikidata.org/wiki/Property:P2284
- License: structured data is CC0.
- How it finds a product: SPARQL can find an item by brand or model and sometimes an official website. A list price (P2284) exists but is sparse and is not a live store quote.
- Free / allowed: yes, with normal query-service courtesy limits.
- What we can reuse: a fallback official product or manufacturer page, clearly dated as Wikidata, not as a store offer. Not a substitute for a retailer price.

### 8. ShopSavvy and similar paid catalog APIs

- URL: https://shopsavvy.com/data
- How it finds a product: barcode, ASIN, URL, or model, then retailer offers and history.
- Free / allowed: no. Credits are billed. Out of scope under a $0 / no-paid-key rule.

### 9. Google Shopping, Amazon, Walmart, HTML result scraping, and Serper

- A Google Shopping *search link* (`https://www.google.com/search?tbm=shop&q=...`) is just a URL the adjuster opens. We already generate that. It is not a scrape and not a direct product page.
- Fetching Google, Amazon, or Walmart search-result HTML ourselves to extract the first product URL and price would break ordinary site terms and is disallowed here. This app does not scrape store result pages.
- Serper (`https://serper.dev`) resells search and Google Shopping results that it scrapes from Google. Using Serper was Bridgett's choice (owner Go t2158s9830, Nov 27, 2026, CT). Serper is a separate company from SerpApi. Google has a pending lawsuit against SerpApi over scraping and reselling Google results: *Google LLC v. SerpApi, LLC*, No. 4:25-cv-10826 (N.D. Cal., filed Dec. 19, 2025), docket https://www.courtlistener.com/docket/72059948/google-llc-v-serpapi-llc/ ; see also The Verge, Dec. 22, 2025, https://www.theverge.com/news/848365/google-scraper-lawsuit-serpapi .
- Official retailer APIs (Best Buy and similar) need keys and often a developer account. The optional Best Buy adapter is skipped unless `BESTBUY_API_KEY` is set.

### 10. Scanlily (closed product, used as a behavior reference only)

- Scanlily is a closed product, not a source of code. Bridgett's direction is behavioral: buy links and values can be auto-accepted; a person steps in only to reject or change one. We are not copying Scanlily code, assets, or catalog.

### 11. ClaimVision (Loving Grace, earlier work)

- Our own export keeps prices blank unless a source exists, and it does not invent an ESX. Product links stay in the companion Product Links report and in our CSV / share view. (Update Nov 29, 2026, CT: the contents workbook now uses PackOut's own column names; the earlier vendor-template layout was removed from the repository.)

## Approach we are picking, and why

Use a three-layer matcher, in this order:

1. **Demo / default replay (superseded by t2158s9830).** The committed fictional product catalog was removed. Replay now shows "No store match yet, add a link" and leaves cost blank unless a reviewer enters a manual URL. Live Serper lookup is off unless `PRODUCT_LOOKUP` is set.

2. **Documented live lookup, off by default.** A pluggable client can call UPCitemdb's free trial search/lookup, and barcode-only Open Products Facts, when a human turns that path on. Tests cover it with a fake `fetch`. Default replay, checkers, and this $0 session do not call those APIs. If they ever run, we stay inside published rate limits, send a real User-Agent, and record the merchant, price, date, and whether the link is a direct page or a redirect.

3. **Human override.** Auto-accept the first match (owner Go, t2152u). The reviewer may edit fields, paste a manual https URL, or reject. A rejection runs the matcher again, skipping the rejected URL, or accepts a manual URL. Every step is stored in an edit history. Auto-accepted matches are labeled "Auto-matched: similar item" and flow into the CSV, the companion Product Links report, and the tokenized adjuster share link, with Ember's reason shown next to the label.

We are not copying Homebox, Grocy, or Snipe-IT code (AGPL in two of those cases, and the MIT grocery app does not do retailer search). We are using the same *kind* of design Homebox uses: talk only to documented APIs or to our own catalog, never scrape a store results page.

## Honest limits

- A live Serper match is auto-accepted only when the final link is a product-detail page on the same store the price came from. Otherwise the Google Shopping link may be kept and labeled "Price shown on Google Shopping," or the line stays unmatched with a blank cost.
- Without a barcode, free public databases often will not return a current retailer offer.
- UPCitemdb's free search quota is small and its free links may be redirects. It is not enabled in replay.
- Wikidata almost never has a current shelf price.
- We cannot truthfully claim a live Amazon or Walmart product page and price without a paid API or a terms-breaking scrape.
- A live import of the Excel workbook into installed Xactimate still has not been run.
- The contents workbook uses PackOut's own column names; product links stay in the companion report.

