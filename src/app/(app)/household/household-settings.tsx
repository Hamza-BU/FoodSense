"use client";

import { Copy, Loader2, LogOut, RefreshCw } from "lucide-react";
import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { Field, FormMessage } from "@/components/form-parts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  leaveHousehold,
  regenerateInviteCode,
  renameHousehold,
  type FormState,
} from "@/lib/household-actions";

// ------------------------------------------------------------------ rename

export function RenameHouseholdForm({
  householdId,
  name,
}: {
  householdId: string;
  name: string;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    renameHousehold,
    {},
  );

  useEffect(() => {
    if (state.success) toast.success(state.success);
  }, [state]);

  return (
    <form action={formAction} className="space-y-3" noValidate>
      <input type="hidden" name="householdId" value={householdId} />
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            id="name"
            label="Household name"
            defaultValue={name}
            maxLength={50}
            autoComplete="off"
            required
          />
        </div>
        <Button type="submit" className="h-11 px-4" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
          Save
        </Button>
      </div>
      <FormMessage error={state.error} />
    </form>
  );
}

// ------------------------------------------------------------- invite code

export function InviteCodeCard({
  householdId,
  inviteCode,
  isOwner,
}: {
  householdId: string;
  inviteCode: string;
  isOwner: boolean;
}) {
  const [isPending, startTransition] = useTransition();

  async function copy() {
    try {
      await navigator.clipboard.writeText(inviteCode);
      toast.success("Copied!");
    } catch {
      toast.error("Couldn't copy. Select the code and copy it manually.");
    }
  }

  function regenerate() {
    startTransition(async () => {
      const result = await regenerateInviteCode(householdId);
      if (result.error) toast.error(result.error);
      else if (result.success) toast.success(result.success);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite code</CardTitle>
        <CardDescription>Share this code so others can join.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <p
            className="flex-1 rounded-lg bg-muted py-3 text-center font-mono text-3xl font-bold tracking-[0.3em] select-all"
            aria-label={`Invite code ${inviteCode.split("").join(" ")}`}
          >
            {inviteCode}
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-14 px-4"
            onClick={copy}
          >
            <Copy className="size-4" aria-hidden="true" />
            Copy
          </Button>
        </div>
        {isOwner && (
          <Button
            type="button"
            variant="ghost"
            className="h-10 w-full"
            onClick={regenerate}
            disabled={isPending}
          >
            {isPending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-4" aria-hidden="true" />
            )}
            Generate new code
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------- leave

export function LeaveHouseholdButton({
  householdId,
  householdName,
  isLastMember,
  isOwner,
}: {
  householdId: string;
  householdName: string;
  isLastMember: boolean;
  isOwner: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function leave() {
    startTransition(async () => {
      // On success the action redirects, so we only get here on failure.
      const result = await leaveHousehold(householdId);
      if (result?.error) {
        toast.error(result.error);
        setOpen(false);
      }
    });
  }

  const consequence = isLastMember
    ? "You're the only member, so the household will be deleted."
    : isOwner
      ? "Ownership will pass to the longest-standing member."
      : "You can rejoin later with an invite code.";

  return (
    <AlertDialog open={open} onOpenChange={(o) => !isPending && setOpen(o)}>
      <AlertDialogTrigger
        render={
          <Button
            variant="outline"
            className="h-11 w-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          />
        }
      >
        <LogOut className="size-4" aria-hidden="true" />
        Leave household
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave {householdName}?</AlertDialogTitle>
          <AlertDialogDescription>{consequence}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={leave} disabled={isPending}>
            {isPending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {isLastMember ? "Leave and delete" : "Leave"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
