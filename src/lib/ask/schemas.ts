import { z } from "zod";

export const ASK_QUESTION_MAX_LENGTH = 1000;

export const askQuestionSchema = z
  .object({
    question: z
      .string()
      .trim()
      .min(2, { error: "Type a longer question." })
      .max(ASK_QUESTION_MAX_LENGTH, {
        error: `Questions must be ${ASK_QUESTION_MAX_LENGTH} characters or fewer.`,
      }),
    conversationId: z
      .string()
      .uuid({ error: "That conversation is not valid." })
      .nullable()
      .optional(),
  })
  .strict();
export type AskQuestionInput = z.input<typeof askQuestionSchema>;

export const conversationIdSchema = z
  .object({
    conversationId: z.string().uuid({ error: "That conversation is not valid." }),
  })
  .strict();

export const renameConversationSchema = z
  .object({
    conversationId: z.string().uuid({ error: "That conversation is not valid." }),
    title: z
      .string()
      .trim()
      .min(1, { error: "Enter a conversation title." })
      .max(120, { error: "Titles must be 120 characters or fewer." }),
  })
  .strict();
export type RenameConversationInput = z.input<typeof renameConversationSchema>;
