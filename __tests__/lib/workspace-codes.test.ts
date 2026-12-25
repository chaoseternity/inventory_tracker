/**
 * Typed codes: how codes are compared, what is suggested while typing, the next free code of
 * a numbered series and "already taken". The fuzzy matching itself is Fuse.js; these tests pin
 * the app's own rules around it and the order people will see.
 */
import { equipmentEntries, memberEntries } from "@/lib/client/codes/equipment";
import { codeKey, findCodeClash, sameCode } from "@/lib/client/codes/keys";
import { createCodeSearch, splitByRanges } from "@/lib/client/codes/search";
import { nextFreeCode, splitCode, suggestNextCodes } from "@/lib/client/codes/series";
import { codesOfSimilarItems } from "@/lib/client/inventory/equipment-form";
import { ownUnlinkedCards } from "@/lib/client/profile/barcode-link";
import { handoverTyping } from "@/lib/client/scan/codes";
import type { NFCCard } from "@/lib/types";

type Thing = { id: number; name: string; serial_number: string | null; tags: string[] };
const thing = (id: number, name: string, serial_number: string | null, tags: string[] = []): Thing => ({ id, name, serial_number, tags });

const CATALOGUE: Thing[] = [
  thing(1, "Kamera", "LP-KAM-001", ["Camera"]),
  thing(2, "DJ", "LP-DJ-001"),
  thing(3, "Middle Earth", "LP-MID-001"),
  ...Array.from({ length: 10 }, (_, i) => thing(10 + i, `SD-V-${i + 1}`, `SD-V-${String(i + 1).padStart(2, "0")}`, ["SD Card (Video)"])),
  ...Array.from({ length: 15 }, (_, i) => thing(30 + i, `SD-P-${i + 1}`, `SD-P-${String(i + 1).padStart(2, "0")}`, ["SD Card (Photo)"])),
  thing(50, "Sony A7 IV", "CAM-01", ["Camera"]),
  thing(51, "Sony FX3", "CAM-02", ["Camera"]),
  thing(52, "Rode microphone", "AUD-01", ["Audio"]),
  thing(53, "Camera case", null),
];
const search = createCodeSearch(equipmentEntries(CATALOGUE));
const names = (query: string, limit?: number) => search(query, limit).map((match) => match.name);

describe("comparing codes", () => {
  it("ignores case, separators, leading zeros and the O/0, I/L/1 slips", () => {
    const key = codeKey("SD-P-01");
    for (const typed of ["sd-p-01", "SDP1", "sd p 1", "SD.P_001", " sd-p-O1 "]) expect(codeKey(typed)).toBe(key);
    expect(codeKey("LP-KAM-001")).toBe(codeKey("1p kam 00I"));
    expect(codeKey("SD-P-10")).toBe(codeKey("sd-p-1o"));
    // Different codes stay different.
    expect(codeKey("SD-P-10")).not.toBe(codeKey("SD-P-01"));
    expect(codeKey("SD-P-01")).not.toBe(codeKey("SD-V-01"));
    expect(codeKey(null)).toBe("");
    expect(codeKey(" - ")).toBe("");
  });

  it("uses the server's rule for the same code: trimmed, any case", () => {
    expect(sameCode(" sd-p-01", "SD-P-01 ")).toBe(true);
    expect(sameCode("SD-P-1", "SD-P-01")).toBe(false);
    expect(sameCode("", "")).toBe(false);
    expect(sameCode(null, undefined)).toBe(false);
  });
});

describe("already taken", () => {
  const code = (entry: Thing) => entry.serial_number;

  it("reports the owner of exactly this code", () => {
    expect(findCodeClash(" cam-01 ", CATALOGUE, code)).toEqual({ kind: "taken", owner: CATALOGUE.find((e) => e.id === 50) });
  });

  it("reports a code that only reads the same as a lookalike", () => {
    expect(findCodeClash("CAM-1", CATALOGUE, code)).toMatchObject({ kind: "lookalike", owner: { id: 50 } });
    expect(findCodeClash("SD-P-1O", CATALOGUE, code)).toMatchObject({ kind: "lookalike", owner: { name: "SD-P-10" } });
  });

  it("prefers the exact owner over an earlier lookalike", () => {
    const list = [thing(1, "Old", "CAM-1"), thing(2, "New", "CAM-01")];
    expect(findCodeClash("cam-01", list, code)).toMatchObject({ kind: "taken", owner: { id: 2 } });
  });

  it("finds nothing for a free code, an empty field, or the item's own code", () => {
    expect(findCodeClash("CAM-03", CATALOGUE, code)).toBeNull();
    expect(findCodeClash("   ", CATALOGUE, code)).toBeNull();
    expect(findCodeClash("CAM-01", CATALOGUE, code, (entry) => entry.id === 50)).toBeNull();
  });
});

describe("next free code in a series", () => {
  const codes = CATALOGUE.map((entry) => entry.serial_number);

  it("splits a code into its series and number", () => {
    expect(splitCode(" SD-P-015 ")).toEqual({ prefix: "SD-P-", number: 15, digits: "015" });
    expect(splitCode("M0042")).toEqual({ prefix: "M", number: 42, digits: "0042" });
    expect(splitCode("42")).toEqual({ prefix: "", number: 42, digits: "42" });
    expect(splitCode("TRIPOD")).toBeNull();
    expect(splitCode("A-1-B")).toBeNull();
  });

  it("continues the biggest series and keeps its zero padding", () => {
    expect(nextFreeCode(codes)).toEqual({ code: "SD-P-16", prefix: "SD-P-", after: "SD-P-15", size: 15 });
    expect(nextFreeCode(["M-0003", "M-0099"])?.code).toBe("M-0100");
    expect(nextFreeCode(["LP-KAM-001"])?.code).toBe("LP-KAM-002");
    // No padding in use: none added. Padding grows when the number does.
    expect(nextFreeCode(["EQ-7", "EQ-12"])?.code).toBe("EQ-13");
    expect(nextFreeCode(["A-08", "A-09"])?.code).toBe("A-10");
    expect(nextFreeCode(["A-98", "A-099"])?.code).toBe("A-100");
  });

  it("treats a series the same whatever its case, and writes it like the latest code", () => {
    expect(nextFreeCode(["mem-001", "MEM-002"])?.code).toBe("MEM-003");
  });

  it("prefers the series used by similar items", () => {
    expect(nextFreeCode(codes, { like: ["CAM-01", "CAM-02"] })?.code).toBe("CAM-03");
    expect(nextFreeCode(codes, { like: ["SD-V-01", "SD-V-02", "CAM-01"] })?.code).toBe("SD-V-11");
    // Codes that are not in a series are no help.
    expect(nextFreeCode(codes, { like: ["TRIPOD", null] })?.code).toBe("SD-P-16");
  });

  it("follows what has been typed so far", () => {
    expect(suggestNextCodes(codes, { typed: "sd" }).map((entry) => entry.code)).toEqual(["SD-P-16", "SD-V-11"]);
    expect(suggestNextCodes(codes, { typed: "SD-V" }).map((entry) => entry.code)).toEqual(["SD-V-11"]);
    expect(suggestNextCodes(codes, { typed: "sd-v-1" }).map((entry) => entry.code)).toEqual(["SD-V-11"]);
    expect(suggestNextCodes(codes, { typed: "cam" }).map((entry) => entry.code)).toEqual(["CAM-03"]);
    // Nothing in use starts like this.
    expect(suggestNextCodes(codes, { typed: "XYZ-" })).toEqual([]);
    // The typed code is not offered back; a taken one still leads to the next free one.
    expect(suggestNextCodes(codes, { typed: "sd-v-11" })).toEqual([]);
    expect(suggestNextCodes(codes, { typed: "SD-V-03" }).map((entry) => entry.code)).toEqual(["SD-V-11"]);
  });

  it("offers a few series, the likely one first, and nothing without numbered codes", () => {
    const offered = suggestNextCodes(codes, { like: ["AUD-01"], limit: 3 }).map((entry) => entry.code);
    expect(offered).toEqual(["AUD-02", "SD-P-16", "SD-V-11"]);
    expect(suggestNextCodes(["TRIPOD", null, undefined, ""])).toEqual([]);
    expect(nextFreeCode([])).toBeNull();
  });

  it("finds the codes of similar items by tag or first word of the name", () => {
    const like = (name: string, tags: string[]) => codesOfSimilarItems(CATALOGUE, { name, tags });
    expect(like("", ["camera"])).toEqual(["LP-KAM-001", "CAM-01", "CAM-02"]);
    expect(like("Sony A7S III", [])).toEqual(["CAM-01", "CAM-02"]);
    expect(like("SD-P-16", [])).toHaveLength(25); // "sd" is the first word of every card
    expect(like("Tripod", ["Lighting"])).toEqual([]);
    // The end-to-end case: a new Sony camera is offered the next CAM- label.
    const codes = CATALOGUE.map((entry) => entry.serial_number);
    expect(nextFreeCode(codes, { like: like("Sony ZV-E10", ["Camera"]) })?.code).toBe("CAM-03");
  });
});

describe("suggestions while typing", () => {
  it("returns nothing for an empty field or text that matches nothing", () => {
    expect(names("")).toEqual([]);
    expect(names("   ")).toEqual([]);
    expect(names("zzzz")).toEqual([]);
  });

  it("puts an exact code or name first, then what starts with the text", () => {
    expect(names("sd-p-1", 3)).toEqual(["SD-P-1", "SD-P-10", "SD-P-11"]);
    expect(names("SD-P-10", 1)).toEqual(["SD-P-10"]);
    expect(names("kamera")[0]).toBe("Kamera");
    // Codes that differ by a few characters follow as "did you mean", never ahead of the exact one.
    expect(names("lp-kam-001")).toEqual(["Kamera", "DJ", "Middle Earth"]);
  });

  it("finds a code typed without dashes, with spaces, or with O for 0", () => {
    expect(names("sdp1")[0]).toBe("SD-P-1");
    expect(names("SD P 01")[0]).toBe("SD-P-1");
    expect(names("sd-p-1o")[0]).toBe("SD-P-10");
    expect(names("lpkam1")[0]).toBe("Kamera");
    expect(names("CAM1")[0]).toBe("Sony A7 IV");
  });

  it("prefers the start of a field over the middle, and finds text inside a name", () => {
    // Label codes and names starting with "cam", and the item tagged "Camera".
    expect(names("cam").sort()).toEqual(["Camera case", "Kamera", "Sony A7 IV", "Sony FX3"]);
    // "CAM-01" starts with it; "LP-KAM-001" does not contain it at all.
    expect(names("cam-").slice(0, 2)).toEqual(["Sony FX3", "Sony A7 IV"]);
    expect(names("kam")).toEqual(["Kamera"]);
    expect(names("a7")).toEqual(["Sony A7 IV"]);
    expect(names("mic")).toEqual(["Rode microphone"]);
    expect(names("earth")).toEqual(["Middle Earth"]);
  });

  it("matches tags", () => {
    expect(names("audio")).toEqual(["Rode microphone"]);
    expect(names("video", 2)).toEqual(["SD-V-1", "SD-V-2"]);
  });

  it("forgives a small typo in longer text, but not in three letters", () => {
    expect(names("kamrea")).toEqual(["Kamera"]);
    expect(names("kanera")[0]).toBe("Kamera");
    expect(names("micropone")).toEqual(["Rode microphone"]);
    expect(names("mik")).toEqual([]);
    // A real match always beats a typo match.
    expect(names("camera case")).toEqual(["Camera case"]);
    expect(names("rode")[0]).toBe("Rode microphone");
    const plain = createCodeSearch(equipmentEntries([thing(1, "Kamera", "K-1"), thing(2, "Camera case", "C-1")]));
    expect(plain("camera").map((match) => match.name)).toEqual(["Camera case", "Kamera"]);
  });

  it("matches the item number and the EQ- label only when typed exactly", () => {
    expect(names("53")).toEqual(["Camera case"]);
    expect(names("eq-50")[0]).toBe("Sony A7 IV");
    expect(names("50")[0]).toBe("Sony A7 IV");
    // "EQ-5" is not item 50, 51 or 52: only the item whose label really is EQ-53 starts with it.
    expect(names("EQ-5")).toEqual(["Camera case"]);
    // An item without a serial number shows and is found by its EQ- label.
    expect(search("camera case")[0].code).toBe("EQ-53");
  });

  it("is stable: number order within a series, and the limit is respected", () => {
    expect(names("sd-v", 4)).toEqual(["SD-V-1", "SD-V-2", "SD-V-3", "SD-V-4"]);
    expect(names("sd")).toHaveLength(8);
    expect(names("sd", 30)).toHaveLength(25);
    expect(names("sd-v", 4)).toEqual(names("sd-v", 4));
  });

  it("sinks entries marked 'later' below equally good matches, but not below an exact one", () => {
    const counted = new Set([10, 11, 12]); // SD-V-1..3 already counted
    const audit = createCodeSearch(equipmentEntries(CATALOGUE, (entry) => counted.has(entry.id)));
    expect(audit("sd-v", 4).map((match) => match.name)).toEqual(["SD-V-4", "SD-V-5", "SD-V-6", "SD-V-7"]);
    expect(audit("sd-v", 10).map((match) => match.name).slice(-3)).toEqual(["SD-V-1", "SD-V-2", "SD-V-3"]);
    expect(audit("sd-v-02")[0].name).toBe("SD-V-2");
    // A typo match never overtakes a real one just because the real one is 'later'.
    const two = [thing(1, "Kamera", "K-1"), thing(2, "Camera case", "C-1")];
    const kamera = createCodeSearch(equipmentEntries(two, (entry) => entry.name === "Camera case"));
    expect(kamera("camera").map((match) => match.name)).toEqual(["Camera case", "Kamera"]);
  });

  it("reports which characters matched", () => {
    const [match] = search("kam");
    expect(match.nameRanges).toEqual([[0, 2]]);
    expect(match.codeRanges).toEqual([[3, 5]]);
    expect(splitByRanges("LP-KAM-001", match.codeRanges)).toEqual([
      { text: "LP-", match: false },
      { text: "KAM", match: true },
      { text: "-001", match: false },
    ]);
    expect(splitByRanges("Kamera", [])).toEqual([{ text: "Kamera", match: false }]);
    expect(splitByRanges("abc", [[1, 9]])).toEqual([{ text: "a", match: false }, { text: "bc", match: true }]);
  });

  it("finds members by name or barcode", () => {
    const cards = [
      { nfc_value: "M-0003", member_name: "Mia Wong" },
      { nfc_value: "M-0099", member_name: "Guest Gia" },
    ];
    const members = createCodeSearch(memberEntries(cards));
    expect(members("mia").map((match) => match.code)).toEqual(["M-0003"]);
    expect(members("m3").map((match) => match.code)).toEqual(["M-0003"]);
    expect(members("m-00").map((match) => match.code)).toEqual(["M-0003", "M-0099"]);
    expect(members("wong")[0].name).toBe("Mia Wong");
    expect(members("gai")).toEqual([]);
    expect(members("giaa")[0]?.name).toBe("Guest Gia");
  });

  it("stays fast for a few thousand items", () => {
    const many = Array.from({ length: 3000 }, (_, i) => thing(i + 1, `Cable XLR ${i + 1}`, `CBL-${String(i + 1).padStart(4, "0")}`, ["Audio"]));
    const big = createCodeSearch(equipmentEntries(many));
    big("cbl"); // builds the index
    const started = performance.now();
    for (const query of ["c", "cb", "cbl", "cbl-", "cbl-2", "cbl-29", "cbl-299", "cbl-2999"]) big(query);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(big("cbl-2999")[0].code).toBe("CBL-2999");
    expect(big("cbl2999")[0].code).toBe("CBL-2999");
  });
});

describe("typing a handover code", () => {
  it("recognises a complete code and the start of one", () => {
    expect(handoverTyping("hd-482913")).toEqual({ state: "complete", code: "HD-482913" });
    for (const partial of ["h", "HD", "hd-", "HD-4829", "hd-48291"]) expect(handoverTyping(partial)).toEqual({ state: "partial" });
    for (const other of ["", "hdmi", "HD-48291a", "HD-4829134", "482913", "LP-KAM-001"]) expect(handoverTyping(other)).toBeNull();
  });
});

describe("barcodes offered when linking your own", () => {
  const card = (id: number, nfc_value: string, member_name: string, user_id: number | null): NFCCard => ({
    id,
    nfc_value,
    member_name,
    notes: null,
    user_id,
    created_at: "2026-12-01 09:00:00",
  });
  const cards = [card(1, "M-0003", "Mia Wong", 3), card(2, "M-0007", " mia wong ", null), card(3, "M-0099", "Guest Gia", null)];

  it("offers only unlinked barcodes registered under the same name", () => {
    expect(ownUnlinkedCards(cards, { name: "Mia Wong" }).map((c) => c.nfc_value)).toEqual(["M-0007"]);
    expect(ownUnlinkedCards(cards, { name: "Ben Koh" })).toEqual([]);
    expect(ownUnlinkedCards(cards, { name: "  " })).toEqual([]);
  });
});
