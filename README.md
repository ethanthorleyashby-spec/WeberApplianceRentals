# Weber Appliance Rentals – Customer Onboarding Site

Live site: https://weberappliancerentals.com

A customer onboarding website for Weber Appliance Rentals, my subscription washer and dryer rental business serving Northern Utah.

## What it does
- Presents rental plans, pricing, and an FAQ for new customers
- Links to full rental terms customers agree to before checkout
- Sends customers to Stripe Payment Links that start automatic recurring subscriptions ($50/month per set, $60 every 2 months per single machine)
- Gives existing renters a one-click way to switch to autopay
- Switches between English and Spanish (edit Spanish wording in `i18n.js`)

## How I built it
I built this with AI-assisted development: I used AI to generate and debug code, while I defined the requirements, tested the sign-up and payment flows, and deployed the site on Netlify.

## Why I built it
I was collecting rent through several different apps and chasing payments manually. This site moves new and existing customers onto automatic Stripe subscriptions, so payments happen on their own instead of through Venmo, Zelle, and Square.

## Automatic late fees
`netlify/functions/late-fees.mjs` runs every day (about 9 AM Utah time) and charges a one-time $20 late fee per unpaid rent invoice:
- **New renters** (signed up through the website's payment links on or after Nov 28, 2026 – their subscriptions carry `late_fee_days = 7`): after 7 days.
- **Renters who signed up earlier**: after 14 days, as in the terms they agreed to.
- Never charges a fee on invoices from before Nov 28, 2026, and never twice for the same invoice.

**Setup (one time):**
1. In Stripe: Developers → API keys → **Create restricted key**. Give it **Write** access to *Invoices* and **Read** access to *Subscriptions* (everything else: None). Name it "Netlify late fees".
2. In Netlify: Site configuration → Environment variables → add `STRIPE_LATE_FEE_KEY` = that key.
3. Optional test first: also add `LATE_FEE_DRY_RUN` = `true`, then check Logs → Functions → late-fees to see what it *would* charge. Delete the variable to go live.

To exclude one renter: in Stripe, open their subscription → Metadata → add `late_fee_days` = `0`.
