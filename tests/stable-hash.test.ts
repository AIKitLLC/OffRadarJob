import { describe, expect, it } from "vitest";
import { canonicalize, sha256Hex } from "../src/matching/stable-hash.js";

describe("sha256Hex", () => {
  it("matches standard SHA-256 test vectors in 64-char lowercase hex", async () => {
    const empty = await sha256Hex("");
    expect(empty).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(empty).toMatch(/^[0-9a-f]{64}$/);

    const abc = await sha256Hex("abc");
    expect(abc).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(abc).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("canonicalize", () => {
  it("sorts object keys alphabetically at every nesting level", () => {
    const result = canonicalize({ b: 1, a: { d: 1, c: 2 } });
    expect(JSON.stringify(result)).toBe('{"a":{"c":2,"d":1},"b":1}');
  });

  it("preserves array element order while canonicalizing objects inside arrays", () => {
    const result = canonicalize([
      { z: 2, a: 1 },
      { d: 4, b: 3 },
    ]);
    expect(JSON.stringify(result)).toBe('[{"a":1,"z":2},{"b":3,"d":4}]');
  });

  it("returns primitives and null unchanged", () => {
    expect(canonicalize(null)).toBeNull();
    expect(canonicalize(undefined)).toBeUndefined();
    expect(canonicalize(42)).toBe(42);
    expect(canonicalize("hello")).toBe("hello");
    expect(canonicalize(true)).toBe(true);
  });

  it("produces identical JSON strings regardless of key insertion order", async () => {
    const first = { z: "last", nested: { beta: [true, { k2: 2, k1: 1 }], alpha: 10 }, a: null };
    const second = { a: null, nested: { alpha: 10, beta: [true, { k1: 1, k2: 2 }] }, z: "last" };

    const s1 = JSON.stringify(canonicalize(first));
    const s2 = JSON.stringify(canonicalize(second));
    expect(s1).toBe(s2);
    expect(await sha256Hex(s1)).toBe(await sha256Hex(s2));
  });
});
