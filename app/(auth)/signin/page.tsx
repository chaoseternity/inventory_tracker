import { LoginForm } from "@/components/workspace/login-form"
import { availableProviders, safeCallbackUrl, signInErrorMessage } from "@/lib/client/home/sign-in"

export const metadata = { title: "Sign in — Inventory Tracker" }

/** The new sign-in page (shadcn `login-04` layout). The previous one stays at /login. */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; callbackUrl?: string | string[] }>
}) {
  const params = await searchParams
  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-muted p-6 md:p-10">
      <div className="w-full max-w-sm md:max-w-4xl">
        <LoginForm
          error={signInErrorMessage(params.error)}
          callbackUrl={safeCallbackUrl(params.callbackUrl)}
          providers={availableProviders()}
        />
      </div>
    </main>
  )
}
