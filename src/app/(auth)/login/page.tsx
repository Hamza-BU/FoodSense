import type { Metadata } from "next";
import { Suspense } from "react";

import { FormMessage } from "@/components/form-parts";
import { GoogleSignIn, OrDivider } from "@/components/google-sign-in";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DEFAULT_AFTER_LOGIN, loginErrorMessage, safeNextPath } from "@/lib/urls";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in · FoodSense" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Welcome back</CardTitle>
        <CardDescription>Log in to see what&apos;s in your kitchen.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* searchParams is request data: read it inside the boundary (Cache Components). */}
        <Suspense fallback={<GoogleSignIn next={DEFAULT_AFTER_LOGIN} />}>
          <GoogleSection searchParams={searchParams} />
        </Suspense>
        <OrDivider />
        <LoginForm />
      </CardContent>
    </Card>
  );
}

// ?error=oauth (from /auth/callback) shows a friendly message; ?next=/path is
// where to go after a Google sign-in (validated with safeNextPath).
async function GoogleSection({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const error = loginErrorMessage(first(params.error));
  const next = safeNextPath(first(params.next));

  return (
    <>
      <FormMessage error={error ?? undefined} />
      <GoogleSignIn next={next} />
    </>
  );
}
