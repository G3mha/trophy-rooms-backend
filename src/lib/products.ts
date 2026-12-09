/// Stored form of a barcode: trimmed, and digits only when it is numeric
/// (EAN/UPC, which people type and scan with spaces and dashes). Anything with
/// letters is kept as entered. Null when nothing is left.
export function normalizeBarcode(raw: string | null | undefined): string | null {
  const barcode = raw?.trim();
  if (!barcode) return null;
  return /^[\d\s-]+$/.test(barcode) ? barcode.replace(/\D/g, "") || null : barcode;
}
