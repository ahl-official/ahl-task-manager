# Voice Drafts

An admin records instructions; the app turns them into draft tasks. Drafts appear only in
the admin panel, where any admin can check and approve them. Nothing is assigned or sent
on WhatsApp until then.

Flow: `/record` → `POST /api/drafts` (AssemblyAI transcription, then task extraction) →
`/admin/drafts` → Approve → the normal `POST /api/tasks`.

## Deploy (in this order)

1. Cloudflare worker: `cd cloudflare`, then `npx wrangler deploy`.
   The `voice_drafts` table is created on first use.
2. The web app, as usual (Vercel). It uses the existing `ASSEMBLYAI_API_KEY`.

## Samsung side key setup (once, on the admin's phone)

1. In Chrome, log in to the Task Manager.
2. Open `<app address>/record`, allow the microphone, then Chrome menu → Add to Home screen → Install.
   The new app is called **Record Tasks**.
3. Phone Settings → Advanced features → Side button (or Function key) → Double press →
   Open app → **Record Tasks**.

Menu names differ a little between One UI versions.

## Limits

- The phone may need unlocking before the recorder opens.
- Keep the screen on while recording.
- Up to 15 minutes per recording; it needs internet to send.
- If the recording fails to send, "Send again" retries while the screen stays open.
  Closing it loses the recording.
- The login lasts 14 days. After that, log in again.

## Recorder app and developer recordings site

- Test on this PC: double-click `E:\ahl-voice\start.cmd`.
- The phone uploads each recording, the server saves the audio and then makes the drafts. The phone
  removes its copy only when both worked; otherwise it keeps it and retries.
- Developer site: `/dev` on the worker (play, download, delete), opened with `DEV_ADMIN_KEY`.
  It is separate from the task manager.
- Phone logs (developer only): `adb logcat -s AHL`.
- Before deploying: create the R2 bucket, set `DEV_ADMIN_KEY` and uncomment `r2_buckets` in
  `cloudflare/wrangler.toml`. Without them phone uploads are refused and stay on the phone.
