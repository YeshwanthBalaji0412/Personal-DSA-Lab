# Deploying DSA Lab (public URL via GitHub + Render)

This gives you an HTTPS URL you can share with friends. Render builds the
`Dockerfile` (Java + Python + Node), so it runs **exactly** like it does locally.
It auto-redeploys every time you push to GitHub.

> Why not Vercel? Vercel only runs serverless functions / static sites — it has
> no JDK or Python and can't spawn the compiler/debugger this app needs. Render
> gives the same "connect GitHub → auto-deploy" flow but can actually run it.

## Step 1 — Put the code on GitHub

1. Create a new **empty** repo on https://github.com/new (no README, name it e.g. `dsa-lab`).
2. Push this project to it:
   ```bash
   cd /Users/yeshwanthbalaji/Documents/coding/dsa-lab
   git remote add origin https://github.com/<your-username>/dsa-lab.git
   git push -u origin main
   ```

## Step 2 — Deploy on Render

1. Go to https://render.com and sign in **with GitHub**.
2. **New +** → **Web Service** → pick your `dsa-lab` repo.
3. Render auto-detects the `Dockerfile`. Leave the build/start commands blank.
4. Choose an instance type:
   - **Free** — fine for trying it out. Sleeps after ~15 min idle (≈50s cold start) and has 512MB RAM.
   - **Starter ($7/mo)** — recommended for sharing: always-on, no cold starts.
5. Under **Environment**, add a variable (optional but recommended):
   - `APP_PASSWORD` = a password of your choice.
     - Set it → only people you give the password to can use it.
     - Leave it unset → anyone with the URL can use it (they can run code on your server — riskier).
   - **Do NOT** set `OPENAI_API_KEY` — each visitor enters their own key in the app.
6. Click **Create Web Service**. First build takes a few minutes. You'll get a URL like
   `https://dsa-lab-xxxx.onrender.com`.

(Alternative one-click: **New + → Blueprint** uses the included `render.yaml`.)

## Step 3 — Use it & share it

1. Open the URL. If you set `APP_PASSWORD`, the browser asks for login — use **any username**
   and the password you chose.
2. Click ⚙ **Settings** and paste your **OpenAI API key** (stored only in your browser).
   - Without a key: Run Tests, Trace & Walkthrough still work. Only **Explain** needs the key.
3. Share with friends:
   - Send them the **URL** (and the **password**, if you set one).
   - Each friend opens ⚙ Settings and pastes **their own** OpenAI key.

## Updating later

Just push to GitHub — Render rebuilds and redeploys automatically:
```bash
git add -A && git commit -m "..." && git push
```

## Notes

- The app runs untrusted code inside the container (isolated from the host, non-root user,
  with execution timeouts). The `APP_PASSWORD` gate is your main protection against abuse.
- Free tier RAM (512MB) is enough for typical DSA programs; very large inputs may be slow.
