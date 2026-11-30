import type { Metadata } from "next";

import { GoogleSignIn, OrDivider } from "@/components/google-sign-in";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DEFAULT_AFTER_LOGIN } from "@/lib/urls";

import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Sign up · FoodSense" };

export default function SignupPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Create your account</CardTitle>
        <CardDescription>Start tracking your food in under a minute.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* New Google users get an account on first sign-in. */}
        <GoogleSignIn next={DEFAULT_AFTER_LOGIN} />
        <OrDivider />
        <SignupForm />
      </CardContent>
    </Card>
  );
}
