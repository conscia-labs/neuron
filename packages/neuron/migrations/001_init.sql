-- neuron-postgres, schema version 1. Run it once with the migration tool the project already has.
-- Needs PostgreSQL 13 or later.

-- The written memory of a scope, and the texts it had before.
create table neuron_memories (
  scope      text primary key,
  text       text,
  reason     text,
  version    integer not null,
  cleared_at integer not null default 0,
  updated_at timestamptz not null
);

create table neuron_memory_versions (
  scope   text not null,
  version integer not null,
  text    text not null,
  reason  text not null,
  at      timestamptz not null,
  primary key (scope, version)
);

-- One row per scope that has entries. Every change to a scope's entries locks this row, so they happen one at a time.
create table neuron_scopes (
  scope    text primary key,
  epoch    integer not null default 0,
  revision bigint not null default 0
);

create sequence neuron_entry_changes;

create table neuron_entries (
  scope       text not null,
  id          text not null default gen_random_uuid()::text,
  text        text not null,
  about       text[] not null,
  about_lower text[] not null,
  version     integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  changed     bigint not null default nextval('neuron_entry_changes'),
  search      tsvector not null,
  primary key (scope, id)
);

create index neuron_entries_recent on neuron_entries (scope, changed desc);
create index neuron_entries_search on neuron_entries using gin (search);

create table neuron_entry_versions (
  scope   text not null,
  id      text not null,
  version integer not null,
  text    text not null,
  about   text[] not null,
  at      timestamptz not null,
  primary key (scope, id, version),
  foreign key (scope, id) references neuron_entries (scope, id) on delete cascade
);

-- What each capture answered, so that one sent twice lands once. Rows older than a day can be deleted.
create table neuron_captures (
  scope   text not null,
  capture text not null,
  result  jsonb not null,
  at      timestamptz not null default now(),
  primary key (scope, capture)
);
