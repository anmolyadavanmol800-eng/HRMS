# Live setup: backend on Render, frontend on Vercel, database on MongoDB Atlas

## Quick checklist (do in this order)
1. **Atlas**: database user + Network Access `0.0.0.0/0`; copy the connection string and add the database name `goodcreditfinance` before the `?`. Use a **new, empty** database name for a fresh start.
2. **GitHub**: push the folder (no `.env` is uploaded - it is in `.gitignore`).
3. **Render** (Root Directory `backend`, Build `npm install`, Start `npm start`) -> Environment: `NODE_ENV=production`, `MONGO_URI=<atlas string>`, `JWT_SECRET=<48+ random characters>`, `CLIENT_URL=<your vercel address, no slash>`, plus the login lines copied from `backend/.env` (also `SMTP_*` for reset e-mails, optional): `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `COFOUNDER_EMAIL`, `COFOUNDER_PASSWORD`, `HR1_EMAIL`, `HR1_PASSWORD`, `MANAGER_EMAIL`, `MANAGER_PASSWORD` (optional `*_NAME`). Nothing else.
   Logs must show `Connected to MongoDB database` and `Logins: created ADMIN ...`. `https://YOUR-BACKEND.onrender.com/api/health` must say ok.
4. **Vercel** (Root Directory `frontend`, Framework Vite) -> Environment: `VITE_API_URL=https://YOUR-BACKEND.onrender.com/api` -> Deploy (Redeploy if you add it later).
5. Open the Vercel address and sign in: `Admingoodcredit@gmail.com` (CEO Sudhanshu Yadav) or `priyafashion07@gmail.com` (Co-Founder Priya) with password `Admin@12345`, then change it from your profile.
6. The logins come from those Render variables at every start, also on a database that already has data. To change an e-mail or password later: edit the variable on Render -> save (it redeploys) -> that same account now uses the new value. A password a person chose inside the app is kept while the variable is unchanged.

Upload this whole folder to ONE private GitHub repo (it has `backend/` and `frontend/`). Never upload a `.env` file.

## 1. Database (MongoDB Atlas, free M0)
- Create a database user (strong password) and under Network Access allow `0.0.0.0/0`.
- Connection string: `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/goodcreditfinance?retryWrites=true&w=majority` (keep the database name `goodcreditfinance`).

## 2. Backend on Render (Web Service)
- Runtime **Node**, **Root Directory: `backend`**, Build Command `npm install`, Start Command `npm start`, Instance **Free**. Do not set a port (Render sets `PORT` itself).
- Environment variables (see `backend/.env`): `NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET` (48+ random characters), `CLIENT_URL` (the Vercel address, e.g. `https://your-site.vercel.app`, no slash)). No admin or staff e-mail goes into the variables.
- Open `https://YOUR-BACKEND.onrender.com/api/health` - it must answer `ok`.
- In production the server refuses to start without a strong `JWT_SECRET`. The reason is written in the Render Logs.
- Files (attendance selfies) are stored inside MongoDB because Render's free disk is erased on restart.

## 3. Frontend on Vercel
- Import the same repo. **Root Directory: `frontend`**, Framework **Vite**, Install `npm install`, Build `npm run build`, Output `dist`.
- Environment variable: **`VITE_API_URL`** = `https://YOUR-BACKEND.onrender.com/api` (must end with `/api`). Set it BEFORE deploying; after changing it press **Redeploy**.
- Then put the Vercel address into `CLIENT_URL` on Render and redeploy Render.

Use the **main** Vercel address (the one without random letters) in `CLIENT_URL`; Vercel preview addresses are different and would be blocked. Render free sleeps when idle, so the first login after a pause can take up to a minute (the page says so).

If the login page says "Cannot reach the backend", `VITE_API_URL` is missing or wrong (or the frontend was not redeployed after setting it).

## 4. After the first start
1. At the first start the server creates the two owner logins from the `ADMIN_` and `COFOUNDER_` variables (starting values: `Admingoodcredit@gmail.com` (CEO Sudhanshu Yadav) and `priyafashion07@gmail.com` (Co-Founder Priya), password `Admin@12345`). Everybody else (HR, managers, TLs, employees) is added from inside the app. Put your own passwords in the Render variables before the first start.
   Then: Employees -> Add for Team Leaders (Manager role, designation Team Leader) and staff.
   Real e-mails later: Employees -> Edit -> Email -> Save, then Reset password.
2. Settings -> stand inside the office -> **Use my current location** -> Save (the starting point is an estimate).
3. Employees -> Import (`docs/employees-template.csv`) or let staff use Register and approve them.
4. To change someone's email later: Employees -> Edit -> Email -> Save, then Reset password.

## 5. Keep it awake and backed up
Free Render sleeps after 15 minutes; create a free UptimeRobot monitor on `https://YOUR-BACKEND.onrender.com/api/health` every 5 minutes. Atlas free has no automatic backups - use `mongodump` or upgrade. For a real client use paid tiers.

Optional S3/R2 storage variables (`S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`) are supported if the database should not hold files.
