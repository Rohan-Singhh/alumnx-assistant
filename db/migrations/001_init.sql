-- Money is stored as whole billionths of a US dollar, so nothing is lost to rounding.

create table visitor (
  id uuid primary key default gen_random_uuid(),
  session_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- What the assistant remembers about a person. The resume file itself is never stored.
create table profile (
  visitor_id uuid primary key references visitor on delete cascade,
  city text,
  work_mode text check (work_mode in ('remote', 'office', 'hybrid', 'any')),
  target_role text,
  resume jsonb,
  updated_at timestamptz not null default now()
);

create table conversation (
  id uuid primary key,
  visitor_id uuid not null references visitor on delete cascade,
  title text not null default 'New chat',
  origin text not null default 'visitor' check (origin in ('visitor', 'test')),
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index on conversation (visitor_id, last_message_at desc);

-- A turn is one message from the person plus the reply to it.
create table turn (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversation on delete cascade,
  client_message_id uuid not null,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  outcome text check (outcome in ('answered', 'partial', 'not_in_kb', 'jobs', 'chat')),
  missing_topics text[] not null default '{}',
  user_text text not null,
  user_file text check (user_file in ('pdf', 'word', 'sample')),
  reply jsonb,
  reply_text text,
  kb_version int,
  attempt int not null default 1,
  lease_token uuid not null default gen_random_uuid(),
  lease_until timestamptz not null,
  error_code text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (conversation_id, client_message_id)
);
create unique index one_running_turn on turn (conversation_id) where status = 'running';
create index on turn (created_at);

create table budget_day (
  day date not null,
  pool text not null,
  reserved bigint not null default 0 check (reserved >= 0),
  spent bigint not null default 0 check (spent >= 0),
  primary key (day, pool)
);

-- One row per model call. Kept, without its links, when a person deletes their data.
create table model_call (
  id uuid primary key default gen_random_uuid(),
  turn_id uuid references turn on delete set null,
  conversation_id uuid references conversation on delete set null,
  stage text not null,
  model text not null,
  day date not null,
  pool text not null,
  status text not null default 'reserved' check (status in ('reserved', 'settled', 'expired')),
  reserved bigint not null,
  cost bigint,
  price_id text,
  input_tokens int,
  cached_tokens int,
  output_tokens int,
  thinking_tokens int,
  latency_ms int,
  created_at timestamptz not null default now()
);
create index on model_call (turn_id);
create index on model_call (conversation_id);
create index on model_call (created_at);

create table rate_bucket (
  key text not null,
  window_start timestamptz not null,
  used int not null,
  primary key (key, window_start)
);

-- What a person said, and what the model guessed. Two tables, so one can never overwrite the other.
create table rating (
  turn_id uuid primary key references turn on delete cascade,
  value text not null check (value in ('happy', 'neutral', 'not_happy')),
  updated_at timestamptz not null default now()
);
create table ai_label (
  turn_id uuid primary key references turn on delete cascade,
  topic text not null check (topic in ('fees_plans', 'schedule_curriculum', 'eligibility', 'career_advice',
    'jobs_resume', 'talent_hunt', 'company_founder', 'other')),
  sentiment text not null check (sentiment in ('happy', 'neutral', 'not_happy')),
  reason text not null default '',
  evidence text not null check (evidence in ('next_message', 'tone_only')),
  created_at timestamptz not null default now()
);

create table label_job (
  turn_id uuid primary key references turn on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'dead')),
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz
);
create index on label_job (run_after) where status in ('queued', 'running');

create table portal_cache (
  key text primary key,
  visitor_id uuid references visitor on delete cascade,
  jobs jsonb not null,
  fetched_at timestamptz not null default now()
);

-- The jobs found for a resume, kept so "only remote ones" does not search again.
create table job_pool (
  visitor_id uuid primary key references visitor on delete cascade,
  jobs jsonb not null,
  from_cache boolean not null default false,
  fetched_at timestamptz not null default now()
);
create table job_card (
  id uuid primary key default gen_random_uuid(),
  turn_id uuid not null references turn on delete cascade,
  conversation_id uuid not null references conversation on delete cascade,
  ref text not null,
  card jsonb not null,
  opened_at timestamptz,
  unique (conversation_id, ref)
);
create index on job_card (turn_id);
