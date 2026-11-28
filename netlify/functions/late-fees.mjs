// Weber Appliance Rentals – automatic late fees
//
// Runs once a day on Netlify. For every unpaid Stripe rent invoice:
//   • New renters (subscriptions created from the website's payment links, which
//     carry metadata late_fee_days = "7"): $20 fee once rent is 7 days past due.
//   • Everyone else (renters who signed up before Nov 28, 2026): 14 days, as in
//     the terms they agreed to.
// Each rent invoice gets at most ONE late fee. The fee is charged as its own
// small invoice to the same card the rent subscription uses.
//
// Settings (Netlify → Site configuration → Environment variables):
//   STRIPE_LATE_FEE_KEY   required – a Stripe *restricted* key (see README)
//   LATE_FEE_DRY_RUN      optional – "true" = only log what would happen
//
// To exclude one renter: in Stripe, open their subscription → Metadata →
// add  late_fee_days = 0

const FEE_CENTS = 2000;                 // $20
const DEFAULT_DAYS = 14;                // renters without a late_fee_days tag
const START = Date.parse("2026-11-28T07:00:00Z"); // no fees on invoices before this
const API = "https://api.stripe.com/v1";
const DAY = 86400;

export const config = { schedule: "0 16 * * *" }; // every day ~9 AM Utah time

export default async () => {
  const key = process.env.STRIPE_LATE_FEE_KEY;
  if (!key) return log("STRIPE_LATE_FEE_KEY is not set – nothing done.");
  const dryRun = process.env.LATE_FEE_DRY_RUN === "true";
  const stripe = makeClient(key);
  const now = Math.floor(Date.now() / 1000);
  const results = [];

  for await (const inv of listOpenInvoices(stripe)) {
    const subId = inv.parent?.subscription_details?.subscription;
    if (!subId) continue;                                   // not a rent invoice
    if (inv.metadata?.late_fee_status) continue;            // already handled

    const issuedAt = inv.status_transitions?.finalized_at || inv.created;
    if (issuedAt * 1000 < START) continue;                  // no retroactive fees

    const sub = await stripe.get(`/subscriptions/${subId}`);
    const days = Number(sub.metadata?.late_fee_days ?? DEFAULT_DAYS);
    if (!days) continue;                                    // excluded renter
    const daysLate = Math.floor((now - issuedAt) / DAY);
    if (daysLate < days) continue;

    const who = inv.customer_name || inv.customer_email || inv.customer;
    if (dryRun) { results.push(`[dry run] would charge $20 to ${who} (${inv.number}, ${daysLate} days late)`); continue; }

    // Mark first, so a crash can never lead to a second fee for this invoice.
    await stripe.post(`/invoices/${inv.id}`, { "metadata[late_fee_status]": "pending" });
    try {
      const feeInv = await stripe.post("/invoices", {
        customer: inv.customer,
        collection_method: "charge_automatically",
        auto_advance: "true",
        pending_invoice_items_behavior: "exclude",
        ...(sub.default_payment_method ? { default_payment_method: sub.default_payment_method } : {}),
        description: `Late fee – rent invoice ${inv.number} was ${days}+ days past due`,
        "metadata[late_fee_for]": inv.id,
      });
      await stripe.post("/invoiceitems", {
        customer: inv.customer,
        invoice: feeInv.id,
        amount: FEE_CENTS,
        currency: "usd",
        description: `Late fee (rent ${days}+ days past due)`,
      });
      await stripe.post(`/invoices/${feeInv.id}/finalize`, {});
      let paid = "charged";
      try { await stripe.post(`/invoices/${feeInv.id}/pay`, {}); }
      catch (e) { paid = "card declined – Stripe will retry"; }
      await stripe.post(`/invoices/${inv.id}`, {
        "metadata[late_fee_status]": "charged",
        "metadata[late_fee_invoice]": feeInv.id,
      });
      results.push(`$20 late fee for ${who} (${inv.number}): ${paid}`);
    } catch (e) {
      results.push(`ERROR on ${inv.number} for ${who}: ${e.message} – left as "pending", check it in Stripe`);
    }
  }
  return log(results.length ? results.join("\n") : "No late fees due today.");
};

function log(msg) { console.log(msg); return new Response(msg); }

async function* listOpenInvoices(stripe) {
  let after;
  do {
    const page = await stripe.get("/invoices", {
      status: "open", collection_method: "charge_automatically", limit: 100,
      ...(after ? { starting_after: after } : {}),
    });
    for (const inv of page.data) yield inv;
    after = page.has_more ? page.data.at(-1).id : null;
  } while (after);
}

function makeClient(key) {
  const call = async (method, path, params = {}) => {
    const qs = new URLSearchParams(params).toString();
    const url = API + path + (method === "GET" && qs ? `?${qs}` : "");
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: method === "GET" ? undefined : qs,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error?.message || `Stripe error ${res.status}`);
    return json;
  };
  return { get: (p, q) => call("GET", p, q), post: (p, b) => call("POST", p, b) };
}
