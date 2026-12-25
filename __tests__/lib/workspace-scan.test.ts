/** Scan page logic: scanner bursts, what a code means, who may act, camera helpers, the check-out form. */
import {
  borrowerOptions,
  buildCheckOutInput,
  CHECK_OUT_DEFAULTS,
  CheckOutFormSchema,
} from "@/lib/client/scan/checkout-form";
import {
  activeZoomPreset,
  CAMERA_PROBLEM_TEXT,
  cameraProblem,
  clampZoom,
  classifyScan,
  extractHandoverCode,
  itemActions,
  resolveEquipmentCode,
  SAME_CODE_DEDUPE_MS,
  scanBox,
  zoomPresets,
} from "@/lib/client/scan/codes";
import {
  createDedupe,
  createKeyBlocker,
  createScanBuffer,
  SCAN_BURST_GAP_MS,
  SCAN_MIN_LENGTH,
} from "@/lib/client/scan/wedge";

/** Feeds `text` then Enter, one key every `gap` ms starting at `start`; returns what each key yielded. */
function burst(buffer: ReturnType<typeof createScanBuffer>, text: string, start = 1000, gap = 10) {
  const results: (string | null)[] = [];
  let at = start;
  for (const key of [...text, "Enter"]) {
    results.push(buffer.feed(key, at));
    at += gap;
  }
  return results;
}

describe("scanner bursts", () => {
  it("uses the old station's timing", () => {
    expect(SCAN_BURST_GAP_MS).toBe(100);
    expect(SCAN_MIN_LENGTH).toBe(2);
  });

  it("yields the code on the Enter that ends a fast burst", () => {
    const results = burst(createScanBuffer(), "M-0003");
    expect(results.slice(0, -1).every((r) => r === null)).toBe(true);
    expect(results.at(-1)).toBe("M-0003");
  });

  it("does not mistake a person typing for a scanner", () => {
    // 300 ms between keys: every key starts a new code, so Enter has one character at most.
    expect(burst(createScanBuffer(), "M-0003", 1000, 300).at(-1)).toBeNull();
  });

  it("keeps only the part typed at scanner speed", () => {
    const buffer = createScanBuffer();
    buffer.feed("x", 0);
    buffer.feed("y", 500);
    expect(burst(buffer, "AB-1", 1000).at(-1)).toBe("AB-1");
  });

  it("needs at least two characters", () => {
    expect(burst(createScanBuffer(), "7").at(-1)).toBeNull();
    expect(burst(createScanBuffer(), "42").at(-1)).toBe("42");
    expect(createScanBuffer().feed("Enter", 0)).toBeNull();
  });

  it("ignores keys that are not characters, and starts clean after each code", () => {
    const buffer = createScanBuffer();
    buffer.feed("Shift", 1000);
    buffer.feed("A", 1010);
    buffer.feed("Tab", 1020);
    buffer.feed("b", 1030);
    expect(buffer.feed("Enter", 1040)).toBe("Ab");
    expect(buffer.feed("Enter", 1050)).toBeNull();
  });

  it("trims spaces a scanner adds, and drops a burst of only spaces", () => {
    expect(burst(createScanBuffer(), " CAM-01 ").at(-1)).toBe("CAM-01");
    expect(burst(createScanBuffer(), "   ").at(-1)).toBeNull();
  });

  it("can be emptied mid-burst", () => {
    const buffer = createScanBuffer();
    buffer.feed("A", 1000);
    buffer.feed("B", 1010);
    buffer.reset();
    expect(buffer.feed("Enter", 1020)).toBeNull();
  });

  it("honours custom timing", () => {
    const buffer = createScanBuffer(20, 4);
    expect(burst(buffer, "ABC", 0, 10).at(-1)).toBeNull();
    expect(burst(buffer, "ABCD", 1000, 10).at(-1)).toBe("ABCD");
    expect(burst(buffer, "ABCD", 2000, 30).at(-1)).toBeNull();
  });
});

describe("locking the keyboard", () => {
  it("blocks every key while locked", () => {
    const blocker = createKeyBlocker();
    expect(blocker.shouldBlock(true, 0)).toBe(true);
    expect(blocker.shouldBlock(true, 5000)).toBe(true);
  });

  it("also swallows the rest of a burst that began while locked", () => {
    const blocker = createKeyBlocker();
    blocker.shouldBlock(true, 1000);
    expect(blocker.shouldBlock(false, 1010)).toBe(true);
    expect(blocker.shouldBlock(false, 1090)).toBe(true);
    // A real pause ends it.
    expect(blocker.shouldBlock(false, 1300)).toBe(false);
    expect(blocker.shouldBlock(false, 1310)).toBe(false);
  });

  it("lets keys through when never locked", () => {
    expect(createKeyBlocker().shouldBlock(false, 0)).toBe(false);
  });
});

describe("repeat reads", () => {
  it("ignores the same code inside the window only", () => {
    const dedupe = createDedupe(SAME_CODE_DEDUPE_MS);
    expect(dedupe.isRepeat("CAM-01", 0)).toBe(false);
    dedupe.remember("CAM-01", 0);
    expect(dedupe.isRepeat("CAM-01", 2999)).toBe(true);
    expect(dedupe.isRepeat("LENS-01", 100)).toBe(false);
    expect(dedupe.isRepeat("CAM-01", 3000)).toBe(false);
  });

  it("restarts the window when a result is dismissed", () => {
    const dedupe = createDedupe(3000);
    dedupe.remember("CAM-01", 0);
    dedupe.extend(10_000);
    expect(dedupe.isRepeat("CAM-01", 12_000)).toBe(true);
    expect(dedupe.isRepeat("CAM-01", 13_000)).toBe(false);
    // Nothing remembered: nothing to extend.
    const empty = createDedupe(3000);
    empty.extend(0);
    expect(empty.isRepeat("CAM-01", 1)).toBe(false);
  });

  it("forgets on request, so a typed code can be repeated at once", () => {
    const dedupe = createDedupe(3000);
    dedupe.remember("CAM-01", 0);
    dedupe.forget();
    expect(dedupe.isRepeat("CAM-01", 1)).toBe(false);
  });
});

const LIST = [
  { id: 1, name: "Sony A7 IV", serial_number: "CAM-01" },
  { id: 2, name: "Rode mic", serial_number: null },
  { id: 123456, name: "Old tripod", serial_number: null },
  { id: 7, name: "Slate", serial_number: "654321" },
];

describe("what a code means", () => {
  it("resolves serials, labels, names and ids", () => {
    expect(resolveEquipmentCode(LIST, " cam-01 ")?.id).toBe(1);
    expect(resolveEquipmentCode(LIST, "EQ-2")?.id).toBe(2);
    expect(resolveEquipmentCode(LIST, "rode mic")?.id).toBe(2);
    expect(resolveEquipmentCode(LIST, "2")?.id).toBe(2);
    expect(resolveEquipmentCode(LIST, "")).toBeUndefined();
    expect(resolveEquipmentCode(LIST, "NOPE")).toBeUndefined();
  });

  it("reads the item out of a link", () => {
    expect(resolveEquipmentCode(LIST, "https://club.test/inventory?id=2")?.id).toBe(2);
    expect(resolveEquipmentCode(LIST, "https://club.test/x?eq=cam-01")?.id).toBe(1);
    expect(resolveEquipmentCode(LIST, "http://club.test/x?serial=CAM-01")?.id).toBe(1);
    expect(resolveEquipmentCode(LIST, "https://club.test/x?id=999")).toBeUndefined();
    expect(resolveEquipmentCode(LIST, "https://club.test/x")).toBeUndefined();
    expect(resolveEquipmentCode(LIST, "https://")).toBeUndefined();
  });

  it("recognises handover codes and QR payloads", () => {
    expect(extractHandoverCode("HD-482913")).toBe("HD-482913");
    expect(extractHandoverCode(" hd-482913 ")).toBe("HD-482913");
    expect(extractHandoverCode('{"type":"INVENTORY_TRACKER_HANDOVER","code":"HD-111222"}')).toBe("HD-111222");
    expect(extractHandoverCode('{"type":"HANDOVER","code":"111222"}')).toBe("HD-111222");
    expect(extractHandoverCode('{"type":"HANDOVER","code":"12"}')).toBeNull();
    expect(extractHandoverCode('{"type":"OTHER_HANDOVER","code":"HD-111222"}')).toBeNull();
    expect(extractHandoverCode('{"type":"HANDOVER"')).toBeNull();
    expect(extractHandoverCode("HD-12345")).toBeNull();
    expect(extractHandoverCode("482913")).toBeNull();
    expect(extractHandoverCode("CAM-01")).toBeNull();
  });

  it("classifies a scan", () => {
    expect(classifyScan(LIST, "  ")).toEqual({ kind: "empty" });
    expect(classifyScan(LIST, "CAM-01")).toMatchObject({ kind: "equipment", item: { id: 1 } });
    expect(classifyScan(LIST, "hd-482913")).toEqual({ kind: "handover", code: "HD-482913" });
    expect(classifyScan(LIST, " NOPE-9 ")).toEqual({ kind: "unknown", code: "NOPE-9" });
  });

  it("treats bare six digits as a handover code unless they are an item", () => {
    expect(classifyScan(LIST, "482913")).toEqual({ kind: "handover", code: "HD-482913" });
    // An item id and an item serial both win.
    expect(classifyScan(LIST, "123456")).toMatchObject({ kind: "equipment", item: { id: 123456 } });
    expect(classifyScan(LIST, "654321")).toMatchObject({ kind: "equipment", item: { id: 7 } });
  });
});

describe("who may act on a found item", () => {
  it("lets members check out what is available and return what is out", () => {
    for (const role of ["verified", "admin", "developer"] as const) {
      expect(itemActions(role, "Available")).toEqual({ canCheckOut: true, canReturn: false });
      expect(itemActions(role, "Checked Out")).toEqual({ canCheckOut: false, canReturn: true });
      expect(itemActions(role, "Maintenance")).toEqual({ canCheckOut: false, canReturn: false });
      expect(itemActions(role, "In Event (Concert)")).toEqual({ canCheckOut: false, canReturn: false });
    }
  });

  it("gives viewers nothing to press", () => {
    expect(itemActions("viewer", "Available")).toEqual({ canCheckOut: false, canReturn: false });
    expect(itemActions("viewer", "Checked Out")).toEqual({ canCheckOut: false, canReturn: false });
  });
});

describe("camera helpers", () => {
  it("tells a refused permission from a missing camera", () => {
    const denied = new Error("Permission denied");
    denied.name = "NotAllowedError";
    expect(cameraProblem(denied)).toBe("denied");
    expect(cameraProblem("NotAllowedError: Permission denied")).toBe("denied");
    expect(cameraProblem("Error getting userMedia, error = PermissionDeniedError")).toBe("denied");
    const missing = new Error("Requested device not found");
    missing.name = "NotFoundError";
    expect(cameraProblem(missing)).toBe("unavailable");
    expect(cameraProblem(undefined)).toBe("unavailable");
  });

  it("has words for every problem", () => {
    for (const problem of ["denied", "unavailable", "load"] as const) {
      expect(CAMERA_PROBLEM_TEXT[problem].title).toBeTruthy();
      expect(CAMERA_PROBLEM_TEXT[problem].description).toBeTruthy();
    }
  });

  it("offers zoom presets the lens supports", () => {
    expect(zoomPresets(null)).toEqual([]);
    expect(zoomPresets({ min: 1, max: 1, step: 0.1 })).toEqual([]);
    expect(zoomPresets({ min: 1, max: 2.5, step: 0.1 })).toEqual([1, 2]);
    expect(zoomPresets({ min: 1, max: 5, step: 0.1 })).toEqual([1, 2, 3]);
  });

  it("keeps zoom inside the lens range and finds the active preset", () => {
    const range = { min: 1, max: 2.5, step: 0.1 };
    expect(clampZoom(3, range)).toBe(2.5);
    expect(clampZoom(0.5, range)).toBe(1);
    expect(clampZoom(2, range)).toBe(2);
    expect(activeZoomPreset(2.1, [1, 2, 3])).toBe(2);
    expect(activeZoomPreset(1.5, [1, 2, 3])).toBeNull();
    expect(activeZoomPreset(1, [])).toBeNull();
  });

  it("sizes the scan area to the picture", () => {
    expect(scanBox(1000, 800)).toEqual({ width: 320, height: 200 });
    expect(scanBox(300, 200)).toEqual({ width: 255, height: 130 });
    // Tiny picture: never larger than the picture minus a margin, never under 50.
    expect(scanBox(60, 60)).toEqual({ width: 50, height: 39 });
    const tiny = scanBox(40, 40);
    expect(tiny.width).toBeLessThanOrEqual(50);
    expect(tiny.height).toBeLessThanOrEqual(50);
  });
});

describe("check-out form", () => {
  const mia = { id: 3, name: "Mia Wong", isAdmin: false };
  const ada = { id: 2, name: "Ada Lim", isAdmin: true };

  it("requires a purpose and accepts an optional date and place", () => {
    expect(CheckOutFormSchema.safeParse(CHECK_OUT_DEFAULTS).success).toBe(false);
    const empty = CheckOutFormSchema.safeParse({ ...CHECK_OUT_DEFAULTS, notes: "   " });
    expect(empty.success).toBe(false);
    if (!empty.success) expect(empty.error.issues[0].message).toBe("Say what it is for");
    expect(CheckOutFormSchema.safeParse({ ...CHECK_OUT_DEFAULTS, notes: "Shoot" }).success).toBe(true);
    expect(CheckOutFormSchema.safeParse({ notes: "Shoot", expected_return_at: "2026-12-31", checkout_location: "Hall" }).success).toBe(true);
    expect(CheckOutFormSchema.safeParse({ notes: "Shoot", expected_return_at: "not a date", checkout_location: "" }).success).toBe(false);
    // A mistyped year (the date field allows six digits) is caught here, not stored.
    expect(CheckOutFormSchema.safeParse({ notes: "Shoot", expected_return_at: "12026-03-12", checkout_location: "" }).success).toBe(false);
    expect(CheckOutFormSchema.safeParse({ notes: "Shoot", expected_return_at: "2026-13-45", checkout_location: "" }).success).toBe(false);
    expect(CheckOutFormSchema.safeParse({ ...CHECK_OUT_DEFAULTS, notes: "x".repeat(501) }).success).toBe(false);
    expect(CheckOutFormSchema.safeParse({ notes: "Shoot", expected_return_at: "", checkout_location: "x".repeat(201) }).success).toBe(false);
  });

  it("a member checks out for themselves, whatever was picked", () => {
    const input = buildCheckOutInput(mia, { id: 4, name: "Ben Koh" }, { ...CHECK_OUT_DEFAULTS, notes: " Shoot " });
    expect(input).toEqual({ checked_out_by_name: "Mia Wong", notes: "Shoot" });
  });

  it("an admin always sends the account id, their own by default", () => {
    expect(buildCheckOutInput(ada, null, { ...CHECK_OUT_DEFAULTS, notes: "Shoot" })).toEqual({
      checked_out_by_name: "Ada Lim",
      checked_out_by_id: 2,
      notes: "Shoot",
    });
    expect(buildCheckOutInput(ada, { id: 4, name: "Ben Koh" }, { ...CHECK_OUT_DEFAULTS, notes: "Shoot" })).toEqual({
      checked_out_by_name: "Ben Koh",
      checked_out_by_id: 4,
      notes: "Shoot",
    });
  });

  it("sends the date and place only when given", () => {
    const input = buildCheckOutInput(mia, null, { notes: "Shoot", expected_return_at: "2026-12-31", checkout_location: " Hall " });
    expect(input).toEqual({ checked_out_by_name: "Mia Wong", notes: "Shoot", expected_return_at: "2026-12-31", checkout_location: "Hall" });
    expect("checkout_location" in buildCheckOutInput(mia, null, { notes: "Shoot", expected_return_at: "", checkout_location: "  " })).toBe(false);
  });

  it("falls back to a generic name when the account has none", () => {
    expect(buildCheckOutInput({ id: 9, name: "  ", isAdmin: false }, null, { ...CHECK_OUT_DEFAULTS, notes: "x" }).checked_out_by_name).toBe("Member");
  });

  it("lists the admin first, then everyone else by name, once", () => {
    const options = borrowerOptions(ada, [
      { id: 3, name: "Mia Wong" },
      { id: 2, name: "Ada Lim" },
      { id: 4, name: "Ben Koh" },
      { id: 8, name: "" },
    ]);
    expect(options).toEqual([
      { id: 2, name: "Ada Lim" },
      { id: 4, name: "Ben Koh" },
      { id: 3, name: "Mia Wong" },
    ]);
    expect(borrowerOptions({ id: 2, name: "" }, [])).toEqual([{ id: 2, name: "Me" }]);
  });
});
