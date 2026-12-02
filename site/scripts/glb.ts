import { createHash } from "node:crypto";

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;

/** Returns the JSON chunk of a binary glTF file. */
export function readGlbJson(buffer: Buffer): Record<string, unknown> {
  if (buffer.length < 20 || buffer.readUInt32LE(0) !== GLB_MAGIC) throw new Error("not a GLB file");
  const chunkLength = buffer.readUInt32LE(12);
  if (buffer.readUInt32LE(16) !== CHUNK_JSON) throw new Error("first GLB chunk is not JSON");
  if (20 + chunkLength > buffer.length) throw new Error("GLB JSON chunk is truncated");
  return JSON.parse(buffer.subarray(20, 20 + chunkLength).toString("utf8")) as Record<string, unknown>;
}

/** Returns the params hash that blender/scripts/export.py wrote into `asset.extras`, if any. */
export function readParamsHash(buffer: Buffer): string | undefined {
  const asset = readGlbJson(buffer).asset as { extras?: { paramsHash?: unknown } } | undefined;
  const hash = asset?.extras?.paramsHash;
  return typeof hash === "string" ? hash : undefined;
}

export function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}
