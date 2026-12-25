"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { EllipsisIcon, SearchIcon, Trash2Icon, UserRoundIcon, UsersRoundIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { RoleBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import { initialsOf } from "@/lib/client/format"
import {
  changeMemberRole,
  filterMembers,
  LOCK_REASONS,
  memberLock,
  parseRoleFilter,
  planRoleChange,
  providerLabel,
  removeMember,
  ROLE_CHOICES,
  roleCounts,
  type RoleFilter,
} from "@/lib/client/people/members"
import { formatDate } from "@/lib/timezone"
import type { Role, User } from "@/lib/types"
import { ALL_ROLES, formatRole } from "@/lib/utils"

interface PendingRoleChange {
  user: User
  to: Role
  title: string
  description: string
  confirmLabel: string
}

export function MembersTable({
  users,
  viewerId,
  role,
  onRoleFilterChange,
  onChanged,
}: {
  users: User[]
  viewerId: number
  role: RoleFilter
  onRoleFilterChange: (role: RoleFilter) => void
  /** Reload the list after a role change or removal. */
  onChanged: () => Promise<unknown> | void
}) {
  const router = useRouter()
  const [query, setQuery] = React.useState("")
  const [saving, setSaving] = React.useState<number | null>(null)
  const [roleChange, setRoleChange] = React.useState<PendingRoleChange | null>(null)
  const [roleChangeOpen, setRoleChangeOpen] = React.useState(false)
  const [removing, setRemoving] = React.useState<User | null>(null)
  const [removeOpen, setRemoveOpen] = React.useState(false)

  const counts = roleCounts(users)
  const rows = filterMembers(users, { query, role })
  const filtered = query.trim() !== "" || role !== "all"

  const applyRole = async (user: User, to: Role) => {
    setSaving(user.id)
    try {
      await changeMemberRole(user.id, to)
      await onChanged()
      toast.success(`${user.name} is now ${formatRole(to)}`)
    } catch (error) {
      toast.error(errorMessage(error, "Failed to update role."))
      throw error
    } finally {
      setSaving(null)
    }
  }

  const pickRole = (user: User, to: Role) => {
    const plan = planRoleChange(user, to, viewerId)
    if (plan.kind === "unchanged") return
    if (plan.kind === "blocked") {
      toast.error(plan.reason)
      return
    }
    if (plan.kind === "apply") {
      void applyRole(user, to).catch(() => undefined)
      return
    }
    setRoleChange({ user, to, title: plan.title, description: plan.description, confirmLabel: plan.confirmLabel })
    setRoleChangeOpen(true)
  }

  const confirmRemove = async () => {
    if (!removing) return
    try {
      await removeMember(removing.id)
      await onChanged()
      toast.success(`${removing.name} was removed`)
    } catch (error) {
      toast.error(errorMessage(error, "Failed to delete user."))
      throw error
    }
  }

  const columns: DataTableColumn<User>[] = [
    {
      id: "name",
      header: "Name",
      sortValue: (user) => user.name,
      cell: (user) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar size="sm">
            {user.image ? <AvatarImage src={user.image} alt="" /> : null}
            <AvatarFallback>{initialsOf(user.name || user.email)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">
              {user.name}
              {user.id === viewerId ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
            </span>
            <span className="truncate text-xs text-muted-foreground md:hidden">{user.email}</span>
          </div>
        </div>
      ),
      className: "max-w-48 sm:max-w-none",
    },
    {
      id: "email",
      header: "Email",
      sortValue: (user) => user.email,
      cell: (user) => <span className="text-muted-foreground">{user.email}</span>,
      className: "hidden md:table-cell",
    },
    {
      id: "role",
      header: "Role",
      sortValue: (user) => ALL_ROLES.indexOf(user.role),
      cell: (user) => (
        <span className="flex items-center gap-2">
          <RoleBadge role={user.role} />
          {saving === user.id ? <Spinner /> : null}
        </span>
      ),
    },
    {
      id: "provider",
      header: "Signs in with",
      sortValue: (user) => providerLabel(user.provider),
      cell: (user) => providerLabel(user.provider),
      className: "hidden lg:table-cell",
    },
    {
      id: "joined",
      header: "Joined",
      sortValue: (user) => user.created_at,
      cell: (user) => formatDate(user.created_at),
      className: "hidden md:table-cell",
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-12",
      cell: (user) => {
        const lock = memberLock(user, viewerId)
        return (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${user.name}`} />}
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            {/* data-no-row-click: clicks in the menu must not also open the row's profile. */}
            <DropdownMenuContent align="end" className="w-auto min-w-52" data-no-row-click>
              <DropdownMenuGroup>
                <DropdownMenuItem render={<Link href={`/profile?id=${user.id}`} />}>
                  <UserRoundIcon />
                  Open profile
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              {lock ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="max-w-52 font-normal">{LOCK_REASONS[lock]}</DropdownMenuLabel>
                </DropdownMenuGroup>
              ) : (
                <>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Role</DropdownMenuLabel>
                    <DropdownMenuRadioGroup value={user.role} onValueChange={(value) => pickRole(user, value as Role)}>
                      {ROLE_CHOICES.map((choice) => (
                        <DropdownMenuRadioItem key={choice} value={choice}>
                          {formatRole(choice)}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => {
                        setRemoving(user)
                        setRemoveOpen(true)
                      }}
                    >
                      <Trash2Icon />
                      Remove member…
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  const roleItems = [
    { value: "all", label: `All roles (${counts.all})` },
    ...ALL_ROLES.map((value) => ({ value, label: `${formatRole(value)} (${counts[value]})` })),
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:max-w-xs">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Search by name or email"
            aria-label="Search members"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setQuery("")}>
                <XIcon />
              </InputGroupButton>
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        <Select value={role} onValueChange={(value) => onRoleFilterChange(parseRoleFilter(String(value)))} items={roleItems}>
          <SelectTrigger className="w-44" aria-label="Filter by role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {roleItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(user) => String(user.id)}
        onRowClick={(user) => router.push(`/profile?id=${user.id}`)}
        initialSort={{ columnId: "name", direction: "asc" }}
        noun={["member", "members"]}
        empty={
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UsersRoundIcon />
              </EmptyMedia>
              <EmptyTitle>{filtered ? "No members match" : "No members yet"}</EmptyTitle>
              <EmptyDescription>
                {filtered
                  ? "Nobody matches this search and role filter."
                  : "People appear here the first time they sign in."}
              </EmptyDescription>
            </EmptyHeader>
            {filtered ? (
              <EmptyContent>
                <Button
                  variant="outline"
                  onClick={() => {
                    setQuery("")
                    onRoleFilterChange("all")
                  }}
                >
                  Clear filters
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        }
      />

      <p className="text-sm text-muted-foreground">
        Role changes take effect on the person&apos;s next page load. Your own account and developer accounts cannot be
        changed here.
      </p>

      <ConfirmDialog
        open={roleChangeOpen}
        onOpenChange={setRoleChangeOpen}
        title={roleChange?.title ?? ""}
        description={roleChange?.description}
        confirmLabel={roleChange?.confirmLabel ?? "Change role"}
        onConfirm={() => (roleChange ? applyRole(roleChange.user, roleChange.to) : undefined)}
      />

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        destructive
        title={`Remove ${removing?.name ?? "this member"}?`}
        description="Their account is deleted and their upcoming reservations are cancelled. Their past loans stay in the history. This cannot be undone."
        confirmLabel="Remove member"
        onConfirm={confirmRemove}
      />
    </div>
  )
}
