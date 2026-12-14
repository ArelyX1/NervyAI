// Herramienta de desarrollo: genera claves de prueba y un token firmado.
// Uso: node scripts/dev-token.mjs [audience] [ttlSegundos]
// Requiere Node 22+ (para importar el .ts con type stripping).
const { subtle } = globalThis.crypto;

const b64url = (bytes) =>
  Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const audience = process.argv[2] || 'nervyai-password-recovery';
const ttl = Number.parseInt(process.argv[3] || '300', 10);
const now = Math.floor(Date.now() / 1000);

const signing = await subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
);
const box = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);

const payload = {
  v: 1,
  aud: audience,
  sub: 'dev-user',
  email: 'dev@example.com',
  iat: now,
  exp: now + ttl,
  jti: crypto.randomUUID(),
  scope: 'password:reset',
};
const bytes = new TextEncoder().encode(JSON.stringify(payload));
const signature = new Uint8Array(
  await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signing.privateKey, bytes),
);
const token = `nrv1.${b64url(bytes)}.${b64url(signature)}`;

console.log(
  JSON.stringify(
    {
      signingPublicKey: b64url(await subtle.exportKey('raw', signing.publicKey)),
      sealPublicKey: b64url(await subtle.exportKey('raw', box.publicKey)),
      token,
      payload,
    },
    null,
    2,
  ),
);
