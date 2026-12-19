import { LoginForm } from "./LoginForm";
import { signOut } from "../actions";

export const metadata = { title: "Staff login" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-6 text-2xl font-bold">Style Mantra staff</h1>
      {error === "not_staff" ? (
        <div className="space-y-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          <p>You&apos;re signed in, but this account isn&apos;t Style Mantra staff. Ask the owner to add you.</p>
          <form action={signOut}>
            <button className="btn-ghost btn-sm">Sign out and use another account</button>
          </form>
        </div>
      ) : (
        <LoginForm />
      )}
    </main>
  );
}
