# Mail Studio server setup

Mail Studio works without this setup, but only in **Basic sending**: a fixed message, and no delivered or bounced results. This setup turns on custom messages, saved campaigns, live delivery and bounce results, and earlier-bounce, dead-domain and already-sent checks.

It adds new `mail_studio_*` tables and two new functions. It does not change `send-emails`, `send-jain-certificates`, `smooth-responder` or any existing table.

## Before you start

- **Resend plan.** The free plan allows 100 emails a day and 3,000 a month. Sending 10,000 needs a paid plan with enough monthly volume.
- **Sender domain** verified in Resend (SPF and DKIM). Add a DMARC record too.
- Supabase CLI signed in to the project: `supabase login`, then `supabase link --project-ref <project-ref>`.

## 1. Create the tables

Open the Supabase dashboard, SQL Editor, paste all of `supabase/migrations/20261226100000_mail_studio.sql` and run it once. It runs as one transaction, so an error leaves nothing behind.

Staff access uses the existing `enrollment_mail_operators` and `distribution_mail_operators` tables.

## 2. Set the secrets

```
supabase secrets set RESEND_API_KEY=re_... SENDER_EMAIL=letters@your-domain SENDER_NAME="DMCFS"
```

If the existing functions already use these names, check the values first with `supabase secrets list`: changing one changes it for them too.

Optional: `MAIL_STUDIO_RATE`, letters per second from 1 to 10. The default is 6. Resend allows 10 a second for the whole account.

## 3. Deploy the functions

```
supabase functions deploy mail-studio
supabase functions deploy mail-studio-webhook --no-verify-jwt
```

`--no-verify-jwt` is needed because Resend cannot sign in. The function checks Resend's signature instead.

## 4. Turn on delivered and bounced results

1. In Resend, open Webhooks and add `https://<project-ref>.supabase.co/functions/v1/mail-studio-webhook`.
2. Select `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed` and `email.suppressed`.
3. Copy the signing secret and run `supabase secrets set RESEND_WEBHOOK_SECRET=whsec_...`

Mail Studio should now show **Full tracking on**.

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
