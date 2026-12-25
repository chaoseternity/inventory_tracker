/**
 * The PDF reader (unpdf) refuses a Node Buffer and takes over the memory it is handed.
 * extractTextFromPdf must therefore give it a private plain copy, so that the caller can
 * still store the original file afterwards.
 */
const seen: { isBuffer: boolean; isUint8Array: boolean; length: number }[] = [];

jest.mock("unpdf", () => ({
  extractText: async (data: Uint8Array) => {
    seen.push({ isBuffer: Buffer.isBuffer(data), isUint8Array: data instanceof Uint8Array, length: data.byteLength });
    // Behave like the real reader: refuse a Buffer, and take the memory away from the caller.
    if (Buffer.isBuffer(data)) throw new Error("Please provide binary data as `Uint8Array`, rather than `Buffer`.");
    structuredClone(data.buffer, { transfer: [data.buffer as ArrayBuffer] });
    return { text: ["Wipe the lens."] };
  },
}));

import { extractTextFromPdf } from "@/lib/doc-parser";

const BYTES = [37, 80, 68, 70, 45, 49, 46, 52];

describe("extractTextFromPdf byte handling", () => {
  beforeEach(() => {
    seen.length = 0;
  });

  it("accepts a Node Buffer (the parse route passes one)", async () => {
    const input = Buffer.from(BYTES);
    await expect(extractTextFromPdf(input)).resolves.toBe("Wipe the lens.");
    expect(seen).toEqual([{ isBuffer: false, isUint8Array: true, length: BYTES.length }]);
    expect([...input]).toEqual(BYTES);
  });

  it("leaves a Uint8Array usable afterwards (the upload route stores it next)", async () => {
    const input = new Uint8Array(BYTES);
    await extractTextFromPdf(input);
    expect(input.byteLength).toBe(BYTES.length);
    expect([...input]).toEqual(BYTES);
  });

  it("leaves an ArrayBuffer usable afterwards", async () => {
    const input = new Uint8Array(BYTES).buffer;
    await extractTextFromPdf(input);
    expect(input.byteLength).toBe(BYTES.length);
  });

  it("copies only the viewed part of a larger buffer", async () => {
    const backing = new Uint8Array([9, 9, ...BYTES, 9]);
    await extractTextFromPdf(backing.subarray(2, 2 + BYTES.length));
    expect(seen[0].length).toBe(BYTES.length);
    expect(backing.byteLength).toBe(BYTES.length + 3);
  });
});
