// Cryptographically secure password generator (browser + Node).
// Math.random() is predictable and must never produce credentials.
// Ambiguous characters (0 O 1 l I) are left out so passwords can be read from a slip.
export const PASSWORD_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/** Uniform integer in [0, max) using rejection sampling (no modulo bias). */
function secureInt(max: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  do {
    globalThis.crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % max;
}

export function generatePassword(length = 8): string {
  let pw = "";
  for (let i = 0; i < length; i++) {
    pw += PASSWORD_ALPHABET[secureInt(PASSWORD_ALPHABET.length)];
  }
  return pw;
}
