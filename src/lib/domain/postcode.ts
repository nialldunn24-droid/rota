const FULL = /^[A-Z]{1,2}[0-9][0-9A-Z]?[0-9][A-Z]{2}$/;

/** "dh14el" -> "DH1 4EL"; null when not a well-formed UK postcode. Mirrors public.normalise_postcode(). */
export function normalisePostcode(input: string | null | undefined): string | null {
  const s = (input ?? "").toUpperCase().replace(/\s+/g, "");
  if (!FULL.test(s)) return null;
  return `${s.slice(0, -3)} ${s.slice(-3)}`;
}

/** "DH1 4EL" -> "DH1 4" (postcode sector, the unit ROTA opens coverage in). */
export function postcodeSector(input: string): string | null {
  const pc = normalisePostcode(input);
  return pc ? pc.slice(0, -2) : null;
}

/** "DH1 4EL" -> "DH1" */
export function postcodeDistrict(input: string): string | null {
  const pc = normalisePostcode(input);
  return pc ? pc.split(" ")[0]! : null;
}
