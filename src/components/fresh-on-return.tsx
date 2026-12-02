"use client";

import { Fragment, useLayoutEffect, useState } from "react";

/**
 * Makes its children start fresh each time the user comes back to the page.
 *
 * With Cache Components, Next.js doesn't unmount a page when you leave it: it
 * hides it (React <Activity>) and restores its state when you return. That's
 * wrong for "add something" flows: you'd come back to the last scanned product
 * or the "Added Milk" screen. When the page is hidden, this bumps a key, so
 * everything inside remounts with its initial state (including useActionState
 * results). The layout effect's cleanup runs before the page is hidden, so the
 * old state never flashes. Effects inside don't run while hidden, so a camera
 * inside only starts once the page is shown again.
 *
 * Note: anything typed but not saved is cleared when you leave the page.
 */
export function FreshOnReturn({ children }: { children: React.ReactNode }) {
  const [visit, setVisit] = useState(0);

  useLayoutEffect(() => {
    return () => setVisit((v) => v + 1);
  }, []);

  return <Fragment key={visit}>{children}</Fragment>;
}
