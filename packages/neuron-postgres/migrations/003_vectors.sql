-- Only for projects that use postgresVectors. Needs the pgvector extension, version 0.5 or later.
create extension if not exists vector;

-- One vector per entry. The column has no fixed size, so vectors of several models can lie side by side while a scope is
-- reindexed. A search compares every vector of one scope, which is exact and fast for the thousands a scope holds.
create table neuron_vectors (
  scope     text not null,
  id        text not null,
  model     text not null,
  embedding vector not null,
  primary key (scope, id)
);
