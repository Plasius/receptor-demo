import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileToWebStream } from "@/server/signage/media-stream";

function tempFile(bytes: number): { file: string; data: Buffer } {
  const data = Buffer.alloc(bytes, 0);
  for (let i = 0; i < bytes; i++) data[i] = i % 251;
  const file = path.join(mkdtempSync(path.join(tmpdir(), "stream-")), "f.bin");
  writeFileSync(file, data);
  return { file, data };
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

describe("fileToWebStream", () => {
  it("streams a whole file and a byte range exactly", async () => {
    const { file, data } = tempFile(1_000_000);
    expect((await readAll(fileToWebStream(file))).equals(data)).toBe(true);
    expect((await readAll(fileToWebStream(file, { start: 1000, end: 299_999 }))).equals(data.subarray(1000, 300_000))).toBe(true);
  });

  it("a client hanging up mid-download raises nothing (the old toWeb path threw 'Controller is already closed')", async () => {
    const { file } = tempFile(5_000_000);
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown) => uncaught.push(e);
    process.on("uncaughtException", onUncaught);
    try {
      const reader = fileToWebStream(file).getReader();
      await reader.read();
      await reader.cancel();
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      process.off("uncaughtException", onUncaught);
    }
    expect(uncaught).toEqual([]);
  });
});
