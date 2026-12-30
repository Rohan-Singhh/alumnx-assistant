-- Money is stored as whole billionths of a US dollar, so nothing is lost to rounding.

-- A person, known only by their cookie, and what the assistant remembers about them.
create table visitor (
  id uuid primary key default gen_random_uuid(),
  session_hash text not null unique,
  city text,
  work_mode text check (work_mode in ('remote', 'office', 'hybrid', 'any')),
  target_role text,
  resume jsonb, -- skills, titles and years. The file is never stored.
  last_seen_at timestamptz not null default now()
);

create table conversation (
  id uuid primary key,
  visitor_id uuid not null references visitor on delete cascade,
  title text not null,
  is_test boolean not null default false,
  last_message_at timestamptz not null default now()
);
create index on conversation (visitor_id, last_message_at desc);

-- One message from the person, the reply, and everything we learned about it.
create table turn (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversation on delete cascade,
  client_message_id uuid not null,
  created_at timestamptz not null default now(),
  user_text text not null,
  user_file text check (user_file in ('pdf', 'word', 'sample')),

  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  attempt int not null default 1,
  run_token uuid not null default gen_random_uuid(),
  runs_until timestamptz not null, -- after this, whoever was working on it is assumed gone
  error_code text,

  reply jsonb,
  reply_text text,
  missing_topics text[] not null default '{}',

  -- What the person said about the reply, and what the AI guessed. Never the same column.
  rating text check (rating in ('happy', 'neutral', 'not_happy')),
  ai_topic text,
  ai_mood text check (ai_mood in ('happy', 'neutral', 'not_happy')),
  ai_saw_reaction boolean not null default false,
  labelled_at timestamptz,
  label_after timestamptz,
  label_tries int not null default 0,

  unique (conversation_id, client_message_id)
);
create unique index one_running_turn on turn (conversation_id) where status = 'running';
create index on turn (created_at);
create index on turn (label_after) where labelled_at is null;

create table job_card (
  id uuid primary key,
  turn_id uuid not null references turn on delete cascade,
  conversation_id uuid not null references conversation on delete cascade,
  ref text not null,
  card jsonb not null,
  opened_at timestamptz,
  unique (conversation_id, ref)
);
create index on job_card (turn_id);

-- One row per model call. It holds the worst case until the real cost is known.
-- The daily cap is the sum of these rows. They stay when a person deletes their data, linked to nobody.
create table model_call (
  id uuid primary key default gen_random_uuid(),
  turn_id uuid references turn on delete set null,
  conversation_id uuid references conversation on delete set null,
  created_at timestamptz not null default now(),
  day date not null,
  pool text not null,
  stage text not null,
  model text not null,
  worst_cost bigint not null check (worst_cost >= 0),
  cost bigint check (cost >= 0),
  input_tokens int not null default 0,
  cached_tokens int not null default 0,
  output_tokens int not null default 0,
  thinking_tokens int not null default 0,
  latency_ms int
);
create index on model_call (day, pool);
create index on model_call (turn_id);
create index on model_call (conversation_id);

create table rate_bucket (
  key text not null,
  window_start timestamptz not null,
  used int not null,
  primary key (key, window_start)
);

-- What the jobs portal said, reused for an hour, or for longer when the portal is down.
create table portal_cache (
  key text primary key,
  jobs jsonb not null,
  fetched_at timestamptz not null default now()
);

-- The meaning of each Knowledge Base passage, as numbers. Worked out once per text and model.
create table passage_vector (
  key text primary key,
  vector real[] not null
);
