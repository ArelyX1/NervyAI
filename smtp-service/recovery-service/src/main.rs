use axum::{
    extract::State,
    http::{header::CONTENT_TYPE, HeaderMap, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use nervyai_recovery::{
    config::Config,
    crypto,
    mailer::Mailer,
    store::{self, Challenge, ChallengeStore, StoreError},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[derive(Clone)]
struct AppState {
    config: Arc<Config>,
    store: Arc<Mutex<ChallengeStore>>,
    mailer: Arc<Mailer>,
    http: reqwest::Client,
}

struct ApiError {
    status: StatusCode,
    code: &'static str,
    message: String,
    retry_after: Option<u64>,
}

impl ApiError {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            retry_after: None,
        }
    }

    fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad_request", message)
    }

    fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthorized", message)
    }

    fn gone(message: impl Into<String>) -> Self {
        Self::new(StatusCode::GONE, "code_expired", message)
    }

    fn internal(message: impl Into<String>) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal", message)
    }

    fn bad_gateway(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, "origin_error", message)
    }

    fn unavailable(message: impl Into<String>) -> Self {
        Self::new(StatusCode::SERVICE_UNAVAILABLE, "unavailable", message)
    }

    fn rate_limited(retry_after: u64) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: "rate_limited",
            message: "Espera antes de solicitar otro código.".into(),
            retry_after: Some(retry_after),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut headers = HeaderMap::new();
        if let Some(retry) = self.retry_after {
            if let Ok(value) = HeaderValue::from_str(&retry.to_string()) {
                headers.insert("retry-after", value);
            }
        }
        (
            self.status,
            headers,
            Json(json!({ "error": { "code": self.code, "message": self.message } })),
        )
            .into_response()
    }
}

#[derive(Deserialize)]
struct ChallengeRequest {
    token: String,
}

#[derive(Serialize)]
struct ChallengeResponse {
    success: bool,
    expires_in: u64,
    retry_after: u64,
    destination: String,
}

#[derive(Deserialize)]
struct CompleteRequest {
    payload: String,
}

#[derive(Serialize)]
struct CompleteResponse {
    success: bool,
}

#[derive(Deserialize)]
struct CompletePayload {
    v: u32,
    token: String,
    code: String,
    new_password: String,
    ts: i64,
    #[allow(dead_code)]
    nonce: String,
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn plausible_email(email: &str) -> bool {
    let email = email.trim();
    email.len() <= 254
        && !email.contains(char::is_whitespace)
        && email.split_once('@').is_some_and(|(user, domain)| {
            !user.is_empty() && domain.contains('.') && !domain.starts_with('.')
        })
}

fn mask_email(email: &str) -> String {
    match email.split_once('@') {
        Some((user, domain)) => {
            let visible: String = user.chars().take(2).collect();
            format!("{visible}***@{domain}")
        }
        None => "***".into(),
    }
}

fn valid_password(password: &str) -> bool {
    (12..=128).contains(&password.chars().count())
}

fn store_error(error: StoreError) -> ApiError {
    match error {
        StoreError::Missing => ApiError::gone("No hay un código activo. Solicita uno nuevo."),
        StoreError::Expired => ApiError::gone("El código expiró. Solicita uno nuevo."),
        StoreError::TooManyAttempts => {
            ApiError::new(StatusCode::TOO_MANY_REQUESTS, "too_many_attempts", "Demasiados intentos con este código.")
        }
        StoreError::Invalid => ApiError::unauthorized("El código no es correcto."),
        StoreError::InFlight => {
            ApiError::new(StatusCode::CONFLICT, "in_flight", "Ya hay una solicitud en curso.")
        }
    }
}

async fn challenge(
    State(state): State<AppState>,
    Json(request): Json<ChallengeRequest>,
) -> Result<Json<ChallengeResponse>, ApiError> {
    let now = unix_now();
    let payload = crypto::verify_token(
        &request.token,
        &state.config.signing_public_key,
        &state.config.token_audience,
        now,
    )
    .map_err(ApiError::unauthorized)?;

    let jti = payload
        .jti
        .clone()
        .ok_or_else(|| ApiError::bad_request("El token no contiene jti."))?;
    let email = payload
        .email
        .clone()
        .ok_or_else(|| ApiError::bad_request("El token no contiene email."))?;
    if !plausible_email(&email) {
        return Err(ApiError::bad_request("El email del token no es válido."));
    }

    let instant = Instant::now();
    let cooldown = Duration::from_secs(state.config.resend_seconds);
    {
        let store = state.store.lock().await;
        if let Some(retry) = store.retry_after(&jti, instant, cooldown) {
            return Err(ApiError::rate_limited(retry));
        }
    }

    let code = format!("{:06}", rand::random::<u32>() % 1_000_000);
    let code_hmac = store::code_hmac(&state.config.code_hmac_key, &jti, &code);
    let ttl = Duration::from_secs(state.config.code_ttl_seconds);
    {
        let mut store = state.store.lock().await;
        store.cleanup(instant);
        store.put(
            jti.clone(),
            Challenge {
                code_hmac,
                expires_at: instant + ttl,
                attempts: 0,
                last_sent: instant,
                in_flight: false,
            },
        );
    }

    let ttl_minutes = state.config.code_ttl_seconds.div_ceil(60);
    if let Err(error) = state.mailer.send_code(&email, &code, ttl_minutes).await {
        state.store.lock().await.remove(&jti);
        return Err(ApiError::internal(error));
    }

    tracing::info!(jti = %jti, email = %mask_email(&email), "codigo de verificacion enviado");

    Ok(Json(ChallengeResponse {
        success: true,
        expires_in: state.config.code_ttl_seconds,
        retry_after: state.config.resend_seconds,
        destination: mask_email(&email),
    }))
}

async fn complete(
    State(state): State<AppState>,
    Json(request): Json<CompleteRequest>,
) -> Result<Json<CompleteResponse>, ApiError> {
    let plaintext = crypto::open_sealed(&request.payload, &state.config.seal_private_key)
        .map_err(ApiError::bad_request)?;
    let body: CompletePayload =
        serde_json::from_slice(&plaintext).map_err(|_| ApiError::bad_request("Payload inválido."))?;

    if body.v != 1 {
        return Err(ApiError::bad_request("Versión de payload no soportada."));
    }
    let now = unix_now();
    if (now - body.ts).abs() > 120 {
        return Err(ApiError::bad_request("La solicitud expiró. Intenta de nuevo."));
    }
    if !(4..=8).contains(&body.code.len()) {
        return Err(ApiError::bad_request("Código inválido."));
    }
    if !valid_password(&body.new_password) {
        return Err(ApiError::bad_request(
            "La contraseña debe tener entre 12 y 128 caracteres.",
        ));
    }

    let payload = crypto::verify_token(
        &body.token,
        &state.config.signing_public_key,
        &state.config.token_audience,
        now,
    )
    .map_err(ApiError::unauthorized)?;
    let jti = payload
        .jti
        .clone()
        .ok_or_else(|| ApiError::bad_request("El token no contiene jti."))?;
    let sub = payload
        .sub
        .clone()
        .ok_or_else(|| ApiError::bad_request("El token no contiene sub."))?;

    let expected = store::code_hmac(&state.config.code_hmac_key, &jti, &body.code);
    state
        .store
        .lock()
        .await
        .begin_verification(&jti, &expected, state.config.max_attempts, Instant::now())
        .map_err(store_error)?;

    let update = async {
        let (url, secret) = match (
            state.config.password_update_url.as_deref(),
            state.config.password_update_secret.as_deref(),
        ) {
            (Some(url), Some(secret)) => (url, secret),
            _ => {
                return Err(ApiError::unavailable(
                    "El cambio de contraseña no está configurado en este servicio.",
                ))
            }
        };
        let response = state
            .http
            .post(url)
            .bearer_auth(secret)
            .json(&json!({ "sub": sub, "new_password": body.new_password, "jti": jti }))
            .send()
            .await
            .map_err(|error| ApiError::bad_gateway(error.to_string()))?;
        if !response.status().is_success() {
            return Err(ApiError::bad_gateway(format!(
                "El origen respondió {}.",
                response.status()
            )));
        }
        Ok(())
    }
    .await;

    match update {
        Ok(()) => {
            state.store.lock().await.finish_verification(&jti, true);
            tracing::info!(jti = %jti, "contrasena actualizada");
            Ok(Json(CompleteResponse { success: true }))
        }
        Err(error) => {
            state.store.lock().await.finish_verification(&jti, false);
            Err(error)
        }
    }
}

async fn healthz() -> &'static str {
    "ok\n"
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("no se pudo escuchar Ctrl+C");
    };
    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("no se pudo escuchar SIGTERM")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

async fn run() -> Result<(), String> {
    let config = Config::from_env()?;
    let mailer = Mailer::new(&config.smtp_host, config.smtp_port, &config.mail_from)?;
    let origin = HeaderValue::from_str(&config.allowed_origin)
        .unwrap_or_else(|_| HeaderValue::from_static("https://passwordchange.nervyai.xyz"));

    let state = AppState {
        config: Arc::new(config.clone()),
        store: Arc::new(Mutex::new(ChallengeStore::default())),
        mailer: Arc::new(mailer),
        http: reqwest::Client::new(),
    };

    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/auth/recovery/challenge", post(challenge))
        .route("/auth/recovery/complete", post(complete))
        .layer(
            CorsLayer::new()
                .allow_origin(origin)
                .allow_methods([Method::POST])
                .allow_headers([CONTENT_TYPE]),
        )
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&config.bind_addr)
        .await
        .map_err(|error| format!("no se pudo escuchar en {}: {error}", config.bind_addr))?;
    tracing::info!(addr = %config.bind_addr, "nervyai-recovery escuchando");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .map_err(|error| error.to_string())
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "nervyai_recovery=info,tower_http=warn".into()),
        )
        .init();

    if let Err(error) = run().await {
        tracing::error!(%error, "servicio detenido");
        std::process::exit(1);
    }
}
