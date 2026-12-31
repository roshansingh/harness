# Search and page reading

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

All pages were read on 2026-12-30. "n.d." means the page shows no date. I tested nothing hands-on.

## Search APIs

| API | Price per 1,000 | Storing results |
|---|---|---|
| [Brave](https://brave.com/search/api/) (n.d.) | $5 | [Terms](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service) (2026-09-01): transient storage only. Storage rights need a custom plan. Results can't be used to evaluate or benchmark AI. |
| [Exa](https://exa.ai/pricing) (n.d.) | Lite $4, auto $7, deep $12; contents $1 per 1,000 pages | [Terms](https://exa.ai/terms) (no date found): no copying of information obtained through the service without permission. |
| [Tavily](https://docs.tavily.com/documentation/api-credits) (n.d.) | $8 basic, $16 advanced, pay-as-you-go | [Terms](https://www.tavily.com/terms) (2026-05-04): no explicit caching rule found. |
| [Parallel](https://docs.parallel.ai/getting-started/pricing) (n.d.) | Fast $1, advanced $5; extract $1–5 | [Terms](https://parallel.ai/customer-terms) (n.d.): no caching for *other* end customers. Parallel may train on outputs. |
| [Gemini with Google Search](https://aistudio.google.com/docs/pricing) (n.d.) | $14 after 5,000 free per month | [Terms](https://aistudio.google.com/docs/terms) (effective 2026-03-23): grounded text storable up to two years, with conditions and display rules. |
| [Bing grounding](https://www.microsoft.com/bing/apis) (n.d.) | $14; moving to Web IQ, no price shown | [Terms](https://www.microsoft.com/en-us/bing/apis/grounding-legal-enterprise) (Nov 2025): only within your own work product, not as a database. |
| [Perplexity](https://docs.perplexity.ai/docs/getting-started/pricing) (n.d.) | $5, fast $1 | Not checked |
| [Keenable](https://docs.keenable.ai/pricing) (n.d.) | $4 after 100,000 free per month | [Terms](https://keenable.ai/terms) (2026-10-03): internal use; no caching rule found. |

**Closed or closing**
- Google's Custom Search API is closed to new customers and ends [2027-01-01](https://developers.google.com/custom-search/v1/overview) (n.d.).
- The original Bing APIs retired on [2025-08-11](https://learn.microsoft.com/en-us/lifecycle/announcements/bing-search-api-retirement) (2025-05-16).

**Quality comparisons** (neither is fully disinterested)
- [OpenBenchmarks](https://openbenchmarks.com/web-search/best-web-search-api-for-ai-agents-for-deep-research) (2026-12-29) ran 100 multi-search company-discovery questions.
  - F1: Parallel advanced 51.4, Exa lite 51.3, Parallel fast 50.4 (statistical tie); Tavily 35.3; Brave 28.0.
  - Median cost per task: Brave $0.144, Exa lite $0.327, Parallel fast $0.494.
  - It sells no search API, but [many partners are customers](https://openbenchmarks.com/about) (n.d.).
- [cloro](https://cloro.com/blog/web-search-api-benchmark/) (2026-11-28) is **vendor-run**.
  - Agent test: Parallel 70.0, Keenable 69.5, Exa 65.9, Brave 47.5, Tavily 46.9.
  - Brave was much closer on single-search factual questions (89.7% against 95.0% for Exa and Parallel).

In both agent tests, the agent could not open pages, so they measure snippets more than your full pipeline.

## Extraction

- **Trafilatura** is free, Apache 2.0, and [extracts dates](https://trafilatura.readthedocs.io/en/latest/) (n.d.). On [WCXB](https://webcontentextraction.org/) (April 2026) it scored F1 0.924 on articles but 0.575 on forums and 0.562 on products. The author appears to maintain a competing extractor.
- **Firecrawl** costs [$99 per month for 100,000 credits](https://www.firecrawl.dev/pricing) (n.d.).
  - A page is 1 credit. A PDF page is 2 per the [billing docs](https://docs.firecrawl.dev/billing) (n.d.), though the pricing page says 1.
  - 403s aren't charged.
- **Jina Reader** handles PDFs and [bills output tokens](https://jina.ai/reader/) (n.d.). I couldn't confirm the token rate.
- **Hosted success rates:** Firecrawl 89.7%, Jina 86.8% ([WebCrawlerAPI](https://webcrawlerapi.com/benchmarks/scrape-quality), 2026-10-12, **vendor-run**).
- **Headless browser:** Cloudflare Browser Run is [$0.09 per hour](https://developers.cloudflare.com/browser-run/pricing/) after 10 included hours (2026-11-20). It [always identifies as a bot](https://developers.cloudflare.com/browser-run/faq/) (2026-12-08).
- **Claude's web fetch** has no added fee and reads PDFs, but [doesn't render JavaScript](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool.md) (n.d.).
- **PDF tables:** Mistral OCR 4.1 is [$4 per 1,000 pages](https://docs.mistral.ai/inference/pricing) (n.d.). [ParseBench](https://arxiv.org/html/2604.08538v3) (2026-04-13, apparently **vendor-run** by LlamaIndex) scored tables at LlamaParse Agentic 90.7 (about 1.2¢ per page), Gemini 3 Flash 89.9 and Docling 66.4.

## Passages instead of truncation

- One [SIGIR 2026 paper](https://arxiv.org/html/2602.21456) (2026-06-19) used BM25 with a 20B open model. Accuracy was 0.259 on whole documents, 0.572 on passages, and 0.689 with a reranker over the top 50.
- [Fetch-then-Explore](https://arxiv.org/abs/2608.02097) (2026-08-03) saves pages to a workspace the agent can search again. It reports the best BrowseComp accuracy on all three models tested.

**Inference:** store full text, split by heading, rank with BM25 plus a reranker, and return passages with neighbors and offsets. Let the agent search within a page.

## Source quality, duplicates and dates

- About [24% of crawlable pages](https://arxiv.org/html/2610.36631v1) contained AI-generated or AI-edited text in August 2026 (2026-10-27). The same study found detector false positives of 4.5% on English-only and 28.5% on bilingual pre-2022 pages.
- An [audit](https://arxiv.org/abs/2605.23684) (2026-05-22) classed about 16% of sources cited by four AI search engines as AI-generated.
- [MinHash LSH](https://ekzhu.com/datasketch/lsh.html) (n.d.) finds near-duplicate candidates, which still need verifying.
- Exa's `publishedDate` is [an estimate](https://docs.exa.ai/reference/search) (n.d.). Google also [weighs several date signals](https://developers.google.com/search/docs/appearance/publication-dates) (n.d.).

**Inference:**
- Use AI detectors as a weak signal, never as a filter.
- Prefer primary sources, and count a duplicate cluster as one source.
- Store published, modified and retrieved dates separately, with where each came from. Leave unknown dates unknown.

## Caching and snapshots

- Firecrawl serves copies [up to two days old by default](https://docs.firecrawl.dev/features/scrape) (n.d.); `maxAge: 0` skips the cache.
- Exa returns [cached copies of any age](https://docs.exa.ai/reference/contents-retrieval) (n.d.) unless you set `maxAgeHours`.

**Inference:** snapshot pages you fetch yourself, with URL, time, content hash and extractor version. Keep them separate from search payloads, whose storage terms are stricter. Your own copies still carry copyright risk.

## Legal and practical limits

- **robots.txt** is [not access authorization](https://www.rfc-editor.org/rfc/rfc9309.html) (Sept 2022). A 5xx on the file means assume full disallow.
- **Cloudflare** separates Search, Agent and Training traffic. Real-time fetching for a user is "Agent". New domains [default to Allow](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/) (2026-11-02), and an [August post](https://blog.cloudflare.com/bot-preference-sync) (2026-08-21) says onboarding adds no blocks. Many articles still report the block-by-default plan announced in July.
- **Buying scraped data isn't a shield.** A New York court let Reddit's circumvention claim [proceed against Perplexity](https://www.loeb.com/en/insights/publications/2026/08/reddit-v-serpapi-llc) (2026-07-31). Google's similar case against SerpApi was dismissed in November, and its [new complaint is pending](https://ppc.land/google-names-getty-and-musixmatch-in-its-third-swing-at-serpapi/) (2026-12-12).
- **EU:** a non-binding [Advocate General opinion](https://cms.law/en/gbr/publication/artificial-intelligence-and-copyright-case-tracker/hungary-like-company-v-google-ireland-limited-3-november-2026) (2026-11-03) ties the exception for temporary retrieval copies to lawful access without circumventing paywalls or anti-scraping measures. Judgment is pending.
- **Licensing:** [RSL 1.0](https://rslstandard.org/) (n.d.) puts license terms in robots.txt.

## Not confirmed

- An independent end-to-end test of search plus page reading.
- Firecrawl's default robots.txt behavior.
- Whether Firecrawl's escalation can be turned off. It [retries with enhanced proxies by default](https://docs.firecrawl.dev/features/proxies) (n.d.), and the `proxy` setting is deprecated.

## Recommended starting stack (my judgment)

1. **Search:** Parallel fast as primary, with Brave as a second index. Trial Exa lite alongside it.
2. **Fetch:** your own identified fetcher that honors robots.txt, plus Trafilatura.
3. **Fallback:** Firecrawl for JavaScript pages and ordinary PDFs; Mistral OCR for scans and tables. Never send a 403 or paywall to Firecrawl: record it as blocked and find another source.
4. **Selection:** BM25, reranker and in-page search, replacing the 20,000-character cut.
5. **Records:** snapshots, duplicate clusters and dated provenance.

Do steps 2–4 first: they fix your known failures whichever search API wins.

**What would change this**
- Exa matches Parallel on about 100 of your own questions at lower total cost, and grants storage rights: switch. Get Brave's permission before including it, given its benchmarking clause.
- Parallel's training license is unacceptable: use Exa or Brave under a negotiated contract.
- JavaScript pages dominate volume: run your own browsers.
- Table errors persist: trial LlamaParse Agentic.
- Key sources are often blocked: license them.
