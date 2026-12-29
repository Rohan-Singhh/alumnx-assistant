-- The pool keeps only what the portal said, and when it said it. Comparisons are made fresh each time.
truncate job_pool;
alter table job_pool drop column from_cache, drop column fetched_at;
alter table job_pool add column fetched_at timestamptz not null, add column is_saved_copy boolean not null;
