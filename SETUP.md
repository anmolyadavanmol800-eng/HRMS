# VS Code mein setup (Windows) - step by step

## 1. Ek baar install karo
1. **Node.js 20 LTS** - https://nodejs.org (LTS button). Install ke baad VS Code ka naya terminal kholke check karo: `node -v` (v20 ya upar) aur `npm -v`.
2. **VS Code** - https://code.visualstudio.com
3. **Git** - https://git-scm.com (sirf GitHub par code daalne ke liye).
4. **MongoDB**: local computer par installed aur chalu (`services.msc` mein MongoDB Server Running). Live ke liye Atlas (DEPLOY.md step 1).

## 2. Zip ko VS Code mein kholo
1. Zip ko **Extract All** karo (Desktop ya Documents mein, `C:\` ke andar bahut lamba path mat rakho).
2. VS Code -> **File -> Open Folder** -> `good-credit-finance-crm-hrms` folder chuno.
3. Left side mein `backend` aur `frontend` dono folders dikhne chahiye.

## 3. `.env` files (backend ki alag, frontend ki alag)
Har folder mein sirf ek file hai: `backend/.env` aur `frontend/.env`. Dono pehle se bhari hui hain, kuch copy ya rename nahi karna.
- `backend/.env`: server, MongoDB, logins, office location, email (SMTP), storage, sab kuch. `JWT_SECRET` bhi bhara hua hai.
- `frontend/.env`: sirf `VITE_API_URL`. Local mein khali rehta hai (dev server khud backend se jod deta hai).

Kaam ki baatein:
1. `JWT_SECRET` bana hua hai, use kisi ko mat dikhao.
2. CEO/Co-Founder/HR/Manager ke email aur password `backend/.env` mein hain. Badalke backend restart karo (`Ctrl + C`, phir `npm run dev`) to wahi account naye email/password par chalega.
3. Office ki location `OFFICE_LAT`, `OFFICE_LNG`, `OFFICE_RADIUS_METERS` mein hai. Better: Admin login karke Settings mein office ke andar khade hoke "Use my current location" dabao aur Save karo.
4. Forgot password: local test ke liye `ALLOW_DEV_RESET_TOKEN=true` pehle se hai (page par hi reset ho jaata hai). Asli email ke liye `SMTP_USER`, `SMTP_PASS` (Gmail App Password) aur `SMTP_FROM` bharo.
5. Live ke liye Render/Vercel ke settings mein wahi naam daalte hain. `.env` GitHub par upload nahi hoti.

## 4. Backend chalao (terminal 1)

       cd backend            (agar pehle se backend mein ho to skip)
       npm install
       npm run dev

`Good Credit Finance API running on http://localhost:5000` dikhna chahiye.

## 5. Frontend chalao (terminal 2)
Terminal panel mein **+** (ya split icon) dabake naya terminal kholo:

       cd frontend
       npm install
       npm run dev

Browser mein **http://localhost:5173** kholo. Backend start par 2 login bante hain (password dono ka `Admin@12345`): `Admingoodcredit@gmail.com` (CEO Sudhanshu Yadav) aur `priyafashion07@gmail.com` (Co-Founder Priya). Login karke chaho to password badal lo. Baaki sab (HR, Manager, TL, employee) app mein Employees -> Add employee se jodo. Purane database se dummy data hatana ho: backend folder mein `npm run clean-data -- --yes`. Apni `backend/.env` mein bhi `ADMIN_PASSWORD=Admin@12345` aur `COFOUNDER_PASSWORD=Admin@12345` kar do (purani lines hone par purana password wapas aa jata hai).
Frontend ki `.env` local mein khali rehti hai (dev server khud backend se jod deta hai). Vercel par `VITE_API_URL` dashboard mein daalna hota hai.

## 6. Band karna / dobara chalana
Terminal mein `Ctrl + C`. Dobara chalane ke liye sirf `npm run dev` (install dobara nahi).

## 7. GitHub par daalna (Render/Vercel ke liye)
VS Code terminal, project ke sabse bahar wale folder mein:

       git init
       git add .
       git status          (check: .env NAHI dikhni chahiye; dikhe to mat push karo)
       git commit -m "Good Credit Finance"
       git branch -M main
       git remote add origin https://github.com/APNA-USERNAME/APNA-REPO.git
       git push -u origin main

Repo **private** rakho. Uske baad DEPLOY.md ke steps (Render root = `backend`, Vercel root = `frontend`).

## 8. Common errors
| Error | Matlab / Fix |
|---|---|
| `vite: command not found` | Tum `frontend` folder mein nahi ho ya `npm install` nahi chala. `cd frontend` -> `npm install`. Vercel par Root Directory `frontend`. |
| `ERR_DLOPEN_FAILED` (rollup) | `frontend/node_modules` aur `frontend/package-lock.json` delete karo, phir `npm install`. |
| `MongooseServerSelectionError` / connect error | `MONGO_URI` galat hai, ya Atlas Network Access mein `0.0.0.0/0` allow nahi. Password mein special character ho to URL-encode karo (`@` -> `%40`). |
| Login par "Invalid email or password" (pehle ka data wala database) | `backend` folder mein `npm run logins` chalao (`.env` ke hisaab se login ban/badal jaate hain). Password `.env` wale par wapas karna ho: `npm run logins -- --reset`. |
| `ECONNREFUSED 127.0.0.1:27017` | Local MongoDB chalu nahi hai. Windows `services.msc` -> MongoDB Server -> Start. |
| `EADDRINUSE 5000` | Backend pehle se chal raha hai. Purana terminal band karo. |
| Login par "Cannot reach the backend" | Backend chal nahi raha, ya live site par `VITE_API_URL` nahi laga / redeploy nahi hua. |
| Server start nahi hota (production) | Render Logs padho: weak ya khali `JWT_SECRET`. |
| Camera / location nahi chalta | Sirf `https` ya `localhost` par chalta hai. |

## Kaun login kar sakta hai
Admin, HR, Manager/Team Leader aur Employee. **Customer ka login nahi hota** - customers sirf leads mein data hote hain.


## Naya employee login jodna (local)
Employee jodna ho to app mein Employees -> Add employee, ya terminal se (MongoDB chalu hona chahiye): `npm run add-employee -- email@gmail.com "Naam"` (password `Admin@12345`).
