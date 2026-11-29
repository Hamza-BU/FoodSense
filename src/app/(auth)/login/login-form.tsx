"use client";

import Link from "next/link";
import { useActionState } from "react";

import { logIn, type AuthFormState } from "../actions";
import { Field, FormMessage, SubmitButton } from "@/components/form-parts";

const initialState: AuthFormState = {};

export function LoginForm() {
  const [state, formAction, pending] = useActionState(logIn, initialState);

  return (
    <form action={formAction} className="space-y-4" noValidate>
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
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
      />
      <FormMessage error={state.error} notice={state.notice} />
      <SubmitButton pending={pending} label="Log in" pendingLabel="Logging in…" />
      <p className="text-center text-sm text-muted-foreground">
        New to FoodSense?{" "}
        <Link href="/signup" className="font-medium text-primary underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </form>
  );
}
