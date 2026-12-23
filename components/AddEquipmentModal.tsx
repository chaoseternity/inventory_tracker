"use client";

import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { ShelfLocationModal } from "@/components/ShelfLocationModal";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TagMultiSelect } from "@/components/TagMultiSelect";
import type { Tag } from "@/lib/types";
import { readErrorMessage, networkErrorMessage } from "@/lib/fetch-error";

const AddSchema = z.object({
  name: z.string().min(1),
  tags: z.array(z.string().min(1)).min(1, "Please select at least one tag"),
  description: z.string().optional(),
  serial_number: z.string().optional(),
  condition: z.enum(["Working", "Impaired", "Broken", "Missing", "Retired"]),
  location: z.string().trim().min(1, "Please select a shelf location"),
  status: z.enum(["Available", "Unavailable (In Repairs)", "Unavailable (Broken)", "Unavailable (Missing)", "Unavailable (Retired)"]),
});

type AddFormValues = z.infer<typeof AddSchema>;

interface AddEquipmentModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void | Promise<void>;
}

export function AddEquipmentModal({ open, onClose, onCreated }: AddEquipmentModalProps) {
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/tags")
      .then((r) => (r.ok ? r.json() : []))
      .then((data: unknown) => {
        if (!cancelled && Array.isArray(data)) setAvailableTags((data as Tag[]).map((t) => t.name));
      })
      .catch(() => {
        /* tag suggestions are optional */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [shelfPickerOpen, setShelfPickerOpen] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<AddFormValues, unknown, AddFormValues>({
    resolver: zodResolver(AddSchema) as import("react-hook-form").Resolver<AddFormValues>,
    defaultValues: { condition: "Working", status: "Available", location: "", tags: [] },
  });

  const watchedTags = useWatch({ control, name: "tags" }) ?? [];
  const watchedCondition = useWatch({ control, name: "condition" }) ?? "Working";
  const watchedStatus = useWatch({ control, name: "status" }) ?? "Available";
  const watchedLocation = useWatch({ control, name: "location" }) ?? "";

  // When condition changes, automatically handle statuses
  const handleConditionChange = (c: AddFormValues["condition"]) => {
    setValue("condition", c, { shouldValidate: true, shouldDirty: true });
    if (c === "Missing") {
      setValue("status", "Unavailable (Missing)", { shouldValidate: true, shouldDirty: true });
    } else if (c === "Retired") {
      setValue("status", "Unavailable (Retired)", { shouldValidate: true, shouldDirty: true });
    } else if (c === "Broken") {
      if (watchedStatus !== "Unavailable (In Repairs)") {
        setValue("status", "Unavailable (Broken)", { shouldValidate: true, shouldDirty: true });
      }
    } else if (
      watchedStatus === "Unavailable (Broken)" ||
      watchedStatus === "Unavailable (Missing)" ||
      watchedStatus === "Unavailable (Retired)"
    ) {
      setValue("status", "Available", { shouldValidate: true, shouldDirty: true });
    } else if (watchedStatus === "Unavailable (In Repairs)" && c === "Working") {
      setValue("status", "Available", { shouldValidate: true, shouldDirty: true });
    }
  };

  const handleStatusChange = (s: AddFormValues["status"]) => {
    setValue("status", s, { shouldValidate: true, shouldDirty: true });
    if (s === "Unavailable (Missing)") {
      setValue("condition", "Missing", { shouldValidate: true, shouldDirty: true });
    } else if (s === "Unavailable (Retired)") {
      setValue("condition", "Retired", { shouldValidate: true, shouldDirty: true });
    } else if (watchedCondition === "Missing" || watchedCondition === "Retired") {
      setValue("condition", "Working", { shouldValidate: true, shouldDirty: true });
    }
  };

  // Determine allowed status options:
  // - If condition is Missing: only 'Unavailable (Missing)'
  // - If condition is Retired: only 'Unavailable (Retired)'
  // - If condition is Broken: 'Unavailable (Broken)', 'Unavailable (In Repairs)'
  // - If condition is Impaired: 'Available', 'Unavailable (In Repairs)', 'Unavailable (Missing)'
  // - If condition is Working: 'Available', 'Unavailable (Missing)'
  // ("Checked Out" / "In Event" are derived from checkouts/events and can't be picked.)
  const statusOptions: AddFormValues["status"][] =
    watchedCondition === "Missing"
      ? ["Unavailable (Missing)"]
      : watchedCondition === "Retired"
      ? ["Unavailable (Retired)"]
      : watchedCondition === "Broken"
      ? ["Unavailable (Broken)", "Unavailable (In Repairs)"]
      : watchedCondition === "Impaired"
      ? ["Available", "Unavailable (In Repairs)", "Unavailable (Missing)"]
      : ["Available", "Unavailable (Missing)"];

  async function onSubmit(data: AddFormValues) {
    setSubmitError(null);
    try {
      const res = await fetch("/api/equipment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        setSubmitError(await readErrorMessage(res, "Failed to create equipment"));
        return;
      }
      reset({ condition: "Working", status: "Available", location: "", tags: [] });
      await onCreated();
      onClose();
    } catch (err) {
      setSubmitError(networkErrorMessage(err));
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto w-[95vw]">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">Add New Equipment</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5 py-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1">
              <Label htmlFor="new-name">Name *</Label>
              <Input id="new-name" {...register("name")} />
              {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
            </div>
            <div className="space-y-1">
              <Label>Tags *</Label>
              <TagMultiSelect
                value={watchedTags}
                onChange={(tags) => setValue("tags", tags, { shouldValidate: true })}
                available={availableTags}
                placeholder="Search tags…"
              />
              {errors.tags && <p className="text-xs text-destructive">{errors.tags.message}</p>}
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="new-desc">Description</Label>
              <Input id="new-desc" {...register("description")} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="new-serial">Equipment ID</Label>
              <Input id="new-serial" placeholder="e.g. A-B-C-1" {...register("serial_number")} />
            </div>
            <div className="space-y-1">
              <Label>Condition *</Label>
              <Select value={watchedCondition} onValueChange={(v) => handleConditionChange(v as AddFormValues["condition"])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["Working", "Impaired", "Broken", "Missing", "Retired"].map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Shelf Location *</Label>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShelfPickerOpen(true)}
                className="w-full justify-start gap-2 font-normal text-sm h-9"
              >
                <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span className={watchedLocation ? "text-foreground truncate" : "text-muted-foreground truncate"}>
                  {watchedLocation || "Select shelf on diagram..."}
                </span>
              </Button>
              {errors.location && <p className="text-xs text-destructive">{errors.location.message}</p>}
            </div>
            <div className="space-y-1">
              <Label>Status *</Label>
              <Select
                value={watchedStatus}
                onValueChange={(v) => handleStatusChange(v as AddFormValues["status"])}
                disabled={watchedCondition === "Missing" || watchedCondition === "Retired"}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {statusOptions.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {submitError && (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          )}
          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? "Creating…" : "Create Equipment"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>

    <ShelfLocationModal
      open={shelfPickerOpen}
      onOpenChange={setShelfPickerOpen}
      mode="pick"
      location={watchedLocation}
      onSelectShelf={(fullLocation) => {
        setValue("location", fullLocation, { shouldValidate: true });
      }}
    />
    </>
  );
}
