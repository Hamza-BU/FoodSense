"use client";

import Link from "next/link";
import { useActionState } from "react";

import { signUp, type AuthFormState } from "../actions";
import { Field, FormMessage, SubmitButton } from "@/components/form-parts";

const initialState: AuthFormState = {};

export function SignupForm() {
  const [state, formAction, pending] = useActionState(signUp, initialState);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <Field
        id="displayName"
        label="Your name"
        type="text"
        autoComplete="name"
        required
        maxLength={50}
        defaultValue={state.values?.displayName}
        error={state.fieldErrors?.displayName}
      />
      <Field
        id="email"
        label="Email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={state.values?.email}
        error={state.fieldErrors?.email}
      />
      <Field
        id="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        placeholder="At least 8 characters"
        error={state.fieldErrors?.password}
      />
      <FormMessage error={state.error} notice={state.notice} />
      <SubmitButton
        pending={pending}
        label="Create account"
        pendingLabel="Creating account…"
      />
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-primary underline-offset-4 hover:underline">
          Log in
        </Link>
      </p>
    </form>
  );
}
