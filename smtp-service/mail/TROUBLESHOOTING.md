# Diagnóstico del relay SMTP

Revisa logs del pod:

```bash
kubectl -n nervyai logs deploy/opensmtpd --tail=100
```

| Síntoma | Causa | Solución |
|---|---|---|
| `unknown field "metadata.X"` | Variable puesta en `metadata` del ConfigMap | Moverla a `data` |
| `sendmail: this program must be setgid smtpq` | `sendmail` es symlink de `smtpctl`; exige setgid del grupo `smtpq` y ejecutarse como `smtpq` | `chown root:smtpq && chmod 2755` y ejecutar `su -s /bin/sh smtpq -c "..."` |
| `502 5.7.0 Please authenticate first` | El smarthost exige AUTH | Definir `RELAY_USER`/`RELAY_PASSWORD` |
| `535 5.7.8 Authentication failed` | Usuario incorrecto (p.ej. el remitente en vez del login SMTP) o password en base64 | Usar el login SMTP real y el token en crudo |
| El correo se acepta pero no llega a la bandeja | SPF/DKIM/DMARC del dominio remitente | Publicar SPF con el proveedor, DKIM y DMARC |
| `OOMKilled` | Límite de memoria bajo | Subir el límite (uso real ~11Mi) |
| `Connection refused` desde otra app | NetworkPolicy o namespace equivocado | Usar el FQDN `opensmtpd.nervyai.svc.cluster.local:25` y permitir el tráfico |

## Probar el envío a mano

```bash
kubectl -n nervyai exec -i deploy/opensmtpd -- \
  su -s /bin/sh smtpq -c "cat | /usr/sbin/sendmail -f noreply@example.com destino@example.com" <<'MAIL'
Subject: Prueba
From: NoReply <noreply@example.com>
To: destino@example.com

Hola, este es un correo de prueba.
MAIL
```

La línea en blanco después de los headers es obligatoria. Log esperado:

```
mta delivery ... result="Ok" stat="250 2.0.0 OK: queued as <...>"
```
