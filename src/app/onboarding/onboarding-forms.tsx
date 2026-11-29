"use client";

import { useActionState } from "react";

import { Field, FormMessage, SubmitButton } from "@/components/form-parts";
import {
  createHousehold,
  joinHousehold,
  type FormState,
} from "@/lib/household-actions";

const initialState: FormState = {};

export function CreateHouseholdForm() {
  const [state, formAction, pending] = useActionState(
    createHousehold,
    initialState,
  );
  return (
    <form action={formAction} className="space-y-4" noValidate>
      <Field
        id="name"
        label="Household name"
        placeholder="Our Apartment"
        autoComplete="off"
        maxLength={50}
        required
        defaultValue={state.value}
        error={state.error}
      />
      <SubmitButton
        pending={pending}
        label="Create household"
        pendingLabel="Creating…"
      />
    </form>
  );
}

export function JoinHouseholdForm() {
  const [state, formAction, pending] = useActionState(
    joinHousehold,
    initialState,
  );
  return (
    <form action={formAction} className="space-y-4" noValidate>
      <Field
        id="code"
        label="Invite code"
        placeholder="K7PQ2M"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={10}
        required
        defaultValue={state.value}
        className="h-11 text-center font-mono text-lg tracking-[0.3em] uppercase"
      />
      <FormMessage error={state.error} />
      <SubmitButton
        pending={pending}
        label="Join household"
        pendingLabel="Joining…"
      />
    </form>
  );
}
