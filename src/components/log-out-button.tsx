"use client";

import { Loader2, LogOut } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

// A plain HTML form that POSTs to the /auth/logout route handler. The browser
// does a normal full-page submit, so logging out never depends on the
// client-side router (a server action can sit queued behind a stuck refresh).
export function LogOutButton() {
  const [pending, setPending] = useState(false);

  return (
    <form action="/auth/logout" method="post" onSubmit={() => setPending(true)}>
      <Button
        type="submit"
        variant="outline"
        // h-9 + px-3 keeps a comfortable tap target on phones.
        className="h-9 shrink-0 gap-1.5 px-3"
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <LogOut className="size-4" aria-hidden="true" />
        )}
        {pending ? "Logging out…" : "Log out"}
      </Button>
    </form>
  );
}
