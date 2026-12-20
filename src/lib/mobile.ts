const INVALID_MOBILE_ERROR =
  "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.";

export function normalizeIndianMobile(
  input: string,
): { ok: true; mobile: string } | { ok: false; error: string } {
  if (typeof input !== "string") {
    return { ok: false, error: INVALID_MOBILE_ERROR };
  }

  const compact = input.replace(/[\s()-]/g, "");
  let mobile: string;

  if (/^\+91[6-9]\d{9}$/.test(compact)) {
    mobile = compact.slice(3);
  } else if (/^91[6-9]\d{9}$/.test(compact)) {
    mobile = compact.slice(2);
  } else if (/^0[6-9]\d{9}$/.test(compact)) {
    mobile = compact.slice(1);
  } else if (/^[6-9]\d{9}$/.test(compact)) {
    mobile = compact;
  } else {
    return { ok: false, error: INVALID_MOBILE_ERROR };
  }

  return { ok: true, mobile };
}
