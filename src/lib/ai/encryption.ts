import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { AIError } from "@/lib/ai/errors";
import type { AIProviderId } from "@/lib/ai/types";

export const CREDENTIAL_ENCRYPTION_VERSION = 1;
export const AES_GCM_IV_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;
export const AES_256_KEY_BYTES = 32;

const ENCRYPTION_KEY_ENV = "AI_CREDENTIALS_ENCRYPTION_KEY";
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export interface EncryptedCredentialPayload {
  encryptedApiKey: string;
  iv: string;
  authTag: string;
  encryptionVersion: number;
}

type EncryptionEnv = Record<string, string | undefined>;

function assertKeyBuffer(key: unknown): Buffer {
  if (!Buffer.isBuffer(key) || key.length !== AES_256_KEY_BYTES) {
    throw new AIError("invalid_encryption_key");
  }
  return key;
}

/**
 * Parses the server-only master key. It must be standard Base64 encoding of
 * exactly 32 random bytes (AES-256). Never log or return the parsed key.
 */
export function parseEncryptionKey(raw: string | undefined): Buffer {
  const value = raw?.trim();
  if (!value) throw new AIError("missing_encryption_key");
  if (value.length % 4 !== 0 || !BASE64_RE.test(value)) {
    throw new AIError("invalid_encryption_key");
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== AES_256_KEY_BYTES || key.toString("base64") !== value) {
    throw new AIError("invalid_encryption_key");
  }
  return key;
}

export function getEncryptionKey(env: EncryptionEnv = process.env): Buffer {
  return parseEncryptionKey(env[ENCRYPTION_KEY_ENV]);
}

export function isEncryptionKeyConfigured(env: EncryptionEnv = process.env): boolean {
  try {
    getEncryptionKey(env);
    return true;
  } catch {
    return false;
  }
}

/** Binds ciphertext to its owner and provider so rows cannot be swapped. */
export function credentialAad(userId: string, provider: AIProviderId): string {
  return `mindvault:ai-credential:v${CREDENTIAL_ENCRYPTION_VERSION}:${userId}:${provider}`;
}

function decodeField(value: string, expectedBytes?: number): Buffer {
  if (typeof value !== "string" || value.length === 0) {
    throw new AIError("credential_decryption_failed");
  }
  if (value.length % 4 !== 0 || !BASE64_RE.test(value)) {
    throw new AIError("credential_decryption_failed");
  }
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) {
    throw new AIError("credential_decryption_failed");
  }
  if (expectedBytes !== undefined && bytes.length !== expectedBytes) {
    throw new AIError("credential_decryption_failed");
  }
  return bytes;
}

/**
 * Encrypts a provider API key with AES-256-GCM and a fresh random 96-bit IV.
 * The plaintext is never stored in the returned payload.
 */
export function encryptCredential(
  plaintext: string,
  options?: { key?: Buffer; aad?: string; env?: EncryptionEnv },
): EncryptedCredentialPayload {
  const key = options?.key ? assertKeyBuffer(options.key) : getEncryptionKey(options?.env);
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new AIError("invalid_request", { message: "The API key cannot be empty." });
  }

  const iv = randomBytes(AES_GCM_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  if (options?.aad) cipher.setAAD(Buffer.from(options.aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedApiKey: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    encryptionVersion: CREDENTIAL_ENCRYPTION_VERSION,
  };
}

/**
 * Decrypts and authenticates a stored payload. Any malformed field, wrong key,
 * wrong AAD, tampered ciphertext or tampered tag fails closed.
 */
export function decryptCredential(
  payload: {
    encryptedApiKey: string;
    iv: string;
    authTag: string;
    encryptionVersion: number;
  },
  options?: { key?: Buffer; aad?: string; env?: EncryptionEnv },
): string {
  const key = options?.key ? assertKeyBuffer(options.key) : getEncryptionKey(options?.env);
  if (payload.encryptionVersion !== CREDENTIAL_ENCRYPTION_VERSION) {
    throw new AIError("credential_decryption_failed", {
      message: "The saved API key uses an unsupported encryption version.",
    });
  }

  const iv = decodeField(payload.iv, AES_GCM_IV_BYTES);
  const authTag = decodeField(payload.authTag, AES_GCM_TAG_BYTES);
  const ciphertext = decodeField(payload.encryptedApiKey);
  if (ciphertext.length === 0) throw new AIError("credential_decryption_failed");

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength: AES_GCM_TAG_BYTES,
    });
    if (options?.aad) decipher.setAAD(Buffer.from(options.aad, "utf8"));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new AIError("credential_decryption_failed");
  }
}
