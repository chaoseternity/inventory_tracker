/**
 * Unit tests for the dependency-free helpers added with the backend fixes:
 * equipment code resolution, import row matching, spreadsheet round trip, sign-in allow-list,
 * the cron trigger plan and stored-file caching.
 */
import {
  findEquipmentByCode,
  parseEquipmentLabelId,
  parseNumericEquipmentId,
  equipmentLabelCode,
} from "@/lib/equipment-code";
import { createImportMatcher, matchImportRows } from "@/lib/import-match";
import { generateEquipmentExcel, parseEquipmentExcel, UNTAGGED_MARKER } from "@/lib/excel";
import { getAllowedEmailDomains, isAllowedSignInEmail } from "@/lib/signin-policy";
import { planReminderCronRequest, REMINDER_CRON_PATH } from "@/lib/cron-trigger";
import { buildStoredFileResponse } from "@/lib/file-response";
import * as XLSX from "xlsx";
import type { Equipment } from "@/lib/types";

describe("equipment codes", () => {
  const list = [
    { id: 1, name: "Tripod", serial_number: null },
    { id: 2, name: "Camera", serial_number: "CAM-01" },
    { id: 3, name: "12", serial_number: null }, // an item whose NAME is a number
    { id: 4, name: "Mic", serial_number: "3" }, // an item whose SERIAL is a number
    { id: 12, name: "Light", serial_number: null },
    { id: 5, name: "Odd one", serial_number: "EQ-2" }, // a serial that looks like a label
  ];

  test("parses EQ-<id> labels and nothing else", () => {
    expect(parseEquipmentLabelId("EQ-12")).toBe(12);
    expect(parseEquipmentLabelId(" eq-007 ")).toBe(7);
    expect(parseEquipmentLabelId("EQ-0")).toBeNull();
    expect(parseEquipmentLabelId("EQ-")).toBeNull();
    expect(parseEquipmentLabelId("EQ-1a")).toBeNull();
    expect(parseEquipmentLabelId("12")).toBeNull();
    expect(parseEquipmentLabelId(null)).toBeNull();
    expect(parseNumericEquipmentId("12")).toBe(12);
    expect(parseNumericEquipmentId("EQ-12")).toBeNull();
    expect(parseNumericEquipmentId("-3")).toBeNull();
  });

  test("the label code and the parser agree", () => {
    expect(equipmentLabelCode({ id: 9, serial_number: null })).toBe("EQ-9");
    expect(equipmentLabelCode({ id: 9, serial_number: "  " })).toBe("EQ-9");
    expect(equipmentLabelCode({ id: 9, serial_number: "CAM-01" })).toBe("CAM-01");
    expect(parseEquipmentLabelId(equipmentLabelCode({ id: 9 }))).toBe(9);
  });

  test("a printed EQ-<id> label finds the item that has no serial", () => {
    expect(findEquipmentByCode(list, "EQ-1")?.id).toBe(1);
    expect(findEquipmentByCode(list, "eq-12")?.id).toBe(12);
    expect(findEquipmentByCode(list, "EQ-999")).toBeUndefined();
  });

  test("priority: serial, then label, then name, then bare id", () => {
    // "EQ-2" is the serial of item 5, so it is not read as "item 2".
    expect(findEquipmentByCode(list, "EQ-2")?.id).toBe(5);
    // "3" is the serial of item 4, so it is not read as "item 3".
    expect(findEquipmentByCode(list, "3")?.id).toBe(4);
    // "12" is the name of item 3, so it is not read as "item 12".
    expect(findEquipmentByCode(list, "12")?.id).toBe(3);
    // A bare number with no serial/name match is a database id.
    expect(findEquipmentByCode(list, "2")?.id).toBe(2);
    expect(findEquipmentByCode(list, "cam-01")?.id).toBe(2);
    expect(findEquipmentByCode(list, "  tripod ")?.id).toBe(1);
    expect(findEquipmentByCode(list, "")).toBeUndefined();
    expect(findEquipmentByCode(list, null)).toBeUndefined();
  });
});

describe("import row matching", () => {
  const existing = [
    { id: 1, name: "Tripod", serial_number: null },
    { id: 2, name: "Tripod", serial_number: null },
    { id: 3, name: "Tripod", serial_number: "TR-03" },
    { id: 4, name: "Camera", serial_number: "CAM-01" },
  ];

  test("rows with a serial match by serial only", () => {
    const [a, b] = matchImportRows(
      [
        { name: "Renamed camera", serial_number: "cam-01" },
        { name: "Camera", serial_number: "CAM-99" },
      ],
      existing
    );
    expect(a).toMatchObject({ id: 4, by: "serial" });
    // Same name as an existing item, but a serial nobody has: a new item, not an update.
    expect(b).toMatchObject({ id: null, by: "new" });
  });

  test("same-name rows without a serial are paired with DIFFERENT items, extras are new", () => {
    const rows = Array.from({ length: 4 }, () => ({ name: "tripod" }));
    const matches = matchImportRows(rows, existing);
    // Items without a serial first (1, 2), then the one with a serial (3), then a new item.
    expect(matches.map((m) => m.id)).toEqual([1, 2, 3, null]);
    expect(matches[0].sameNameCount).toBe(3);
    expect(new Set(matches.map((m) => m.id).filter(Boolean)).size).toBe(3);
  });

  test("an item taken by its serial is not taken again by name", () => {
    const matches = matchImportRows(
      [{ name: "Tripod", serial_number: "TR-03" }, { name: "Tripod" }, { name: "Tripod" }, { name: "Tripod" }],
      existing
    );
    expect(matches.map((m) => m.id)).toEqual([3, 1, 2, null]);
  });

  test("the dialog's pairing (match_id) is honoured, including 'new'", () => {
    const matcher = createImportMatcher(existing);
    expect(matcher.match({ name: "Tripod", match_id: 2 }).id).toBe(2);
    expect(matcher.match({ name: "Tripod", match_id: null })).toMatchObject({ id: null, by: "new" });
    // An invalid hint (wrong name / already taken) falls back to the normal rule.
    expect(matcher.match({ name: "Tripod", match_id: 4 }).id).toBe(1);
    expect(matcher.match({ name: "Tripod", match_id: 2 }).id).toBe(3);
  });

  test("items created during the import are not matched by later same-name rows", () => {
    const matcher = createImportMatcher([]);
    expect(matcher.match({ name: "Light" }).id).toBeNull();
    matcher.register({ id: 10, name: "Light", serial_number: "L-1" });
    expect(matcher.match({ name: "Light" }).id).toBeNull();
    // ...but a later row with the same serial does refer to it.
    expect(matcher.match({ name: "Light", serial_number: "l-1" }).id).toBe(10);
  });
});

describe("spreadsheet round trip", () => {
  const eq = (id: number, name: string, tags: string[], extra: Partial<Equipment> = {}): Equipment =>
    ({
      id,
      name,
      tags,
      description: null,
      serial_number: `SN-${id}`,
      condition: "Working",
      location: "Shelf A",
      status: "Available",
      created_at: "",
      updated_at: "",
      ...extra,
    }) as Equipment;

  function sheet(rows: string[][]): Uint8Array {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Equipment");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Uint8Array;
  }

  test("untagged items stay untagged after export -> import", () => {
    const exported = generateEquipmentExcel([
      eq(1, "Camera", ["Video"]),
      eq(2, "Lens", ["Video"]),
      eq(3, "Loose cable", []),
      eq(4, "Spare battery", []),
    ]);
    const parsed = parseEquipmentExcel(exported);
    const byName = Object.fromEntries(parsed.map((p) => [p.name, p]));
    expect(byName["Camera"].tags).toEqual(["Video"]);
    expect(byName["Lens"].tags).toEqual(["Video"]);
    // Before the fix both of these inherited "Video" from the group above.
    expect(byName["Loose cable"].tags).toEqual([]);
    expect(byName["Spare battery"].tags).toEqual([]);
    // "No tags" was stated explicitly, so it is not a blank field.
    expect(byName["Loose cable"].blank_fields ?? []).not.toContain("tags");
  });

  test("the untagged marker is written once, at the start of the untagged group", () => {
    const exported = generateEquipmentExcel([eq(1, "Camera", ["Video"]), eq(2, "A", []), eq(3, "B", [])]);
    const wb = XLSX.read(exported, { type: "array" });
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
    expect(rows.map((r) => r[0])).toEqual(["Tag", "Video", UNTAGGED_MARKER, ""]);
  });

  test("blank cells are reported so an import can leave existing data alone", () => {
    const parsed = parseEquipmentExcel(
      sheet([
        ["Tag", "ID", "Name", "Description", "Condition", "Location"],
        ["Video", "CAM-01", "Camera", "4K body", "Impaired", "Shelf B"],
        ["", "CAM-02", "", "", "", ""],
      ])
    );
    expect(parsed[0].blank_fields).toBeUndefined();
    expect(parsed[1]).toMatchObject({ name: "CAM-02", condition: "Working", location: "Media Room", tags: ["Video"] });
    expect(parsed[1].blank_fields).toEqual(["name", "description", "condition", "location"]);
  });

  test("a sheet with no Tag column says nothing about tags (and does not tag items with their name)", () => {
    const parsed = parseEquipmentExcel(
      sheet([
        ["Name", "ID"],
        ["Camera", "CAM-01"],
        ["Tripod", ""],
      ])
    );
    expect(parsed.map((p) => p.name)).toEqual(["Camera", "Tripod"]);
    expect(parsed.map((p) => p.serial_number)).toEqual(["CAM-01", null]);
    // Before the fix the Name column was also read as the Tag column: tags were ["Camera"].
    expect(parsed.map((p) => p.tags)).toEqual([[], []]);
    expect(parsed[0].blank_fields).toEqual(expect.arrayContaining(["tags", "description", "condition", "location"]));
  });

  test("a header-less sheet in the template's column order still works", () => {
    const parsed = parseEquipmentExcel(
      sheet([
        ["anything", "goes", "here", "", "", ""],
        ["Audio", "MIC-01", "Shotgun mic", "With windshield", "Working", "Shelf C"],
      ])
    );
    expect(parsed[0]).toMatchObject({
      tags: ["Audio"],
      serial_number: "MIC-01",
      name: "Shotgun mic",
      description: "With windshield",
      location: "Shelf C",
    });
  });
});

describe("sign-in allow-list", () => {
  const saved = { domains: process.env.ALLOWED_EMAIL_DOMAINS, devs: process.env.DEVELOPER_EMAILS };
  afterEach(() => {
    if (saved.domains === undefined) delete process.env.ALLOWED_EMAIL_DOMAINS;
    else process.env.ALLOWED_EMAIL_DOMAINS = saved.domains;
    if (saved.devs === undefined) delete process.env.DEVELOPER_EMAILS;
    else process.env.DEVELOPER_EMAILS = saved.devs;
  });

  test("unset means everyone may sign in (original behaviour)", () => {
    delete process.env.ALLOWED_EMAIL_DOMAINS;
    expect(getAllowedEmailDomains()).toEqual([]);
    expect(isAllowedSignInEmail("anyone@gmail.com")).toBe(true);
    process.env.ALLOWED_EMAIL_DOMAINS = "  , ";
    expect(isAllowedSignInEmail("anyone@gmail.com")).toBe(true);
  });

  test("only exact listed domains are admitted", () => {
    process.env.ALLOWED_EMAIL_DOMAINS = "School.edu.sg, @club.example";
    delete process.env.DEVELOPER_EMAILS;
    expect(getAllowedEmailDomains()).toEqual(["school.edu.sg", "club.example"]);
    expect(isAllowedSignInEmail("Student@SCHOOL.edu.sg")).toBe(true);
    expect(isAllowedSignInEmail("member@club.example")).toBe(true);
    expect(isAllowedSignInEmail("stranger@gmail.com")).toBe(false);
    // Look-alike domains must not get in.
    expect(isAllowedSignInEmail("a@evil-school.edu.sg")).toBe(false);
    expect(isAllowedSignInEmail("a@school.edu.sg.attacker.com")).toBe(false);
    expect(isAllowedSignInEmail("a@sub.school.edu.sg")).toBe(false);
    expect(isAllowedSignInEmail("school.edu.sg")).toBe(false);
    expect(isAllowedSignInEmail("x@school.edu.sg@gmail.com")).toBe(false);
  });

  test("configured developers are never locked out", () => {
    process.env.ALLOWED_EMAIL_DOMAINS = "school.edu.sg";
    process.env.DEVELOPER_EMAILS = "Maintainer@gmail.com";
    expect(isAllowedSignInEmail("maintainer@gmail.com")).toBe(true);
    expect(isAllowedSignInEmail("other@gmail.com")).toBe(false);
  });
});

describe("cron trigger plan", () => {
  test("refuses without a secret or a site address, with a reason an operator can act on", () => {
    expect(planReminderCronRequest({ AUTH_URL: "https://club.example" })).toMatchObject({ ok: false });
    expect(planReminderCronRequest({ CRON_SECRET: "  ", AUTH_URL: "https://club.example" })).toMatchObject({ ok: false });
    const noUrl = planReminderCronRequest({ CRON_SECRET: "s3cret" });
    expect(noUrl.ok).toBe(false);
    if (!noUrl.ok) expect(noUrl.reason).toMatch(/AUTH_URL/);
    expect(planReminderCronRequest({ CRON_SECRET: "s3cret", AUTH_URL: "not a url" }).ok).toBe(false);
  });

  test("targets the reminders endpoint on the site's own origin with the bearer secret", () => {
    const plan = planReminderCronRequest({ CRON_SECRET: " s3cret ", AUTH_URL: "https://club.example/some/path?x=1" });
    expect(plan).toEqual({
      ok: true,
      url: `https://club.example${REMINDER_CRON_PATH}`,
      headers: { authorization: "Bearer s3cret", "user-agent": "inventory-tracker-cron" },
    });
    expect(planReminderCronRequest({ CRON_SECRET: "s", NEXTAUTH_URL: "http://localhost:3000" })).toMatchObject({
      ok: true,
      url: "http://localhost:3000/api/cron/reminders",
    });
  });
});

describe("stored file responses", () => {
  const stored = () => ({
    body: new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
    contentType: "application/pdf",
    size: 3,
    etag: '"abc123"',
  });

  test("files are revalidated on every view instead of cached for an hour", async () => {
    const res = buildStoredFileResponse({ stored: stored(), fileName: "sop.pdf", forceDownload: false });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(res.headers.get("ETag")).toBe('"abc123"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  test("an unchanged file is answered with 304 and no body", async () => {
    for (const header of ['"abc123"', 'W/"abc123"', '"other", "abc123"', "*"]) {
      const res = buildStoredFileResponse({
        stored: stored(),
        fileName: "sop.pdf",
        forceDownload: false,
        ifNoneMatch: header,
      });
      expect(res.status).toBe(304);
      expect((await res.arrayBuffer()).byteLength).toBe(0);
      expect(res.headers.get("ETag")).toBe('"abc123"');
    }
  });

  test("a replaced file (different ETag) is sent in full", () => {
    const res = buildStoredFileResponse({
      stored: stored(),
      fileName: "sop.pdf",
      forceDownload: false,
      ifNoneMatch: '"old-version"',
    });
    expect(res.status).toBe(200);
  });
});
