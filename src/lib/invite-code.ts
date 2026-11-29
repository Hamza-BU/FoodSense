import { randomInt } from "node:crypto";

// Uppercase letters and digits, minus look-alikes: 0, O, 1, I, L.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const INVITE_CODE_LENGTH = 6;

// Random 6-character household invite code, e.g. "K7PQ2M".
// randomInt is cryptographically secure and unbiased.
export function generateInviteCode(): string {
  let code = "";
  for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}
