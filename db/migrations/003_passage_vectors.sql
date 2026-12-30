-- The meaning of each Knowledge Base passage, as numbers. Worked out once per text and model, then reused.
create table passage_vector (
  key text primary key,
  vector real[] not null
);
