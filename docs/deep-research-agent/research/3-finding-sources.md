# 3. Finding and fetching sources

Prices and terms were checked on 2027-01-01. They change often, so keep them in config.

> **Correction, added after review:** the search comparison below leaves out Keenable, which the same
> benchmark tested. It scored 47.7-48.3 on multi-hop F1, at $4 per 1,000 searches.

## 1. Recommendation

Treat search as throwaway discovery and your own page fetch as the record. Use two independent web indexes plus direct adapters for official data. Rerank once with a cross-encoder, open pages rather than trusting snippets, and keep only what you fetched yourself.

### Starting providers

| Role | Choice | List price | Basis |
|---|---|---|---|
| Main web search | Parallel `fast` | $1 per 1,000, 10 results | [evidence] |
| Second index | Exa `lite` | $4 per 1,000, 10 results | [evidence] for quality, [judgment] for pairing |
| Exact phrases, `site:`, `filetype:` | Brave Search | $5 per 1,000, 20 results | [judgment] |
| Papers | OpenAlex; PubMed for medicine | $1/day free with key, then $1 per 1,000 searches | [evidence] for access |
| US filings | SEC EDGAR | Free, 10 requests/s | [evidence] |
| Trials | ClinicalTrials.gov v2 | No key needed | [evidence] tested |
| Statistics | World Bank | No key needed | [evidence] tested |
| US law | Federal Register; CourtListener | No key needed; 125 requests/day | [evidence] |
| Page fetch | Own fetcher, then Playwright, then Parallel Extract | Extract `fast` $1 per 1,000 URLs | [judgment] |

Before launch, get written storage terms from every search vendor. Add code, news and patent adapters when questions need them.

### Adapter interface

```ts
interface SourceAdapter {
  id: string;                       // "parallel", "edgar"
  kind: "web"|"papers"|"filings"|"stats"|"law"|"trials"|"patents"|"code"|"news"|"archive";
  caps: { operators: string[]; dateFilter: boolean; langs: string[]|"any"; maxResults: number };
  policy: { storeResults: "no"|"run"|"yes"; shareAcrossTenants: boolean; termsUrl: string; checkedAt: string };
  limits: { rps: number; perDay?: number; usdPerCall: number };
  search(q: Query, signal: AbortSignal): Promise<SearchResponse>;
  lookup?(id: string): Promise<Doc>; // DOI, CIK, NCT number, docket
}
type Query = { subQuestionId: string; objective: string; text: string;
  purpose: "broad"|"exact"|"primary"|"local-language"|"counter"|"trace";
  lang: string; country?: string; after?: string; before?: string; domains?: string[] };
type Hit = { url: string; title: string; excerpt?: string; publishedAt?: string;
  rank: number; adapterId: string; queryId: string };
type SearchResponse = { status: "ok"|"empty"|"rate_limited"|"error"; hits: Hit[]; costUsd: number };
type Doc = { url: string; finalUrl: string; canonicalUrl: string; fetchedAt: string;
  httpStatus: number; contentType: string; lang: string; rawHash: string; textHash: string;
  text: string; blocks: { id: string; kind: "text"|"table"|"heading"; page?: number; text: string }[];
  extractor: string; quality: "good"|"partial"|"bad";
  access: "open"|"paywalled"|"blocked"|"robots_denied"|"archived"; clusterId: string };
```

`empty` and `error` must stay distinct: a failed search is not evidence of absence. [judgment]

### Pipeline for a standard run (6 sub-questions)

All counts are starting values to tune. [judgment]

1. **Route.** Known identifiers and official data go straight to an adapter, before web search.
2. **Write 3 queries per sub-question.**
   - One broad, one exact (names, numbers, jargon), one aimed at the primary source.
   - Use 3-6 keywords each, plus a one-sentence objective.
   - Swap one for the local language when the subject is tied to a non-English country. Add a counter-evidence query for contested claims.
3. **Round 1.** Send all 18 queries to both indexes: 36 calls, at most 360 hits.
4. **Merge.** Normalize URLs, remove duplicates, then combine ranks with `sum(1/(60+rank))`. Keep 50 per sub-question.
5. **Rerank** those 50 against the sub-question with a multilingual cross-encoder. Use the order only, never a fixed score cutoff.
6. **Choose 5 pages per sub-question** (30 total).
   - At most 2 per domain and 1 per duplicate cluster.
   - Reserve 1 slot for a likely primary source and 1 for a page only one index found.
7. **Open, then find.** Give the model a page outline and a `find(text)` tool, not the whole page.
8. **Rounds 2-3**, only for sub-questions with gaps.
   - 2 new queries on the main index and 3 pages each, built from terms found in opened pages.
   - Use the second index only if the main one added nothing.
9. **Trace.** For each key claim on a secondary page, follow its link, DOI or named report, up to 2 hops and 12 pages per run.
10. **Stop** a sub-question when it is answered, when a round adds no new relevant cluster, or after 3 rounds. Block near-identical queries.

Caps are 72 search calls and 80 opened pages. At list prices, search costs about $0.16: 42 Parallel calls and 30 Exa calls. Quick runs: 2 sub-questions, 10 pages. Deep runs: 12 and 200.

**Query prompt outline:** "Given the sub-question, known facts and past queries with their yield, return 3 queries with purpose, language and the source you expect to find. Do not repeat a past query. Do not put your guessed answer in the query unless the purpose is exact or counter."

### Fetch ladder

1. Check cache, robots.txt and host limits (1 request/s, 2 connections). Use one honest, named user agent.
2. Plain HTTP GET: 15 s timeout, 20 MB limit, block private IP addresses on every redirect.
3. Extract HTML with Trafilatura in a small Python service. Parse tables separately from the DOM.
4. Render with Playwright if text is under 500 characters, or the page is an empty app shell.
5. PDFs: use the text layer first. Send only bad pages to a vision OCR model: under 100 characters, garbled text, or a table that matters. Keep the page image for key numbers.
6. If blocked, try an open-access copy or the publisher's own API, then an archive copy labeled as archived. Otherwise record `blocked` and move on. Never bypass logins, CAPTCHAs or paywalls.

**Duplicates:** match on canonical URL, then text hash, then 5-word-shingle similarity of at least 0.8. Copies form one cluster that counts as one source. Cite the original: follow the canonical tag, the wire credit ("Reuters", "AP") or the earliest date. [judgment]

**Caching:** search responses live only for the run. Fetched pages revalidate after 24 hours (1 hour for news). robots.txt lasts at most 24 hours. Snapshots behind a cited claim are kept under the product's own retention policy. Share public pages across customers only where terms allow.

## 2. Why

**Search choice matters a lot, and price does not predict quality.** [Openbenchmarks](https://openbenchmarks.com/web-search/best-web-search-api-for-ai-agents) (updated 31 Dec 2026) changed only the search API:

| Setup | Multi-hop F1 | Single-source finance |
|---|---|---|
| Parallel Advanced | 51.4 | 83.4% |
| Exa Lite | 51.3 | 85.5% |
| Parallel Fast | 50.4 | 85.6% |
| Tavily Advanced | 35.3 | 64.2% |
| Brave Web Search | 28.0 | 26.0% |

The publisher sells practice questions and re-testing to vendors, some of which it tested. Agents also read results without opening pages, which favors APIs with long excerpts. Our design opens pages, so this is a starting point, not proof.

**One index misses much.** In the [same test](https://openbenchmarks.com/web-search/best-web-search-api-for-llm-agents), the best setups reached about 92% precision but only 39% recall, with up to 14 searches. An older [3,537-query study](https://arxiv.org/abs/2207.07330) (2022) found under 32% overlap between Google and Bing top-10 results. That supports a second index for coverage only.

**Opening pages is the largest gain I found.** [OpenResearcher](https://arxiv.org/pdf/2603.20278) (BrowseComp-Plus, GPT-OSS-120B, fixed corpus):

| Tools | Accuracy |
|---|---|
| Search only | 43.9% |
| Search + open | 56.4% |
| Search + open + find | 62.2%, with fewer tokens |

**More searching is not better searching.** In the same paper, successful runs averaged 22.1 searches and 13.4 opens; failed runs averaged 48.8 and 19.6. In [14.44 million logged agent requests](https://arxiv.org/html/2601.17617v2), 32% of query changes were repetition, and 54% of new query terms came from evidence already seen. Hence the repeat block and evidence-based follow-ups.

**Language mismatch hurts.** With English questions and translated evidence, [XBCP](https://arxiv.org/pdf/2606.15345) found accuracy fell about 16-23 points with its strongest retriever.

**Extraction is good on articles and weak elsewhere.** [WCXB](https://arxiv.org/html/2605.21097v1) (2,008 pages) scored Trafilatura 0.924 on articles, 0.575 on forums and 0.562 on products. Its author built the top-ranked tool, rs-trafilatura. In [webforai's test](https://webforai.dev/benchmarks/) (also by a tool author), Trafilatura scored 0.900 and self-hosted Firecrawl 0.743.

**Scans remain hard.** On [olmOCR-bench](https://github.com/allenai/olmocr/blob/main/olmocr/bench/README.md), overall scores reach about 83, but old scans peak near 50. [InduOCRBench](https://arxiv.org/pdf/2605.00911) saw PaddleOCR-VL fall from 92.9 to 78.2 on realistic industrial documents.

**Terms shape storage** (my reading, not legal advice):

| Vendor | Index | Results storage in standard terms |
|---|---|---|
| [Brave](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service) | [Own](https://brave.com/search/api/) | Transient only; storage rights need a custom plan |
| [Microsoft Web IQ](https://www.microsoft.com/en-us/webiq/webiq-legal) | Bing | Transient; delete after the task |
| [Exa](https://exa.ai/assets/Exa_Labs_Terms_of_Service.pdf) | [Own](https://docs.exa.ai/reference/faqs) | Copying barred unless the terms or Exa permit it |
| [Parallel](https://parallel.ai/customer-terms) | [Own, by its account](https://parallel.ai/articles/microsoft-web-iq-vs-parallel.md) | No caching or sharing across customers |
| [Tavily](https://www.tavily.com/terms) | Not established | Terms do not address it |

Google's [Custom Search JSON API](https://developers.google.com/custom-search/v1/overview) gave existing customers until today and is closed to new ones.

**Specialist APIs, tested today without keys:**
- ClinicalTrials.gov, World Bank, PubMed, Crossref, Federal Register, arXiv and Hacker News search all answered.
- Semantic Scholar returned 429; its [key tier](https://www.semanticscholar.org/product/api) starts at 1 request/s.
- GDELT (news) returned 429, asking for one request every 5 seconds.
- The Wayback availability API answered, but its CDX index returned 429.
- PatentsView's old search host no longer resolves. USPTO [paused its APIs](https://www.uspto.gov/subscription-center/2026/patentsview-migrating-uspto-open-data-portal-march-20) in March 2026.

## 3. What doesn't work, or is disputed

- **Fusing many query variants.** A [Dell study](https://arxiv.org/html/2603.02153v1) (115 synthetic queries) found no significant gain after reranking, and Hit@10 fell from about 51% to 44-48%. [HetDocQA](https://arxiv.org/html/2606.28367) found zero gain from rank fusion, but 6.7 F1 points from query expansion. Against that, [T-Search](https://arxiv.org/html/2610.06782v1) raised recall@10 from 56.0 to 61.3 by fusing three full search runs. My reading: different searches help; paraphrases do not.
- **Combining commercial engines.** I found no controlled test of this. Treat the second index as an experiment with an off switch.
- **Snippets are not useless.** [Sieve](https://arxiv.org/html/2608.02751v2) lost 2.9-6.8 points without query-focused snippets. Use them to choose pages, not to support claims.
- **Operators everywhere.** [Parallel](https://docs.parallel.ai/search/best-practices) advises against `site:` in queries. Strict Boolean queries in Sieve needed a fallback in 37-54% of searches. Send operators only to adapters that declare them.
- **Google result scrapers.** [Serper](https://serper.dev/) costs $0.30-$1.00 per 1,000. Google's case against SerpApi was reportedly dismissed in July 2026, but I did not open a source on it. Leave it out by default.

## 4. Hardest problems

1. **Blocking.** [Cloudflare](https://blog.cloudflare.com/content-independence-day-ai-options/) announced that from 15 September 2026, new domains block agents by default on pages with ads. This includes fetches made for a user. Report blocked sources in the answer, prefer official APIs, and budget for licensed news.
2. **Finding the original.** The [Tow Center](https://www.cjr.org/tow_center/we-compared-eight-ai-search-engines-theyre-all-bad-at-citing-news.php) (2025) caught AI search tools citing syndicated copies. Use the trace step and duplicate clusters.
3. **Silent extraction failure.** Compare extracted length with visible text, check that tables kept their rows, and mark the document `partial`.
4. **Unknown recall.** Track how many new relevant clusters each round and each index adds.
5. **robots.txt.** [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html) treats 4xx as no restriction and 5xx as full disallow.

## 5. First version versus later

**First:** Parallel and Exa, OpenAlex, EDGAR, ClinicalTrials.gov and World Bank; HTTP plus Trafilatura, Playwright, PDF text layer; one hosted reranker and one OCR model; URL and hash duplicates; per-run cache.

**Later:** Brave, CourtListener, patents, licensed news; page-type-specific extractors; shingle clustering; learned routing from logged yield; self-hosted reranker and OCR.

**Test first:** on 100 of your own questions, compare Parallel alone, Exa alone and both, with pages opened. Drop the second index if it adds under 3 points of answer accuracy or under 10% more cited sources.

## 6. Open questions and limits

- No independent test covers hosted extractors, paywalls and JavaScript pages together.
- I did not verify reranker prices or licenses, Cloudflare's final September settings, or current USPTO search options.
- I did not check non-US filings, case law or patents, or national statistics beyond the World Bank. This is the largest coverage gap.
- OpenAlex worked without a key today, on a shared $0.10/day budget. Get a key anyway.
- Most web pages were read through a summarizing fetch tool. I read extracted text directly for Exa's terms, OpenResearcher, XBCP and InduOCRBench. Have a lawyer read the vendor terms in full.
- Several papers are preprints on fixed corpora, not the live web.

## 7. Sources

All opened 2027-01-01. "n.d." means no date found.

| Source | Date |
|---|---|
| [Openbenchmarks: agents](https://openbenchmarks.com/web-search/best-web-search-api-for-ai-agents), [multi-hop](https://openbenchmarks.com/web-search/best-web-search-api-for-llm-agents) | Dec 2026 |
| [OpenResearcher](https://arxiv.org/pdf/2603.20278) | v2, Sep 2026 |
| [Sieve: Search, Inspect, Fetch](https://arxiv.org/html/2608.02751v2) | Aug 2026 |
| [T-Search](https://arxiv.org/html/2610.06782v1) (partly read) | Oct 2026 |
| [RAG Fusion in an industry deployment](https://arxiv.org/html/2603.02153v1) | Mar 2026 |
| [HetDocQA](https://arxiv.org/html/2606.28367) | Jun 2026 |
| [XBCP](https://arxiv.org/pdf/2606.15345) | Jun 2026 |
| [Agentic Search in the Wild](https://arxiv.org/html/2601.17617v2) | Jan 2026 |
| [Search engine overlap](https://arxiv.org/abs/2207.07330) (abstract only) | Jul 2022 |
| [WCXB](https://arxiv.org/html/2605.21097v1) | May 2026 |
| [webforai benchmarks](https://webforai.dev/benchmarks/) | Dec 2026 |
| [olmOCR-bench](https://github.com/allenai/olmocr/blob/main/olmocr/bench/README.md) | n.d. |
| [InduOCRBench](https://arxiv.org/pdf/2605.00911) | May 2026 |
| [Tow Center](https://www.cjr.org/tow_center/we-compared-eight-ai-search-engines-theyre-all-bad-at-citing-news.php) | Mar 2025 |
| [Cloudflare AI traffic options](https://blog.cloudflare.com/content-independence-day-ai-options/) | Jul 2026 |
| [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html) | Sep 2022 |
| Parallel: [pricing](https://docs.parallel.ai/getting-started/pricing), [terms](https://parallel.ai/customer-terms), [query guide](https://docs.parallel.ai/search/best-practices), [Web IQ comparison](https://parallel.ai/articles/microsoft-web-iq-vs-parallel.md) | n.d. |
| Exa: [pricing](https://exa.ai/pricing), [FAQ](https://docs.exa.ai/reference/faqs), [terms](https://exa.ai/assets/Exa_Labs_Terms_of_Service.pdf) | n.d. |
| Brave: [plans](https://brave.com/search/api/), [terms](https://api-dashboard.search.brave.com/documentation/resources/terms-of-service), [parameters](https://api-dashboard.search.brave.com/app/documentation/web-search/query) | n.d. |
| [Tavily terms](https://www.tavily.com/terms) | May 2026 |
| [Microsoft Web IQ terms](https://www.microsoft.com/en-us/webiq/webiq-legal) | n.d. |
| [Google Custom Search](https://developers.google.com/custom-search/v1/overview), [Serper](https://serper.dev/) | n.d. |
| OpenAlex: [pricing](https://help.openalex.org/access/pricing/), [costs](https://help.openalex.org/access/example-costs/) | n.d. |
| SEC: [APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces), [rate limit](https://www.sec.gov/about/webmaster-frequently-asked-questions) | n.d. |
| [CourtListener API](https://wiki.free.law/c/courtlistener/help/api/rest/v4/overview), [Semantic Scholar API](https://www.semanticscholar.org/product/api) | n.d. |
| [USPTO PatentsView notice](https://www.uspto.gov/subscription-center/2026/patentsview-migrating-uspto-open-data-portal-march-20) | 2026 |
