use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hkdf::Hkdf;
use p256::{
    ecdh::diffie_hellman,
    ecdsa::{signature::Verifier, Signature, VerifyingKey},
    elliptic_curve::sec1::ToEncodedPoint,
    PublicKey, SecretKey,
};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

pub const HKDF_INFO: &[u8] = b"nervyai-password-recovery:v1";
const TOKEN_PREFIX: &str = "nrv1";
const CLOCK_SKEW: i64 = 60;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TokenPayload {
    pub v: u32,
    pub aud: String,
    #[serde(default)]
    pub sub: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub iat: Option<i64>,
    pub exp: i64,
    #[serde(default)]
    pub jti: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
}

pub fn decode_key(value: &str) -> Result<Vec<u8>, String> {
    let clean = value.trim();
    if !clean.is_empty() && clean.len() % 2 == 0 && clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return hex::decode(clean).map_err(|error| error.to_string());
    }
    URL_SAFE_NO_PAD
        .decode(clean)
        .or_else(|_| base64::engine::general_purpose::STANDARD.decode(clean))
        .map_err(|error| format!("clave inválida: {error}"))
}

pub fn verify_token(
    token: &str,
    public_key: &str,
    audience: &str,
    now: i64,
) -> Result<TokenPayload, String> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 || parts[0] != TOKEN_PREFIX {
        return Err("formato de token inválido".into());
    }
    let payload_bytes = URL_SAFE_NO_PAD
        .decode(parts[1])
        .map_err(|_| "token inválido".to_string())?;
    let signature_bytes = URL_SAFE_NO_PAD
        .decode(parts[2])
        .map_err(|_| "token inválido".to_string())?;
    let key_bytes = decode_key(public_key)?;
    let verifying_key =
        VerifyingKey::from_sec1_bytes(&key_bytes).map_err(|_| "clave pública inválida".to_string())?;
    let signature =
        Signature::from_slice(&signature_bytes).map_err(|_| "firma inválida".to_string())?;
    verifying_key
        .verify(&payload_bytes, &signature)
        .map_err(|_| "la firma del token no es válida".to_string())?;

    let payload: TokenPayload =
        serde_json::from_slice(&payload_bytes).map_err(|_| "token inválido".to_string())?;

    if payload.v != 1 {
        return Err("versión de token no soportada".into());
    }
    if payload.aud != audience {
        return Err("el token no es para este servicio".into());
    }
    if payload.exp < now - CLOCK_SKEW {
        return Err("el token expiró".into());
    }
    if payload.iat.is_some_and(|iat| iat > now + 300) {
        return Err("token inválido".into());
    }
    if payload.jti.as_deref().unwrap_or("").is_empty() {
        return Err("token inválido".into());
    }
    Ok(payload)
}

pub fn open_sealed(sealed: &str, private_key: &str) -> Result<Vec<u8>, String> {
    let bytes = URL_SAFE_NO_PAD
        .decode(sealed)
        .map_err(|_| "payload inválido".to_string())?;
    if bytes.len() < 65 + 12 + 16 {
        return Err("payload inválido".into());
    }
    let ephemeral_bytes = &bytes[..65];
    let iv = &bytes[65..77];
    let ciphertext = &bytes[77..];

    let secret = SecretKey::from_slice(&decode_key(private_key)?)
        .map_err(|_| "clave privada inválida".to_string())?;
    let ephemeral = PublicKey::from_sec1_bytes(ephemeral_bytes)
        .map_err(|_| "payload inválido".to_string())?;
    let shared = diffie_hellman(secret.to_nonzero_scalar(), ephemeral.as_affine());

    let recipient_public = secret.public_key().to_encoded_point(false);
    let mut salt = Vec::with_capacity(130);
    salt.extend_from_slice(ephemeral_bytes);
    salt.extend_from_slice(recipient_public.as_bytes());

    let hkdf = Hkdf::<Sha256>::new(Some(&salt), &shared.raw_secret_bytes()[..]);
    let mut key = [0u8; 32];
    hkdf.expand(HKDF_INFO, &mut key)
        .map_err(|_| "error derivando la clave".to_string())?;

    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| "error de cifrado".to_string())?;
    let nonce = Nonce::from(<[u8; 12]>::try_from(iv).map_err(|_| "payload inválido".to_string())?);
    cipher
        .decrypt(&nonce, ciphertext)
        .map_err(|_| "no se pudo descifrar el payload".to_string())
}

/// Cifra con el mismo formato que usa la web. Útil para herramientas y tests.
pub fn seal_for_test(plaintext: &[u8], recipient_public: &[u8]) -> Result<String, String> {
    let recipient = PublicKey::from_sec1_bytes(recipient_public)
        .map_err(|_| "clave pública inválida".to_string())?;
    let ephemeral = SecretKey::random(&mut rand::rngs::OsRng);
    let ephemeral_public = ephemeral.public_key().to_encoded_point(false);
    let shared = diffie_hellman(ephemeral.to_nonzero_scalar(), recipient.as_affine());

    let mut salt = Vec::with_capacity(130);
    salt.extend_from_slice(ephemeral_public.as_bytes());
    salt.extend_from_slice(recipient_public);

    let hkdf = Hkdf::<Sha256>::new(Some(&salt), &shared.raw_secret_bytes()[..]);
    let mut key = [0u8; 32];
    hkdf.expand(HKDF_INFO, &mut key)
        .map_err(|_| "error derivando la clave".to_string())?;

    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| "error de cifrado".to_string())?;
    let iv: [u8; 12] = rand::random();
    let nonce = Nonce::from(iv);
    let ciphertext = cipher
        .encrypt(&nonce, plaintext)
        .map_err(|_| "error de cifrado".to_string())?;

    let mut output = Vec::with_capacity(65 + 12 + ciphertext.len());
    output.extend_from_slice(ephemeral_public.as_bytes());
    output.extend_from_slice(&iv);
    output.extend_from_slice(&ciphertext);
    Ok(URL_SAFE_NO_PAD.encode(output))
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::{signature::Signer, SigningKey};

    fn token(signing: &SigningKey, exp: i64) -> String {
        let payload = serde_json::json!({
            "v": 1,
            "aud": "nervyai-password-recovery",
            "sub": "user-1",
            "email": "user@example.com",
            "iat": exp - 300,
            "exp": exp,
            "jti": "jti-1"
        });
        let bytes = serde_json::to_vec(&payload).unwrap();
        let signature: Signature = signing.sign(&bytes);
        format!(
            "nrv1.{}.{}",
            URL_SAFE_NO_PAD.encode(&bytes),
            URL_SAFE_NO_PAD.encode(signature.to_bytes())
        )
    }

    #[test]
    fn verifica_token_valido_y_rechaza_manipulados() {
        let signing = SigningKey::random(&mut rand::rngs::OsRng);
        let public = signing.verifying_key().to_encoded_point(false);
        let now = 1_800_000_000;
        let valid = token(&signing, now + 300);

        let payload = verify_token(
            &valid,
            &hex::encode(public.as_bytes()),
            "nervyai-password-recovery",
            now,
        )
        .expect("token válido");
        assert_eq!(payload.jti.as_deref(), Some("jti-1"));

        assert!(verify_token(
            &valid,
            &hex::encode(public.as_bytes()),
            "otra-audiencia",
            now
        )
        .is_err());

        assert!(verify_token(
            &valid,
            &hex::encode(public.as_bytes()),
            "nervyai-password-recovery",
            now + 400
        )
        .is_err());

        let mut parts = valid.split('.');
        let prefix = parts.next().unwrap();
        let payload_part = parts.next().unwrap();
        let signature = parts.next().unwrap();
        let mut bytes = URL_SAFE_NO_PAD.decode(payload_part).unwrap();
        bytes[0] ^= 1;
        let tampered = format!(
            "{prefix}.{}.{signature}",
            URL_SAFE_NO_PAD.encode(bytes)
        );
        assert!(verify_token(
            &tampered,
            &hex::encode(public.as_bytes()),
            "nervyai-password-recovery",
            now
        )
        .is_err());
    }

    #[test]
    fn abre_payload_cifrado() {
        let secret = SecretKey::random(&mut rand::rngs::OsRng);
        let public = secret.public_key().to_encoded_point(false);
        let sealed = seal_for_test(b"hola mundo", public.as_bytes()).unwrap();
        let opened = open_sealed(&sealed, &hex::encode(secret.to_bytes())).unwrap();
        assert_eq!(opened, b"hola mundo");

        let other = SecretKey::random(&mut rand::rngs::OsRng);
        assert!(open_sealed(&sealed, &hex::encode(other.to_bytes())).is_err());
    }
}
