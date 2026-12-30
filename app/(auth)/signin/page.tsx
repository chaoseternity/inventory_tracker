import { FlickeringGrid } from "@/components/ui/flickering-grid"
import { LoginForm } from "@/components/workspace/login-form"
import { availableProviders, safeCallbackUrl, signInErrorMessage } from "@/lib/client/home/sign-in"

export const metadata = { title: "Sign in — Inventory Tracker" }

/** The new sign-in page (shadcn `login-03` layout). The previous one stays at /login. */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; callbackUrl?: string | string[] }>
}) {
  const params = await searchParams

  return (
    <main className="relative flex min-h-svh flex-col items-center justify-center overflow-hidden bg-muted p-6 md:p-10">
      <FlickeringGrid
        aria-hidden
        className="absolute inset-0 size-full"
        squareSize={4}
        gridGap={6}
        maxOpacity={0.25}
        flickerChance={0.1}
        color="#737373"
      />
      <div className="relative w-full max-w-sm">
        <LoginForm
          error={signInErrorMessage(params.error)}
          callbackUrl={safeCallbackUrl(params.callbackUrl)}
          providers={availableProviders()}
        />
      </div>
    </main>
  )
}
