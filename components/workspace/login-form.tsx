"use client"

import * as React from "react"
import { signIn } from "next-auth/react"
import { CircleAlertIcon, PackageIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Field, FieldDescription, FieldGroup } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { SIGN_IN_PROVIDERS, type SignInProviderId } from "@/lib/client/home/sign-in"
import { cn } from "@/lib/utils"

function GoogleIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true" data-icon="inline-start">
      <path
        d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z"
        fill="currentColor"
      />
    </svg>
  )
}

function MicrosoftIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21" aria-hidden="true" data-icon="inline-start">
      <path d="M1 1h9v9H1zM11 1h9v9h-9zM1 11h9v9H1zM11 11h9v9h-9z" fill="currentColor" />
    </svg>
  )
}

const ICONS: Record<SignInProviderId, () => React.ReactNode> = {
  google: GoogleIcon,
  "microsoft-entra-id": MicrosoftIcon,
}

/**
 * The shadcn `login-04` block, reduced to what this app supports: Google and Microsoft
 * sign-in. `callbackUrl` is already checked by the page (same-site paths only).
 */
export function LoginForm({
  className,
  error,
  callbackUrl,
  providers,
  ...props
}: React.ComponentProps<"div"> & {
  /** The message for the `?error=` code, if any. */
  error?: string | null
  callbackUrl: string
  /** The providers set up on this server (see `availableProviders`). */
  providers: SignInProviderId[]
}) {
  const [pending, setPending] = React.useState<SignInProviderId | null>(null)
  const offered = SIGN_IN_PROVIDERS.filter((provider) => providers.includes(provider.id))

  const start = (provider: SignInProviderId) => {
    setPending(provider)
    // On success the browser leaves for the provider; only a failure comes back here.
    signIn(provider, { callbackUrl }).catch(() => setPending(null))
  }

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card className="overflow-hidden p-0">
        <CardContent className="grid p-0 md:grid-cols-2">
          <div className="p-6 md:p-8">
            <FieldGroup>
              <div className="flex flex-col items-center gap-2 text-center">
                <div className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground md:hidden">
                  <PackageIcon className="size-5" />
                </div>
                <h1 className="text-2xl font-bold">Welcome back</h1>
                <p className="text-balance text-muted-foreground">Sign in to Inventory Tracker</p>
              </div>
              {error ? (
                <Alert variant="destructive">
                  <CircleAlertIcon />
                  <AlertTitle>Could not sign you in</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              {offered.length > 0 ? (
                <Field>
                  {offered.map((provider, index) => {
                    const Icon = ICONS[provider.id]
                    return (
                      <Button
                        key={provider.id}
                        type="button"
                        size="lg"
                        variant={index === 0 ? "default" : "outline"}
                        disabled={pending !== null}
                        onClick={() => start(provider.id)}
                      >
                        {pending === provider.id ? <Spinner data-icon="inline-start" /> : <Icon />}
                        {provider.label}
                      </Button>
                    )
                  })}
                </Field>
              ) : null}
              <FieldDescription className="text-center">
                {offered.length > 0
                  ? "Use your school or club account. New accounts start with view-only access until an admin verifies them."
                  : "Google and Microsoft sign-in are not set up on this server."}
              </FieldDescription>
            </FieldGroup>
          </div>
          <div className="relative hidden bg-muted md:block">
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-8 text-center">
              <div className="flex size-14 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <PackageIcon className="size-7" />
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xl font-semibold tracking-tight">Inventory Tracker</p>
                <p className="text-sm text-muted-foreground">Equipment &amp; events</p>
              </div>
              <p className="max-w-xs text-sm text-balance text-muted-foreground">
                Check equipment out and back in, see who has what, and find the procedure you need.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
