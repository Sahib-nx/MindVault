"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Cpu,
  ExternalLink,
  Info,
  KeyRound,
  Lock,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  removeAiCredentialAction,
  saveAiCredentialAction,
  setActiveAiProviderAction,
  setPreferredAiModelAction,
  testAiCredentialAction,
} from "@/features/settings/ai-actions";
import type {
  AIProviderId,
  AIProviderSummary,
  AISettingsSummary,
  ProviderValidationStatus,
} from "@/lib/ai/types";

const VALIDATION_LABELS: Record<ProviderValidationStatus, string> = {
  connected: "Connected",
  invalid_api_key: "Invalid API key",
  insufficient_permissions: "Insufficient permissions",
  model_unavailable: "Model unavailable",
  rate_limited: "Rate limited",
  provider_unavailable: "Provider unavailable",
  timeout: "Timed out",
  malformed_response: "Unexpected response",
  invalid_request: "Request rejected",
  unknown_error: "Connection failed",
};

const UTC_TIMESTAMP_FORMAT = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function formatTimestamp(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return `${UTC_TIMESTAMP_FORMAT.format(date)} UTC`;
}

function validationBadgeVariant(
  status: ProviderValidationStatus | null,
): "success" | "warning" | "secondary" {
  if (status === "connected") return "success";
  if (status) return "warning";
  return "secondary";
}

function ProviderIcon({ providerId }: { providerId: AIProviderId }) {
  return providerId === "google_gemini" ? (
    <Sparkles className="size-5" aria-hidden />
  ) : (
    <Cpu className="size-5" aria-hidden />
  );
}

export function AiProvidersPanel({ initialSummary }: { initialSummary: AISettingsSummary }) {
  const router = useRouter();
  const [summary, setSummary] = React.useState<AISettingsSummary>(initialSummary);
  const [pendingKey, setPendingKey] = React.useState<string | null>(null);
  const [apiKeys, setApiKeys] = React.useState<Record<AIProviderId, string>>({
    google_gemini: "",
    nvidia_nemotron: "",
  });
  const [errors, setErrors] = React.useState<Partial<Record<AIProviderId, string | undefined>>>({});
  const [preferenceError, setPreferenceError] = React.useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = React.useState<AIProviderId | null>(null);

  const anyPending = pendingKey !== null;
  const storageReady = summary.storageReady;
  const encryptionReady = summary.encryptionConfigured;
  const ready = storageReady && encryptionReady;

  const activeProviderSummary =
    summary.providers.find((provider) => provider.id === summary.activeProvider) ?? null;
  const removeProviderSummary = removeTarget
    ? (summary.providers.find((provider) => provider.id === removeTarget) ?? null)
    : null;

  const setProviderError = (providerId: AIProviderId, message: string | undefined) => {
    setErrors((previous) => ({ ...previous, [providerId]: message }));
  };

  const handleSaveKey = async (
    event: React.FormEvent<HTMLFormElement>,
    providerId: AIProviderId,
  ) => {
    event.preventDefault();
    const key = apiKeys[providerId].trim();
    if (!key) {
      setProviderError(providerId, "Enter an API key.");
      return;
    }

    setProviderError(providerId, undefined);
    setPendingKey(`save:${providerId}`);
    try {
      const result = await saveAiCredentialAction({ provider: providerId, apiKey: key });
      if (result.data) setSummary(result.data);
      if (!result.ok) {
        const message = result.error ?? "Could not save the API key. Try again.";
        setProviderError(providerId, message);
        toast.error("Could not save API key", { description: message });
        return;
      }
      setApiKeys((previous) => ({ ...previous, [providerId]: "" }));
      const provider = summary.providers.find((item) => item.id === providerId);
      toast.success(`${provider?.displayName ?? "Provider"} API key saved`, {
        description: "The key is encrypted at rest. Test the connection to verify it.",
      });
      if (providerId === "google_gemini") router.refresh();
    } catch {
      const message = "Could not save the API key. Check your connection and try again.";
      setProviderError(providerId, message);
      toast.error("Could not save API key", { description: message });
    } finally {
      setPendingKey(null);
    }
  };

  const handleTestConnection = async (providerId: AIProviderId) => {
    setProviderError(providerId, undefined);
    setPendingKey(`test:${providerId}`);
    const modelId =
      summary.activeProvider === providerId && summary.selectedModelId
        ? summary.selectedModelId
        : undefined;
    try {
      const result = await testAiCredentialAction({
        provider: providerId,
        ...(modelId ? { modelId } : {}),
      });
      if (result.data?.summary) setSummary(result.data.summary);
      if (!result.ok) {
        const message = result.error ?? "Connection test failed.";
        setProviderError(providerId, message);
        toast.error("Connection test failed", { description: message });
        return;
      }
      const provider = summary.providers.find((item) => item.id === providerId);
      toast.success(`${provider?.displayName ?? "Provider"} connection test passed`, {
        description: "The saved API key and selected model responded successfully.",
      });
    } catch {
      const message = "Connection test failed. Check your connection and try again.";
      setProviderError(providerId, message);
      toast.error("Connection test failed", { description: message });
    } finally {
      setPendingKey(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    const providerId = removeTarget;
    setProviderError(providerId, undefined);
    setPendingKey(`remove:${providerId}`);
    try {
      const result = await removeAiCredentialAction({ provider: providerId });
      if (result.data) setSummary(result.data);
      if (!result.ok) {
        const message = result.error ?? "Could not remove the API key. Try again.";
        setProviderError(providerId, message);
        toast.error("Could not remove API key", { description: message });
        return;
      }
      setApiKeys((previous) => ({ ...previous, [providerId]: "" }));
      const provider = summary.providers.find((item) => item.id === providerId);
      toast.success(`${provider?.displayName ?? "Provider"} API key removed`);
      if (providerId === "google_gemini") router.refresh();
    } catch {
      const message = "Could not remove the API key. Check your connection and try again.";
      setProviderError(providerId, message);
      toast.error("Could not remove API key", { description: message });
    } finally {
      setPendingKey(null);
      setRemoveTarget(null);
    }
  };

  const handleActiveProviderChange = async (value: string) => {
    const provider = value === "" ? null : (value as AIProviderId);
    if (provider !== null && !summary.providers.some((item) => item.id === provider)) return;

    setPreferenceError(null);
    setPendingKey("active-provider");
    try {
      const result = await setActiveAiProviderAction({ provider });
      if (result.data) setSummary(result.data);
      if (!result.ok) {
        const message = result.error ?? "Could not update the active provider.";
        setPreferenceError(message);
        toast.error("Could not update active provider", { description: message });
        return;
      }
      toast.success(provider ? "Active AI provider updated" : "Active AI provider cleared");
    } catch {
      const message = "Could not update the active provider. Check your connection and try again.";
      setPreferenceError(message);
      toast.error("Could not update active provider", { description: message });
    } finally {
      setPendingKey(null);
    }
  };

  const handleActiveModelChange = async (value: string) => {
    const provider = summary.activeProvider;
    if (!provider || !value) return;

    setPreferenceError(null);
    setPendingKey("active-model");
    try {
      const result = await setPreferredAiModelAction({ provider, modelId: value });
      if (result.data) setSummary(result.data);
      if (!result.ok) {
        const message = result.error ?? "Could not update the selected model.";
        setPreferenceError(message);
        toast.error("Could not update selected model", { description: message });
        return;
      }
      toast.success("Preferred AI model updated");
    } catch {
      const message = "Could not update the selected model. Check your connection and try again.";
      setPreferenceError(message);
      toast.error("Could not update selected model", { description: message });
    } finally {
      setPendingKey(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {!storageReady && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200"
        >
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            AI credential storage is not available yet. Apply the Phase 4 migration (
            <code className="font-mono">20261222010000_phase4_ai_credentials.sql</code>) in
            Supabase, make sure the server Supabase secret key is configured, then reload this page.
          </span>
        </div>
      )}

      {!encryptionReady && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200"
        >
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            Server-side credential encryption is not configured. Set{" "}
            <code className="font-mono">AI_CREDENTIALS_ENCRYPTION_KEY</code> to a Base64-encoded
            32-byte key on the server, then restart the app. Saving and testing keys is disabled
            until then.
          </span>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Active AI provider</CardTitle>
          <CardDescription>
            Choose which provider and model MindVault should use when you trigger an AI feature. AI
            features are optional and only run on your explicit action.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="active-ai-provider">Provider</Label>
              <Select
                id="active-ai-provider"
                value={summary.activeProvider ?? ""}
                onChange={(event) => void handleActiveProviderChange(event.target.value)}
                disabled={!storageReady || anyPending}
                aria-describedby="active-ai-provider-help"
              >
                <option value="">None</option>
                {summary.providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.displayName}
                  </option>
                ))}
              </Select>
              <p id="active-ai-provider-help" className="text-muted-foreground text-xs">
                {summary.activeProvider
                  ? activeProviderSummary?.configured
                    ? "This provider has a saved API key."
                    : "No API key is saved for this provider yet. Add one below."
                  : "No provider selected. AI features stay disabled."}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="active-ai-model">Model</Label>
              <Select
                id="active-ai-model"
                value={summary.selectedModelId ?? ""}
                onChange={(event) => void handleActiveModelChange(event.target.value)}
                disabled={!storageReady || !activeProviderSummary || anyPending}
                aria-describedby="active-ai-model-help"
              >
                {!activeProviderSummary && <option value="">Select a provider first</option>}
                {activeProviderSummary?.models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.displayName} ({model.id})
                  </option>
                ))}
              </Select>
              <p id="active-ai-model-help" className="text-muted-foreground text-xs">
                Only models verified for the selected provider are listed.
              </p>
            </div>
          </div>

          {preferenceError && (
            <p role="alert" className="text-destructive text-xs font-medium">
              {preferenceError}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {summary.providers.map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            apiKey={apiKeys[provider.id]}
            error={errors[provider.id]}
            pendingKey={pendingKey}
            anyPending={anyPending}
            ready={ready}
            onApiKeyChange={(value) => {
              setApiKeys((previous) => ({ ...previous, [provider.id]: value }));
              if (errors[provider.id]) setProviderError(provider.id, undefined);
            }}
            onSave={(event) => void handleSaveKey(event, provider.id)}
            onTest={() => void handleTestConnection(provider.id)}
            onRemove={() => setRemoveTarget(provider.id)}
          />
        ))}
      </div>

      <p className="border-border bg-background/50 text-muted-foreground flex items-start gap-2 rounded-lg border p-3 text-xs leading-relaxed">
        <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          MindVault does not include or sell AI credits. Usage of Google Gemini or NVIDIA Nemotron
          is billed by the provider according to your own account&apos;s quota and pricing. Saved
          API keys are encrypted with AES-256-GCM on the server, never sent back to the browser, and
          only used for server-side requests you trigger.
        </span>
      </p>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !pendingKey?.startsWith("remove:")) setRemoveTarget(null);
        }}
        title={`Remove ${removeProviderSummary?.displayName ?? "provider"} API key?`}
        description="This permanently deletes the saved encrypted API key and its test status. You can add a new key later."
        confirmLabel="Remove key"
        destructive
        pending={Boolean(pendingKey?.startsWith("remove:"))}
        onConfirm={handleConfirmRemove}
      />
    </div>
  );
}

function ProviderCard({
  provider,
  apiKey,
  error,
  pendingKey,
  anyPending,
  ready,
  onApiKeyChange,
  onSave,
  onTest,
  onRemove,
}: {
  provider: AIProviderSummary;
  apiKey: string;
  error?: string;
  pendingKey: string | null;
  anyPending: boolean;
  ready: boolean;
  onApiKeyChange: (value: string) => void;
  onSave: (event: React.FormEvent<HTMLFormElement>) => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  const saving = pendingKey === `save:${provider.id}`;
  const testing = pendingKey === `test:${provider.id}`;
  const removing = pendingKey === `remove:${provider.id}`;
  const inputId = `ai-api-key-${provider.id}`;
  const errorId = `ai-api-key-${provider.id}-error`;
  const lastAttempt = provider.lastTestedAt
    ? `${formatTimestamp(provider.lastTestedAt)} · ${
        provider.validationStatus ? VALIDATION_LABELS[provider.validationStatus] : "Unknown"
      }`
    : "Never";

  return (
    <Card className="bg-background/40">
      <CardHeader className="flex-row items-start gap-3">
        <span className="bg-accent text-accent-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
          <ProviderIcon providerId={provider.id} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-[15px]">{provider.displayName}</CardTitle>
            <Badge variant={provider.configured ? "success" : "outline"}>
              {provider.configured ? (
                <>
                  <Check aria-hidden />
                  Configured
                </>
              ) : (
                "Not configured"
              )}
            </Badge>
            {provider.configured && (
              <Badge variant={validationBadgeVariant(provider.validationStatus)}>
                {provider.validationStatus
                  ? VALIDATION_LABELS[provider.validationStatus]
                  : "Not tested"}
              </Badge>
            )}
          </div>
          <CardDescription className="mt-1.5">{provider.description}</CardDescription>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            Default model:{" "}
            <span className="text-foreground font-medium">{provider.defaultModelDisplayName}</span>{" "}
            <code className="font-mono">{provider.defaultModelId}</code>
          </p>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground font-medium">Status</dt>
            <dd className="mt-0.5">
              {provider.configured
                ? provider.validationStatus
                  ? VALIDATION_LABELS[provider.validationStatus]
                  : "Saved, not tested yet"
                : "No API key saved"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground font-medium">Last successful test</dt>
            <dd className="mt-0.5">{formatTimestamp(provider.lastValidatedAt)}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground font-medium">Last test attempt</dt>
            <dd className="mt-0.5">{lastAttempt}</dd>
          </div>
        </dl>

        <form onSubmit={onSave} noValidate className="flex flex-col gap-1.5">
          <Label htmlFor={inputId}>
            <KeyRound className="size-3.5" aria-hidden />
            {provider.configured ? "Replace API key" : "API key"}
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={inputId}
              type="password"
              value={apiKey}
              onChange={(event) => onApiKeyChange(event.target.value)}
              placeholder={
                provider.configured
                  ? "Enter a new key to replace the saved key"
                  : "Paste your API key"
              }
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              disabled={!ready || anyPending}
            />
            <Button
              type="submit"
              disabled={!ready || anyPending || apiKey.trim().length === 0}
              className="sm:w-auto"
            >
              <Save />
              {saving ? "Saving…" : provider.configured ? "Update key" : "Save key"}
            </Button>
          </div>
          {error && (
            <p id={errorId} role="alert" className="text-destructive text-xs font-medium">
              {error}
            </p>
          )}
          <p className="text-muted-foreground text-xs leading-relaxed">
            Saved keys are encrypted on the server and never shown again. Entering a new key
            replaces the saved one and resets its test status.
          </p>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onTest}
            disabled={!ready || anyPending || !provider.configured}
            title={!provider.configured ? "Save an API key first" : undefined}
          >
            <RefreshCw />
            {testing ? "Testing…" : "Test connection"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRemove}
            disabled={!ready || anyPending || !provider.configured}
          >
            <Trash2 />
            {removing ? "Removing…" : "Remove key"}
          </Button>
          <Button asChild variant="ghost" size="sm">
            <a href={provider.keyUrl} target="_blank" rel="noreferrer noopener">
              <ExternalLink />
              {provider.keyLinkLabel}
            </a>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
