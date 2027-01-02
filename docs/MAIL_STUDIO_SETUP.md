# Mail Studio server setup

Mail Studio works without this setup, but only in **Basic sending**: a fixed message, and no delivered or bounced results. This setup turns on custom messages, saved campaigns, live delivery and bounce results, and earlier-bounce, dead-domain and already-sent checks.

The optional **Broadcasts (Marketing)** application uses a separate opt-in audience flow, custom messages without PDFs, and unsubscribe suppression. It does not change `send-emails`, `send-jain-certificates`, `smooth-responder` or their existing tables.

## Before you start

- **Resend plan.** The free plan allows 100 emails a day and 3,000 a month. Sending 10,000 needs a paid plan with enough monthly volume.
- **Sender domain** verified in Resend (SPF and DKIM). Add a DMARC record too.
- Supabase CLI signed in to the project: `supabase login`, then `supabase link --project-ref <project-ref>`.

## 1. Create the tables

Open the Supabase dashboard, SQL Editor, and run these migrations in order:

1. `supabase/migrations/20261226100000_mail_studio.sql`
2. `supabase/migrations/20270102110000_mail_studio_broadcasts.sql`
3. `supabase/migrations/20270102110100_mail_studio_broadcasts_all_authenticated.sql`

Each runs as one transaction, so an error leaves that migration unapplied.

Education Mail Studio access uses the existing `enrollment_mail_operators` and `distribution_mail_operators` tables. The third migration intentionally gives every authenticated Supabase account full Broadcasts access, including viewing recipient details and creating, sending, pausing, or stopping campaigns. Apply it only if every account in this Supabase project is trusted with that access; it does not change Education Mail Studio permissions.

## 2. Set the secrets

```
supabase secrets set RESEND_API_KEY=re_... SENDER_EMAIL=letters@your-domain SENDER_NAME="DMCFS"
```

If the existing functions already use these names, check the values first with `supabase secrets list`: changing one changes it for them too.

Optional: `MAIL_STUDIO_RATE`, letters per second from 1 to 10. The default is 6. Resend allows 10 a second for the whole account.

Broadcasts additionally requires a stable, randomly generated unsubscribe secret of at least 32 characters and a real postal address:

```
supabase secrets set MAIL_STUDIO_UNSUBSCRIBE_SECRET=<long-random-secret> SENDER_POSTAL_ADDRESS="Your organization's postal address"
```

Keep the unsubscribe secret unchanged while campaigns are active; rotating it invalidates previously sent unsubscribe links.

## 3. Deploy the functions

```
supabase functions deploy mail-studio
supabase functions deploy mail-studio-webhook --no-verify-jwt
supabase functions deploy mail-studio-unsubscribe --no-verify-jwt
```

`--no-verify-jwt` is needed for the webhook because Resend cannot sign in; it checks Resend's signature instead. The unsubscribe endpoint is public by design, but accepts only recipient-specific signed tokens.

## 3a. Prepare a Broadcasts audience

Import a CSV or Excel workbook with `Email` and `consented_at` columns. The latter is an ISO date, timestamp, or Excel date recording when the contact opted in. Use **Download Excel template** in Broadcasts for a blank workbook and instructions. `Name` and other columns are optional and may be used as `{{placeholders}}` in the message. **Preview email** shows the rendered message and compliance footer before sending. Invalid addresses, duplicate addresses, and rows without a valid prior consent date stay in the browser and are not uploaded. The sender rechecks the server-side unsubscribe list before sending.

Each campaign uses one subject and one shared template for its eligible audience; placeholders personalize only the values. The editor supports plain text or sanitized HTML source with a sandboxed live preview. The campaign limit is 100,000 eligible contacts, and the audience file limit is 20 MB. The client uploads contacts in 400-row batches; the worker claims up to 60 queued recipients per pass and sends at the configured rate (default 6, maximum 10 emails per second). Sending 10,000 at the default rate takes about 28 minutes of uninterrupted provider time, before retries, account quotas, and delivery delays.

The campaign creator must confirm the audience opted in. A campaign cannot send without that attestation, consent dates, the unsubscribe secret, and the configured postal address. The visible unsubscribe link opens a confirmation page; mail clients can also use the one-click `List-Unsubscribe` headers.

## 4. Turn on delivered and bounced results

1. In Resend, open Webhooks and add `https://<project-ref>.supabase.co/functions/v1/mail-studio-webhook`.
2. Select `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed` and `email.suppressed`.
3. Copy the signing secret and run `supabase secrets set RESEND_WEBHOOK_SECRET=whsec_...`

Mail Studio should now show **Full tracking on**. Broadcasts **History & live status** displays delivery events received by this signed webhook and refreshes campaign data automatically while the report is open.

## 5. Optional: keep sending when the app is closed

Without this step, sending pauses when Mail Studio is closed and continues when it is opened again.

Choose a long random value and run `supabase secrets set MAIL_STUDIO_CRON_SECRET=<value>`. Enable the `pg_cron` and `pg_net` extensions, then run this in the SQL Editor:

```sql
select vault.create_secret('<value>', 'mail_studio_cron');
select cron.schedule('mail-studio', '15 seconds', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/mail-studio',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer <anon key>',
      'x-mail-studio-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'mail_studio_cron')),
    body := '{"action":"pump"}'::jsonb, timeout_milliseconds := 60000)
  where exists (select 1 from public.mail_studio_campaigns where status = 'running')
$$);
```

To turn it off: `select cron.unschedule('mail-studio');`

## 6. Try it safely

1. Use **Send a test to me** on the Message step.
2. Send a campaign of two or three letters to staff addresses. Include `bounced@resend.dev`, Resend's test address, to see a bounce arrive.
3. Send a few hundred real letters before the full 10,000. A new sender domain that suddenly sends thousands is often treated as spam.

## What the results mean

| Result | Meaning |
| --- | --- |
| Sent | Resend accepted the letter. Delivery is not confirmed yet. |
| Delivered | The student's mail server accepted it. It can still land in spam. |
| Delayed | The student's mail server asked to try later. Resend keeps trying. |
| Bounced | The address does not exist, the mailbox is full, or the letter was refused. |
| Not sent | Refused before sending, or the PDF had a problem. |
| Unconfirmed | No clear answer. It may have been sent, so it is never retried automatically. |
| Held | Stopped by Match & Validate and never sent. |

PDFs stay in the private storage buckets after sending. Mail Studio does not delete them.
