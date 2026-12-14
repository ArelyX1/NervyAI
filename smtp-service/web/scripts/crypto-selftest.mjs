// Autotest de la criptografía de la web (Node 22+ con WebCrypto).
// Uso: node scripts/crypto-selftest.mjs
import { inspectToken, isSignedToken, sealPayload } from '../src/lib/crypto.ts';

const { subtle } = globalThis.crypto;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const INFO = 'nervyai-password-recovery:v1';

const b64url = (bytes) =>
  Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (value) =>
  new Uint8Array(Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const now = Math.floor(Date.now() / 1000);
const signing = await subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
);
const signingPublic = b64url(await subtle.exportKey('raw', signing.publicKey));
const payload = {
  v: 1,
  aud: 'nervyai-password-recovery',
  sub: 'user-1',
  iat: now,
  exp: now + 300,
  jti: 'jti-1',
};
const bytes = encoder.encode(JSON.stringify(payload));
const signature = new Uint8Array(
  await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signing.privateKey, bytes),
);
const token = `nrv1.${b64url(bytes)}.${b64url(signature)}`;
const opts = { signingPublicKey: signingPublic, audience: 'nervyai-password-recovery' };

console.log('valid  :', JSON.stringify(await inspectToken(token, opts)));
console.log(
  'aud    :',
  JSON.stringify(await inspectToken(token, { ...opts, audience: 'otra' })),
);
console.log(
  'expired:',
  JSON.stringify(await inspectToken(token, { ...opts, now: (now + 400) * 1000 })),
);
const parts = token.split('.');
const badPayload = unb64url(parts[1]);
badPayload[0] ^= 0x01;
const tampered = `nrv1.${b64url(badPayload)}.${parts[2]}`;
console.log('tamper :', JSON.stringify(await inspectToken(tampered, opts)));
console.log(
  'opaque :',
  JSON.stringify(await inspectToken('token-opaco-de-prueba-1234567890', opts)),
  'isSigned=',
  isSignedToken('token-opaco-de-prueba-1234567890'),
);

const box = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
  'deriveBits',
]);
const boxPublic = new Uint8Array(await subtle.exportKey('raw', box.publicKey));
const original = { hola: 'mundo', n: 42 };
const sealed = await sealPayload(original, b64url(boxPublic));

const sealedBytes = unb64url(sealed);
const ephemeralPublic = sealedBytes.slice(0, 65);
const iv = sealedBytes.slice(65, 77);
const ciphertext = sealedBytes.slice(77);
const ephemeralKey = await subtle.importKey(
  'raw',
  ephemeralPublic,
  { name: 'ECDH', namedCurve: 'P-256' },
  false,
  [],
);
const shared = await subtle.deriveBits(
  { name: 'ECDH', public: ephemeralKey },
  box.privateKey,
  256,
);
const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
const aesKey = await subtle.deriveKey(
  {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: concat(ephemeralPublic, boxPublic),
    info: encoder.encode(INFO),
  },
  hkdfKey,
  { name: 'AES-GCM', length: 256 },
  false,
  ['decrypt'],
);
const opened = await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertext);
console.log('sealed :', decoder.decode(opened));
