-- One row each time you run the agent.
create table runs (
  id             bigint generated always as identity primary key,
  request        text not null,
  status         text not null default 'running' check (status in ('running', 'done', 'failed')),
  error          text,
  clarifications jsonb,
  plan           jsonb,
  findings       text,
  sources        jsonb,
  report         text,
  trace_url      text,        -- the same run in Langfuse
  started_at     timestamptz not null default now(),
  finished_at    timestamptz
);

-- One row for each message we get back from the model, with everything we sent to get it.
create table model_calls (
  id            bigint generated always as identity primary key,
  run_id        bigint not null references runs on delete cascade,
  stage         text not null,
  model         text not null,
  input         jsonb not null,  -- the whole conversation so far
  output        jsonb,
  error         text,
  tokens_in     integer,
  tokens_cached integer,         -- the part of tokens_in that was cheaper, because it was sent before
  tokens_out    integer,
  cost          numeric,         -- US dollars
  started_at    timestamptz not null,
  finished_at   timestamptz not null
);
create index on model_calls (run_id);

-- One row each time our code runs a tool the model asked for.
create table tool_calls (
  id          bigint generated always as identity primary key,
  run_id      bigint not null references runs on delete cascade,
  stage       text not null,
  name        text not null,
  args        text not null,     -- as the model wrote them, so they may not be valid JSON
  result      text not null,     -- what the model was shown
  failed      boolean not null,
  started_at  timestamptz not null,
  finished_at timestamptz not null
);
create index on tool_calls (run_id);
