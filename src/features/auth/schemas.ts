import { z } from "zod";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const emailField = z
  .string()
  .trim()
  .min(1, { error: "Enter your email address." })
  .max(254, { error: "Email is too long." })
  .regex(EMAIL_PATTERN, { error: "Enter a valid email address." });

export const passwordField = z
  .string()
  .min(8, { error: "Use at least 8 characters." })
  .max(72, { error: "Keep the password under 72 characters." });

export const displayNameField = z
  .string()
  .trim()
  .min(2, { error: "Name needs at least 2 characters." })
  .max(80, { error: "Keep the name under 80 characters." });

export const loginSchema = z.object({
  email: emailField,
  password: z
    .string()
    .min(1, { error: "Enter your password." })
    .max(72, { error: "Password is too long." }),
});

export const signupSchema = z
  .object({
    displayName: displayNameField,
    email: emailField,
    password: passwordField,
    confirmPassword: z.string().min(1, { error: "Repeat your password." }),
  })
  .refine((values) => values.password === values.confirmPassword, {
    error: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const forgotPasswordSchema = z.object({
  email: emailField,
});

export const resetPasswordSchema = z
  .object({
    password: passwordField,
    confirmPassword: z.string().min(1, { error: "Repeat your password." }),
  })
  .refine((values) => values.password === values.confirmPassword, {
    error: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const profileSchema = z.object({
  displayName: displayNameField,
});

export type LoginInput = z.infer<typeof loginSchema>;
export type SignupInput = z.infer<typeof signupSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ProfileInput = z.infer<typeof profileSchema>;
