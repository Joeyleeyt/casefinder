import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { storeBackend } from "../src/lib/store";
import { canonicalJson } from "../src/lib/store-supabase";

const saved = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY, store: process.env.STORE };
afterEach(() => {
  for (const [k, v] of [["SUPABASE_URL", saved.url], ["SUPABASE_SECRET_KEY", saved.key], ["STORE", saved.store]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("store backend", () => {
  it("uses Supabase for live data only when it is configured", () => {
    delete process.env.STORE;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    assert.equal(storeBackend("live"), "file");
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SECRET_KEY = "x";
    assert.equal(storeBackend("live"), "supabase");
    assert.equal(storeBackend("demo"), "file", "demo data never goes to the database");
    process.env.STORE = "file";
    assert.equal(storeBackend("live"), "file", "STORE=file switches back to the JSON file");
  });

  it("compares rows regardless of key order (jsonb reorders keys)", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } }), canonicalJson({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }));
    assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }), "array order still matters");
  });
});
