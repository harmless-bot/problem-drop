# Problem Drop

A simple, mobile- and web-friendly form for collecting real-world problems (text in English, Hinglish, Hindi, or any language + optional photos) with a passcode-protected `/inbox` reader dashboard.

## Run Locally

```bash
npm install
cp .env.example .env
# Edit .env and set a strong ADMIN_PASSCODE
npm start
```

- Public form: `http://localhost:3000`
- Team inbox: `http://localhost:3000/inbox`

## Environment Variables

- `PORT` — Server port (default: `3000`)
- `ADMIN_PASSCODE` — Passcode required to access `/inbox` and admin APIs (set a strong value in `.env` before deploying publicly)
- `WEBHOOK_URL` — Optional webhook URL (Discord/Slack/generic) notified on new submissions
