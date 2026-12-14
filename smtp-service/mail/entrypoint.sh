#!/bin/sh
# Genera /etc/smtpd/smtpd.conf a partir de variables de entorno y arranca smtpd.
# Todo se genera en runtime para no hornear credenciales en la imagen.
set -eu
umask 077

log() { printf '%s opensmtpd: %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }

SMTP_HOSTNAME="${SMTP_HOSTNAME:-mail.example.com}"
SMTP_LISTEN_ADDR="${SMTP_LISTEN_ADDR:-0.0.0.0}"
SMTP_LISTEN_PORT="${SMTP_LISTEN_PORT:-25}"
SMTP_SUBMISSION_PORT="${SMTP_SUBMISSION_PORT:-587}"

RELAY_HOST="${RELAY_HOST:-}"
RELAY_PORT="${RELAY_PORT:-587}"
RELAY_SCHEME="${RELAY_SCHEME:-smtp+tls}"
RELAY_USER="${RELAY_USER:-}"
RELAY_PASSWORD="${RELAY_PASSWORD:-}"

ADMIN_EMAIL="${ADMIN_EMAIL:-noreply@example.com}"
MAX_MESSAGE_SIZE="${MAX_MESSAGE_SIZE:-25M}"
MAX_DEFERRED="${MAX_DEFERRED:-20}"
QUEUE_TTL="${QUEUE_TTL:-2d}"
QUEUE_DIR="${QUEUE_DIR:-/var/spool/smtpd}"
SMTP_VERBOSE="${SMTP_VERBOSE:-0}"

# Redes internas autorizadas a inyectar correo (separadas por espacios).
# Por defecto solo rangos privados, que es lo que usa un cluster Kubernetes.
SMTP_ALLOWED_NETS="${SMTP_ALLOWED_NETS:-10.0.0.0/8 172.16.0.0/12 192.168.0.0/16}"

case "$RELAY_SCHEME" in
    smtp|smtp+tls|smtp+notls|smtps) ;;
    *) log "RELAY_SCHEME invalido: '$RELAY_SCHEME' (usa smtp, smtp+tls, smtp+notls o smtps)"; exit 1 ;;
esac

case "$RELAY_PORT" in
    ''|*[!0-9]*) log "RELAY_PORT invalido: '$RELAY_PORT'"; exit 1 ;;
esac

if [ -z "$RELAY_HOST" ]; then
    log "RELAY_HOST es obligatorio (smarthost al que se reenvia el correo)"
    exit 1
fi

# Deben venir juntos o ninguno.
case "${RELAY_USER:+u}${RELAY_PASSWORD:+p}" in
    u|p) log "RELAY_USER y RELAY_PASSWORD deben definirse juntos (o ninguno de los dos)"; exit 1 ;;
esac

# --- Cola en disco -----------------------------------------------------------
# La cola vive en un volumen. Se recrea aqui porque al montar el volumen se
# pierden los directorios/permisos que trae el paquete.
# smtpd valida estos permisos al arrancar (ver queue_backend.c/queue_fs.c).
# 'queue' e 'incoming' los crea el propio daemon como smtpq:0700.
install -d -o root  -g root  -m 0711 "$QUEUE_DIR"
install -d -o root  -g smtpq -m 0770 "$QUEUE_DIR/offline"
install -d -o smtpq -g root -m 0700 "$QUEUE_DIR/purge" "$QUEUE_DIR/temporary"
[ -d /var/empty ] || install -d -o root -g root -m 0755 /var/empty

# sendmail/smtpctl se niegan a correr si no son setgid del grupo smtpq.
# El binario exige ademas ejecutarse como el usuario smtpq, p.ej.:
#   su -s /bin/sh smtpq -c "cat | /usr/sbin/sendmail -f from to"
# Las apps que envian por SMTP al puerto 25 no usan sendmail.
# Con el sistema de archivos de solo lectura no se puede cambiar: se avisa y
# se continua (el paquete ya trae los permisos correctos).
if ! chown root:smtpq /usr/sbin/smtpctl 2>/dev/null; then
    log "aviso: no se pudo ajustar smtpctl (FS de solo lectura); se asume permisos correctos"
fi
chmod 2755 /usr/sbin/smtpctl 2>/dev/null || true

# --- Tabla de alias ----------------------------------------------------------
cat > /etc/smtpd/aliases <<EOF
# Generado por entrypoint.sh
MAILER-DAEMON: postmaster
postmaster: $ADMIN_EMAIL
root: $ADMIN_EMAIL
operator: $ADMIN_EMAIL
EOF

# --- Credenciales del smarthost ---------------------------------------------
# Formato de la tabla de credenciales (table(5)):
#   <label> <usuario>:<password>
# El label se referencia en la relay-url como smtp+tls://<label>@host:port.
# El archivo queda legible solo por root y el grupo smtpd.
CREDS_TABLE=""
AUTH_TABLE=""
RELAY_URL="${RELAY_SCHEME}://"

if [ -n "$RELAY_USER" ] && [ -n "$RELAY_PASSWORD" ]; then
    printf 'relay %s:%s\n' "$RELAY_USER" "$RELAY_PASSWORD" > /etc/smtpd/relaycreds
    chown root:smtpd /etc/smtpd/relaycreds
    chmod 0640 /etc/smtpd/relaycreds
    RELAY_URL="${RELAY_URL}relay@"
    CREDS_TABLE="table relaycreds file:/etc/smtpd/relaycreds"
    AUTH_TABLE="auth <relaycreds>"
fi
RELAY_URL="${RELAY_URL}${RELAY_HOST}:${RELAY_PORT}"

# --- Configuracion -----------------------------------------------------------
{
cat <<EOF
# Generado por entrypoint.sh. No editar dentro del contenedor.

listen on ${SMTP_LISTEN_ADDR} port ${SMTP_LISTEN_PORT} hostname "${SMTP_HOSTNAME}"
listen on ${SMTP_LISTEN_ADDR} port ${SMTP_SUBMISSION_PORT} hostname "${SMTP_HOSTNAME}"

table aliases file:/etc/smtpd/aliases
${CREDS_TABLE}

# Limites pensados para un contenedor pequeno.
# 'mta max-deferred' reduce la RAM retenida por host con fallos temporales.
smtp max-message-size ${MAX_MESSAGE_SIZE}
mta max-deferred ${MAX_DEFERRED}
queue ttl ${QUEUE_TTL}

# Todo el correo sale por el smarthost (muchos proveedores bloquean el 25 saliente).
action "outbound" relay host "${RELAY_URL}" ${AUTH_TABLE}

# Solo se acepta correo originado en redes internas o en el propio contenedor
# (sendmail local). Si no coincide ninguna regla, smtpd rechaza.
match from local for any action "outbound"
EOF
for net in $SMTP_ALLOWED_NETS; do
    printf 'match from src %s for any action "outbound"\n' "$net"
done
} > /etc/smtpd/smtpd.conf

chmod 0600 /etc/smtpd/smtpd.conf

# Permite validar la configuracion con argumentos, p.ej.:
#   docker run --rm -e RELAY_HOST=... imagen smtpd -n -f /etc/smtpd/smtpd.conf
if [ "$#" -gt 0 ]; then
    exec "$@"
fi

log "hostname=$SMTP_HOSTNAME relay=$RELAY_URL queue=$QUEUE_DIR"
if [ "$SMTP_VERBOSE" = "1" ]; then
    exec smtpd -d -v -f /etc/smtpd/smtpd.conf
fi
exec smtpd -d -f /etc/smtpd/smtpd.conf
