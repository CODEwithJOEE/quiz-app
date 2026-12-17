import { describe, it, expect } from "vitest";
import { detectImageKind } from "./avatarFile";

const b = (...n: number[]) => new Uint8Array(n);
const webp = new Uint8Array([...Buffer.from("RIFF"), 1, 2, 3, 4, ...Buffer.from("WEBP"), 0]);

describe("detectImageKind", () => {
  it("recognises JPEG, PNG and WebP by content", () => {
    expect(detectImageKind(b(0xff, 0xd8, 0xff, 0xe0))?.ext).toBe("jpg");
    expect(detectImageKind(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))?.mime).toBe("image/png");
    expect(detectImageKind(webp)?.mime).toBe("image/webp");
  });
  it("rejects HTML, SVG, GIF, empty and truncated files even if they claim to be images", () => {
    expect(detectImageKind(new Uint8Array(Buffer.from("<html><script>alert(1)</script>")))).toBeNull();
    expect(detectImageKind(new Uint8Array(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")))).toBeNull();
    expect(detectImageKind(new Uint8Array(Buffer.from("GIF89a")))).toBeNull();
    expect(detectImageKind(new Uint8Array())).toBeNull();
    expect(detectImageKind(b(0xff, 0xd8))).toBeNull();
    expect(detectImageKind(new Uint8Array([...Buffer.from("RIFF"), 1, 2, 3, 4, ...Buffer.from("WAVE")]))).toBeNull();
  });
});
