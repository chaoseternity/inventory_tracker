import Link from "next/link"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { initialsOf } from "@/lib/client/format"

export interface PersonRef {
  id: number
  name: string
  image?: string | null
}

/** A person's name. Admins get a link to that person's profile; everyone else sees plain text. */
export function PersonName({ person, linked }: { person: PersonRef; linked: boolean }) {
  if (!linked) return <span className="truncate">{person.name}</span>
  return (
    <Button
      variant="link"
      nativeButton={false}
      className="h-auto min-w-0 justify-start p-0 text-foreground"
      render={<Link href={`/profile?id=${person.id}`} />}
    >
      <span className="truncate">{person.name}</span>
    </Button>
  )
}

export function PersonAvatar({ person, size = "sm" }: { person: PersonRef; size?: "sm" | "default" }) {
  return (
    <Avatar size={size}>
      {person.image ? <AvatarImage src={person.image} alt="" /> : null}
      <AvatarFallback>{initialsOf(person.name)}</AvatarFallback>
    </Avatar>
  )
}

/** People in charge, as a row of chips; `empty` is shown when there is no one. */
export function PeopleChips({
  people,
  linked,
  empty,
}: {
  people: PersonRef[]
  linked: boolean
  empty: string
}) {
  if (people.length === 0) return <span className="text-sm text-muted-foreground">{empty}</span>
  return (
    <div className="flex flex-wrap gap-1.5">
      {people.map((person) =>
        linked ? (
          <Badge key={person.id} variant="secondary" render={<Link href={`/profile?id=${person.id}`} />}>
            {person.name}
          </Badge>
        ) : (
          <Badge key={person.id} variant="secondary">
            {person.name}
          </Badge>
        )
      )}
    </div>
  )
}
