import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const PEPPER = process.env.PIN_PEPPER ?? "dev-amigo-de-natal-pepper";
const MAX_PIN_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
export const PIN_RESET_TTL_MS = 24 * 60 * 60 * 1000;

export function getPinResetExpiresAt(now = Date.now()): Date {
  return new Date(now + PIN_RESET_TTL_MS);
}

export function isPinResetValid(
  storedToken: string | null | undefined,
  providedToken: string | null | undefined,
  expiresAt: Date | null | undefined,
  now = Date.now()
): boolean {
  if (!storedToken || !providedToken || !expiresAt) return false;
  if (expiresAt.getTime() <= now) return false;
  const a = Buffer.from(storedToken);
  const b = Buffer.from(providedToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function isValidPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export async function hashPin(pin: string): Promise<string> {
  if (!isValidPin(pin)) {
    throw new Error("PIN deve conter exatamente 4 dígitos.");
  }
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(`${pin}:${PEPPER}`, salt, 32)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPin(
  pin: string,
  storedHash: string | null
): Promise<boolean> {
  if (!storedHash || !isValidPin(pin)) return false;
  const [salt, hexHash] = storedHash.split(":");
  if (!salt || !hexHash) return false;

  const expected = Buffer.from(hexHash, "hex");
  const actual = (await scryptAsync(`${pin}:${PEPPER}`, salt, 32)) as Buffer;
  if (expected.length !== actual.length) return false;

  return timingSafeEqual(expected, actual);
}

export function isPinLocked(lockedUntil: Date | null): boolean {
  if (!lockedUntil) return false;
  return lockedUntil.getTime() > Date.now();
}

export function nextPinFailureState(currentAttempts: number): {
  pinAttempts: number;
  pinLockedUntil: Date | null;
} {
  const next = currentAttempts + 1;
  if (next >= MAX_PIN_ATTEMPTS) {
    return {
      pinAttempts: 0,
      pinLockedUntil: new Date(Date.now() + LOCK_MINUTES * 60 * 1000),
    };
  }
  return {
    pinAttempts: next,
    pinLockedUntil: null,
  };
}
