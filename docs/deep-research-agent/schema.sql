-- Database for the deep research agent. The design is explained in README.md.
-- Uses only built-in Postgres features. Money is stored in millionths of a dollar.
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
  screening text NOT NULL DEFAULT 'pending' CHECK (screening IN
    ('pending','allowed','limited','refused')), -- is this request safe to research?
  screening_reason text,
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
  UNIQUE (tenant_id, request_key),
  -- No research starts before the request is screened.
  CHECK (status NOT IN ('running','succeeded','partial') OR screening IN ('allowed','limited'))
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
  introduced_in uuid NOT NULL,               -- plan version that added it
  text text NOT NULL,
  priority text NOT NULL DEFAULT 'must' CHECK (priority IN ('must','should','could')),
  done_when text NOT NULL,                   -- what would settle it, for people and models to read
  min_origins smallint NOT NULL DEFAULT 2 CHECK (min_origins >= 1), -- the part code counts
  primary_source_ok boolean NOT NULL DEFAULT true, -- may one anchor source settle it alone?
  would_change text,                         -- a finding that would flip the overall answer
  status text NOT NULL DEFAULT 'open' CHECK (status IN
    ('waiting','open','answered','contested','unavailable','dropped')),
  counter_search text NOT NULL DEFAULT 'not_needed' CHECK (counter_search IN ('not_needed','due','done')),
  attempts int NOT NULL DEFAULT 0,
  max_source_age interval,                   -- freshness need; null = any age
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, introduced_in) REFERENCES plan_versions
);
CREATE TABLE question_deps (
  tenant_id uuid NOT NULL, question_id uuid NOT NULL, depends_on uuid NOT NULL,
  PRIMARY KEY (tenant_id, question_id, depends_on),
  CHECK (question_id <> depends_on),
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, depends_on) REFERENCES questions ON DELETE CASCADE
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

CREATE TABLE publishers (                    -- facts about a site, never a trust score
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  publisher_key text NOT NULL,               -- registrable domain or publisher id
  kind text NOT NULL DEFAULT 'other',        -- regulator, journal, news, vendor, forum...
  owner_org text,
  publicly_writable boolean NOT NULL DEFAULT false,
  record jsonb NOT NULL DEFAULT '[]',        -- list entries found; empty = unknown, not bad
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, publisher_key)
);

CREATE TABLE documents (                     -- stable identity; content is in snapshots
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  canonical_url text NOT NULL,               -- or upload:<uuid>
  publisher_key text NOT NULL,
  title text, authors text[], doi text,
  access text NOT NULL DEFAULT 'public' CHECK (access IN ('public','upload','licensed')),
  blocked_reason text,                       -- takedown or policy; stops refetch
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, canonical_url),
  FOREIGN KEY (tenant_id, publisher_key) REFERENCES publishers
);

CREATE TABLE search_results (
  tenant_id uuid NOT NULL, search_id uuid NOT NULL, rank int NOT NULL,
  url text NOT NULL,                         -- titles and excerpts are not kept: many vendors forbid it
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

CREATE TABLE origins (                       -- where information first came from
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  label text NOT NULL,                       -- e.g. 'Reuters report, 3 May 2026'
  original_url text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE
);

CREATE TABLE document_assessments (          -- append-only
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, snapshot_id uuid NOT NULL,
  integrity text NOT NULL DEFAULT 'not_applicable' CHECK (integrity IN
    ('ok','corrected','concern','retracted','not_applicable')),
  interests jsonb NOT NULL DEFAULT '[]',     -- who gains, each with an exact quote
  manipulation text[] NOT NULL DEFAULT '{}', -- hidden text, instructions to AI...
  rules_version text NOT NULL, call_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES snapshots,
  FOREIGN KEY (tenant_id, call_id) REFERENCES calls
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
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','table','chart')),
  quote text NOT NULL CHECK (length(quote) <= 1500), -- cut from the saved page by code
  quote_lang text NOT NULL DEFAULT 'en',     -- the quote always stays in its original language
  translation text,                          -- for the writer and reader; never the evidence itself
  char_start int NOT NULL, char_end int NOT NULL,
  statement text NOT NULL,                   -- what the quote says, in our words
  details jsonb NOT NULL DEFAULT '{}',       -- number, unit, date, population, method, qualifiers
  origin_id uuid,                            -- null = unknown, which never counts as independent
  extractor_call_id uuid,
  reused_from uuid,                          -- provenance only; deliberately no FK
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, question_id, passage_id, char_start, char_end),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions,
  FOREIGN KEY (tenant_id, passage_id) REFERENCES passages,
  FOREIGN KEY (tenant_id, origin_id) REFERENCES origins,
  FOREIGN KEY (tenant_id, extractor_call_id) REFERENCES calls
);

CREATE TABLE calculations (                  -- arithmetic done by code, never by a model
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  expression text NOT NULL,
  inputs jsonb NOT NULL,                     -- name -> evidence id and value
  result jsonb NOT NULL,                     -- value and unit
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE
);

CREATE TABLE criteria (                      -- what options are judged on, fixed before comparing
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  name text NOT NULL, definition text NOT NULL,
  weight text NOT NULL DEFAULT 'normal' CHECK (weight IN ('dealbreaker','high','normal','low')),
  proposed_by text NOT NULL CHECK (proposed_by IN ('user','lead','page')),
  evidence_id uuid,                          -- where a page's criterion came from
  accepted boolean NOT NULL DEFAULT false,
  accepted_reason text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, run_id, name),
  -- A page can invent a measure that favours its own product, so it needs a source and a reason.
  CHECK (proposed_by <> 'page' OR evidence_id IS NOT NULL),
  CHECK (proposed_by <> 'page' OR NOT accepted OR accepted_reason IS NOT NULL),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, evidence_id) REFERENCES evidence
);

CREATE TABLE claims (                        -- edit by inserting a superseding claim
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL, question_id uuid NOT NULL,
  text text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sourced','computed','inference')),
  slots jsonb NOT NULL DEFAULT '{}',         -- entity, metric, unit, period, place, population
  importance smallint NOT NULL DEFAULT 1 CHECK (importance BETWEEN 0 AND 3),
  answers_question boolean NOT NULL DEFAULT false, -- answers it directly, not just related
  criterion_id uuid,                         -- set when the claim fills a comparison cell
  calculation_id uuid,
  -- Does the source say it? Kept apart from: is it true?
  support text NOT NULL DEFAULT 'unchecked' CHECK (support IN
    ('unchecked','full','partial','none','contradicted')),
  truth text NOT NULL DEFAULT 'not_checked' CHECK (truth IN
    ('not_checked','corroborated','primary_source','single_origin','contested','refuted')),
  confidence text CHECK (confidence IN ('high','medium','low')), -- null = may not be used
  confidence_reason text,
  supersedes uuid,
  PRIMARY KEY (tenant_id, id),
  CHECK (confidence IS NULL OR support = 'full'),
  CHECK (confidence IS NULL OR truth <> 'refuted'),
  CHECK (truth <> 'contested' OR confidence IS NULL OR confidence = 'low'),
  CHECK (confidence IS DISTINCT FROM 'high' OR truth IN ('corroborated','primary_source')),
  CHECK (kind <> 'inference' OR confidence IS DISTINCT FROM 'high'),
  CHECK (kind <> 'computed' OR calculation_id IS NOT NULL),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions,
  FOREIGN KEY (tenant_id, calculation_id) REFERENCES calculations,
  FOREIGN KEY (tenant_id, criterion_id) REFERENCES criteria,
  FOREIGN KEY (tenant_id, supersedes) REFERENCES claims
);

CREATE TABLE claim_premises (                -- what an inference is built on
  tenant_id uuid NOT NULL, claim_id uuid NOT NULL, premise_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, claim_id, premise_id),
  CHECK (claim_id <> premise_id),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES claims ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, premise_id) REFERENCES claims ON DELETE CASCADE
);

CREATE TABLE claim_evidence (
  tenant_id uuid NOT NULL, claim_id uuid NOT NULL, evidence_id uuid NOT NULL,
  relation text NOT NULL CHECK (relation IN ('supports','contradicts','context')),
  PRIMARY KEY (tenant_id, claim_id, evidence_id),
  FOREIGN KEY (tenant_id, claim_id) REFERENCES claims ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, evidence_id) REFERENCES evidence ON DELETE CASCADE
);
CREATE INDEX ON claim_evidence (tenant_id, evidence_id);

CREATE TABLE evidence_ratings (              -- append-only; trust depends on the claim
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL, evidence_id uuid NOT NULL,
  use_level text NOT NULL CHECK (use_level IN ('anchor','support','attribute','lead','bar')),
  capped_by text[] NOT NULL DEFAULT '{}',    -- the rules that set the level
  dimensions jsonb NOT NULL,                 -- standing, directness, freshness, method
  note text NOT NULL,                        -- one sentence for the writer
  rules_version text NOT NULL, call_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, claim_id, evidence_id) REFERENCES claim_evidence ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, call_id) REFERENCES calls
);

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
  change_note text,                          -- what changed since the last version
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

CREATE TABLE report_feedback (               -- a reported wrong claim becomes a test case
  tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL, claim_id uuid,
  kind text NOT NULL CHECK (kind IN ('wrong_claim','missing','outdated','unclear','helpful')),
  note text, created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, report_id) REFERENCES report_versions ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, claim_id) REFERENCES claims
);

-- A claim with a confidence level must rest on something. Checked at commit, so a claim
-- and its links can be saved in any order within one transaction.
CREATE FUNCTION require_claim_basis() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t uuid; cid uuid; c claims;
BEGIN
  IF TG_TABLE_NAME = 'claims' THEN t := NEW.tenant_id; cid := NEW.id;
  ELSE t := OLD.tenant_id; cid := OLD.claim_id; END IF;
  SELECT * INTO c FROM claims WHERE tenant_id = t AND id = cid;
  IF NOT FOUND OR c.confidence IS NULL THEN RETURN NULL; END IF;
  IF c.kind = 'sourced' AND NOT EXISTS (SELECT 1 FROM claim_evidence e
      WHERE e.tenant_id = t AND e.claim_id = cid AND e.relation = 'supports') THEN
    RAISE EXCEPTION 'claim % has a confidence level but no supporting evidence', cid;
  ELSIF c.kind <> 'sourced' AND NOT EXISTS (SELECT 1 FROM claim_premises p
      WHERE p.tenant_id = t AND p.claim_id = cid) THEN
    RAISE EXCEPTION 'claim % has a confidence level but no premises', cid;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER claim_basis AFTER INSERT OR UPDATE ON claims
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_claim_basis();
CREATE CONSTRAINT TRIGGER claim_basis AFTER DELETE OR UPDATE ON claim_evidence
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_claim_basis();
CREATE CONSTRAINT TRIGGER claim_basis AFTER DELETE OR UPDATE ON claim_premises
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_claim_basis();

-- Is this claim backed well enough? A sourced claim needs an anchor source (if allowed) or
-- enough separate origins. A calculation or conclusion needs every premise to be backed.
-- Unknown origins don't count. If there is an age limit, undated pages don't count.
CREATE FUNCTION claim_backed(t uuid, cid uuid, min_n int, anchor_ok boolean,
                             max_age interval, depth int DEFAULT 0)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE c claims; n_origins int; has_anchor boolean;
BEGIN
  IF depth > 5 THEN RETURN false; END IF;    -- also stops loops
  SELECT * INTO c FROM claims WHERE tenant_id = t AND id = cid;
  IF NOT FOUND OR c.confidence IS NULL OR c.confidence = 'low' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM claims x WHERE x.tenant_id = t AND x.supersedes = cid) THEN
    RETURN false;
  END IF;
  IF c.kind <> 'sourced' THEN
    RETURN (SELECT count(*) > 0 AND bool_and(
              claim_backed(t, p.premise_id, min_n, anchor_ok, max_age, depth + 1))
            FROM claim_premises p WHERE p.tenant_id = t AND p.claim_id = cid);
  END IF;
  SELECT count(DISTINCT e.origin_id), coalesce(bool_or(r.use_level = 'anchor'), false)
    INTO n_origins, has_anchor
  FROM claim_evidence ce
  JOIN evidence e ON e.tenant_id = ce.tenant_id AND e.id = ce.evidence_id
  JOIN passages p ON p.tenant_id = e.tenant_id AND p.id = e.passage_id
  JOIN snapshots s ON s.tenant_id = p.tenant_id AND s.id = p.snapshot_id
  JOIN LATERAL (                             -- the newest rating decides
    SELECT er.use_level FROM evidence_ratings er
    WHERE er.tenant_id = ce.tenant_id AND er.claim_id = ce.claim_id
      AND er.evidence_id = ce.evidence_id
    ORDER BY er.created_at DESC, er.id LIMIT 1) r ON true
  WHERE ce.tenant_id = t AND ce.claim_id = cid AND ce.relation = 'supports'
    AND r.use_level IN ('anchor','support')
    AND (max_age IS NULL OR s.published_at >= now() - max_age);
  RETURN (anchor_ok AND has_anchor AND c.truth = 'primary_source') OR n_origins >= min_n;
END $$;

-- The stop rule asks this, not a model.
CREATE FUNCTION question_settled(t uuid, q uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM questions qu
    JOIN claims c ON c.tenant_id = qu.tenant_id AND c.question_id = qu.id
    WHERE qu.tenant_id = t AND qu.id = q AND c.answers_question
      AND claim_backed(t, c.id, qu.min_origins, qu.primary_source_ok, qu.max_source_age));
$$;

-- Checked when a question is marked answered. If its evidence changes later, reopen it.
CREATE FUNCTION require_settled() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT question_settled(NEW.tenant_id, NEW.id) THEN
    RAISE EXCEPTION 'question % is not settled by its evidence', NEW.id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER question_answered AFTER INSERT OR UPDATE ON questions
  FOR EACH ROW WHEN (NEW.status = 'answered') EXECUTE FUNCTION require_settled();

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
    'question_deps','publishers','documents','snapshots','run_snapshots','origins',
    'document_assessments','passages','evidence','calculations','claim_premises','evidence_ratings',
    'criteria','claims','claim_evidence','checks','contradictions','report_versions',
    'report_claims','report_feedback']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format($p$CREATE POLICY tenant_only ON %I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, tbl);
  END LOOP;
END $$;
