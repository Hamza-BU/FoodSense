import { CenteredShell } from "@/components/centered-shell";

export default function OnboardingLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <CenteredShell>{children}</CenteredShell>;
}
