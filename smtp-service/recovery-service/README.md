# recovery-service (backend de referencia en Rust)

Servicio Axum que implementa el lado del **origen** del flujo de recuperación:
valida el token firmado, envía el código por SMTP, verifica el código y llama al
backend de la aplicación para cambiar la contraseña.

No está desplegado: es la implementación de referencia del contrato que cada
aplicación puede adaptar. La web vive en [`../web/`](../web/).

## Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/auth/recovery/challenge` | Valida el token, genera y envía el código |
| `POST` | `/auth/recovery/complete` | Descifra, valida código y aplica el cambio |
| `GET` | `/healthz` | Health check |

## Variables de entorno

| Variable | Obligatoria | Uso |
|---|---|---|
| `SIGNING_PUBLIC_KEY` | Sí | Clave pública ECDSA P-256 (hex/base64url) |
| `SEAL_PRIVATE_KEY` | Sí | Clave privada ECDH P-256 (hex/base64url) |
| `CODE_HMAC_KEY` | Sí | Secreto para el HMAC de los códigos |
| `TOKEN_AUDIENCE` | No | `nervyai-password-recovery` |
| `SMTP_HOST` / `SMTP_PORT` | No | `opensmtpd.nervyai.svc.cluster.local:25` |
| `MAIL_FROM` | No | `noreply@nervyai.xyz` |
| `PASSWORD_UPDATE_URL` | Para completar | Endpoint del backend de la app |
| `PASSWORD_UPDATE_SECRET` | Para completar | Bearer token del callback |
| `ALLOWED_ORIGIN` | No | `https://passwordchange.nervyai.xyz` |
| `CODE_TTL_SECONDS` | No | `300` (5 minutos) |
| `RESEND_SECONDS` | No | `60` |
| `MAX_ATTEMPTS` | No | `5` |
| `BIND_ADDR` | No | `0.0.0.0:8080` |

## Modelo de seguridad

- El token se firma con **ECDSA P-256/SHA-256**; el servicio solo tiene la clave
  pública. El `jti` identifica la solicitud y se exige en todo el flujo.
- El código es de **6 dígitos**, se guarda como **HMAC-SHA256** (nunca en claro),
  expira a los **5 minutos**, admite **5 intentos** y es de **un solo uso**.
- Reenvío limitado a **60 segundos** por `jti`.
- La respuesta del navegador llega cifrada con **ECDH P-256 + HKDF-SHA256 +
  AES-256-GCM**; el servicio la abre con su clave privada.
- La solicitud de cambio se considera válida solo si el código es correcto y el
  callback al origen responde éxito. Si el callback falla, el código no se
  consume.
- El correo se envía por el relay SMTP interno (sin TLS dentro del cluster).

## Callback al origen

```http
POST {PASSWORD_UPDATE_URL}
Authorization: Bearer {PASSWORD_UPDATE_SECRET}
Content-Type: application/json

{ "sub": "id-del-usuario", "new_password": "...", "jti": "..." }
```

El origen debe validar el bearer, el `jti` (no reutilizado), aplicar la política
de contraseña y actualizar el usuario.

## Herramientas y pruebas

```bash
cargo test
cargo run --bin devtool -- gen-keys
cargo run --bin devtool -- sign --sk <hex> --sub user-1 --email user@example.com --ttl 300
cargo run --bin devtool -- seal --pk <hex> --data '{"hola":"mundo"}'
cargo run --bin devtool -- open --sk <hex> --payload <base64url>
```

Los tests cubren firma/expiración/manipulación del token, apertura del payload
cifrado, TTL, intentos y cooldown del código.

## Limitaciones de la referencia

- Almacenamiento en memoria (un solo pod; se pierde al reiniciar). En producción
  usa Redis/Valkey con TTL.
- El rate limit es por `jti`; añade límites por IP y por `sub` en el ingress o en
  el servicio.
- No incluye métricas, auditoría ni rotación de claves; el diseño de claves por
  app permite rotarlas sin tocar la web.

## Despliegue

Cuando una app implemente el callback, se puede construir y desplegar como
cualquier servicio del cluster:

```bash
cargo build --release
# imagen por definir según la arquitectura del nodo
```
