# ShareRoom

ShareRoom has two parts and one frontend copy:

- **GitHub Pages frontend:** all HTML, CSS, and browser JavaScript is in `docs/`.
- **Railway backend:** `app.py` is an API and Socket.IO service. It does not serve frontend pages.

The frontend calls the backend for room creation and ICE configuration, then connects to its Socket.IO endpoint for room state and WebRTC signaling. Screen video and audio travel directly between browsers.

## Project files

```text
share_room/
├── app.py                 Flask API and Socket.IO backend
├── requirements.txt       Python backend dependencies
├── Procfile               Railway web start command
├── .env.example           Backend environment variable reference
├── .gitignore             Local files excluded from Git
├── README.md
└── docs/                  GitHub Pages source
    ├── index.html
    ├── room.html
    ├── css/style.css
    └── js/
        ├── config.js      Set the deployed backend URL here
        ├── home.js
        └── room.js
```

## Deploy to Railway and GitHub Pages

### A. Put the project on GitHub

1. Create a GitHub repository, for example `share-room`.
2. From this project folder, push the files to the repository's `main` branch. If Git is not initialized yet, run:

   ```powershell
   git init
   git add app.py requirements.txt Procfile .env.example .gitignore README.md docs
   git commit -m "Build ShareRoom"
   git branch -M main
   git remote add origin https://github.com/YOUR-GITHUB-NAME/share-room.git
   git push -u origin main
   ```

   Replace `YOUR-GITHUB-NAME` with your GitHub username. If Git says a remote already exists, use `git remote set-url origin ...` instead of `git remote add`.

### B. Deploy the Flask backend on Railway

1. In Railway, create a project and choose **Deploy from GitHub repo**. Connect GitHub if asked, then select `share-room`.
2. Open the service settings and set the **Start Command** to:

   ```text
   gunicorn --worker-class gthread --threads 100 --bind 0.0.0.0:$PORT app:app
   ```

3. In the Railway service **Variables** tab, add:

   | Variable | Value |
   | --- | --- |
   | `SECRET_KEY` | A long, random secret value |
   | `CORS_ALLOWED_ORIGINS` | Your Pages origin, such as `https://YOUR-GITHUB-NAME.github.io` |
   | `FLASK_DEBUG` | `0` |

   For a project site like `https://YOUR-GITHUB-NAME.github.io/share-room/`, the CORS origin is only `https://YOUR-GITHUB-NAME.github.io`. Do not include `/share-room/`. Do not set `PORT`; Railway supplies it.

4. Deploy the service. Under **Settings → Networking → Public Networking**, generate a Railway domain. Railway will give you an HTTPS address ending in `.up.railway.app`.
5. Open `https://YOUR-RAILWAY-DOMAIN/health`. It should return `{"status":"ok"}`.

### C. Point the frontend to Railway and publish GitHub Pages

1. Edit `docs/js/config.js` and replace the empty value with your Railway HTTPS origin, without a trailing slash:

   ```js
   window.SHAREROOM_BACKEND_URL = 'https://YOUR-RAILWAY-DOMAIN.up.railway.app';
   ```

2. Commit and push the change:

   ```powershell
   git add docs/js/config.js
   git commit -m "Connect frontend to Railway backend"
   git push
   ```

3. In the GitHub repository, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, choose `main`, and choose the `/docs` folder. Save.
4. Wait for the Pages deployment, then open the Pages URL. Create a room and confirm its URL becomes `room.html?code=XXXXXX`.

Railway redeploys when backend files are pushed. GitHub Pages publishes the frontend from `docs/`. The `.venv/` folder is ignored and should not be uploaded.

## Run locally

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

The Flask backend is at <http://localhost:5000>. Serve `docs/` with VS Code Live Server to test the static frontend. If it is hosted on `localhost` or `127.0.0.1` at a port other than 5000, it automatically connects to Flask on port 5000. The local backend allows the usual Live Server origins (`localhost:5500` and `127.0.0.1:5500`). `getDisplayMedia()` works on localhost.

## Verify after deployment

1. Open the Pages URL in two browser profiles or tabs and create two rooms.
2. Join each room from another tab or device. Check participant counts stay independent.
3. Start sharing in both rooms. Each room should display only its own screen.
4. Join another browser in an active room and confirm it receives the stream.
5. Attempt a second share in the same room; the backend should reject it.
6. Stop sharing or close tabs; the count should update and empty rooms should be removed.

## Security and operating limits

- Room codes are six random characters and act as public bearer links. Anyone with a room link can join; there are no accounts or passwords.
- Remote browser origins are only allowed when listed in `CORS_ALLOWED_ORIGINS`. CORS is not authentication and does not stop non-browser clients from calling public endpoints.
- Room state is held in memory. Restarts clear rooms, and multiple backend instances do not share rooms. Use one backend instance for this MVP.
- Unjoined room codes expire after 15 minutes when the backend next handles a room request. Joined rooms are removed when their last participant disconnects.
- The client uses a public STUN server. Strict networks may require TURN.
- Railway plan usage and limits can change; check the current Railway plan before relying on free or low-cost hosting. Long-running screen-share sessions need the service and WebSocket connection to stay available.
- System audio capture depends on the browser, OS, and selected source. No camera permission is requested. Viewer playback starts muted so Chrome can autoplay video; viewers can click **Turn audio on**.

## Optional TURN

The backend returns ICE settings from `/api/ice-config`. Set `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL` in Railway variables. `TURN_URLS` accepts comma-separated `turn:` or `turns:` URLs. Use provider credentials and do not commit them. Browsers receive TURN credentials, so short-lived credentials are preferred for production.
