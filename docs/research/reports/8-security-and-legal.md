# Security, privacy and legal risks

> Written by a research subagent on 2026-12-30. The sources have not been rechecked.
> "Your baseline" means the harness in this repo on that date. [Back to the design](../README.md)

**Bottom line:** Prompt wording is not a security boundary. Assume some injections will succeed, and use code to limit what a hijacked agent can reach or send. Fix the page reader first.

Dates are publication dates. *Inference* marks my judgement.

## Prompt injection

**Incident**
- ShadowLeak: a hidden instruction in an email made ChatGPT Deep Research send Gmail data out from OpenAI's servers. Radware claimed 100% success in repeated tests before the fix. ([Radware, 18 Sep 2025](https://www.radware.com/blog/threat-intelligence/shadowleak/))

**Measured success rates**
- Anthropic, own tests, per attempt, new browser attacks ([system card, Dec 2026](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card)):

| Model | Product harness, no safeguards | With safeguards |
|---|---|---|
| Opus 5.6 | 1.9% | 0.3% |
| Sonnet 5.6 | 10.8% | 1.1% |

- The closest match to your baseline is the same card's custom API agents with short prompts and no safeguards. Sonnet 5.6 fell to 18.8% of new browser attacks.
- Retries matter. On Gray Swan's benchmark, Opus 5.6 rose from 0.51% at one attempt to 4.09% at 15 (same card).
- Across vendors, 13 models ranged from 0.5% to 8.5%, and all were vulnerable. ([arXiv, 16 Mar 2026](https://arxiv.org/abs/2603.15714)) These are older models.

## Data leaks

- **URLs and images:** Domain allowlists fail when a trusted site redirects elsewhere. OpenAI auto-loads only exact URLs already seen by an independent crawler, including images. This does not make page content trustworthy. ([OpenAI, 28 Jan 2026](https://openai.com/index/ai-agent-link-safety))
- **Search queries leak without an attacker:** In MosaicLeaks, a small model leaked private facts through its queries in 34.0% of runs. A privacy prompt only cut this to 25.5%. The test assumes an observer who sees every query. ([arXiv, v2 19 Nov 2026](https://arxiv.org/html/2605.30727))
- **Connectors:** A researcher showed Deep Research passing ticket data, including credentials, to another connected server. ([Embrace The Red, 24 Aug 2025](https://embracethered.com/blog/posts/2025/chatgpt-deep-research-connectors-data-spill-and-leaks))

## Defences and their costs

| Defence | Evidence | Cost or gap |
|---|---|---|
| Separate private and web phases | OpenAI advises [separate requests](https://developers.openai.com/api/docs/guides/deep-research) (undated) | Weaker cross-referencing. *Inference: carrying private notes into the web phase reopens the leak.* |
| Quarantined reader, fixed plan | [Design patterns paper, Jun 2025](https://arxiv.org/html/2506.08837v3) | Less adaptive. The reader can still return attacker-chosen text. |
| CaMeL (code enforces data flow) | 77% of tasks solved vs 84% undefended ([Jun 2025](https://arxiv.org/abs/2503.18813)) | [About 2.8x input and 2.7x output tokens](https://arxiv.org/pdf/2503.18813). Side channels remain, and it does not stop misleading text. |
| Tool policy enforcement (Progent) | Attack success fell from 25.8% to 4.2% ([Jun 2026](https://arxiv.org/abs/2606.26479)) | One small, weak model. The strongest attacks were untested. |
| No model-built URLs | Used in [OpenAI deep research, Feb 2025](https://deploymentsafety.openai.com/deep-research) | Some live or niche pages become unreachable (*inference*). |

## SSRF

This is a proven failure in similar tools. Open WebUI did not re-check redirect targets, which exposed internal and cloud metadata addresses. ([GitLab advisory, 9 Sep 2026](https://advisories.gitlab.com/pypi/open-webui/CVE-2026-88001/)) Pydantic AI had an SSRF flaw rated 8.6. ([6 Feb 2026](https://advisories.gitlab.com/pypi/pydantic-ai/CVE-2026-25580/))

[OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) (undated) advises:
- Reject private, loopback, link-local and other special addresses, in IPv4 and IPv6. Normalise mapped forms first.
- Connect only to the IP you validated, which defeats DNS rebinding.
- Disable automatic redirects. *Inference: if you need them, re-validate each hop.*
- Block internal routes at the network layer too.

*Inference: run the fetcher in an isolated network with no credentials.*

## Poisoned sources

- Adding about 13 words to one search snippet put a fake entity in 38–51% of reports, when the agent retrieved that snippet. Three open-source systems were tested. OpenAI and Gemini products were not attacked end to end. ([arXiv, v2 Sep 2026](https://arxiv.org/pdf/2605.24245))
- Text-anomaly and output filters failed. Blocking user-generated sites works, but cut sources per query from 12.5 to 10.2. Measured quality barely moved (4.30 to 4.26), though the authors call that metric insensitive.
- Tying follow-up questions to the original query cut a contamination score from 38.5% to 18.3%, on only 10 queries. ([arXiv, 6 Jul 2026](https://arxiv.org/abs/2607.04718))

*Inference: injection defences do not solve this. Label source types, and require independent corroboration for key claims.*

## Tenants, retention and deletion

- OWASP warns of leakage between tenants in shared vector stores, and advises strict partitioning and permission-aware retrieval. ([LLM08:2025](https://genai.owasp.org/llmrisk/llm082025-vector-and-embedding-weaknesses/))
- France's CNIL suggests partitioned agent memory with size limits and automatic expiry. The note is exploratory. ([Covington summary, 13 Aug 2026](https://www.insideprivacy.com/artificial-intelligence/french-cnil-publishes-note-on-agentic-ai-and-data-protection/))
- Courts can override deletion promises. OpenAI was ordered in May 2025 to keep logs it would have deleted. ([Malwarebytes, 6 Jun 2025](https://www.malwarebytes.com/blog/news/2025/06/openai-forced-to-preserve-chatgpt-chats))

## Issues for a lawyer

- **Site access and terms:** The Ninth Circuit found Perplexity's locally run browser agent probably did not itself "access" Amazon. It limited this to the facts and left terms of service available. ([Opinion, 4 Aug 2026](https://www.courthousenews.com/wp-content/uploads/2026/08/amazon-v-perplexity-ninth-circuit-opinion.pdf)) A computer-fraud claim later survived on allegations that Perplexity's servers sometimes connected directly. ([Bloomberg, 1 Dec 2026](https://news.bgov.com/ip-law/amazon-suit-over-perplexitys-ai-agent-partly-survives-dismissal)) *Inference: your server-side fetcher looks closer to the second case.*
- **Copyright:** A claim over near-verbatim AI summaries survived dismissal against Cohere. As of February, no court had decided fair use for such summaries. ([Tech Policy Press, 4 Feb 2026](https://techpolicy.press/the-missing-fair-use-argument-in-the-copyright-battle-over-ai-summaries))
- **Defamation:** A Munich court treated AI Overviews as Google's own statements, and a "check the results" warning was not enough. The ruling is preliminary. ([Malwarebytes, 11 Jun 2026](https://www.malwarebytes.com/blog/ai/2026/06/google-can-be-liable-for-false-ai-overviews-court-rules))
- **GDPR:** Ask about lawful basis, reports on named people, special-category data, erasure, processors and transfers. The EDPB's draft scraping guidelines address AI development, not live research. ([7 Jul 2026](https://www.edpb.europa.eu/system/files/2026-07/edpb_guidelines_2020603_webscraping_v1_en_0.pdf))
- **EU AI Act:** Article 50 transparency duties have applied since 2 August 2026. ([Commission, updated 1 Dec 2026](https://digital-strategy.ec.europa.eu/policies/guidelines-transparency-ai-generated-content))
- **High-stakes advice:** The FDA's clinical decision-support exemption covers tools for health professionals. Ask how patient-facing health reports would be treated. ([Faegre Drinker, Jan 2026](https://faegredrinker.com/en/insights/publications/2026/1/key-updates-in-fdas-2026-general-wellness-and-clinical-decision-support-software-guidance))

## Could not confirm

- **ZombieAgent**, a reported bypass of OpenAI's ShadowLeak fix: Radware, The Register and SecurityWeek all blocked access.
- Primary injection figures for GPT-6 or current Gemini models.
- Any independent test of OpenAI's URL index, or of CaMeL on deep research.
- The Munich judgment, the FDA text and the December Amazon order; I read secondary reports only.

## Ranked controls (*my judgement*)

**Needed before launch**
1. SSRF-safe fetcher in an isolated network, with no credentials.
2. Read-only tools. Fetch only URLs supplied by the user or returned by search, never URLs the model builds or finds in pages.
3. Reports rendered without remote images, link previews or raw HTML.
4. Quarantined page reader returning structured fields, plus injection screening.
5. Source labels, claim-level citations and corroboration for key claims.
6. Tenant isolation across storage, caches and logs, with set retention and working deletion.
7. Limits on quoting, named individuals and high-stakes topics; a complaints route; legal review.
8. Repeated-attempt injection tests on your own system.

**Needed before private data**
1. Code-enforced separation: no open web access once private data is in context.
2. User approval or redaction of any query derived from private data.
3. Exact-URL checks and default-deny egress.
4. Least-privilege, per-user connector access, checked at retrieval.
5. Expiring memory, audit logs, a kill switch and a data protection assessment.

**Later**
1. CaMeL-style data-flow enforcement.
2. Models trained to write privacy-safe queries.
3. Automated poisoning detection, once it is shown to work.
4. Write actions, each with human approval.
