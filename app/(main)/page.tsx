"use client";
import { useAuth } from "@/components/providers/AuthProvider";
import { LoginPage } from "@/components/login/LoginPage";
import { AppShell } from "@/components/shell/AppShell";
import { Logo } from "@/components/brand/Logo";

export default function Home() {
  const { user, profile, loading } = useAuth();
  if (loading && !profile) {
    return (
      <div className="flex h-full items-center justify-center">
        <Logo size={64} bounce />
      </div>
    );
  }
  if (!user || !profile) return <LoginPage />;
  return <AppShell />;
}
