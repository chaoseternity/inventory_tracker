/**
 * Labels and downloads: the code a label carries, QR and Code 128 images, the barcode ZIP and
 * the spreadsheet export. Moved from PrintLabelModal, EquipmentGrid and DashboardClient with the
 * same output (same code value, same image options, same file names).
 *
 * The image functions need a browser (canvas); the naming helpers are pure.
 */
import { APP_TIMEZONE } from "@/lib/timezone";
import type { Equipment } from "@/lib/types";
import { getAdaptiveBarcodeWidth } from "@/lib/utils";

type Labelled = { id?: number | null; name?: string | null; serial_number?: string | null };

/** What the QR code and barcode of an item encode: its label code, else `EQ-<id>`. */
export function labelCodeValue(item: Labelled | null | undefined): string {
  return item?.serial_number?.trim() || (item?.id ? `EQ-${item.id}` : item?.name?.trim() || "EQUIPMENT");
}

/** Code 128 cannot encode every character; this is what is encoded instead when the code fails. */
export function barcodeFallbackValue(code: string, fallback = "EQUIPMENT"): string {
  return code.replace(/[^A-Za-z0-9_-]/g, "") || fallback;
}

/** File name (without folder) of one item's barcode inside the ZIP. */
export function barcodeFileName(item: Labelled): string {
  const base = (item.serial_number?.trim() || `equipment_${item.id}`).replace(/[/\\?%*:|"<>]/g, "-");
  return `${base}.png`;
}

/** Today's date in the club's time zone as YYYY-MM-DD, for file names. */
export function todayStamp(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE });
}

export function spreadsheetFileName(now: Date = new Date()): string {
  return `Inventory_Tracker_Equipment_${todayStamp(now)}.xlsx`;
}

export function barcodeZipFileName(now: Date = new Date()): string {
  return `Equipment_Barcodes_${todayStamp(now)}.zip`;
}

type JsBarcodeFn = (canvas: HTMLCanvasElement, value: string, options: Record<string, unknown>) => void;

async function loadJsBarcode(): Promise<JsBarcodeFn> {
  const mod = (await import("jsbarcode")) as unknown as { default?: JsBarcodeFn };
  return (mod.default ?? mod) as JsBarcodeFn;
}

interface BarcodeStyle {
  targetWidth: number;
  height: number;
  fontSize: number;
  margin: number;
}

const LABEL_BARCODE: BarcodeStyle = { targetWidth: 240, height: 50, fontSize: 13, margin: 8 };
const ZIP_BARCODE: BarcodeStyle = { targetWidth: 280, height: 60, fontSize: 14, margin: 10 };

function drawBarcode(JsBarcode: JsBarcodeFn, value: string, style: BarcodeStyle): string {
  const canvas = document.createElement("canvas");
  JsBarcode(canvas, value, {
    format: "CODE128",
    width: getAdaptiveBarcodeWidth(value, style.targetWidth),
    height: style.height,
    displayValue: true,
    fontSize: style.fontSize,
    font: "monospace",
    textMargin: 4,
    margin: style.margin,
    background: "#ffffff",
    lineColor: "#000000",
  });
  return canvas.toDataURL("image/png");
}

/** PNG data URL of the Code 128 barcode; falls back to a cleaned-up value, then throws. */
function barcodeDataUrl(JsBarcode: JsBarcodeFn, code: string, style: BarcodeStyle, fallback: string): string {
  try {
    return drawBarcode(JsBarcode, code, style);
  } catch {
    return drawBarcode(JsBarcode, barcodeFallbackValue(code, fallback), style);
  }
}

export interface LabelImages {
  code: string;
  qrUrl: string;
  /** Empty when the code cannot be drawn as a barcode (see `barcodeError`). */
  barcodeUrl: string;
  barcodeError: string | null;
}

/** The QR code and barcode shown on (and printed from) the label dialog. */
export async function generateLabelImages(code: string): Promise<LabelImages> {
  const [qrMod, JsBarcode] = await Promise.all([import("qrcode"), loadJsBarcode()]);
  const QRCode = ((qrMod as unknown as { default?: typeof import("qrcode") }).default ?? qrMod) as typeof import("qrcode");
  const qrUrl = await QRCode.toDataURL(code, { width: 300, margin: 1, color: { dark: "#000000", light: "#ffffff" } });
  let barcodeUrl = "";
  let barcodeError: string | null = null;
  try {
    barcodeUrl = barcodeDataUrl(JsBarcode, code, LABEL_BARCODE, "EQUIPMENT");
  } catch {
    barcodeError = "This label code cannot be drawn as a barcode.";
  }
  return { code, qrUrl, barcodeUrl, barcodeError };
}

/** QR code for a handover code (the plain "HD-XXXXXX" text). */
export async function generateHandoverQr(code: string): Promise<string> {
  const qrMod = await import("qrcode");
  const QRCode = ((qrMod as unknown as { default?: typeof import("qrcode") }).default ?? qrMod) as typeof import("qrcode");
  return QRCode.toDataURL(code, { width: 260, margin: 1.5, color: { dark: "#000000", light: "#ffffff" } });
}

export function downloadUrl(url: string, fileName: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  downloadUrl(url, fileName);
  URL.revokeObjectURL(url);
}

/** One PNG barcode per item, zipped as `barcodes/<label code>.png`. */
export async function downloadBarcodeZip(items: readonly Equipment[]): Promise<void> {
  const [zipMod, JsBarcode] = await Promise.all([import("jszip"), loadJsBarcode()]);
  const zip = new zipMod.default();
  const folder = zip.folder("barcodes");
  for (const item of items) {
    const dataUrl = barcodeDataUrl(JsBarcode, labelCodeValue(item), ZIP_BARCODE, `EQ-${item.id}`);
    folder?.file(barcodeFileName(item), dataUrl.replace(/^data:image\/png;base64,/, ""), { base64: true });
  }
  downloadBlob(await zip.generateAsync({ type: "blob" }), barcodeZipFileName());
}

/** The whole catalogue as the spreadsheet the importer reads back (Tag, ID, Name, Description, Condition, Location). */
export async function downloadSpreadsheet(items: readonly Equipment[]): Promise<void> {
  // Loaded on demand: the spreadsheet library is large and most visits never export.
  const { generateEquipmentExcel } = await import("@/lib/excel");
  const buffer = generateEquipmentExcel([...items]);
  const blob = new Blob([buffer as Uint8Array<ArrayBuffer>], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  downloadBlob(blob, spreadsheetFileName());
}
