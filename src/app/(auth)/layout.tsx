import { CenteredShell } from "@/components/centered-shell";

export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <CenteredShell>{children}</CenteredShell>;
}
