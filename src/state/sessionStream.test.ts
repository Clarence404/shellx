import { describe, it, expect } from "vitest";
import { decodeBase64 } from "./sessionStream";

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));

describe("decoding session output", () => {
  it("gives back the exact bytes, high ones included", () => {
    const bytes = [0, 1, 27, 91, 109, 127, 128, 200, 255];
    expect(Array.from(decodeBase64(b64(bytes)))).toEqual(bytes);
  });

  it("leaves UTF-8 as bytes for xterm to assemble", () => {
    // 中 is three bytes; a batch boundary can fall inside one, and xterm,
    // not this decoder, is what stitches them back together.
    const bytes = Array.from(new TextEncoder().encode("中文 ok"));
    expect(Array.from(decodeBase64(b64(bytes)))).toEqual(bytes);
  });

  it("an empty batch is an empty chunk", () => {
    expect(decodeBase64("").length).toBe(0);
  });

  it("a large batch survives intact", () => {
    const bytes = Array.from({ length: 256 * 1024 }, (_, i) => i % 256);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    expect(decodeBase64(btoa(bin))).toEqual(new Uint8Array(bytes));
  });
});
