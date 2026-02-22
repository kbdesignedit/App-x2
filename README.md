# 🧭 Remote Compass

Katlyn Brown's private automated job search tracker.

## Running on Replit

1. Upload this folder to a new Replit (Python)
2. Click **Run** — the app starts on port 3000
3. Click **Run Now** in the sidebar to fetch your first batch of jobs

## Stack

- **Backend**: Python + Flask
- **Database**: SQLite (auto-created at `data/remote-compass.db`)
- **Frontend**: Vanilla JS + TailwindCSS (no build step needed)

## How it works

1. Fetches 10 RSS job feeds (RemoteOK, WeWorkRemotely, Himalayas, Remotive, etc.)
2. Filters for: Remote ✓ · Full-time ✓ · $60k+ minimum ✓
3. Scores each job 0–100 based on title, skills (ADDIE, Articulate, SCORM…), and target companies
4. Shows only matching jobs in the dashboard
