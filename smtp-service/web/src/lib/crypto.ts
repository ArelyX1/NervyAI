const TOKEN_PREFIX = 'nrv1';
const HKDF_INFO = 'nervyai-password-recovery:v1';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface RecoveryTokenPayload {
  v: number;
  aud: string;
  sub?: string;
  email?: string;
  iat?: number;
  exp: number;
  jti?: string;
  scope?: string;
}

export type TokenCheck =
  | { ok: true; signed: true; payload: RecoveryTokenPayload }
  | { ok: true; signed: false }
  | { ok: false; reason: string };

function subtle(): SubtleCrypto {
  const value = globalThis.crypto?.subtle;
  if (!value) throw new Error('Este servicio requiere HTTPS (WebCrypto no disponible).');
  return value;
}

function b64urlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToB64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeKey(value: string): Uint8Array {
  const clean = value.trim();
  if (/^[0-9a-fA-F]+$/.test(clean) && clean.length % 2 === 0) {
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }
  return b64urlToBytes(clean);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const merged = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  return merged;
}

export function isSignedToken(token: string): boolean {
  return token.startsWith(`${TOKEN_PREFIX}.`);
}

/**
 * Valida un token de recuperación.
 * - Firmado (`nrv1.<payload>.<firma>`): ECDSA P-256/SHA-256, audiencia y expiración.
 * - Opaco: devuelve `signed: false`; el llamador decide si lo acepta.
 */
export async function inspectToken(
  token: string,
  options: { signingPublicKey: string; audience: string; now?: number },
): Promise<TokenCheck> {
  if (!isSignedToken(token)) return { ok: true, signed: false };

  if (!options.signingPublicKey) {
    return { ok: false, reason: 'El servicio no tiene configurada la clave de validación.' };
  }

  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'Formato de token inválido.' };

  let payloadBytes: Uint8Array;
  let signature: Uint8Array;
  let publicKey: Uint8Array;
  try {
    payloadBytes = b64urlToBytes(parts[1]);
    signature = b64urlToBytes(parts[2]);
    publicKey = decodeKey(options.signingPublicKey);
  } catch {
    return { ok: false, reason: 'Token inválido.' };
  }

  if (publicKey.length !== 65 || publicKey[0] !== 0x04 || signature.length !== 64) {
    return { ok: false, reason: 'Token inválido.' };
  }

  let valid = false;
  try {
    const key = await subtle().importKey(
      'raw',
      publicKey,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    valid = await subtle().verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      signature,
      payloadBytes,
    );
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'La firma del token no es válida.' };

  let payload: RecoveryTokenPayload;
  try {
    payload = JSON.parse(decoder.decode(payloadBytes));
  } catch {
    return { ok: false, reason: 'Token inválido.' };
  }

  const now = Math.floor((options.now ?? Date.now()) / 1000);
  if (payload.v !== 1) return { ok: false, reason: 'Versión de token no soportada.' };
  if (payload.aud !== options.audience) {
    return { ok: false, reason: 'El token no es para este servicio.' };
  }
  if (typeof payload.exp !== 'number' || payload.exp < now - 60) {
    return { ok: false, reason: 'El token expiró. Solicita uno nuevo.' };
  }
  if (typeof payload.iat === 'number' && payload.iat > now + 300) {
    return { ok: false, reason: 'Token inválido.' };
  }
  if (!payload.jti) return { ok: false, reason: 'Token inválido.' };

  return { ok: true, signed: true, payload };
}

/**
 * Cifra la respuesta para el backend:
 * ECDH efímero P-256 -> HKDF-SHA256 -> AES-256-GCM.
 * Formato (base64url): epk(65) || iv(12) || ciphertext+tag.
 * Solo la clave privada del backend puede abrirla.
 */
export async function sealPayload(payload: unknown, sealPublicKey: string): Promise<string> {
  if (!sealPublicKey) throw new Error('El servicio no tiene configurada la clave de cifrado.');

  let recipientBytes: Uint8Array;
  try {
    recipientBytes = decodeKey(sealPublicKey);
  } catch {
    throw new Error('Clave de cifrado inválida.');
  }
  if (recipientBytes.length !== 65 || recipientBytes[0] !== 0x04) {
    throw new Error('Clave de cifrado inválida.');
  }

  const webcrypto = subtle();
  const recipient = await webcrypto.importKey(
    'raw',
    recipientBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ephemeral = await webcrypto.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const shared = await webcrypto.deriveBits(
    { name: 'ECDH', public: recipient },
    ephemeral.privateKey,
    256,
  );
  const ephemeralPublic = new Uint8Array(
    await webcrypto.exportKey('raw', ephemeral.publicKey),
  );

  const hkdfKey = await webcrypto.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const aesKey = await webcrypto.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: concat(ephemeralPublic, recipientBytes),
      info: encoder.encode(HKDF_INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );

  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await webcrypto.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      encoder.encode(JSON.stringify(payload)),
    ),
  );

  return bytesToB64url(concat(ephemeralPublic, iv, ciphertext));
}
