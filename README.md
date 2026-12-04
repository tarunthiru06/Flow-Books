# Folio Books

Full-stack online book & manga reading platform powered by **Internet Archive**, **Open Library**, **MangaDex**, and **Folio Concierge (AI Scholar)**.

## Features
- **Instant Book & Manga Reader:** `0ms` rolling off-screen pre-rendered page flips, **2-Page** open-book spread view, **Sepia** paper tint, Apple Books–style page-curl animation, and **Focus Mode** (double-click / double-tap).
- **Live-Verified Discovery & Explore:** Curated monthly shelves, genre-filtered Explore pills (100% live Internet Archive PDFs), real ratings, and personalized *"Because you read…"* recommendations (Book → Book & Manga → Manga).
- **Smart Search:** Hybrid Open Library + Internet Archive + MangaDex search with automatic typo correction, author-name search, and comic digest/publisher support.
- **AI Scholar (Folio Concierge):** Tool-calling reading guide that verifies every recommended book live on Internet Archive or MangaDex and supports your own Gemini, Groq, OpenAI, or OpenRouter API key.
- **Continue Reading & Library:** Automatic page & chapter resume for both Books and Manga, reading streaks, and temporary session URLs.

## Quick Start

1. **Install dependencies (root, backend, and frontend):**
   ```bash
   npm run install:all
   ```

2. **Configure environment (optional for AI Scholar server key):**
   Copy `backend/.env.example` to `backend/.env` if you want a default server-side key, or paste your own API key directly inside the **AI Scholar** page in the app.

3. **Run both backend and frontend with one command:**
   ```bash
   npm run dev
   ```
   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:5000`
