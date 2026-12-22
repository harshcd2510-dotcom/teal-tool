import assert from "node:assert/strict";
import test from "node:test";
import { poolOptions } from "./options.ts";

test("local databases default to 10 connections without TLS", () => {
  const options = poolOptions({ DATABASE_URL: "postgres://teal:teal@localhost:5432/teal" });
  assert.equal(options.max, 10);
  assert.equal(options.ssl, false);
  assert.equal(options.prepare, false);
});

test("hosted databases require TLS by default", () => {
  assert.equal(poolOptions({ DATABASE_URL: "postgres://u:p@ep-x.aws.neon.tech/db" }).ssl, "require");
});

test("sslmode in the URL wins over the default", () => {
  assert.equal(poolOptions({ DATABASE_URL: "postgres://u:p@db.example.com/db?sslmode=disable" }).ssl, undefined);
});

test("DATABASE_SSL_CA verifies the server certificate against the provider's CA", () => {
  const ssl = poolOptions({ DATABASE_URL: "postgres://u:p@db.example.supabase.co/db", DATABASE_SSL_CA: "-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----" }).ssl;
  assert.deepEqual(ssl, { ca: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----", rejectUnauthorized: true });
  assert.equal(poolOptions({ DATABASE_URL: "postgres://u:p@db.example.com/db", DATABASE_SSL: "disable", DATABASE_SSL_CA: "x" }).ssl, false);
});

test("DATABASE_SSL and DATABASE_POOL_MAX override the defaults", () => {
  const options = poolOptions({
    DATABASE_URL: "postgres://u:p@postgres.railway.internal/db",
    DATABASE_SSL: "disable",
    DATABASE_POOL_MAX: "3",
  });
  assert.equal(options.ssl, false);
  assert.equal(options.max, 3);
  assert.equal(poolOptions({ DATABASE_URL: "postgres://u:p@localhost/db", DATABASE_SSL: "verify-full" }).ssl, "verify-full");
});

test("a bad pool size falls back to the default", () => {
  assert.equal(poolOptions({ DATABASE_URL: "postgres://localhost/db", DATABASE_POOL_MAX: "zero" }).max, 10);
  assert.equal(poolOptions({ DATABASE_URL: "postgres://localhost/db", DATABASE_POOL_MAX: "0" }).max, 10);
});

test("statement and idle-tx timeouts are off unless set", () => {
  const { connection } = poolOptions({ DATABASE_URL: "postgres://localhost/db" });
  assert.deepEqual(connection, {});
});

test("DATABASE_STATEMENT_TIMEOUT_MS and DATABASE_IDLE_TX_TIMEOUT_MS set the timeouts", () => {
  const { connection } = poolOptions({
    DATABASE_URL: "postgres://localhost/db",
    DATABASE_STATEMENT_TIMEOUT_MS: "15000",
    DATABASE_IDLE_TX_TIMEOUT_MS: "45000",
  });
  assert.deepEqual(connection, { statement_timeout: 15_000, idle_in_transaction_session_timeout: 45_000 });
});

test("0, off and bad values leave a timeout off", () => {
  for (const value of ["0", "off", "OFF", "forever", "-1", "1.5", ""]) {
    const { connection } = poolOptions({
      DATABASE_URL: "postgres://localhost/db",
      DATABASE_STATEMENT_TIMEOUT_MS: value,
      DATABASE_IDLE_TX_TIMEOUT_MS: value,
    });
    assert.deepEqual(connection, {}, value);
  }
});
