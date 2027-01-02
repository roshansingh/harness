# 7. Storage and durability

## 1. Recommendation

**Use one Postgres database as the source of truth and the job queue, and one S3-compatible bucket for large files. Split each run into small, retryable tasks. Do not add a workflow engine, vector store or graph database in v1.** [judgment, built on the evidence in section 2]

The plan is already data that changes during a run, so the database decides what runs next and workers hold nothing they cannot lose.

### What goes where [judgment]

| Postgres | Object storage |
|---|---|
| Runs, plans, tasks, events, evidence, claims, checks, reports, costs | Raw HTML and PDF bytes |
| Normalized page text and passages (needed for quote checks and search) | Full model requests and responses |
| Hashes, rights notes, expiry dates, object keys | Images, large tables, report exports |

Use object keys such as `t/<tenant>/raw/<sha256>`. Never share objects across tenants: it leaks who fetched what and makes deletion ambiguous. Upload first with `If-None-Match: *`, treat 412 as "already stored", then commit the row. A daily sweep removes objects over 24 hours old that no row references.

### How a task runs [judgment]

1. **Claim** one ready task in a short transaction, then commit. Never hold a transaction open during a web or model call.
2. **Work** under a 90-second lease, renewed every 30 seconds. Each renewal also checks that the run is still `running`; if not, abort the HTTP request.
3. **Finish** in one transaction: lock the run, check the lease token, write results, add follow-up tasks with `ON CONFLICT DO NOTHING`, unblock dependents, append an event. If the lease is gone, roll back.
4. **Recover** every 15 seconds: expired leases return to the queue with backoff, and fail after `max_attempts`.

Aim for tasks under five minutes. A multi-turn research loop saves each turn as a `calls` row, so a retry reads finished turns back and continues from the first missing one.

On deploy, stop claiming, give current tasks about 60 seconds, then exit. New code picks up the rest. Put `input_version` on every task and accept the previous version for at least as long as a run may wait.

Lock order is always run row first, then task. Otherwise a finish and a cancel can deadlock.

### Not paying twice [judgment]

`call_key = sha256(task_id, step, turn, model, prompt_version, canonical request)`.

1. A succeeded `calls` row with that key: return the saved result.
2. Otherwise, reserve the worst-case cost on the run, insert an attempt as `sent`, and commit.
3. Send the request. Where the provider offers background responses, save its response ID immediately.
4. Save the response, then replace the reservation with the actual cost in one transaction.
5. If a worker finds an old `sent` attempt, fetch it by provider ID if there is one. Otherwise mark it `unknown`, count its full reservation as spent, and retry.

This prevents paying twice for a *recorded* result, not for one lost before saving. Set SDK automatic retries to 0, so that every attempt is recorded and budgeted.

### Pause, cancel, budget, concurrency [judgment]

- **Pause:** in one transaction, insert `user_inputs`, set the task to `waiting_user` and clear its lease. Set the run to `waiting_user` only if nothing else can proceed. The answer is a conditional update (`WHERE answered_at IS NULL`) that makes the task `ready` and the run `running`. On expiry, apply the default answer and state the assumption in the report.
- **Cancel:** set the run to `cancelling`, cancel queued tasks, and let heartbeats stop running ones. Move to `cancelled` when no leases remain.
- **Budget:** reserve before sending. At 80% of budget, stop new searches and keep the remainder for checking and writing. A budget stop ends in `partial`, not `failed`.
- **Concurrency:** use leased `provider_slots` rows globally, plus a cap of about 8 running tasks per run. Add a token bucket for requests and tokens per minute.

### Live progress and replay [judgment]

`run_events` is an append-only log. Its per-run `seq` comes from the locked run row, so events commit in order without gaps. The browser uses server-sent events and reconnects with `Last-Event-ID`; the server reads `seq > last`. Poll every second in v1.

This log is for display and audit; the tables hold current state. "Replay" means showing what happened or re-running a stage from saved inputs. A model may still answer differently.

### Search [evidence for starting lexical; judgment for the rest]

Use built-in full-text search over passages, always filtered by tenant and run. Return many candidates (100-200) and let the model or a reranker choose. Add `pg_trgm` for names and codes if tests show misses. **No vectors in v1.** Add `pgvector` when measured recall on real questions is poor, most likely for cross-language search or reuse across thousands of old runs.

**No graph database.** Claim-evidence links are one or two joins; recursive SQL covers question trees.

### Reusing evidence [judgment]

Reuse *snapshots and quotes*, not old conclusions.

1. Look up the canonical URL within the tenant.
2. Compare `validated_at` with the question's `max_source_age`. Suggested defaults: prices, news and live status 1 day; products and software docs 7 days; policy 30 days; published papers 180 days, with a retraction check.
3. If stale, send a conditional request with `ETag` or `Last-Modified`. A 304 or identical hash advances `validated_at`; changed content creates a new snapshot.
4. Copy relevant evidence into the new run with `reused_from`, and repeat relevance, rating and claim checks.

"Validated today" means the page is unchanged, not that its facts are current. Keep `published_at` separate.

### Tenants, retention, deletion [judgment]

- Every key and foreign key includes `tenant_id`. Workers use a role that owns no tables and call `SET LOCAL app.tenant_id` in every transaction. Only the queue dispatcher may see tasks across tenants.
- Defaults: raw files 30 days, page text 180 days, quotes and report for the life of the run. Model request logs 30 days, since they also contain page text. Tenants may shorten these.
- Purging text sets `snapshots.text`, `passages.text` and headings to null. The hash, URL, dates and short quote remain, so a citation stays explainable.
- Deletion writes `blob_deletions` rows in the same transaction; a worker deletes objects with retries. Backups and provider-held copies expire separately, so state that period to users.
- Show users short quotes and a link, never the stored page. Do not bypass paywalls. Discard raw content after extraction when a page says [`no-store`](https://www.rfc-editor.org/rfc/rfc9111.html). Support takedown by URL or publisher.

### Schema

Loaded and exercised on a temporary PostgreSQL 14.19 instance (see section 6).

```sql
-- Postgres 15+ recommended; uses only built-in features. Money is integer micro-USD.
-- Every tenant table has PRIMARY KEY (tenant_id, id) and composite foreign keys,
-- because foreign-key checks bypass row-level security.
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  raw_retention interval NOT NULL DEFAULT '30 days',
  text_retention interval NOT NULL DEFAULT '180 days',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE runs (
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_key text NOT NULL,                 -- client's idempotency key
  created_by text NOT NULL,
  prompt text NOT NULL,
  brief jsonb NOT NULL DEFAULT '{}',         -- clarified scope, audience, as-of date
  config jsonb NOT NULL DEFAULT '{}',        -- frozen models, prompt versions, limits
  status text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','running','waiting_user','cancelling','cancelled','succeeded','partial','failed')),
  budget_micros bigint NOT NULL CHECK (budget_micros >= 0),
  reserved_micros bigint NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
  spent_micros bigint NOT NULL DEFAULT 0 CHECK (spent_micros >= 0),
  deadline_at timestamptz,
  last_event_seq bigint NOT NULL DEFAULT 0,
  error jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, request_key)
);

CREATE TABLE run_events (                    -- append-only progress and audit log
  tenant_id uuid NOT NULL, run_id uuid NOT NULL,
  seq bigint NOT NULL,
  type text NOT NULL,                        -- e.g. task.succeeded, source.saved
  data jsonb NOT NULL DEFAULT '{}',          -- ids and short labels, not page text
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id, seq),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE
);

CREATE TABLE plan_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  plan jsonb NOT NULL,
  reason text NOT NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, version),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE
);

CREATE TABLE questions (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  parent_id uuid,
  introduced_in uuid NOT NULL,
  text text NOT NULL,
  priority smallint NOT NULL DEFAULT 2,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','unanswerable','dropped')),
  max_source_age interval,                   -- freshness need; null = any age
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, parent_id) REFERENCES questions,
  FOREIGN KEY (tenant_id, introduced_in) REFERENCES plan_versions
);
CREATE INDEX ON questions (tenant_id, run_id, status);

CREATE TABLE tasks (                         -- this table IS the job queue
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  question_id uuid,
  task_key text NOT NULL,                    -- deterministic, e.g. 'fetch:<url hash>'
  kind text NOT NULL,                        -- plan, search, fetch, extract, check, write...
  input jsonb NOT NULL DEFAULT '{}',
  input_version int NOT NULL DEFAULT 1,      -- lets new code read old queued tasks
  output jsonb,                              -- small result or ids
  status text NOT NULL DEFAULT 'ready' CHECK (status IN
    ('blocked','ready','running','waiting_user','succeeded','failed','cancelled')),
  priority smallint NOT NULL DEFAULT 100,
  run_after timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 4,
  lease_token uuid,
  lease_until timestamptz,
  error jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, task_key),
  CHECK ((status = 'running') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions
);
CREATE INDEX tasks_ready ON tasks (priority, run_after) WHERE status = 'ready';
CREATE INDEX tasks_lease ON tasks (lease_until) WHERE status = 'running';
CREATE INDEX tasks_run ON tasks (tenant_id, run_id, status);

CREATE TABLE task_deps (
  tenant_id uuid NOT NULL, task_id uuid NOT NULL, depends_on uuid NOT NULL,
  PRIMARY KEY (tenant_id, task_id, depends_on),
  CHECK (task_id <> depends_on),
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, depends_on) REFERENCES tasks ON DELETE CASCADE
);

CREATE TABLE user_inputs (                   -- clarification or plan approval
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, task_id uuid NOT NULL,
  prompt jsonb NOT NULL,
  default_answer jsonb,                      -- applied at expires_at if present
  answer jsonb,
  answered_by text,
  expires_at timestamptz,
  answered_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks ON DELETE CASCADE
);

CREATE TABLE calls (                         -- one logical model or tool call
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, task_id uuid NOT NULL,
  call_key text NOT NULL,                    -- hash: task, step, turn, full request
  kind text NOT NULL CHECK (kind IN ('model','search','fetch','tool')),
  provider text NOT NULL,
  model text,
  prompt_version text,
  request_blob text,                         -- object key
  response_blob text,                        -- object key
  result jsonb,                              -- parsed result when small
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, call_key),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks ON DELETE CASCADE
);

CREATE TABLE call_attempts (                 -- each request that may have cost money
  tenant_id uuid NOT NULL, call_id uuid NOT NULL,
  attempt int NOT NULL,
  provider_request_id text,
  status text NOT NULL CHECK (status IN ('sent','succeeded','failed','unknown')),
  reserved_micros bigint NOT NULL CHECK (reserved_micros >= 0),
  cost_micros bigint CHECK (cost_micros >= 0),
  cost_is_estimate boolean NOT NULL DEFAULT false,
  input_tokens bigint, cached_input_tokens bigint, output_tokens bigint,
  error jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  PRIMARY KEY (tenant_id, call_id, attempt),
  FOREIGN KEY (tenant_id, call_id) REFERENCES calls ON DELETE CASCADE
);

CREATE TABLE searches (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, question_id uuid, call_id uuid,
  provider text NOT NULL, query text NOT NULL,
  params jsonb NOT NULL DEFAULT '{}',
  searched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions,
  FOREIGN KEY (tenant_id, call_id) REFERENCES calls
);

CREATE TABLE documents (                     -- stable identity; content is in snapshots
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  canonical_url text NOT NULL,               -- or upload:<uuid>
  publisher_key text NOT NULL,               -- registrable domain or publisher id
  title text, authors text[], doi text,
  access text NOT NULL DEFAULT 'public' CHECK (access IN ('public','upload','licensed')),
  blocked_reason text,                       -- takedown or policy; stops refetch
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, canonical_url)
);

CREATE TABLE search_results (
  tenant_id uuid NOT NULL, search_id uuid NOT NULL, rank int NOT NULL,
  url text NOT NULL, title text, snippet text,
  document_id uuid,
  decision text CHECK (decision IN ('fetch','skip','duplicate')),
  decision_reason text,
  PRIMARY KEY (tenant_id, search_id, rank),
  FOREIGN KEY (tenant_id, search_id) REFERENCES searches ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents
);

CREATE TABLE snapshots (                     -- immutable content version, purgeable
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  final_url text NOT NULL,
  http_status int, content_type text, etag text, last_modified text,
  cache_control text, rights jsonb NOT NULL DEFAULT '{}', -- robots, licence, opt-out
  raw_sha256 text NOT NULL,
  raw_blob text,                             -- tenant-scoped object key
  parser_version text NOT NULL,
  text text,                                 -- normalized text; offsets refer to this
  text_sha256 text NOT NULL,
  published_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  validated_at timestamptz NOT NULL DEFAULT now(), -- advanced on HTTP 304 or same hash
  raw_expires_at timestamptz, text_expires_at timestamptz,
  legal_hold boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, document_id, raw_sha256, parser_version),
  FOREIGN KEY (tenant_id, document_id) REFERENCES documents ON DELETE CASCADE
);
CREATE INDEX ON snapshots (tenant_id, document_id, validated_at DESC);
CREATE INDEX ON snapshots (text_expires_at) WHERE text IS NOT NULL AND NOT legal_hold;

CREATE TABLE run_snapshots (                 -- exactly what each run used
  tenant_id uuid NOT NULL, run_id uuid NOT NULL, snapshot_id uuid NOT NULL,
  reused boolean NOT NULL,
  PRIMARY KEY (tenant_id, run_id, snapshot_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES snapshots
);

CREATE TABLE passages (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  snapshot_id uuid NOT NULL,
  ordinal int NOT NULL,
  heading text NOT NULL DEFAULT '', page int,
  char_start int NOT NULL, char_end int NOT NULL,
  text text,                                 -- null after purge
  lang regconfig NOT NULL DEFAULT 'simple',
  tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector(lang, heading), 'A') ||
    setweight(to_tsvector(lang, coalesce(text, '')), 'B')) STORED,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, snapshot_id, ordinal),
  CHECK (char_start >= 0 AND char_end > char_start),
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES snapshots ON DELETE CASCADE
);
CREATE INDEX passages_tsv ON passages USING gin (tsv);

CREATE TABLE evidence (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, question_id uuid NOT NULL, passage_id uuid NOT NULL,
  quote text NOT NULL CHECK (length(quote) <= 1500),
  char_start int NOT NULL, char_end int NOT NULL,
  statement text NOT NULL,                   -- what the quote says, in our words
  details jsonb NOT NULL DEFAULT '{}',       -- number, unit, date, population, method
  extractor_call_id uuid,
  reused_from uuid,                          -- provenance only; deliberately no FK
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, question_id, passage_id, char_start, char_end),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions,
  FOREIGN KEY (tenant_id, passage_id) REFERENCES passages,
  FOREIGN KEY (tenant_id, extractor_call_id) REFERENCES calls
);

CREATE TABLE source_ratings (                -- append-only; rating depends on question
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, snapshot_id uuid NOT NULL, question_id uuid,
  rubric_version text NOT NULL,
  scores jsonb NOT NULL,                     -- separate dimensions, never only a total
  reasons text NOT NULL,
  independence_group text,                   -- same origin = one voice
  call_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES snapshots,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions,
  FOREIGN KEY (tenant_id, call_id) REFERENCES calls
);

CREATE TABLE claims (                        -- edit by inserting a superseding claim
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, question_id uuid NOT NULL,
  text text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('fact','number','inference','recommendation')),
  importance text NOT NULL DEFAULT 'normal' CHECK (importance IN ('critical','normal','minor')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','supported','disputed','unsupported','superseded')),
  confidence text CHECK (confidence IN ('high','medium','low')),
  supersedes uuid,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions,
  FOREIGN KEY (tenant_id, supersedes) REFERENCES claims
);

CREATE TABLE claim_evidence (
  tenant_id uuid NOT NULL, claim_id uuid NOT NULL, evidence_id uuid NOT NULL,
  relation text NOT NULL CHECK (relation IN ('supports','contradicts','context')),
  PRIMARY KEY (tenant_id, claim_id, evidence_id),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES claims ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, evidence_id) REFERENCES evidence ON DELETE CASCADE
);
CREATE INDEX ON claim_evidence (tenant_id, evidence_id);

CREATE TABLE checks (                        -- append-only verdicts
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, claim_id uuid, evidence_id uuid,
  kind text NOT NULL,                        -- quote_match, entailment, arithmetic...
  verdict text NOT NULL CHECK (verdict IN ('pass','fail','uncertain')),
  details jsonb NOT NULL DEFAULT '{}',
  checker_version text NOT NULL, call_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (num_nonnulls(claim_id, evidence_id) >= 1),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, claim_id) REFERENCES claims,
  FOREIGN KEY (tenant_id, evidence_id) REFERENCES evidence,
  FOREIGN KEY (tenant_id, call_id) REFERENCES calls
);

CREATE TABLE contradictions (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  evidence_a uuid NOT NULL, evidence_b uuid NOT NULL,
  kind text NOT NULL,                        -- definition, date, population, real conflict
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','explained','unresolved')),
  explanation text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, evidence_a, evidence_b),
  CHECK (evidence_a < evidence_b),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, evidence_a) REFERENCES evidence,
  FOREIGN KEY (tenant_id, evidence_b) REFERENCES evidence
);

CREATE TABLE report_versions (
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, version int NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','published','withdrawn')),
  body jsonb NOT NULL,                       -- blocks; sentences carry claim ids
  markdown text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, version),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE
);
CREATE TABLE report_claims (
  tenant_id uuid NOT NULL, report_id uuid NOT NULL, claim_id uuid NOT NULL,
  block_id text NOT NULL,
  PRIMARY KEY (tenant_id, report_id, claim_id, block_id),
  FOREIGN KEY (tenant_id, report_id) REFERENCES report_versions ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, claim_id) REFERENCES claims
);

-- Operational tables: no tenant access is granted to these.
CREATE TABLE provider_slots (                -- leased semaphore; one row per slot
  provider text NOT NULL, slot int NOT NULL,
  lease_token uuid, lease_until timestamptz NOT NULL DEFAULT '-infinity',
  PRIMARY KEY (provider, slot)
);
CREATE TABLE blob_deletions (                -- survives the rows it cleans up after
  blob_key text PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz, attempts int NOT NULL DEFAULT 0
);

-- Gap-free, commit-ordered event numbers per run (the runs row lock serializes them).
CREATE FUNCTION append_event(t uuid, r uuid, etype text, payload jsonb)
RETURNS bigint LANGUAGE sql AS $$
  WITH n AS (
    UPDATE runs SET last_event_seq = last_event_seq + 1
    WHERE tenant_id = t AND id = r RETURNING last_event_seq)
  INSERT INTO run_events (tenant_id, run_id, seq, type, data)
  SELECT t, r, last_event_seq, etype, payload FROM n RETURNING seq;
$$;

-- Run as a non-owner, non-superuser application role. Missing setting = no rows.
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['runs','run_events','plan_versions','questions','tasks',
    'task_deps','user_inputs','calls','call_attempts','searches','search_results',
    'documents','snapshots','run_snapshots','passages','evidence','source_ratings',
    'claims','claim_evidence','checks','contradictions','report_versions','report_claims']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format($p$CREATE POLICY tenant_only ON %I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, tbl);
  END LOOP;
END $$;
```

Core queue statements:

```sql
-- Claim one task (dispatcher role; one short transaction, committed before any work)
UPDATE tasks SET status = 'running', attempts = attempts + 1,
       lease_token = gen_random_uuid(), lease_until = now() + interval '90 seconds'
WHERE (tenant_id, id) = (
  SELECT t.tenant_id, t.id FROM tasks t
  JOIN runs r ON r.tenant_id = t.tenant_id AND r.id = t.run_id
  WHERE t.status = 'ready' AND t.run_after <= now() AND r.status = 'running'
  ORDER BY t.priority, t.run_after
  FOR UPDATE OF t SKIP LOCKED LIMIT 1)
RETURNING *;

-- Finish. Same transaction as result rows, follow-up tasks and the event.
-- Lock order everywhere: run row first, then task. No row back = ROLLBACK, discard.
SELECT 1 FROM runs WHERE tenant_id = :'tenant' AND id = :'run'
  AND status = 'running' FOR UPDATE;
UPDATE tasks SET status = 'succeeded', output = :'output', finished_at = now(),
       lease_token = NULL, lease_until = NULL
WHERE tenant_id = :'tenant' AND id = :'task' AND lease_token = :'lease'
  AND status = 'running' AND lease_until > now()
RETURNING id;

-- Every 15 s: return expired leases to the queue, or fail them.
UPDATE tasks SET status = CASE WHEN attempts < max_attempts THEN 'ready' ELSE 'failed' END,
       run_after = now() + interval '5 seconds' * power(2, least(attempts, 8)),
       lease_token = NULL, lease_until = NULL
WHERE (tenant_id, id) IN (SELECT tenant_id, id FROM tasks
  WHERE status = 'running' AND lease_until < now() FOR UPDATE SKIP LOCKED LIMIT 100)
RETURNING tenant_id, run_id, id, status;

-- Reserve worst-case cost before sending. Zero rows = over budget or not running.
UPDATE runs SET reserved_micros = reserved_micros + :est
WHERE tenant_id = :'tenant' AND id = :'run' AND status = 'running'
  AND (deadline_at IS NULL OR deadline_at > now())
  AND spent_micros + reserved_micros + :est <= budget_micros
RETURNING budget_micros - spent_micros - reserved_micros AS remaining;

-- Take one provider slot; release by setting lease_until = '-infinity'.
UPDATE provider_slots SET lease_token = gen_random_uuid(), lease_until = now() + interval '90 seconds'
WHERE (provider, slot) = (SELECT provider, slot FROM provider_slots
  WHERE provider = :'provider' AND lease_until < now()
  ORDER BY slot FOR UPDATE SKIP LOCKED LIMIT 1)
RETURNING slot, lease_token;

```

Two deliberate details. `:name` marks a psql variable; use bound parameters in code. The dispatcher needs its own role with a policy allowing it to read `runs` and read and update `tasks`; application roles must not inherit it or access `tenants`, `provider_slots` or `blob_deletions`.

## 2. Why

**Postgres is a sound queue.** Its docs say `SKIP LOCKED` is unsuitable for general work but [can avoid lock contention on queue-like tables](https://www.postgresql.org/docs/current/sql-select.html).

**Workflow engines do not remove the hard part.** DBOS says [steps may be retried, so they should be idempotent](https://docs.dbos.dev/architecture), and completed steps are not re-run. Temporal likewise [recommends idempotent activities](https://docs.temporal.io/activities). Either way, a crash after a paid call but before its checkpoint can pay twice.

**Long workflows make deploys harder.** DBOS [recovers only workflows matching the current code version](https://docs.dbos.dev/typescript/tutorials/upgrading-workflows), so you drain old processes or patch. Restate [keeps requests on their original deployment](https://docs.restate.dev/services/versioning) and advises short handlers. Anthropic's research system [resumes from where errors occurred and uses rainbow deployments](https://www.anthropic.com/engineering/multi-agent-research-system) (June 2025). Small tasks over database state avoid most of this.

| Option | For | Against, for a small TypeScript team |
|---|---|---|
| **Postgres task table (choose)** | One store; results and next tasks commit together | You own about 500 lines of lease, retry and wake-up code, and its tests |
| pg-boss 12.44 (MIT) | [Transactional job creation, retries, dead letters, dependencies](https://github.com/timgit/pg-boss) | Duplicates task state; needs Node 22.12+ |
| **DBOS 5.9 (MIT): second choice** | Library on Postgres; [durable sleep](https://docs.dbos.dev/typescript/tutorials/workflow-tutorial), messages, [per-tenant queue limits](https://docs.dbos.dev/typescript/tutorials/queue-tutorial) | Deterministic code. Automatic multi-server recovery uses [Conductor](https://docs.dbos.dev/architecture), [from $99/month; self-hosting is Enterprise only](https://www.dbos.dev/dbos-pricing) |
| Temporal (TypeScript worker 1.28) | Most complete choice for many long workflows [judgment] | A separate service; [2 MB payloads](https://docs.temporal.io/cloud/limits) and [51,200 events or 50 MB history](https://docs.temporal.io/workflow-execution/limits) |
| Restate (SDK 1.19) | [Clean waits for outside input](https://docs.restate.dev/develop/ts/external-events) | A second stateful server; [server is BSL 1.1](https://raw.githubusercontent.com/restatedev/restate/main/LICENSE), which permits ordinary production use |
| Inngest (SDK 4.28) | Little setup when hosted | [4 MiB per step, 32 MiB per run, 1,000 steps](https://www.inngest.com/docs/usage-limits/inngest); [no guaranteed support when self-hosted](https://www.inngest.com/docs/self-hosting) |

Package versions are from npm, 2027-01-01.

**Switch to DBOS** if you find yourself building timers, nested workflows and compensation logic. Choose Temporal when several teams or languages share workflows.

**Lexical search is enough to start.** Pi-Serini (May 2026) used tuned BM25 with gpt-5.5 on BrowseComp-Plus and reached [83.1% accuracy and 94.7% evidence recall](https://arxiv.org/abs/2605.10848), above released agents using dense retrieval. Tuning added 18.0% accuracy, and deeper retrieval added 25.3% recall over the shallow setting. A July 2026 scaling study found [BM25 ahead of dense and graph retrieval at shared corpus sizes](https://huggingface.co/papers/2607.26497). At its smallest tier (1,144 documents), a file-browsing agent scored 77.4 to BM25's 74.7 with overlapping intervals, at about 39 times the query tokens.

**If vectors are added, keep them in Postgres.** pgvector is at 1.0.0. It searches [exactly by default, with perfect recall](https://github.com/pgvector/pgvector), and its docs recommend exact indexes for selective filters.

**Saved copies matter.** Pew found [25% of sampled pages from 2013-2023 were inaccessible by October 2023](https://www.pewresearch.org/data-labs/2024/05/17/when-online-content-disappears/), including 8% of 2023 pages.

**Row-level security has gaps.** Owners normally bypass it, and [foreign-key and unique checks always do](https://www.postgresql.org/docs/current/ddl-rowsecurity.html). Composite tenant keys stop a row in one tenant from pointing at another's.

**Version choice.** [PostgreSQL 19 was released on 19 November 2026 and 14 is out of support](https://www.postgresql.org/support/versioning/). Start on 18 (18.7), since 19 has had no minor release yet [judgment]. PG19 [changes several text stemmers](https://www.postgresql.org/docs/19/release-19.html), so rebuild stored `tsvector` values when upgrading.

## 3. What doesn't work, or is disputed

- **"Exactly once" for model calls.** Engines protect their own records, not an outside provider. Anthropic's [errors](https://platform.claude.com/docs/en/api/errors) and [Messages](https://platform.claude.com/docs/en/api/messages/create) pages mention no idempotency key. OpenAI [background responses](https://developers.openai.com/api/docs/guides/background) can be fetched by ID, which narrows the gap, but losing the first reply still loses the ID.
- **Postgres search is not BM25.** Its ranking functions [use no global information](https://www.postgresql.org/docs/current/textsearch-controls.html), such as how rare a word is. The papers above do not validate `ts_rank`. If ranking is the weakness, compute BM25 in TypeScript over the run's passages before adding vectors.
- **`NOTIFY` scaling.** Recall.ai traced 2025 outages to [a database-wide lock at commit](https://www.recall.ai/blog/postgres-listen-notify-does-not-scale), and now says core Postgres fixed it. PG19's notes say only that fewer listeners are woken. Polling avoids the dispute.
- **Copyright.** In *Bartz v. Anthropic* (June 2025) the court accepted digitizing purchased books but [not keeping pirated ones, and left retained copies not used for training undecided](https://authorsguild.org/news/mixed-decision-in-anthropic-ai-case/). In *Thomson Reuters v. ROSS* (29 September 2026) the Third Circuit [rejected fair use for training a competing legal tool](https://www.haynesboone.com/news/alerts/third-circuit-rejects-fair-use-for-rosss-copying-of-westlaw-headnotes). Neither decides whether a research tool may keep page copies. Expiring, private, purpose-limited copies are a cautious position, not a safe harbour.

## 4. Hardest problems

1. **A crash during a paid call.** Record the attempt first, charge unknowns to the budget, recover by provider ID. Test by killing workers at each step.
2. **A slow worker returning after its lease expired.** The lease token blocks its write. Its model call was still paid for, so save late responses to `calls` even though the task result is rejected.
3. **Deleting content while keeping citations honest.** Keep the quote, hash and date; label the source "copy no longer held".
4. **Retries that grow the plan twice.** Use deterministic `task_key` values, and never let a retry invent new keys: save the planner's output as a call first.
5. **Private uploads leaking through reuse.** Keep all reuse within a tenant; restrict uploads further to the users allowed to see them. The schema does not yet enforce per-user access.

## 5. First version versus later

**First:** one Postgres, one bucket, one worker program run as two or more processes; polling; lexical search; nightly purge; point-in-time database backups, with a restore test that checks object references.

**Later, each with a trigger:**
- Vectors: recall below target on a labelled set.
- Move page text to object storage: it dominates database size or backup time.
- Provider batches for non-urgent checks: Anthropic charges [50% less, keeps results 29 days, and can take up to 24 hours](https://platform.claude.com/docs/en/build-with-claude/batch-processing).

## 6. Open questions, and what I couldn't verify

**Tested** on a temporary PostgreSQL 14.19 instance, then removed:
- The schema loads (26 tables), and run deletion, tenant deletion and text purge work.
- 20 parallel clients claimed 200 different tasks; expired leases returned to the queue.
- Wrong lease tokens, over-budget reservations and cross-tenant links were refused.
- 50 concurrent events had no gaps; five slots admitted five of 20 requests.

**Not tested:** PostgreSQL 15-19, real load, the TypeScript worker, the dispatcher role, budget settlement, or a crash during a provider call.

**Not verified:**
- The EU text-and-data-mining exception (Directive 2019/790, Article 4). The official page would not load. Counsel should check its opt-out and retention terms.
- DBOS Conductor's own documentation, which returned no text. Recovery and price claims come from other DBOS pages. Its manual recovery page shows Python, not TypeScript.
- Independent production comparisons of these engines; I found mostly vendor material.
- Freshness periods, retention periods, lease lengths and concurrency caps, which are starting values, not measured ones.

## 7. Sources

All opened 2027-01-01. "Live" means undated documentation. Most pages were read through a fetch tool that extracts answers from the page, not in full.

| Source | Date | Status |
|---|---|---|
| [PostgreSQL: SELECT](https://www.postgresql.org/docs/current/sql-select.html), [NOTIFY](https://www.postgresql.org/docs/current/sql-notify.html), [row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [text search](https://www.postgresql.org/docs/current/textsearch-controls.html) | live | opened |
| [PostgreSQL versions](https://www.postgresql.org/support/versioning/), [19 release notes](https://www.postgresql.org/docs/19/release-19.html) | Nov 2026 | opened |
| [pgvector README](https://github.com/pgvector/pgvector) (raw file) | v1.0.0 | opened |
| DBOS: [architecture](https://docs.dbos.dev/architecture), [workflows](https://docs.dbos.dev/typescript/tutorials/workflow-tutorial), [queues](https://docs.dbos.dev/typescript/tutorials/queue-tutorial), [communication](https://docs.dbos.dev/typescript/tutorials/workflow-communication), [upgrades](https://docs.dbos.dev/typescript/tutorials/upgrading-workflows), [recovery](https://docs.dbos.dev/production/workflow-recovery), [pricing](https://www.dbos.dev/dbos-pricing) | live | opened |
| Temporal: [workflow limits](https://docs.temporal.io/workflow-execution/limits), [cloud limits](https://docs.temporal.io/cloud/limits), [activities](https://docs.temporal.io/activities), [worker versioning](https://docs.temporal.io/worker-versioning), [self-hosting](https://docs.temporal.io/self-hosted-guide/deployment) | live | opened |
| Restate: [versioning](https://docs.restate.dev/services/versioning), [external events](https://docs.restate.dev/develop/ts/external-events), [licence](https://raw.githubusercontent.com/restatedev/restate/main/LICENSE) | live | opened |
| [Restate: the immutability problem](https://www.restate.dev/blog/solving-durable-executions-immutability-problem) (vendor) | Feb 2024, older | opened |
| Inngest: [limits](https://www.inngest.com/docs/usage-limits/inngest), [self-hosting](https://www.inngest.com/docs/self-hosting) | live | opened |
| [pg-boss README](https://github.com/timgit/pg-boss) (raw file) | live | opened |
| [Anthropic: multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) | 13 Jun 2025 | opened |
| [Pi-Serini](https://arxiv.org/abs/2605.10848) (preprint) | 11 May 2026 | opened |
| [BM25 Wins at Scale](https://huggingface.co/papers/2607.26497) (preprint; summary page only) | 30 Jul 2026 | opened |
| [Recall.ai on LISTEN/NOTIFY](https://www.recall.ai/blog/postgres-listen-notify-does-not-scale) | Jul 2025, updated May 2026 | opened |
| [OpenAI background mode](https://developers.openai.com/api/docs/guides/background) | live | opened |
| Anthropic [batches](https://platform.claude.com/docs/en/build-with-claude/batch-processing) | live | opened |
| Anthropic [errors](https://platform.claude.com/docs/en/api/errors), [Messages](https://platform.claude.com/docs/en/api/messages/create) | live | downloaded and searched for "idempot" only |
| [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) | live | opened |
| [RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.html) | Jun 2022, current standard | opened |
| [Pew: When Online Content Disappears](https://www.pewresearch.org/data-labs/2024/05/17/when-online-content-disappears/) | 17 May 2024 | opened |
| [Authors Guild on Bartz](https://authorsguild.org/news/mixed-decision-in-anthropic-ai-case/) (an interested party) | 2025 | opened |
| [Haynes Boone on ROSS](https://www.haynesboone.com/news/alerts/third-circuit-rejects-fair-use-for-rosss-copying-of-westlaw-headnotes) (law firm summary) | 2026 | opened |
