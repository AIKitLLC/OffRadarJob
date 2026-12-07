import { describe, expect, it } from "vitest";
import { canonicalize, sha256Hex } from "../src/matching/stable-hash.js";

describe("sha256Hex", () => {
  it.each([
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ])("hashes %j with SHA-256", async (value, expected) => {
    const hash = await sha256Hex(value);
    expect(hash).toBe(expected);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("canonicalize", () => {
  it("sorts object keys at every nesting level", () => {
    const value = { b: 1, a: { d: 1, c: 2 } };
    expect(JSON.stringify(canonicalize(value))).toBe('{"a":{"c":2,"d":1},"b":1}');
  });

  it("keeps array order and canonicalizes objects inside arrays", () => {
    const value = [{ b: 2, a: 1 }, [{ d: 4, c: 3 }]];
    expect(canonicalize(value)).toEqual([{ a: 1, b: 2 }, [{ c: 3, d: 4 }]]);
  });

  it.each([null, true, false, 42, "text"])("returns primitive %j unchanged", (value) => {
    expect(canonicalize(value)).toBe(value);
  });

  it("produces identical JSON for objects with different insertion orders", () => {
    const first = { b: 1, a: { d: 1, c: [2, { f: 6, e: 5 }] } };
    const second = { a: { c: [2, { e: 5, f: 6 }], d: 1 }, b: 1 };
    expect(JSON.stringify(canonicalize(first))).toBe(JSON.stringify(canonicalize(second)));
  });
});
