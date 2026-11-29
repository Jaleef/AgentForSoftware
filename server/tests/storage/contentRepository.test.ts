import { describe, expect, it } from "vitest";
import { fromVector, toVector } from "../../src/storage/contentRepository.js";

describe("content repository serialization", () => {
  it("serializes vectors as pgvector input", () => {
    expect(toVector([0.1, 0.2])).toBe("[0.10000000,0.20000000]");
    expect(toVector(undefined)).toBeNull();
    expect(toVector([])).toBeNull();
  });

  it("parses pgvector text values", () => {
    expect(fromVector("[0.1,0.2]")).toEqual([0.1, 0.2]);
    expect(fromVector([1, 2])).toEqual([1, 2]);
    expect(fromVector(null)).toBeUndefined();
    expect(fromVector("bad-json")).toBeUndefined();
  });
});
