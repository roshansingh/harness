-- One row for each page the agent read, as it was at that moment. The live page can change; this can't.
create table pages (
  id           bigint generated always as identity primary key,
  run_id       bigint not null references runs on delete cascade,
  number       integer not null,     -- 1 for the first page read in this run
  url          text not null,
  title        text,
  published_at text,                 -- as the page gave it, so it may be wrong or missing
  text         text not null,        -- the part the model saw, without our sentence numbers
  read_at      timestamptz not null default now(),
  unique (run_id, number)
);

-- One row for each quote the agent saved. Our code cut `text` out of the page.
create table quotes (
  id             bigint generated always as identity primary key,
  run_id         bigint not null references runs on delete cascade,
  number         integer not null,   -- 1 for the first quote in this run
  page_id        bigint not null references pages on delete cascade,
  first_sentence integer not null,
  last_sentence  integer not null,
  text           text not null,
  claim          text not null,      -- what the model says it shows. Not checked yet
  saved_at       timestamptz not null default now(),
  unique (run_id, number),
  check (first_sentence <= last_sentence)
);
