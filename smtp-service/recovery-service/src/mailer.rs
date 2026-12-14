use lettre::{
    message::{header::ContentType, Mailbox},
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
};

pub struct Mailer {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    from: Mailbox,
}

impl Mailer {
    pub fn new(host: &str, port: u16, from: &str) -> Result<Self, String> {
        // El relay interno del cluster escucha SMTP sin TLS ni auth.
        let transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
            .port(port)
            .build();
        let from = from
            .parse()
            .map_err(|error| format!("MAIL_FROM inválido: {error}"))?;
        Ok(Self { transport, from })
    }

    pub async fn send_code(&self, to: &str, code: &str, ttl_minutes: u64) -> Result<(), String> {
        let to: Mailbox = to
            .parse()
            .map_err(|error| format!("destinatario inválido: {error}"))?;
        let email = Message::builder()
            .from(self.from.clone())
            .to(to)
            .subject("Código de verificación · NervyAI")
            .header(ContentType::TEXT_PLAIN)
            .body(format!(
                "Tu código de verificación es: {code}\n\n\
                 Vence en {ttl_minutes} minutos y solo puede usarse una vez.\n\
                 Si no lo solicitaste, ignora este correo.\n\n\
                 NervyAI\n"
            ))
            .map_err(|error| error.to_string())?;

        self.transport
            .send(email)
            .await
            .map(|_| ())
            .map_err(|error| format!("no se pudo enviar el correo: {error}"))
    }
}
