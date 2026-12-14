use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

type HmacSha256 = Hmac<Sha256>;

/// HMAC del código con el `jti`: no se guarda el código en claro.
pub fn code_hmac(key: &[u8], jti: &str, code: &str) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac acepta cualquier longitud de clave");
    mac.update(jti.as_bytes());
    mac.update(b":");
    mac.update(code.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

#[derive(Debug)]
pub struct Challenge {
    pub code_hmac: Vec<u8>,
    pub expires_at: Instant,
    pub attempts: u32,
    pub last_sent: Instant,
    pub in_flight: bool,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum StoreError {
    #[error("no hay un código activo")]
    Missing,
    #[error("el código expiró")]
    Expired,
    #[error("demasiados intentos")]
    TooManyAttempts,
    #[error("código incorrecto")]
    Invalid,
    #[error("solicitud en curso")]
    InFlight,
}

#[derive(Default)]
pub struct ChallengeStore {
    entries: HashMap<String, Challenge>,
}

impl ChallengeStore {
    /// Segundos que faltan para poder reenviar, si aún está en cooldown.
    pub fn retry_after(&self, jti: &str, now: Instant, cooldown: Duration) -> Option<u64> {
        let entry = self.entries.get(jti)?;
        let elapsed = now.saturating_duration_since(entry.last_sent);
        if elapsed < cooldown {
            Some((cooldown - elapsed).as_secs().max(1))
        } else {
            None
        }
    }

    pub fn put(&mut self, jti: String, challenge: Challenge) {
        self.entries.insert(jti, challenge);
    }

    pub fn remove(&mut self, jti: &str) {
        self.entries.remove(jti);
    }

    pub fn cleanup(&mut self, now: Instant) {
        self.entries.retain(|_, entry| entry.expires_at > now);
    }

    /// Comprueba el código y marca la verificación en curso.
    /// Un código correcto solo se consume al llamar a `finish_verification(true)`.
    pub fn begin_verification(
        &mut self,
        jti: &str,
        code_hmac: &[u8],
        max_attempts: u32,
        now: Instant,
    ) -> Result<(), StoreError> {
        let Some(entry) = self.entries.get_mut(jti) else {
            return Err(StoreError::Missing);
        };
        if entry.expires_at <= now {
            self.entries.remove(jti);
            return Err(StoreError::Expired);
        }
        if entry.in_flight {
            return Err(StoreError::InFlight);
        }
        if entry.attempts >= max_attempts {
            return Err(StoreError::TooManyAttempts);
        }
        if entry.code_hmac.ct_eq(code_hmac).unwrap_u8() != 1 {
            entry.attempts += 1;
            return Err(StoreError::Invalid);
        }
        entry.in_flight = true;
        Ok(())
    }

    pub fn finish_verification(&mut self, jti: &str, success: bool) {
        if success {
            self.entries.remove(jti);
        } else if let Some(entry) = self.entries.get_mut(jti) {
            entry.in_flight = false;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn challenge(now: Instant, ttl: Duration) -> Challenge {
        Challenge {
            code_hmac: vec![1, 2, 3],
            expires_at: now + ttl,
            attempts: 0,
            last_sent: now,
            in_flight: false,
        }
    }

    #[test]
    fn valida_codigo_y_consume_una_sola_vez() {
        let now = Instant::now();
        let mut store = ChallengeStore::default();
        store.put("jti".into(), challenge(now, Duration::from_secs(300)));

        assert_eq!(
            store.begin_verification("jti", &[9], 5, now),
            Err(StoreError::Invalid)
        );
        store
            .begin_verification("jti", &[1, 2, 3], 5, now)
            .expect("código válido");
        assert_eq!(
            store.begin_verification("jti", &[1, 2, 3], 5, now),
            Err(StoreError::InFlight)
        );
        store.finish_verification("jti", true);
        assert_eq!(
            store.begin_verification("jti", &[1, 2, 3], 5, now),
            Err(StoreError::Missing)
        );
    }

    #[test]
    fn expira_y_limita_intentos() {
        let now = Instant::now();
        let mut store = ChallengeStore::default();
        store.put("jti".into(), challenge(now, Duration::from_secs(300)));

        for _ in 0..5 {
            assert_eq!(
                store.begin_verification("jti", &[9], 5, now),
                Err(StoreError::Invalid)
            );
        }
        assert_eq!(
            store.begin_verification("jti", &[1, 2, 3], 5, now),
            Err(StoreError::TooManyAttempts)
        );

        let later = now + Duration::from_secs(301);
        assert_eq!(
            store.begin_verification("jti", &[1, 2, 3], 5, later),
            Err(StoreError::Expired)
        );
    }

    #[test]
    fn respeta_cooldown_de_reenvio() {
        let now = Instant::now();
        let mut store = ChallengeStore::default();
        store.put("jti".into(), challenge(now, Duration::from_secs(300)));
        assert_eq!(
            store.retry_after("jti", now + Duration::from_secs(10), Duration::from_secs(60)),
            Some(50)
        );
        assert_eq!(
            store.retry_after("jti", now + Duration::from_secs(61), Duration::from_secs(60)),
            None
        );
    }
}
