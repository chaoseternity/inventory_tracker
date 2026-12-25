import { StatusBadge, type Tone } from "@/components/workspace/status"
import { sectionLabel } from "@/lib/client/resources/resources"
import type { EventSection } from "@/lib/types"

const SECTION_TONE: Record<EventSection, Tone> = { photo: "blue", video: "violet", av: "green" }

/** Which section a file belongs to. The dot colour is a second cue; the label always says it. */
export function SectionBadge({ section }: { section: EventSection }) {
  return <StatusBadge tone={SECTION_TONE[section] ?? "gray"}>{sectionLabel(section)}</StatusBadge>
}
