import crypto from 'node:crypto';

// Unambiguous uppercase alphanumeric set (excludes 0/O, 1/I)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeRoomCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length === 6) {
    return `${cleaned.slice(0, 3)}-${cleaned.slice(3)}`;
  }
  return cleaned;
}

export function isValidRoomCode(code: string): boolean {
  const norm = normalizeRoomCode(code);
  return /^[A-Z2-9]{3}-[A-Z2-9]{3}$/.test(norm);
}

export function generateRoomCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 200; attempt++) {
    const bytes = crypto.randomBytes(6);
    let raw = '';
    for (let i = 0; i < 6; i++) {
      raw += ALPHABET[bytes[i] % ALPHABET.length];
    }
    const formatted = `${raw.slice(0, 3)}-${raw.slice(3)}`;
    if (!existing.has(formatted)) {
      return formatted;
    }
  }
  throw new Error('Failed to generate unique room code.');
}
