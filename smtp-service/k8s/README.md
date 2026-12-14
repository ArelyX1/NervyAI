# Manifiestos Kubernetes

Servicios de plataforma reutilizables por cualquier aplicación. Namespace de
referencia: `nervyai`.

| Archivo | Contenido | ¿Aplicar? |
|---|---|---|
| `smtp-relay.yaml` | ConfigMap + Deployment + Service + NetworkPolicy del relay SMTP | Sí |
| `smtp-relay-secret.example.yaml` | Ejemplo de Secret con credenciales del smarthost | No: crear el Secret real |
| `change-password-web.yaml` | ConfigMap + Deployment + Service de la web de recuperación | Sí |
| `cloudflared-change-password.yaml` | Ejemplo de túnel Cloudflare | Solo si no existe túnel |

## Aplicar

```bash
# 1. Credenciales del smarthost (sin guardarlas en el repo)
kubectl -n nervyai create secret generic opensmtpd-relay \
  --from-literal=RELAY_USER='login@smarthost' \
  --from-literal=RELAY_PASSWORD='token'

# 2. Servicios
kubectl apply -f smtp-relay.yaml
kubectl apply -f change-password-web.yaml

# 3. Verificar
kubectl -n nervyai rollout status deploy/opensmtpd
kubectl -n nervyai rollout status deploy/nervyai-change-password-web
```

## Usar la web con otra aplicación

1. Implementa en tu API los tres endpoints del contrato (`/auth/recovery/...`).
2. Cambia `PUBLIC_API_URL` y el branding en el ConfigMap.
3. Reinicia el Deployment para releer el ConfigMap:

```bash
kubectl -n nervyai rollout restart deploy/nervyai-change-password-web
```

No hace falta reconstruir la imagen.

## Usar el relay SMTP desde otra aplicación

```env
SMTP_HOST=opensmtpd.nervyai.svc.cluster.local
SMTP_PORT=25
SMTP_FROM=noreply@nervyai.xyz
```

La `NetworkPolicy` permite el tráfico desde rangos internos del cluster. Si tu
cluster usa otros rangos, ajústala junto con `SMTP_ALLOWED_NETS`.

## Túnel Cloudflare

El token del túnel **nunca** va en el repositorio ni en los `args` del pod. Vive
en el Secret `cloudflared-change-password-token` y el Deployment lo consume como
`TUNNEL_TOKEN`:

```bash
kubectl -n nervyai create secret generic cloudflared-change-password-token \
  --from-literal=token='<TOKEN>'
```

Si el pod repite `Unauthorized: Tunnel not found`, el token no corresponde al
túnel (revisa que el ID del token coincida con el del dashboard de Cloudflare).
Ver `cloudflared-change-password.yaml`.
