"use server";

import type { AuthError } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { originFrom, safeNextPath } from "@/lib/urls";

// Shared state shape for the login and sign-up forms (used with useActionState).
export type AuthFormState = {
  // Per-field validation errors, shown under each input.
  fieldErrors?: Partial<Record<"displayName" | "email" | "password", string>>;
  // Form-level error (e.g. wrong password), shown above the button.
  error?: string;
  // Non-error notice (e.g. "check your email").
  notice?: string;
  // Echoed back so the form keeps what the user typed (never the password).
  values?: { displayName?: string; email?: string };
};

const email = z
  .email({ error: "Enter a valid email address." })
  .trim()
  .toLowerCase();

const signUpSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, { error: "Enter your name." })
    .max(50, { error: "Keep your name under 50 characters." }),
  email,
  password: z
    .string()
    .min(8, { error: "Password must be at least 8 characters." })
    .max(72, { error: "Password must be 72 characters or fewer." }),
});

const logInSchema = z.object({
  email,
  password: z.string().min(1, { error: "Enter your password." }),
});

function formString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function firstErrors(error: z.ZodError): AuthFormState["fieldErrors"] {
  const fieldErrors: AuthFormState["fieldErrors"] = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (
      (field === "displayName" || field === "email" || field === "password") &&
      !fieldErrors[field]
    ) {
      fieldErrors[field] = issue.message;
    }
  }
  return fieldErrors;
}

// Turn Supabase Auth errors into plain language.
function friendlyAuthError(error: AuthError): string {
  switch (error.code) {
    case "invalid_credentials":
      return "Wrong email or password.";
    case "user_already_exists":
    case "email_exists":
      return "That email is already registered. Try logging in instead.";
    case "email_not_confirmed":
      return "Please confirm your email first. Check your inbox for the link.";
    case "weak_password":
      return "That password is too weak. Try a longer one.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "Too many attempts. Please wait a minute and try again.";
    default:
      console.error("Supabase auth error:", error.code, error.message);
      return "Something went wrong. Please try again.";
  }
}

export async function signUp(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const raw = {
    displayName: formString(formData, "displayName"),
    email: formString(formData, "email"),
    password: formString(formData, "password"),
  };
  const values = { displayName: raw.displayName, email: raw.email };

  const parsed = signUpSchema.safeParse(raw);
  if (!parsed.success) {
    return { fieldErrors: firstErrors(parsed.error), values };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    // Picked up by the handle_new_user() trigger to fill profiles.display_name.
    options: { data: { display_name: parsed.data.displayName } },
  });

  if (error) return { error: friendlyAuthError(error), values };

  // With email confirmation on, Supabase hides existing accounts by returning
  // a user with no identities instead of an error.
  if (data.user && data.user.identities?.length === 0) {
    return {
      error: "That email is already registered. Try logging in instead.",
      values,
    };
  }

  // Email confirmation is on: no session until the user clicks the link.
  if (!data.session) {
    return {
      notice: `Almost there! We sent a confirmation link to ${parsed.data.email}. Open it, then log in.`,
      values,
    };
  }

  redirect("/inventory");
}

export async function logIn(
  _prev: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const raw = {
    email: formString(formData, "email"),
    password: formString(formData, "password"),
  };
  const values = { email: raw.email };

  const parsed = logInSchema.safeParse(raw);
  if (!parsed.success) {
    return { fieldErrors: firstErrors(parsed.error), values };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: friendlyAuthError(error), values };

  redirect("/inventory");
}

/**
 * "Continue with Google": starts Supabase's OAuth flow (PKCE). Supabase
 * stores the PKCE code verifier in a cookie (set here through the server
 * client), then we send the browser to Google. Google returns to Supabase,
 * which redirects to /auth/callback?code=…&next=… (src/app/auth/callback/route.ts),
 * where the code is exchanged for a session.
 */
export async function signInWithGoogle(formData: FormData): Promise<void> {
  const next = safeNextPath(formString(formData, "next"));

  // Built from NEXT_PUBLIC_SITE_URL or the request, never hard-coded, so it
  // works locally and on Vercel. Must be on Supabase's redirect allow list.
  const h = await headers();
  const origin = originFrom({
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
    forwardedHost: h.get("x-forwarded-host"),
    forwardedProto: h.get("x-forwarded-proto"),
    host: h.get("host"),
  });
  if (!origin) redirect("/login?error=oauth");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  });

  if (error || !data.url) {
    console.error("Google sign-in failed to start:", error?.code, error?.message);
    redirect("/login?error=oauth");
  }

  redirect(data.url);
}

// Log out lives in src/app/auth/logout/route.ts (a plain form POST), not here.
