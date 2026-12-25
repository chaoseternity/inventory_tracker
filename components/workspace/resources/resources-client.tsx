"use client"

import * as React from "react"
import Link from "next/link"
import useSWR from "swr"
import {
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FolderArchiveIcon,
  InfoIcon,
  PencilIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { Page, PageHeader } from "@/components/workspace/page"
import { ResourceFormDialog } from "@/components/workspace/resources/resource-form-dialog"
import { ResourceSheet } from "@/components/workspace/resources/resource-sheet"
import { SectionBadge } from "@/components/workspace/resources/section-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, errorMessage, fetcher } from "@/lib/client/api"
import { formatFileSize } from "@/lib/client/format"
import {
  canModifyResource,
  canUploadResources,
  countBySection,
  fileTypeLabel,
  filterResources,
  isPreviewable,
  resourceFileUrl,
  RESOURCES_KEY,
  SECTIONS,
  sectionLabel,
  sortDate,
  type SectionFilter,
} from "@/lib/client/resources/resources"
import { formatDate } from "@/lib/timezone"
import type { ResourceItem, Role } from "@/lib/types"

/** The resource bank: every shared file in one list, by section, with search. */
export function ResourcesClient({
  initialResources,
  role,
  userId,
  isAdmin,
}: {
  initialResources: ResourceItem[]
  role: Role
  userId: number | null
  isAdmin: boolean
}) {
  const { data, mutate } = useSWR<ResourceItem[]>(RESOURCES_KEY, fetcher, { fallbackData: initialResources })
  const resources = Array.isArray(data) ? data : initialResources
  const [section, setSection] = React.useState<SectionFilter>("all")
  const [query, setQuery] = React.useState("")
  const [uploadOpen, setUploadOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<ResourceItem | null>(null)
  const [editOpen, setEditOpen] = React.useState(false)
  const [peek, setPeek] = React.useState<ResourceItem | null>(null)
  const [peekOpen, setPeekOpen] = React.useState(false)
  const [deleting, setDeleting] = React.useState<ResourceItem | null>(null)

  const canUpload = canUploadResources(role)
  const counts = React.useMemo(() => countBySection(resources), [resources])
  const visible = React.useMemo(() => filterResources(resources, section, query), [resources, section, query])
  const filtering = query.trim() !== "" || section !== "all"
  // The open sheet follows the list, so an edit shows up in it straight away.
  const peeked = peek ? (resources.find((r) => r.id === peek.id) ?? peek) : null

  const openPeek = (item: ResourceItem) => {
    setPeek(item)
    setPeekOpen(true)
  }
  const openEdit = (item: ResourceItem) => {
    setEditing(item)
    setEditOpen(true)
  }

  const remove = async () => {
    if (!deleting) return
    try {
      await api(`${RESOURCES_KEY}/${deleting.id}`, { method: "DELETE" })
    } catch (error) {
      toast.error(errorMessage(error, "Failed to delete resource."))
      throw error
    }
    toast.success(`Deleted “${deleting.title}”`)
    setPeekOpen(false)
    await mutate()
  }

  const columns: DataTableColumn<ResourceItem>[] = [
    {
      id: "title",
      header: "Name",
      sortValue: (item) => item.title,
      cell: (item) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <Button
            variant="link"
            className="h-auto justify-start p-0 text-left font-medium text-wrap whitespace-normal text-foreground"
            onClick={() => openPeek(item)}
          >
            {item.title}
          </Button>
          <span className="max-w-[60vw] truncate text-xs text-muted-foreground md:max-w-xs">{item.file_name}</span>
          <span className="text-xs text-muted-foreground md:hidden">
            {fileTypeLabel(item.file_name)} · {formatFileSize(item.file_size)} · {sectionLabel(item.section)}
          </span>
        </div>
      ),
    },
    {
      id: "section",
      header: "Section",
      sortValue: (item) => item.section,
      className: "hidden md:table-cell",
      cell: (item) => <SectionBadge section={item.section} />,
    },
    {
      id: "type",
      header: "Type",
      sortValue: (item) => fileTypeLabel(item.file_name),
      className: "hidden md:table-cell",
      cell: (item) => <Badge variant="secondary">{fileTypeLabel(item.file_name)}</Badge>,
    },
    {
      id: "size",
      header: "Size",
      align: "right",
      sortValue: (item) => item.file_size,
      className: "hidden md:table-cell",
      cell: (item) => <span className="tabular-nums">{formatFileSize(item.file_size)}</span>,
    },
    {
      id: "date",
      header: "Session / added",
      sortValue: (item) => sortDate(item),
      className: "hidden lg:table-cell",
      cell: (item) => (
        <span className="whitespace-nowrap">
          {item.session_date ? `Session ${formatDate(item.session_date)}` : `Added ${formatDate(item.created_at)}`}
        </span>
      ),
    },
    {
      id: "uploader",
      header: "Uploaded by",
      sortValue: (item) => item.uploaded_by_name ?? "",
      className: "hidden xl:table-cell",
      cell: (item) =>
        item.uploaded_by_name ? (
          isAdmin && item.uploaded_by ? (
            <Link href={`/profile?id=${item.uploaded_by}`} className="underline-offset-4 hover:underline">
              {item.uploaded_by_name}
            </Link>
          ) : (
            item.uploaded_by_name
          )
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-px",
      cell: (item) => {
        const editable = canModifyResource(role, userId, item)
        return (
          <div className="flex items-center justify-end gap-1">
            {isPreviewable(item) ? (
              <Button
                variant="ghost"
                size="icon-sm"
                className="hidden sm:inline-flex"
                aria-label={`Open ${item.title} in the browser`}
                nativeButton={false}
                render={<a href={resourceFileUrl(item.id)} target="_blank" rel="noopener noreferrer" />}
              >
                <ExternalLinkIcon />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Download ${item.title}`}
              nativeButton={false}
              render={<a href={resourceFileUrl(item.id, { download: true })} download />}
            >
              <DownloadIcon />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon-sm" aria-label={`More actions for ${item.title}`} />}
              >
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => openPeek(item)}>
                    <InfoIcon />
                    Details
                  </DropdownMenuItem>
                  {isPreviewable(item) ? (
                    <DropdownMenuItem
                      render={<a href={resourceFileUrl(item.id)} target="_blank" rel="noopener noreferrer" />}
                    >
                      <ExternalLinkIcon />
                      Open in browser
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem render={<a href={resourceFileUrl(item.id, { download: true })} download />}>
                    <DownloadIcon />
                    Download
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                {editable ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem onClick={() => openEdit(item)}>
                        <PencilIcon />
                        Edit details
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onClick={() => setDeleting(item)}>
                        <Trash2Icon />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      },
    },
  ]

  return (
    <Page>
      <PageHeader
        title="Resources"
        description="Slides, handouts and reference files shared by the Photo, Video and AV sections"
        actions={
          canUpload ? (
            <Button onClick={() => setUploadOpen(true)}>
              <UploadIcon data-icon="inline-start" />
              Upload file
            </Button>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={section} onValueChange={(value) => setSection(value as SectionFilter)} className="max-w-full">
          <TabsList aria-label="Section">
            <TabsTrigger value="all" className="px-2.5">
              All
              <Badge variant="secondary">{counts.all}</Badge>
            </TabsTrigger>
            {SECTIONS.map((s) => (
              <TabsTrigger key={s.id} value={s.id} className="px-2.5" aria-label={s.fullName}>
                {s.label}
                <Badge variant="secondary">{counts[s.id]}</Badge>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <InputGroup className="w-full sm:w-72">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search files"
            placeholder="Search title, notes, file name"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
      </div>

      {resources.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderArchiveIcon />
            </EmptyMedia>
            <EmptyTitle>No files yet</EmptyTitle>
            <EmptyDescription>
              {canUpload
                ? "Upload training slides, PDFs or session handouts for members to open and download."
                : "Nothing has been shared yet. Verified members and admins can upload files."}
            </EmptyDescription>
          </EmptyHeader>
          {canUpload ? (
            <EmptyContent>
              <Button onClick={() => setUploadOpen(true)}>
                <UploadIcon data-icon="inline-start" />
                Upload the first file
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <DataTable
          columns={columns}
          rows={visible}
          getRowId={(item) => String(item.id)}
          onRowClick={openPeek}
          noun={["file", "files"]}
          empty={
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No files match</EmptyTitle>
                <EmptyDescription>
                  {query.trim()
                    ? "Try another word, or look in all sections."
                    : `Nothing has been shared in ${section === "all" ? "any section" : sectionLabel(section)} yet.`}
                </EmptyDescription>
              </EmptyHeader>
              {filtering ? (
                <EmptyContent>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setQuery("")
                      setSection("all")
                    }}
                  >
                    Show all files
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          }
        />
      )}

      <ResourceFormDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        defaultSection={section}
        onSaved={async () => {
          await mutate()
        }}
      />
      <ResourceFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        item={editing}
        defaultSection={section}
        onSaved={async () => {
          await mutate()
        }}
      />
      <ResourceSheet
        open={peekOpen}
        onOpenChange={setPeekOpen}
        item={peeked}
        canModify={peeked ? canModifyResource(role, userId, peeked) : false}
        showProfileLink={isAdmin}
        onEdit={() => peeked && openEdit(peeked)}
        onDelete={() => peeked && setDeleting(peeked)}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null)
        }}
        title={deleting ? `Delete “${deleting.title}”?` : "Delete this file?"}
        description={
          deleting
            ? `${deleting.file_name} is removed from storage for everyone. This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete file"
        destructive
        onConfirm={remove}
      />
    </Page>
  )
}
