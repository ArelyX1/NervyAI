# Relay SMTP (OpenSMTPD)

Relay de **solo salida** para que cualquier aplicación envíe correo transaccional
(recuperación de contraseña, avisos, verificación) sin depender del puerto 25
saliente del proveedor cloud, que suele estar bloqueado.

```
App / GoTrue --SMTP :25--> opensmtpd --587 TLS+AUTH--> smarthost --> destinatario
```

No recibe correo de Internet. Escucha en el puerto 25 (y 587) pero solo acepta
correo originado en redes internas o en el propio contenedor.

## Variables

Todas se leen en runtime. Ver [`.env.example`](./.env.example).

| Variable | Por defecto | Uso |
|---|---|---|
| `SMTP_HOSTNAME` | `mail.example.com` | Banner/HELO |
| `SMTP_LISTEN_ADDR` | `0.0.0.0` | Interfaz de escucha |
| `SMTP_LISTEN_PORT` | `25` | Puerto SMTP |
| `SMTP_SUBMISSION_PORT` | `587` | Puerto submission |
| `RELAY_HOST` | — (obligatorio) | Smarthost |
| `RELAY_PORT` | `587` | Puerto del smarthost |
| `RELAY_SCHEME` | `smtp+tls` | `smtp`, `smtp+tls`, `smtp+notls`, `smtps` |
| `RELAY_USER` | — | Login SMTP (guardar en Secret) |
| `RELAY_PASSWORD` | — | Password/token SMTP (guardar en Secret) |
| `ADMIN_EMAIL` | `noreply@example.com` | Remitente por defecto y bounces |
| `MAX_MESSAGE_SIZE` | `25M` | Límite por mensaje |
| `MAX_DEFERRED` | `20` | Correos diferidos por host |
| `QUEUE_TTL` | `2d` | Vida de la cola |
| `SMTP_ALLOWED_NETS` | rangos privados | Redes que pueden inyectar correo |
| `SMTP_VERBOSE` | `0` | Log detallado (solo diagnóstico) |

## Build y prueba local

```bash
docker build -t nervyai-smtpd:latest .
# Validar la configuracion generada sin arrancar el daemon:
docker run --rm -e RELAY_HOST=smtp.example.com nervyai-smtpd:latest \
  smtpd -n -f /etc/smtpd/smtpd.conf
```

## Consumir desde una aplicación

```env
SMTP_HOST=opensmtpd.nervyai.svc.cluster.local
SMTP_PORT=25
SMTP_FROM=noreply@example.com
# Sin usuario/password: la red interna del cluster está autorizada.
```

En Docker Compose, apunta al servicio por su nombre (`smtp:25`).

## Seguridad

- Las credenciales del smarthost se generan en runtime (`/etc/smtpd/relaycreds`,
  `0640 root:smtpd`) y nunca se hornean en la imagen.
- Solo se aceptan orígenes internos (`match from src ...`); no es un relay abierto.
- La imagen no necesita el token de la cuenta de servicio de Kubernetes.
- En Kubernetes, añade una `NetworkPolicy` para limitar entrada/salida (incluida
  en `../k8s/smtp-relay.yaml`).
- La cola es `emptyDir`: si el pod se recrea se pierden los correos pendientes.
  Para correo crítico, monta un PVC.

## Ejecución endurecida en Kubernetes

El contenedor corre como root porque `smtpd` necesita el puerto 25 y luego suelta
privilegios. Con `readOnlyRootFilesystem: true` hay que montar volúmenes
escribibles en `/etc/smtpd`, `/var/spool/smtpd`, `/run` y `/tmp`, y conservar solo
estas capabilities: `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETGID`, `SETUID`,
`NET_BIND_SERVICE` y `SYS_CHROOT`. El manifiesto
[`../k8s/smtp-relay.yaml`](../k8s/smtp-relay.yaml) ya lo hace.

## Diagnóstico

Ver [`TROUBLESHOOTING.md`](./TROUBLESHOOTING.md).
