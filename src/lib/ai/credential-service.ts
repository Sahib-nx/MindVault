import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { AIError } from "@/lib/ai/errors";
import {
  listCredentialMetadata,
  loadDecryptedCredential,
  recordCredentialTestResult,
  removeCredential,
  saveCredential,
  type CredentialMetadataList,
  type CredentialMetadataRow,
  type CredentialVaultOptions,
  type VaultClient,
} from "@/lib/ai/credential-vault";
import type { AIProviderId, ProviderValidationStatus } from "@/lib/ai/types";

/**
 * Narrow server-only wrapper around the admin Supabase client.
 *
 * The admin client is used ONLY for the encrypted credential vault table,
 * which has no anon/authenticated grants. Every call takes a user id that the
 * caller obtained from supabase.auth.getClaims() and filters by that user id.
 * Ordinary settings and library operations continue to use the user-scoped
 * RLS client.
 */
function getVaultClient(): VaultClient {
  try {
    return createAdminClient() as unknown as VaultClient;
  } catch (error) {
    throw new AIError("database_error", {
      message: "AI credential storage is not configured on the server.",
      cause: error,
    });
  }
}

export async function listCredentialMetadataForUser(
  userId: string,
): Promise<CredentialMetadataList> {
  return listCredentialMetadata(getVaultClient(), userId);
}

export async function saveCredentialForUser(
  userId: string,
  provider: AIProviderId,
  apiKey: string,
  options?: CredentialVaultOptions,
): Promise<CredentialMetadataRow> {
  return saveCredential(getVaultClient(), userId, provider, apiKey, options);
}

export async function removeCredentialForUser(
  userId: string,
  provider: AIProviderId,
): Promise<boolean> {
  return removeCredential(getVaultClient(), userId, provider);
}

export async function loadDecryptedCredentialForUser(
  userId: string,
  provider: AIProviderId,
  options?: CredentialVaultOptions,
): Promise<string> {
  return loadDecryptedCredential(getVaultClient(), userId, provider, options);
}

export async function recordCredentialTestResultForUser(
  userId: string,
  provider: AIProviderId,
  status: ProviderValidationStatus,
  testedAt: string,
): Promise<CredentialMetadataRow | null> {
  return recordCredentialTestResult(getVaultClient(), userId, provider, status, testedAt);
}
