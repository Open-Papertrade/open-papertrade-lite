/**
 * Checks on what people type when they sign up or change a password.
 *
 * The password checks follow Django's AUTH_PASSWORD_VALIDATORS (similarity to
 * the account's details, common passwords, all digits). Each view checks the
 * minimum length itself, with its own message, before calling these. The
 * common-password list is a short built-in one instead of Django's 20,000.
 */

export const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])?$/;
export const USERNAME_ERROR =
  "Username must be 3-30 characters, lowercase letters, numbers, and hyphens. Cannot start or end with a hyphen.";

export const MIN_PASSWORD_LENGTH = 8;

/** A string field from a JSON body; anything that isn't a string reads as "". */
export function text(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === "string" ? value : "";
}

/** A rough check that an address could receive mail; the verification email is the real test. */
export function looksLikeEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const COMMON_PASSWORDS = new Set([
  "123456", "123456789", "12345678", "password", "qwerty", "qwerty123", "1q2w3e4r", "12345", "111111",
  "1234567890", "1234567", "123123", "000000", "abc123", "password1", "password123", "iloveyou", "1q2w3e",
  "qwertyuiop", "123321", "654321", "666666", "987654321", "123qwe", "qwe123", "1qaz2wsx", "zaq12wsx",
  "dragon", "sunshine", "princess", "letmein", "monkey", "football", "baseball", "welcome", "welcome1",
  "admin", "admin123", "administrator", "login", "passw0rd", "p@ssw0rd", "p@ssword", "master", "hello123",
  "freedom", "whatever", "trustno1", "starwars", "superman", "batman", "shadow", "michael", "jennifer",
  "computer", "internet", "asdfghjkl", "asdfasdf", "zxcvbnm", "zxcvbnm123", "q1w2e3r4", "q1w2e3r4t5",
  "a1b2c3d4", "aa123456", "abcd1234", "abcdefgh", "11111111", "00000000", "12341234", "88888888",
  "87654321", "11223344", "changeme", "secret123", "default", "test1234", "testtest", "guest123",
  "iloveyou1", "lovely123", "football1", "baseball1", "charlie1", "mustang1", "access14", "solo1234",
  "trading123", "investor", "stocks123", "money123", "bitcoin123", "papertrade", "papertrading",
  "letmein123", "qwerty12", "qwerty1234", "1qaz2wsx3edc", "passpass", "password12", "password!",
]);

/**
 * Python's SequenceMatcher.quick_ratio(): an upper bound on how alike two
 * strings are, from the characters they share regardless of order.
 */
function quickRatio(a: string, b: string): number {
  const total = a.length + b.length;
  if (!total) return 1;
  const available = new Map<string, number>();
  for (const ch of b) available.set(ch, (available.get(ch) ?? 0) + 1);
  let matches = 0;
  for (const ch of a) {
    const left = available.get(ch) ?? 0;
    if (left > 0) matches += 1;
    available.set(ch, left - 1);
  }
  return (2 * matches) / total;
}

const MAX_SIMILARITY = 0.7;

/** Django skips parts so short next to a long password that they can't be what it's made of. */
function tooShortToCompare(password: string, part: string): boolean {
  return password.length >= 10 * part.length && part.length < (MAX_SIMILARITY / 2) * password.length;
}

/** What's wrong with a new password, or null when it's fine. `account` is what the password mustn't resemble. */
export function passwordProblem(
  password: string,
  account: { username?: string; name?: string; email?: string },
): string | null {
  const lower = password.toLowerCase();
  const attributes: [string, string | undefined][] = [
    ["username", account.username],
    ["name", account.name],
    ["email", account.email],
  ];
  for (const [label, value] of attributes) {
    if (!value) continue;
    const valueLower = value.toLowerCase();
    const parts = [...valueLower.split(/[^\p{L}\p{N}_]+/u), valueLower];
    for (const part of parts) {
      if (tooShortToCompare(lower, part)) continue;
      if (quickRatio(lower, part) >= MAX_SIMILARITY) return `The password is too similar to the ${label}.`;
    }
  }
  if (COMMON_PASSWORDS.has(lower.trim())) return "This password is too common.";
  if (/^\d+$/.test(password)) return "This password is entirely numeric.";
  return null;
}
