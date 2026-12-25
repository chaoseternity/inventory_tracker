import Link from "next/link"
import { PackageIcon } from "lucide-react"

import { BlurFade } from "@/components/ui/blur-fade"
import { LoginCover } from "@/components/workspace/login-cover"
import { LoginForm } from "@/components/workspace/login-form"
import { availableProviders, safeCallbackUrl, signInErrorMessage } from "@/lib/client/home/sign-in"

export const metadata = { title: "Sign in — Inventory Tracker" }

/** The new sign-in page (shadcn `login-02` layout). The previous one stays at /login. */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; callbackUrl?: string | string[] }>
}) {
  const params = await searchParams

  return (
    <main className="grid min-h-svh lg:grid-cols-2">
      <div className="flex flex-col gap-4 p-6 md:p-10">
        <div className="flex justify-center gap-2 md:justify-start">
          <Link href="/signin" className="flex items-center gap-2 font-medium">
            <div className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <PackageIcon className="size-4" />
            </div>
            Inventory Tracker
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center">
          <BlurFade className="w-full max-w-sm">
            <LoginForm
              error={signInErrorMessage(params.error)}
              callbackUrl={safeCallbackUrl(params.callbackUrl)}
              providers={availableProviders()}
            />
          </BlurFade>
        </div>
      </div>
      <LoginCover />
    </main>
  )
}
