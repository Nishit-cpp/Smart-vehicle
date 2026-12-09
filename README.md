# Smart Vehicle QR Alert & Emergency System

A privacy-focused, full-stack web application that connects bystanders and vehicle owners via printable QR decals—without exposing the owner's personal phone number. Built with an analog-tactile retro UI, real-time Server-Sent Events (SSE), and a PIN-protected Digital Glovebox.

## Key Features

- **Privacy Shield Mode:** Toggleable per vehicle. When enabled, direct `tel:`, `wa.me`, and `sms:` links are hidden and blocked on the backend (`/dial`), routing bystanders to anonymous photo and voice-drop alerts instead.
- **Public Vehicle Scan Page (`/v/:vehicle_uuid`):**
  - One-tap parking issue tags, camera photo proof upload, and 15-second voice drop recording.
  - Real-time **Live ETA Countdown** banner pushed from the owner's dashboard via SSE.
  - **ICE Medical Drawer** with blood group, emergency helplines (`112`, `108`, `100`, `1073`), and HTML5 Geolocation Google Maps pin.
  - **Stolen Vehicle Warning Banner** when flagged by the owner.
- **Owner Dispatch Console (`/dashboard`):**
  - Multi-vehicle QR registry with tactile rocker switches for **Parking Alerts**, **Privacy Shield**, and **Stolen Mode**.
  - **Live Alert Inbox** with playable voice drops, photo proof, and one-click **2 / 5 / 10 Min ETA** broadcast buttons.
  - **Web Audio API Retro Alarm** and **Web Push Notification** support for instant alerts.
- **PIN-Locked Digital Glovebox (`/v/:vehicle_uuid/vault`):**
  - Securely stores vehicle documents (RC, Insurance, PUC) protected by a `bcrypt`-hashed 4-digit PIN and signed 15-minute session cookies.
- **Printable QR Decals (`/print/:vehicle_uuid`):**
  - Print-optimized hazard-stripe sticker layout using `@media print` rules.

## Tech Stack

- **Backend:** Node.js (v22.x), Express.js, Server-Sent Events (SSE)
- **Database:** SQLite (`better-sqlite3`)
- **Security & Auth:** `bcrypt` password/PIN hashing, HTTP-only signed session cookies
- **Frontend:** Vanilla HTML5, CSS3 (Analog-Tactile Retro Design System), JavaScript, Web Audio API

## Quick Start (Local Setup)

1. **Clone the repository**
   ```bash
   git clone [https://github.com/Nishit-cpp/Smart-vehicle.git](https://github.com/Nishit-cpp/Smart-vehicle.git)
   cd Smart-vehicle

2. Install dependencies
   npm install

 3. Seed the SQLite database
    npm run seed

 4. Start the server
    npm start

 5. Open http://localhost:3000 in your browser.


 6. Future Scope (Production Roadmap)
    
    True Masked Calling: Integrate cloud telephony APIs (Exotel / Twilio) to bridge bystander-to-owner calls through              temporary virtual proxy numbers.

    Automated Cellular Voice Alerts: Trigger automated outbound voice calls to ring the owner's phone offline when an urgent      alert is submitted.

    Native Mobile App: Wrap the web frontend using Capacitor with Firebase Cloud Messaging (FCM) fullScreenIntent for loud,       persistent lock-screen alarms.

    Cloud Deployment: Host with HTTPS on Render/AWS and migrate SQLite to PostgreSQL or Turso for persistent cloud storage.
