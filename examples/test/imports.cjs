// The packages from a CommonJS file.
const { remember, memoryEntries } = require("@conscia-labs/neuron");
const { sqliteEntries } = require("@conscia-labs/neuron-sqlite");
const { postgresEntries } = require("@conscia-labs/neuron-postgres");
module.exports = { remember, memoryEntries, sqliteEntries, postgresEntries, migrations: require.resolve("@conscia-labs/neuron-postgres/migrations/001_init.sql") };
