# New Yelp leads: alerts and cards (setup)

Added 2026-12-27 (J-058). **On for NBD since 2026-12-27, 6:50 PM ET.** Checked 2026-12-29: the Zap is on, the
Yelp connection reads Connected, and it has had no run yet because Yelp has had no new message lead since. Code: `functions/integrations/yelp.js`
(`yelpLeadWebhook`), `leadBridgeYelp` in `functions/lead-bridge.js`, the alert in `functions/lead-alert.js`.

## How Yelp leads arrived before this

- Nothing brought a Yelp lead into NBD Pro. A sweep on 2026-11-04 found every October Yelp lead missing from
  the CRM, and they were typed in by hand.
- The Gmail account that gets the Thumbtack alerts has no Yelp lead mail at all.
- So the only alert was whatever the Yelp for Business app or Yelp's own email sent.

## What happens once it is on

Yelp > a Zap on Yelp's own Zapier app > `yelpLeadWebhook` > `yelp_leads` > a card in the pipeline (source
Yelp) > the same email and phone push a Thumbtack lead sends. Repeat deliveries are dropped. The customer is
never written to; replies stay in Yelp.

Why Zapier: Yelp gives its Leads API to reseller partners only and points other businesses to
[its Zapier app](https://docs.developer.yelp.com/docs/leads-api-zapier-integration), which needs no approval.

A past customer's request is added to the card they already have, so no new card appears. It alerts all the same
(`functions/marketplace-alert.js`, 2026-12-29); before that it alerted nobody, and Thumbtack had the same gap.

## When something fails

| Where it stops | Who says so |
|---|---|
| The Zap can't reach NBD Pro, or gets an error inside 0.8 seconds | Zapier emails the account owner at once (Settings > Notifications, seen set to Immediately on 2026-12-29) |
| NBD Pro refuses it, can't read it or can't save it, even after the Zap stopped waiting | NBD Pro: a bell and a phone push, once per lead (once a day for a wrong code) |
| Saved, but no card was made or no alert reached the owner | `leadAlertWatchdog`: sent again after 10 minutes, marked MISSED ALERT |
| Yelp never told Zapier | Nobody. Compare the lead count in Yelp with NBD Pro once a week |

## What it can't see

- **Phone calls.** Yelp's Zapier app has no call trigger. In the 30 days to 2026-12-29 Yelp counted about as many
  calls as messages, so expect NBD Pro to hold roughly half of what Yelp calls leads.
- **Nearby Jobs.** Yelp's page about the Zapier app doesn't mention them. A Nearby Jobs post isn't a
  conversation with you until you reply, so expect Yelp's own alerts to be the only ones (step 0).
- **The phone number, sometimes.** Yelp sends it only when the customer shares it. The card then says so.
- **The email.** Yelp sends a relay address, never the customer's. It is not saved.
- **What the lead cost.** Yelp bills by the month. In Where customers came from, Weekly, **Yelp by month**, type the month's
  bill, the Boost credit used, and Yelp's own lead count (it includes phone calls). Each lead then costs the bill over that
  month's leads: provisional until the month is over and billed, never $0. Nothing is stored on a lead, so a late bill or
  lead corrects it (`lead-cost-average.js`). The Monday money email reports Yelp each week from January through March 2027.

## Step 0: Yelp's own alerts (free, no code, do this first)

In Yelp for Business on the web: **Language & Notifications**, tick the message and quote request emails and
"Send me an email when I receive leads from Nearby Jobs", then **Save Settings**. In the iPhone app: **More >
Notification Settings**, and turn the switches on. These go to the email on the Yelp account.
([Yelp's steps](https://biz.yelp.com/support-center/article/How-do-I-enable-emails-and-notifications-for-Nearby-Jobs))

## Turning it on

1. The privacy page names Thumbtack but not Yelp or Zapier. Add both first: Zapier would handle Yelp customers'
   names and phone numbers. That wording goes to Lincoln.
2. Make a long random token and store it **before the merge**, so the merge's deploy picks it up. The second
   command prompts for the value; never put it in chat or a file:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   firebase functions:secrets:set YELP_WEBHOOK_SECRET --project nobigdeal-pro
   ```

   Merged without it, the receiver answers 503 to everything, and the token works only after a redeploy of
   `yelpLeadWebhook` (see [FUNCTIONS-DEPLOY-SKIP](FUNCTIONS-DEPLOY-SKIP.md)).
3. In Zapier (Joe's account, signed in to Yelp for Business as the user who manages the listing; Request a
   Quote must be on): trigger **Yelp Leads > New Lead**.
4. Action, either of:
   - **Code by Zapier > Run JavaScript** (works on the free plan and on a paid one, so start here). The free plan
     cuts each run off after 1 second, and a sleeping server can take longer to answer, so this code stops
     waiting at 0.8 seconds: the lead is already on its way and NBD Pro keeps working on it. Input data = the
     fields below plus `token`:

     ```js
     const { token, ...lead } = inputData;
     const answer = fetch('https://us-central1-nobigdeal-pro.cloudfunctions.net/yelpLeadWebhook', {
       method: 'POST',
       headers: { 'Content-Type': 'application/json', 'X-NBD-Webhook-Token': token },
       body: JSON.stringify(lead),
     }).then(async (r) => ({ ok: r.ok, result: r.status + ' ' + (await r.text()) }));
     const tooSlow = new Promise((done) => setTimeout(() => done({ ok: true, result: 'sent, no answer yet' }), 800));
     const out = await Promise.race([answer, tooSlow]);
     if (!out.ok) throw new Error('NBD Pro answered ' + out.result);
     return out;
     ```
   - **Webhooks by Zapier > POST** (paid plans and the trial only): URL
     `https://us-central1-nobigdeal-pro.cloudfunctions.net/yelpLeadWebhook`, payload type JSON, header
     `X-NBD-Webhook-Token` = the token, and the fields below. If it is built during the trial, it stops when the
     trial ends.
5. Fields. Pick the matching Yelp value for each; the names on the left must be typed exactly:

   | Field | Yelp value | Needed |
   |---|---|---|
   | `lead_id` | the lead's ID | yes |
   | `name` | the customer's name | yes, unless there is a phone |
   | `phone` | Phone Number | if there |
   | `city`, `state`, `zip` | the job's location | if there |
   | `service` | the job type | if there |
   | `details` | the customer's message or answers | if there |
   | `link` | the lead's link on yelp.com | if there |
   | `test` | type `true` only while testing | no |

6. Test with `test` = `true`: Zapier should show `{"ok":true,"test":true}` and nothing appears in NBD Pro. Take
   `test` out, publish the Zap, and check the first real lead: one card, one email, one push.

## Which Zapier plan

Read on Zapier's own pages on 2026-12-27:

- **Free ($0) should cover it.** It allows one trigger and one action, 100 tasks a month (one lead = one task) and
  Code by Zapier with 1 second per step. Zapier marks Yelp's New Lead as instant, so the 15-minute wait for
  checked apps does not apply, and its Yelp pages don't mark Yelp Leads as a premium app.
- **A new account starts on a 14-day Professional trial.** No card is asked for, and it drops to Free with no
  charge. The 1-second limit starts then, so check the first leads after day 14 again.
- **Professional**, if Free isn't enough: from $19.99 a month billed yearly, 30 seconds per code step, webhooks.

Not tried on a real Zapier account. Two things only the account can show: whether Yelp Leads asks for a paid plan,
and how fast New Lead arrives. Time the first few real leads against the Yelp app.

## Turning it off

Switch the Zap off. To close the receiver too, store `__unset__` as `YELP_WEBHOOK_SECRET` and deploy.
