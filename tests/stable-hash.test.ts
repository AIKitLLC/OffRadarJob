import { describe, expect, it } from "vitest";
import { canonicalize, sha256Hex } from "../src/matching/stable-hash.js";

describe("stable-hash (#77)", () => {
  it("computes standard lowercase 64-char SHA-256 hex vectors", async () => {
    const emptyHash = await sha256Hex("");
    const abcHash = await sha256Hex("abc");

    expect(emptyHash).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(abcHash).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(emptyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(abcHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("canonicalizes object keys recursively at every nesting level", () => {
    const input = { b: 1, a: { d: 1, c: 2 } };
    expect(JSON.stringify(canonicalize(input))).toBe('{"a":{"c":2,"d":1},"b":1}');
  });

  it("preserves array order while canonicalizing nested objects", () => {
    const input = [
      { z: 1, a: 2 },
      { m: [{ y: true, b: false }], k: null },
      "plain",
    ];
    expect(JSON.stringify(canonicalize(input))).toBe(
      '[{"a":2,"z":1},{"k":null,"m":[{"b":false,"y":true}]},"plain"]'
    );
  });

  it("returns primitives and null unchanged", () => {
    expect(canonicalize("hello")).toBe("hello");
    expect(canonicalize(42)).toBe(42);
    expect(canonicalize(true)).toBe(true);
    expect(canonicalize(false)).toBe(false);
    expect(canonicalize(null)).toBeNull();
    expect(canonicalize(undefined)).toBeUndefined();
  });

  it("produces identical serialized output and SHA-256 hash regardless of key insertion order", async () => {
    const first = { z: "last", nested: { c: 3, a: [{ y: 2, x: 1 }], b: 2 }, a: "first" };
    const second = { a: "first", nested: { b: 2, a: [{ x: 1, y: 2 }], c: 3 }, z: "last" };

    const s1 = JSON.stringify(canonicalize(first));
    const s2 = JSON.stringify(canonicalize(second));
    expect(s1).toBe(s2);
    expect(await sha256Hex(s1)).toBe(await sha256Hex(s2));
  });
});
