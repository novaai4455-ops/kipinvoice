const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function paypalMeHandle(input: string): string {
  const cleaned = input.trim().replace(/[?#].*$/, "").replace(/\/+$/, "");
  const handle = cleaned.split("/").filter(Boolean).pop() ?? "";
  return /^[A-Za-z0-9]{1,20}$/.test(handle) ? handle : "";
}

export function isValidPaypalAccount(input: string): boolean {
  const v = input.trim();
  return v.includes("@") ? EMAIL_RE.test(v) : paypalMeHandle(v) !== "";
}

/**
 * Direct PayPal link paying the account typed while creating the invoice.
 *  - email -> classic PayPal "Pay Now" link
 *  - PayPal.Me username / link -> paypal.me link
 */
export function buildDirectPaypalLink(account: string, amount: number, currency: string, invoiceNumber: string): string {
  const v = account.trim();
  if (!(amount > 0) || !/^[A-Za-z]{3}$/.test(currency) || !isValidPaypalAccount(v)) return "";
  if (v.includes("@")) {
    const q = new URLSearchParams({
      cmd: "_xclick",
      business: v,
      item_name: invoiceNumber ? `Invoice ${invoiceNumber}` : "Invoice payment",
      amount: amount.toFixed(2),
      currency_code: currency.toUpperCase(),
      no_shipping: "1",
      no_note: "1",
      ...(invoiceNumber ? { invoice: invoiceNumber } : {}),
    });
    return `https://www.paypal.com/cgi-bin/webscr?${q.toString()}`;
  }
  return `https://www.paypal.com/paypalme/${paypalMeHandle(v)}/${amount.toFixed(2)}${currency.toUpperCase()}`;
}
