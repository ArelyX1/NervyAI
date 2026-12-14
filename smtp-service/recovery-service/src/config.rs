use std::env;

#[derive(Clone, Debug)]
pub struct Config {
    pub bind_addr: String,
    pub signing_public_key: String,
    pub seal_private_key: String,
    pub token_audience: String,
    pub code_hmac_key: Vec<u8>,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub mail_from: String,
    pub password_update_url: Option<String>,
    pub password_update_secret: Option<String>,
    pub allowed_origin: String,
    pub code_ttl_seconds: u64,
    pub resend_seconds: u64,
    pub max_attempts: u32,
}

fn required(name: &str) -> Result<String, String> {
    env::var(name).map_err(|_| format!("falta la variable de entorno {name}"))
}

fn optional(name: &str) -> Option<String> {
    env::var(name).ok().filter(|value| !value.trim().is_empty())
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        Ok(Self {
            bind_addr: env::var("BIND_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".into()),
            signing_public_key: required("SIGNING_PUBLIC_KEY")?,
            seal_private_key: required("SEAL_PRIVATE_KEY")?,
            token_audience: env::var("TOKEN_AUDIENCE")
                .unwrap_or_else(|_| "nervyai-password-recovery".into()),
            code_hmac_key: required("CODE_HMAC_KEY")?.into_bytes(),
            smtp_host: env::var("SMTP_HOST")
                .unwrap_or_else(|_| "opensmtpd.nervyai.svc.cluster.local".into()),
            smtp_port: env::var("SMTP_PORT")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(25),
            mail_from: env::var("MAIL_FROM").unwrap_or_else(|_| "noreply@nervyai.xyz".into()),
            password_update_url: optional("PASSWORD_UPDATE_URL"),
            password_update_secret: optional("PASSWORD_UPDATE_SECRET"),
            allowed_origin: env::var("ALLOWED_ORIGIN")
                .unwrap_or_else(|_| "https://passwordchange.nervyai.xyz".into()),
            code_ttl_seconds: env::var("CODE_TTL_SECONDS")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(300),
            resend_seconds: env::var("RESEND_SECONDS")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(60),
            max_attempts: env::var("MAX_ATTEMPTS")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(5),
        })
    }
}
