# SEO & AEO: Hub vs Semrush gap audit

> **2026-12-08: DataForSEO was removed from the Hub.** References to it below are historical. Keyword demand now
> comes from Search Console, tracking from SerpApi; the Keywords page, the map-pack grid and the backlinks panels are gone.

Date: 2026-12-07. Semrush project 23681540 (`www.alwaysreadyrepair.com`), SEO Dashboard as of Dec 6, 2026.
Hub data: `staging/seo/snapshot.json` in `arr-hub-staging-snapshotbucket-…` (taken 2026-12-03), plus the code on
`main` at `b8e67ef`.

## Headline

1. **The Hub's deployed SEO data is almost empty.** The staging snapshot holds only the site crawl. Rankings,
   map pack, map grid, AI answers, keywords, competitors, Search Console and spend are all empty arrays or null.
   This AWS account has no `production/seo/snapshot.json` (only the staging bucket exists), so the production
   state is unverified. Until a full `npm run seo:refresh` publishes, most `/seo` pages show nothing to compare.
2. **Semrush tracks ~10× more searches.** It has 116 keywords across 3 Google campaigns, checked daily. The Hub
   tracks 12 keywords × 7 cities × 2 devices, checked weekly.
3. **The Hub is ahead on local and AI coverage.** It has the map-pack grid, more AI engines, Spanish prompts and
   prompts run from Orland Park. Semrush runs its AI campaigns at US national level and has no Local tool on this
   project.
4. **Semrush covers whole-domain metrics the Hub doesn't show for ARR.** These are total organic traffic and
   keywords, authority, backlinks and a backlink audit.

## Side by side

| Area | Semrush | Hub | Gap |
|---|---|---|---|
| Rank tracking scope | 116 keywords; Google desktop 60462 (Orland Park), phone 60462, desktop 60464 (Palos Park); daily | 12 keywords × 7 cities × desktop+mobile = 168 checks, depth 50; weekly (daily optional) | Hub misses branded terms (e.g. "always ready hvac palos…", "always ready repair reviews", "ready repair"), long-tail city terms (e.g. "ac tune up palos park", "furnace repair palos heights") and Palos Park as a market |
| Rank results (30 days to Dec 6) | 86/116 ranked; top 3: 16; top 10: 41; top 20: 66; visibility 12.2% (10.6% last 7 days, −11%); avg position 61 → 36 | No rankings in the deployed snapshot | Nothing to compare until a refresh runs |
| Rank method | Positions include the local pack by default (`linktype_filter=0`) | Organic only; map pack tracked separately | Same keyword can show a better Semrush position. Compare with Semrush's "exclude local pack" filter. |
| Site audit scope | 218 pages, following links and subdomains, weekly | 212 pages from the sitemap only | 6 pages Semrush reaches by link aren't in the sitemap (2 are redirects) |
| Site audit result | Health 97%, 0 errors, 293 warnings, 59 notices | 93 of 212 pages with at least one finding | Different checks; see below |
| Domain-wide | Organic traffic 643/mo (−34.85%), 998 organic keywords, Authority Score 21, 5.2K referring domains, 14K backlinks, monthly trend since Jan | Only inside the competitor profile (DataForSEO keywords, etv, referring domains, backlinks) when the `competitors` step runs; no history | No ARR domain trend; no authority figure; no backlink audit |
| Competitors | By whole-domain overlap: TR Miller 4.8K, Allied 4.5K, Eanes 3.5K, Polar 2.9K, Doornbos 1.3K, ARR 643, Any Season 214, Precision 92, B & Z 46 | Discovered from who appears in the 12 tracked SERPs (top 8, directories removed); empty in the deployed snapshot | Different definition. Hub has no keyword gap or backlink gap. |
| AI visibility | ChatGPT (SearchGPT) 24 prompts, Google AI 24, Gemini 26, US national. Mentions 6 (ChatGPT 1, AI Overview 2, AI Mode 3, Gemini 0); 32 citations. TR Miller: 43 mentions, 36 citations. | 8 prompts × ChatGPT, Claude, Perplexity, Gemini, AI Overview, AI Mode, from Orland Park; AEO Tracker adds Grok and Spanish | Hub has fewer prompts and no per-competitor citation benchmark. It has more engines and local placement. |
| Local / maps | Not enabled on this project | City-centre map pack plus a 54-point map grid | Hub ahead |
| Search data | GA and GSC tabs on the dashboard | `/seo/search-console` exists; `searchConsole` is null in the deployed snapshot | Hub GSC isn't connected yet (`GSC_SERVICE_ACCOUNT`) |

## Site audit: check by check

Semrush findings on the Dec 5 crawl (issue id → pages):

| Semrush issue | Pages | Hub check? |
|---|---|---|
| 132 Uncached JavaScript and CSS files | 213 | No. Lighthouse/CrUX (`site-performance-refresh`) covers speed but not cache headers. |
| 112 Low text-to-HTML ratio | 79 | No |
| 213 Pages with only one internal link | 52 | No. The Hub doesn't build a link graph. |
| 223 Content not optimized | 3 | No |
| 216 Links with no anchor text | 2 | No |
| 218 External links returning 403 | 2 | No. External links aren't checked. |
| 117 Low word count | 1 | Partly: `thin-content` flags 5 pages |

Hub findings Semrush doesn't raise (deployed snapshot):

| Hub check | Pages | Semrush |
|---|---|---|
| `faq-without-schema` (Q&A content without FAQPage JSON-LD) | 73 | No equivalent |
| `meta-description-long` (>160 chars) | 10 | Not flagged |
| `title-too-long` (>60 chars) | 7 | Not flagged (Semrush's limit is 70) |
| `h1-multiple` | 3 | Not flagged |
| `og-missing` | 2 | Semrush counts Open Graph on 211 pages |
| `title-too-short` | 1 | Not flagged |
| AI crawlers blocked in robots.txt, llms.txt present, homepage business schema | site-level, all passing | Only llms.txt (id 137/219) |

**Discrepancy to check:** Semrush reports schema.org markup on **0** pages. The Hub's crawl found JSON-LD on 44
pages (HVACBusiness 39, FAQPage 9, Service 8). Semrush's `schemaOrg` counter may count microdata only, or its
crawler may not see the JSON-LD. Open Site Audit → Markup in Semrush before trusting either number.

## Recommendations, in order

1. **Publish a full refresh.** Run `npm run seo:refresh` (about $2.80 at list prices) and connect
   `GSC_SERVICE_ACCOUNT`, so rankings, AI, local, competitors and GSC have real data. Confirm where the
   production snapshot lives.
2. **Widen the keyword set where it matters.** Add branded terms and the long-tail city terms Semrush shows ARR
   ranking #1–2 for, plus Palos Park as a market. Use each keyword's `markets` to limit it to one city, so the
   cost doesn't scale by 7 × 2. Pulling Semrush's tracking data through the API isn't practical: position rows
   cost 100 units per keyword, and the account had 2,100 units left before this audit (1,500 after).
3. **Add link-graph checks to the crawl.** Follow internal links, not just the sitemap. Report internal inlinks per
   page, orphaned and one-link pages, broken internal/external links and empty anchors. Add cache-header and
   text-ratio checks on the same fetches. These are free, since they reuse the crawl.
4. **Show ARR's own domain footprint over time.** Show organic keywords, estimated traffic, referring domains and
   backlinks for ARR from each `competitors` run, as a trend. 5.2K referring domains is high for Authority
   Score 21 and worth a backlink audit, in Semrush (enabled on the project) or as a Hub view.
5. **Grow AI prompts from 8 toward ~24.** Show mentions and citations per competitor beside ARR's. Keep counts
   with denominators, and no composite "AI visibility" score (Hub honesty rule).
6. **Resolve the schema.org discrepancy** above before reporting schema coverage to anyone.

## Notes

- This audit used 600 Semrush API units: project, campaigns, audit snapshots, audit info, issue catalog,
  rankings overview, visibility trend. The SEO Dashboard figures were read from the Semrush UI.
- Semrush traffic and Hub traffic are both third-party estimates, not analytics. Label them that way on any page.
