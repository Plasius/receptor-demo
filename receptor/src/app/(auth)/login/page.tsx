import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/session";
import { homePathFor } from "@/lib/roles";
import { hu } from "@/lib/hu";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect(homePathFor(user.role));

  return (
    <div className="flex flex-1 items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{hu.app.name}</h1>
          <p className="text-sm text-muted-foreground">{hu.app.tagline}</p>
        </div>
        <LoginForm />
      </div>
    </div>
  );
}
