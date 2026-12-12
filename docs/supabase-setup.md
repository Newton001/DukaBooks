# Setting up the hosted Supabase project

Project ref: `ljxyydkakomdtuikkmbe`. App URL: `https://duka-books-mhv5.vercel.app` (replace with your own domain later).

`supabase/config.jsonc` is for the local stack and CI only (it has test phone codes and a placeholder SMS provider). Do **not** run `supabase config push` with it. Set the hosted project by hand as below.

## 1. Database

```sh
pnpm dlx supabase login
pnpm dlx supabase link --project-ref ljxyydkakomdtuikkmbe   # asks for the database password
pnpm dlx supabase db push                                   # applies supabase/migrations
```

## 2. Auth > URL configuration

- Site URL: `https://duka-books-mhv5.vercel.app`
- Redirect URLs: `https://duka-books-mhv5.vercel.app/**` and, for previews, `https://duka-books-*-newton001s-projects.vercel.app/**` (check the preview host name in Vercel)

## 3. Auth > Providers

- Email: on. Confirm email: on. Minimum password length: 8.
- Phone: on. SMS is sent by our hook (step 5), so the built-in SMS provider settings are not used.

## 4. Auth > Emails > Templates

Paste `supabase/templates/confirm.html` into "Confirm signup" and `supabase/templates/recovery.html` into "Reset password". Their links carry a token hash to `/auth/confirm`, so they work even when opened on a different phone.

Sending email: Supabase's built-in email only reaches members of the Supabase project and is heavily rate-limited. Real customers need a custom SMTP server (Auth > Emails > SMTP settings). Waiting on the owner's choice of provider.

## 5. Auth > Hooks > Send SMS

- Type: HTTPS. URL: `https://duka-books-mhv5.vercel.app/api/hooks/send-sms`
- Generate the secret there and copy it (it looks like `v1,whsec_...`).
- In Vercel, set:
  - `SEND_SMS_HOOK_SECRET` = that secret
  - `AT_USERNAME` = `sandbox`
  - `AT_API_KEY` = the Africa's Talking **sandbox** API key
  - `AT_ENV` = `sandbox`

In sandbox mode the codes appear in the Africa's Talking simulator (developers.africastalking.com > Sandbox > Launch simulator), not on real phones. Going live (`AT_ENV=production`, a live username and key, a sender ID) needs the owner's approval and costs per SMS.

## 6. Vercel environment variables (Production and Preview)

| Name                                   | Value                                      |
| -------------------------------------- | ------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`             | `https://ljxyydkakomdtuikkmbe.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the publishable key                        |
| `NEXT_PUBLIC_APP_URL`                  | `https://duka-books-mhv5.vercel.app`       |
| `SEND_SMS_HOOK_SECRET`, `AT_*`         | see step 5                                 |

The Vercel Supabase integration's names (`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) also work. Redeploy after changing variables: `NEXT_PUBLIC_*` values are built into the app.
