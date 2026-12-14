# Imagen minima de OpenSMTPD para relay de salida.
# Construir desde este directorio:
#   docker build -t nervyai-smtpd:latest .
FROM alpine:3.21

LABEL org.opencontainers.image.title="nervyai-smtpd" \
      org.opencontainers.image.description="Relay SMTP de salida (OpenSMTPD) configurable por entorno" \
      org.opencontainers.image.source="https://github.com/ArelyX1/NervyAI"

RUN apk add --no-cache opensmtpd ca-certificates tzdata \
    && mkdir -p /etc/smtpd /var/empty

COPY --chmod=0755 entrypoint.sh /usr/local/bin/entrypoint.sh

EXPOSE 25 587
STOPSIGNAL SIGTERM

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
