# smtp-service

Módulo de plataforma **reutilizable por cualquier aplicación**: relay SMTP de
salida y web genérica de recuperación de contraseña. No pertenece a ninguna app
consumidora; las apps usan sus endpoints.

```
smtp-service/
├── mail/              Relay OpenSMTPD (solo salida) + documentación
├── web/               Web Astro de recuperación (config en runtime)
├── recovery-service/  Backend de referencia en Rust del contrato de API
└── k8s/               Manifiestos para desplegar los servicios
```

## Qué resuelve

- Enviar correo transaccional aunque el proveedor cloud bloquee el puerto 25.
- Ofrecer una página de recuperación de contraseña consistente para todas tus
  apps, sin acoplarla a ninguna de ellas.
- Centralizar la seguridad (credenciales en Secrets, red limitada, contenedores
  sin privilegios, CSP, tokens en memoria, etc.).

## Inicio rápido

Imágenes publicadas (multi-arquitectura `amd64`/`arm64`):

- `arelyxl/nervyai-smtpd:v1.1.1` (alias `latest`)
- `arelyxl/nervyai-change-password-web:v2.0.0` (alias `latest`)

```bash
# Relay SMTP
cd mail
docker build -t nervyai-smtpd:latest .

# Web
cd ../web
cp .env.example .env
npm install
npm run dev

# Kubernetes
cd ../k8s
kubectl apply -f smtp-relay.yaml
kubectl apply -f change-password-web.yaml
```

Lee cada README antes de desplegar:

- [`mail/README.md`](./mail/README.md) y
  [`mail/TROUBLESHOOTING.md`](./mail/TROUBLESHOOTING.md)
- [`web/README.md`](./web/README.md)
- [`recovery-service/README.md`](./recovery-service/README.md)
- [`k8s/README.md`](./k8s/README.md)

## Principios de diseño

1. **La app dueña manda**: el backend de cada aplicación valida el usuario y
   aplica el cambio de contraseña. La web solo orquesta el flujo.
2. **Una imagen, muchas apps**: la web se configura en runtime (ConfigMap), no
   se reconstruye por cada aplicación.
3. **Secretos fuera del repositorio**: credenciales SMTP y tokens de túnel viven
   en Secrets de Kubernetes.
4. **Mínimo privilegio**: contenedores sin privilegios (salvo smtpd, que necesita
   root para el puerto 25 y suelta privilegios), cola y tmpfs acotados.
