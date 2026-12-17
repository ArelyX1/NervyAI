"""Cryptographic primitives shared with the Rust wallet/encryption services.

The format matches backend/app/rust_services:
  * Argon2id (default parameters) derives a 32-byte master key.
  * AES-256-GCM stores nonce(12) || ciphertext || tag.
  * sr25519 wallets use Substrate BIP-39 derivation and SS58 prefix 42.
"""
from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass

import base58
import bip39
import sr25519
from argon2.low_level import Type, hash_secret_raw
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ARGON2_TIME_COST = 2
ARGON2_MEMORY_COST = 19456
ARGON2_PARALLELISM = 1
ARGON2_HASH_LEN = 32
ARGON2_VERSION = 19
AES_GCM_NONCE_LEN = 12
SS58_PREFIX = 42


def derive_key(password: str, salt: str) -> bytes:
    return hash_secret_raw(
        secret=password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        time_cost=ARGON2_TIME_COST,
        memory_cost=ARGON2_MEMORY_COST,
        parallelism=ARGON2_PARALLELISM,
        hash_len=ARGON2_HASH_LEN,
        type=Type.ID,
        version=ARGON2_VERSION,
    )


def generate_salt() -> str:
    return os.urandom(16).hex()


def encrypt_data(content: bytes, key: bytes) -> bytes:
    nonce = os.urandom(AES_GCM_NONCE_LEN)
    ciphertext = AESGCM(key).encrypt(nonce, content, None)
    return nonce + ciphertext


def decrypt_data(blob: bytes, key: bytes) -> bytes:
    if len(blob) < AES_GCM_NONCE_LEN:
        raise ValueError("ciphertext is too short")
    nonce, ciphertext = blob[:AES_GCM_NONCE_LEN], blob[AES_GCM_NONCE_LEN:]
    return AESGCM(key).decrypt(nonce, ciphertext, None)


def verify_password(password_enc: bytes, salt: str, attempt: str) -> bool:
    try:
        key = derive_key(attempt, salt)
        return decrypt_data(bytes(password_enc), key) == attempt.encode("utf-8")
    except Exception:
        return False


def ss58_encode(public_key: bytes, prefix: int = SS58_PREFIX) -> str:
    if len(public_key) != 32:
        raise ValueError("sr25519 public key must be 32 bytes")
    if prefix >= 64:
        raise ValueError("only one-byte SS58 prefixes are supported")
    payload = bytes([prefix]) + public_key
    checksum = hashlib.blake2b(b"SS58PRE" + payload, digest_size=64).digest()[:2]
    return base58.b58encode(payload + checksum).decode("ascii")


def mini_secret_from_entropy(entropy: bytes) -> bytes:
    # Substrate BIP-39: PBKDF2-HMAC-SHA512(entropy, "mnemonic", 2048), first 32 bytes.
    return hashlib.pbkdf2_hmac("sha512", entropy, b"mnemonic", 2048, 64)[:32]


@dataclass(frozen=True)
class WalletMaterial:
    mnemonic: str
    mini_secret: bytes
    secret_key: bytes
    public_key: bytes
    address: str


def wallet_from_entropy(entropy: bytes) -> WalletMaterial:
    mnemonic = bip39.encode_bytes(entropy)
    mini_secret = mini_secret_from_entropy(entropy)
    public_key, secret_key = sr25519.pair_from_seed(mini_secret)
    return WalletMaterial(
        mnemonic=mnemonic,
        mini_secret=mini_secret,
        secret_key=secret_key,
        public_key=public_key,
        address=ss58_encode(public_key),
    )


def generate_wallet() -> WalletMaterial:
    return wallet_from_entropy(os.urandom(16))


def recover_wallet(mnemonic: str) -> WalletMaterial:
    entropy = bip39.decode_phrase(mnemonic)
    return wallet_from_entropy(entropy)


@dataclass(frozen=True)
class RegistrationSecrets:
    password_enc: bytes
    password_salt: str
    wallet_address: str
    wallet_phrase_enc: bytes
    wallet_seed_enc: bytes
    wallet_pair_enc: bytes
    public_key: bytes


def build_registration(password: str) -> RegistrationSecrets:
    salt = generate_salt()
    master_key = derive_key(password, salt)
    wallet = generate_wallet()
    return RegistrationSecrets(
        password_enc=encrypt_data(password.encode("utf-8"), master_key),
        password_salt=salt,
        wallet_address=wallet.address,
        wallet_phrase_enc=encrypt_data(wallet.mnemonic.encode("utf-8"), master_key),
        wallet_seed_enc=encrypt_data(wallet.mini_secret, master_key),
        wallet_pair_enc=encrypt_data(wallet.secret_key, master_key),
        public_key=wallet.public_key,
    )
