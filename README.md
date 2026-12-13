# ₹ Paisa Tracker

A playful, private personal-finance dashboard. Track spending, income, credit cards, mutual funds,
stocks, FDs/RDs and loans. Import bank and card statements, split bills with friends Splitwise-style,
and stay motivated with streaks, badges, a "freedom meter" and a fair friends leaderboard.
Works on any device and installs on iPhone like an app.

**Live:** https://paisa-tracker-app.vercel.app · **Cost:** ₹0 (Supabase free tier + Vercel Hobby)

## Using it

- **＋** (bottom right): add expense/income (tick *Split with friends* to split it), stock/FD/RD investment, invite a friend, import a statement, pay a card bill, add EMI/SIP/FD/RD/bill, cards & settings, customize layout.
- **👤 → Friends**: your friends, a *Share my stats* switch for each, remove. Invite links are made from ＋ → *Invite a friend* and sent on WhatsApp.
- **Tap anything** you added to edit or delete it. **Customize** reorders or hides cards.
- First time: 👤 → **Cards & settings** → add your credit cards (limit and due day are optional).

## Video demo

Play the full walkthrough below.

https://github.com/user-attachments/assets/d192250c-9e9c-4ace-9b27-fb6750c52a6f

My money app now splits bills with friends: a ₹2,000 dinner only counts ₹1,000 as my spending, and the friends leaderboard ranks who saves best, not who earns most. Free, installs on your iPhone: [paisa-tracker-app.vercel.app](https://paisa-tracker-app.vercel.app).

![Dashboard on desktop](docs/desktop.jpg)

![On iPhone: dashboard, the ＋ menu, statement import, Money Wrapped](docs/phone-strip.jpg)

![Card dues, budgets and credit score](docs/cards-row.jpg)

![UPI vs cards, month by month](docs/payments.jpg)

<sub>All screenshots use generated demo data. A full illustrated feature guide is in [docs/features.html](docs/features.html) (open it in a browser), also published as a page: [Paisa Tracker feature guide](https://claude.ai/artifact/7B9Brmnj6TpieAHsdze5xe) (private to the owner until shared from its Share menu).</sub>

<sub>Review follow-up: [what changed and what needs a separate decision](docs/review-findings.html).</sub>

## What it does

| Area | Features |
|---|---|
| **Voice entry (iPhone)** | Double-tap the back of the iPhone (or "Hey Siri, Paisa Voice") and say it: add, change, delete, split (linked or name-only friends, who paid, equal/custom/"owes all"), put on a trip, how you paid, settle up, mark a bill paid, undo · up to 5 things in one sentence ("Swiggy 200 and Uber 150 cash") · English, Hinglish or any Indian language · always a confirm step, saved all-or-nothing, one "undo" reverses the last voice action · follows exactly the same rules as doing it by hand · set up in Cards & settings → Voice entry (personal token + Shortcut) |
| **Track** | Expenses, income (including Flexipay), investments with one category, mode, note · **tags** on any entry (as many as you like, on top of the category, so nothing counts twice) · search by merchant, category, #tag or trip · edit, delete · custom categories (shown by name in every chart, with their own colour) and payment modes, saved to your account so every device has them (yours only; a split shows its category to everyone in it) · one **＋** menu for every action |
| **Left to spend** | Under the period tabs: salary + Flexipay − commitments (EMIs, SIPs, FD/RD, rent, bills, subscriptions) = free to spend, then spent and left; per day for the month, per month for the year; Day and Week show that window's allowance · 👤 → Salary & Flexipay sets the regular monthly salary (a lower logged month uses the logged amount; bonuses never count; year = salary × 12 minus commitments × 12, yearly items once) · also a per-day chip, a daily challenge, a "kept X% free" leaderboard stat |
| **Tag filter** | Tap a tag at the top: once = only that tag, twice = hide it, again = off. Every number, chart and list follows the filter |
| **Trips** | Create a trip (destination, dates and budget optional), pick it when adding an expense: trip page with total, budget left, per day, where it went, every bill; the dashboard shows it as one "Trip: Goa" slice. Deleting a trip keeps its expenses. **Shared trips**: add friends to a trip; picking it in Add expense splits the bill equally with everyone on it; members see the trip's shared bills and who owes whom on the trip; your own non-split trip expenses stay private; budget is per person |
| **Recurring** | Loans/EMIs (principal, rate, tenure, calculated EMI and total repayment), SIPs, FDs/RDs, subscriptions, bills, rent, salary · **Coming up** list with *Mark paid* · edits apply "from now on" or "past + future" |
| **Import** | HDFC Bank; HDFC, SBI (Pulse, BPCL Octane, PhonePe Black), OneCard, BOBCARD, IndusInd and Jupiter cards; any CSV/Excel/PDF · password PDFs · read on the device only · review every row · balance reconciliation (opening + credits − debits = closing) · refunds reduce spending · ambiguous rows need review · bill payments saved as transfers · **Past imports**: delete everything one statement added, in one tap · tag every imported row at once · "Salary comes from" payers |
| **Payments** | UPI vs cards vs other, month by month · each card this month vs last · "Where it went" shows spending by purchase date (including card swipes) and investments |
| **Budgets** | Monthly limit per category with rings, "ahead of pace" and over-budget alerts |
| **Cards, deeper** | Statement and due days · spend on this bill · estimated rewards · "best card for this spend" hint that applies saved caps, minimum spend, eligible-spend limits and exclusions |
| **Credit score** | Log CIBIL/Experian scores, trend, band and tips (uses your card utilisation) |
| **Friends** | Invite by single-use link (7 days, WhatsApp/share/copy); opening it makes you friends, after sign-up if needed · no searching people by email or phone · remove anytime (sharing stops, open splits stay) · friends who aren't on the app can still be split with by name |
| **Split bills** | Splitwise-style with friends on the app: one payer, "you paid / they paid" × "owes full / 50-50 / custom" for two people, equal or custom for 3+ · only your share is your spending, on the purchase day · paid by card: the card due holds the full amount, the bank moves only when the bill is paid · they paid: "you owe" until you settle · any participant can edit, delete or settle (all or part, oldest first) · your payment method stays private · "While you were away" pop-up lists what friends changed, with one-tap undo for settles · many bills both ways net into **one total per friend** |
| **Friend page** | Tap a friend: balance right now, the year together (bills, your share vs theirs, who paid), month-by-month chart, where it goes by category, top places, and every bill between you grouped by month. Only bills you split together; neither sees the other's own spending |
| **Friends games** | One *Share my stats* switch per friend, off by default, **percentages and scores only, never rupee amounts** · monthly **fair score** (savings rate 30, invest rate 25, budgets 20, improvement 15, low-spend days 10) so saving more of what you earn beats earning more · leaderboard · challenges (no-spend weekend, low-spend week, savings-rate target) judged by the app, XP for the winner · friend questions in the quiz · Friends Wrapped slide · nudges · goal buddy (share one goal's % progress) |
| **Reminders** | Add every EMI, SIP, bill and card due date to your phone calendar (alert the evening before) |
| **Year in review** | "Money Wrapped" story slides, shareable |
| **Export** | Everything to Excel; print or save the dashboard as PDF |
| **Credit cards** | Purchases count in the month swiped; a later bill payment is a transfer and is not counted as spending again · card dues, limit use, cycles and due dates · *Pay bill* · bank balance and net worth account for dues |
| **Salary month** | Salary arriving on/after a cut-off day (default 25th) counts for the next month |
| **Investments** | Link SIPs to real funds by name · units from that day's NAV · current value, gain, last-day change, invested-vs-value trend · existing holdings (units + total or average price) · NSE/BSE stock lots with buy date, units, price, P&L and XIRR |
| **FDs, RDs & loans** | One-time and recurring deposits with rate, term, compounding, payout and maturity details · maturity estimate or receipt value · calculate loan EMI, total repayment and interest |
| **Stocks** | TejHQ daily end-of-day NSE/BSE chart and saved quote, refreshed on first view and about once a day while the page is open · manual refresh · not intraday or broker-connected · XIRR is annualized and hidden when the holding period is zero |
| **See it** | Day/Week/Month/Year, compared with the same point last period · spending pace, category donut, money-flow sankey, income vs spend, spending calendar, top merchants, net worth, bank balance. Card-bill transfers are excluded from Money Flow to avoid double counting; they appear in "Where it went" and bank cash flow. |
| **Stay motivated** | Level & XP (incl. challenges won), monthly report card, streaks, 12 badges (incl. card limits, bill payer, portfolio), challenges, goals, freedom (FIRE) meter, milestone celebrations, "higher or lower?" quiz with many kinds of question (categories, weekends vs weekdays, days of the week, places and visits, biggest single spend, which month you saved more, UPI vs card, your funds, friends) |
| **Yours** | Email/password login, every row private per user · light/dark · **Customize** card order and visibility (hidden cards move to the bottom of the list) · cards & settings · installable PWA |

Stock data is currently for the owner's personal dashboard. The provider's terms require a paid plan for apps that show data to other users, and exchange terms may also apply. Confirm permitted use before making this feature available to other people; do not enable a paid plan without approval.

## Install on iPhone

Open the live link in **Safari** → Share → **Add to Home Screen** → sign in once inside the app.

## Develop

```bash
npm install
npm run dev        # http://localhost:3000   (/preview = demo dashboard, no login)
npm run check      # types + lint + logic self-tests (money, friends, splits, games, voice)
npm run deploy     # check, then deploy to Vercel (run `npm run db:push` first if migrations changed)
```

On a new laptop: `npm install`, `npx vercel login`, `npx vercel link --project finance-dash`, `npx vercel env pull .env.local`.
Needs a `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (optional: `NEXT_PUBLIC_POSTHOG_KEY`; `GEMINI_API_KEY` for voice, server only)
(local Supabase via Docker, or the hosted project). Full setup, deploy steps and the rules the
code relies on are in **[AGENTS.md](AGENTS.md)**.

## Stack

Next.js 16 (client-rendered) · Tailwind CSS 4 · Motion · Apache ECharts · Supabase (Postgres, Auth, Row-Level Security) ·
Vercel (+ Web Analytics, Speed Insights) · PostHog (EU) · Gemini Flash-Lite free tier for voice · iOS Shortcuts · pdf.js + SheetJS for statements · MF NAVs from AMFI via [mfapi.in](https://www.mfapi.in).

## Privacy

- Each account sees only its own rows (database-enforced Row-Level Security). The only exceptions: a shared split is visible to the people in it, and your shared stats (percentages only) to friends you switched sharing on for. Security checks: `scripts/friends-rls.ts`.
- Statements are parsed in your browser; only the rows you approve are saved.
- Usage analytics (PostHog EU, Vercel Web Analytics and Speed Insights) see clicks, page views and speed only: every text on screen and every input is masked, invite codes are stripped from URLs, users are identified by an anonymous id (never email), and no event carries amounts, names or merchants. No ads.
- Voice entry sends only your spoken sentence and the names it may choose from (categories, cards, trips, friends, bills) to Google Gemini (free tier, which Google may use to improve its models); never amounts from your data or your rows. The voice token is stored only as a hash, works only for your own expenses, is capped at 50 uses a day and can be revoked in Settings. Security checks: `scripts/voice-rls.ts`.
