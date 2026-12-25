"use client"

import { BookOpenTextIcon, CalendarDaysIcon, ClipboardCheckIcon, PackageCheckIcon, ScanBarcodeIcon } from "lucide-react"

import { AnimatedList } from "@/components/ui/animated-list"
import { AuroraText } from "@/components/ui/aurora-text"
import { FlickeringGrid } from "@/components/ui/flickering-grid"
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item"

/** What the app does, as a looping list. Illustration only: none of this is live data. */
const HIGHLIGHTS = [
  { icon: ScanBarcodeIcon, title: "Scan to check out", detail: "A member barcode, then the items. Done in seconds." },
  { icon: PackageCheckIcon, title: "Know who has what", detail: "Every loan with its due date, and reminders when late." },
  { icon: CalendarDaysIcon, title: "Plan events and crew", detail: "Reserve equipment and invite the people you need." },
  { icon: ClipboardCheckIcon, title: "Audit the room", detail: "Count what is on the shelves from a phone or laptop." },
  { icon: BookOpenTextIcon, title: "Find the procedure", detail: "SOPs, and an assistant that answers from them." },
]

/**
 * The cover of the shadcn `login-02` block, filled with Magic UI pieces instead of a picture.
 * Always dark, whatever the theme. Decorative: hidden from assistive technology.
 */
export function LoginCover() {
  return (
    <div aria-hidden className="dark relative hidden overflow-hidden bg-background text-foreground lg:block">
      <FlickeringGrid
        className="absolute inset-0 size-full mask-[radial-gradient(ellipse_at_center,black,transparent_85%)]"
        squareSize={4}
        gridGap={6}
        color="#818cf8"
        maxOpacity={0.4}
        flickerChance={0.12}
      />
      <div className="relative flex h-full flex-col justify-center gap-10 p-12 xl:p-16">
        <p className="max-w-md font-heading text-4xl leading-tight font-semibold tracking-tight text-balance xl:text-5xl">
          Every camera, cable and card, <AuroraText>accounted for</AuroraText>.
        </p>
        <div className="relative h-80 max-w-md overflow-hidden mask-[linear-gradient(to_bottom,black_70%,transparent)]">
          <AnimatedList delay={2200}>
            {HIGHLIGHTS.map((highlight) => (
              <Item key={highlight.title} variant="outline" className="bg-card/80 backdrop-blur-sm">
                <ItemMedia variant="icon">
                  <highlight.icon />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{highlight.title}</ItemTitle>
                  <ItemDescription>{highlight.detail}</ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </AnimatedList>
        </div>
      </div>
    </div>
  )
}
