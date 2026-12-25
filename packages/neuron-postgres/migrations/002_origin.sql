-- Where a memory's text came from, and how often a capture met the same fact again.
alter table neuron_entries
  add column origin       jsonb,
  add column confirmed    integer not null default 0,
  add column confirmed_at timestamptz;

alter table neuron_entry_versions add column origin jsonb;
