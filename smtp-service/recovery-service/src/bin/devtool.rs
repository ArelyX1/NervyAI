// Herramienta de desarrollo del backend de recuperación.
//   cargo run --bin devtool -- gen-keys
//   cargo run --bin devtool -- sign --sk <hex> --sub user-1 --email user@example.com --ttl 300
//   cargo run --bin devtool -- seal --pk <hex> --data '{"hola":"mundo"}'
//   cargo run --bin devtool -- open --sk <hex> --payload <base64url>
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use nervyai_recovery::crypto;
use p256::{
    ecdsa::{signature::Signer, Signature, SigningKey},
    elliptic_curve::sec1::ToEncodedPoint,
    SecretKey,
};
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

fn arg(args: &[String], name: &str) -> Result<String, String> {
    args.iter()
        .position(|value| value == name)
        .and_then(|index| args.get(index + 1))
        .cloned()
        .ok_or_else(|| format!("falta {name}"))
}

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let command = args.first().map(String::as_str).unwrap_or("");

    match command {
        "gen-keys" => {
            let signing = SigningKey::random(&mut rand::rngs::OsRng);
            let seal = SecretKey::random(&mut rand::rngs::OsRng);
            println!(
                "SIGNING_PUBLIC_KEY={}",
                hex::encode(signing.verifying_key().to_encoded_point(false).as_bytes())
            );
            println!("SIGNING_PRIVATE_KEY={}", hex::encode(signing.to_bytes()));
            println!(
                "SEAL_PUBLIC_KEY={}",
                hex::encode(seal.public_key().to_encoded_point(false).as_bytes())
            );
            println!("SEAL_PRIVATE_KEY={}", hex::encode(seal.to_bytes()));
        }
        "sign" => {
            let secret = crypto::decode_key(&arg(&args, "--sk")?)?;
            let signing = SigningKey::from_slice(&secret).map_err(|error| error.to_string())?;
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|duration| duration.as_secs() as i64)
                .unwrap_or(0);
            let ttl = arg(&args, "--ttl")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(300);
            let payload = json!({
                "v": 1,
                "aud": args.iter().position(|v| v == "--aud").and_then(|i| args.get(i + 1)).cloned()
                    .unwrap_or_else(|| "nervyai-password-recovery".into()),
                "sub": arg(&args, "--sub")?,
                "email": arg(&args, "--email")?,
                "iat": now,
                "exp": now + ttl,
                "jti": hex::encode(rand::random::<[u8; 16]>()),
                "scope": "password:reset"
            });
            let bytes = serde_json::to_vec(&payload).map_err(|error| error.to_string())?;
            let signature: Signature = signing.sign(&bytes);
            println!(
                "nrv1.{}.{}",
                URL_SAFE_NO_PAD.encode(&bytes),
                URL_SAFE_NO_PAD.encode(signature.to_bytes())
            );
        }
        "seal" => {
            let recipient = crypto::decode_key(&arg(&args, "--pk")?)?;
            let data = arg(&args, "--data")?;
            println!("{}", crypto::seal_for_test(data.as_bytes(), &recipient)?);
        }
        "open" => {
            let secret = arg(&args, "--sk")?;
            let payload = arg(&args, "--payload")?;
            let plaintext = crypto::open_sealed(&payload, &secret)?;
            println!("{}", String::from_utf8_lossy(&plaintext));
        }
        _ => {
            return Err(
                "uso: devtool <gen-keys|sign|seal|open> [opciones]".to_string(),
            )
        }
    }
    Ok(())
}
