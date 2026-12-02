import { describe, expect, it } from "vitest";
import { readParamsHash } from "./glb";

function glb(json: object): Buffer {
  let text = JSON.stringify(json);
  while (text.length % 4 !== 0) text += " ";
  const chunk = Buffer.from(text, "utf8");
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + chunk.length, 8);
  header.writeUInt32LE(chunk.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, chunk]);
}

describe("readParamsHash", () => {
  it("reads the hash from asset.extras", () => {
    expect(readParamsHash(glb({ asset: { version: "2.0", extras: { paramsHash: "abc" } } }))).toBe("abc");
  });

  it("returns undefined when no hash was written", () => {
    expect(readParamsHash(glb({ asset: { version: "2.0" } }))).toBeUndefined();
  });

  it("rejects a file that is not a GLB", () => {
    expect(() => readParamsHash(Buffer.from("not a glb file at all"))).toThrow("not a GLB file");
  });
});
