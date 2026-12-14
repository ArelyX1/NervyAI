# Web de recuperación de contraseña

Frontend estático (Astro) del servicio NervyAI de recuperación de contraseña.
No pertenece a ninguna aplicación: cualquier app puede usarlo si implementa el
contrato de API descrito abajo.

## Comportamiento

- Al entrar sin token, la página muestra **solo** el título `Change Password`,
  la marca `NervyAI` y un cursor parpadeante. No hay formularios.
- Con un token válido en la URL (`?token=`, `?reset_token=`, `?ticket=`, `#token=`
  o un único segmento de path), valida el token en el navegador.
- Si el token es firmado, pide al origen que envíe un **código de un solo uso**
  por correo (vía el relay SMTP), y muestra: código + nueva contraseña + confirmar.
- Al confirmar, cifra `{token, code, new_password, ts, nonce}` para el backend y
  lo envía al origen.
- El token se guarda solo en memoria y se elimina de la URL de inmediato.

## Esquema criptográfico

Elegido por ser estándar, multiplataforma y compatible con WebCrypto nativo:

| Uso | Algoritmo |
|---|---|
| Firma del token | **ECDSA P-256 / SHA-256** (firma cruda `r‖s`, 64 bytes) |
| Cifrado de la respuesta | **ECDH efímero P-256 → HKDF-SHA256 → AES-256-GCM** |
| Codificación | base64url sin padding; claves = punto P-256 sin comprimir (65 bytes) |

La página solo contiene **claves públicas**: puede verificar firmas y cifrar,
pero nunca puede firmar ni descifrar. La clave privada vive en el backend.

### Token de solicitud

```
nrv1.<payload_base64url>.<firma_base64url>
```

`payload` es JSON UTF-8 firmado tal cual:

```json
{
  "v": 1,
  "aud": "nervyai-password-recovery",
  "sub": "id-opaco-del-usuario",
  "email": "usuario@dominio.com",
  "iat": 1760000000,
  "exp": 1760000300,
  "jti": "identificador-unico-de-la-solicitud",
  "scope": "password:reset"
}
```

La página valida: firma, `v`, `aud`, `exp` (con 60 s de tolerancia), `iat` no
futuro y `jti` presente.

> `email` viaja firmado pero **no cifrado**. Por eso la página limpia la URL al
> instante y usa `Referrer-Policy: no-referrer`. Si te preocupa la privacidad,
> envía el token en el fragmento (`#token=...`), que no llega al servidor web.

### Payload de respuesta

El backend recibe `{ "payload": "<base64url>" }` donde el payload es:

```
epk(65) || iv(12) || ciphertext+tag
```

- `epk`: clave pública efímera P-256 del navegador.
- `iv`: nonce aleatorio de AES-GCM.
- Clave derivada: `HKDF-SHA256(ECDH(ephemeral_sk, backend_pk), salt = epk || backend_pk, info = "nervyai-password-recovery:v1")`.

Descifrado: `{ "v":1, "token":"nrv1...", "code":"123456", "new_password":"...", "ts":1760000000, "nonce":"..." }`.

## Contrato de API del origen

```http
POST {API_URL}/auth/recovery/challenge
{ "token": "nrv1..." }
→ { "success": true, "expires_in": 300, "retry_after": 60, "destination": "us***@dominio.com" }

POST {API_URL}/auth/recovery/complete
{ "payload": "<base64url>" }
→ { "success": true }

# Flujo antiguo, solo si PUBLIC_LEGACY_RESET=true
POST {API_URL}/auth/recovery/reset
{ "reset_token": "...", "new_password": "..." }
→ { "success": true }
```

Responsabilidades del origen:

1. Emitir el token firmado al pedir la recuperación (clave privada ECDSA).
2. Enviar el correo con el enlace a esta página.
3. En `challenge`: verificar el token, aplicar rate limit, generar un código de
   6 dígitos, guardar su hash con TTL de **5 minutos**, máximo de intentos y
   enviarlo por SMTP al `email` del token.
4. En `complete`: descifrar con la clave privada ECDH, verificar el token, validar
   el código (un solo uso, no expirado, intentos), aplicar la política de
   contraseña, cambiar la contraseña y responder éxito.
5. Configurar CORS para el dominio de esta página.

Backend de referencia: [`../recovery-service/`](../recovery-service/).

## Configuración runtime

La imagen se configura por entorno (ConfigMap), sin reconstruir:

| Variable | Por defecto | Uso |
|---|---|---|
| `PUBLIC_API_URL` | `http://localhost:8000/api/v1` | API del origen |
| `PUBLIC_APP_NAME` | `NervyAI` | Marca |
| `PUBLIC_PASSWORD_MIN_LENGTH` | `12` | Mínimo mostrado (8–128) |
| `PUBLIC_SIGNING_PUBLIC_KEY` | — | Clave pública ECDSA P-256 |
| `PUBLIC_SEAL_PUBLIC_KEY` | — | Clave pública ECDH P-256 |
| `PUBLIC_TOKEN_AUDIENCE` | `nervyai-password-recovery` | `aud` esperada |
| `PUBLIC_CHALLENGE_PATH` | `/auth/recovery/challenge` | Endpoint del código |
| `PUBLIC_COMPLETE_PATH` | `/auth/recovery/complete` | Endpoint del cambio |
| `PUBLIC_LEGACY_RESET` | `true` | Aceptar tokens opacos |
| `PUBLIC_LOGIN_URL` | — | Enlace tras el cambio |

## Desarrollo y pruebas

```bash
npm install
npm run dev

# Token y claves de prueba (imprime JSON con token y claves públicas):
node scripts/dev-token.mjs

# Autotest de firma, expiración, manipulación y cifrado:
node scripts/crypto-selftest.mjs
```

Requiere HTTPS (o localhost) porque usa WebCrypto.

## Docker

```bash
docker build -t nervyai-change-password-web:latest .
docker run --rm -p 8080:8080 \
  -e PUBLIC_API_URL=https://api.mi-app.com/api/v1 \
  -e PUBLIC_SIGNING_PUBLIC_KEY=... \
  -e PUBLIC_SEAL_PUBLIC_KEY=... \
  nervyai-change-password-web:latest
```

La imagen corre como usuario no-root (101), con `readOnlyRootFilesystem` y
escribe solo en `/tmp` y `/etc/nginx/conf.d`. Health: `/healthz`.

## Seguridad

- Token solo en memoria; sin cookies ni `localStorage`/`sessionStorage`.
- `credentials: 'omit'`, timeout de red, mensajes sin filtrar detalles internos.
- Sin `innerHTML`: todo se pinta con `textContent`.
- CSP estricta (`script-src 'self'`), HSTS, `X-Frame-Options: DENY`,
  `Permissions-Policy`, COOP/CORP, `noindex`, `no-referrer`.
- La validación del navegador es UX: **el backend siempre revalida** la firma, el
  código y el `jti`.
