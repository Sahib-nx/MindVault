import { z } from "zod";

import { isModelSelectable } from "@/lib/ai/registry";
import { AI_PROVIDER_IDS } from "@/lib/ai/types";

export const aiProviderIdSchema = z.enum(AI_PROVIDER_IDS);

export const apiKeySchema = z
  .string()
  .trim()
  .min(8, { error: "Enter a valid API key." })
  .max(512, { error: "API keys must be 512 characters or fewer." })
  .regex(/^\S+$/, { error: "API keys cannot contain spaces." });

/** Strict schemas reject unknown fields such as client-supplied endpoints. */
export const saveAiCredentialInputSchema = z
  .object({
    provider: aiProviderIdSchema,
    apiKey: apiKeySchema,
  })
  .strict();
export type SaveAiCredentialInput = z.input<typeof saveAiCredentialInputSchema>;

export const providerActionInputSchema = z
  .object({
    provider: aiProviderIdSchema,
  })
  .strict();
export type ProviderActionInput = z.input<typeof providerActionInputSchema>;

export const testAiCredentialInputSchema = z
  .object({
    provider: aiProviderIdSchema,
    modelId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export type TestAiCredentialInput = z.input<typeof testAiCredentialInputSchema>;

export const setActiveProviderInputSchema = z
  .object({
    provider: aiProviderIdSchema.nullable(),
  })
  .strict();
export type SetActiveProviderInput = z.input<typeof setActiveProviderInputSchema>;

export const setPreferredModelInputSchema = z
  .object({
    provider: aiProviderIdSchema,
    modelId: z.string().trim().min(1).max(120),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!isModelSelectable(value.provider, value.modelId)) {
      ctx.addIssue({
        code: "custom",
        message: "Choose a supported model for this provider.",
      });
    }
  });
export type SetPreferredModelInput = z.input<typeof setPreferredModelInputSchema>;
