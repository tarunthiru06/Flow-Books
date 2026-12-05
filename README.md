<div align="center">

<img src="docs/banner.png" alt="Folio Books Banner" width="760" />

# Folio Books

**Discover and read free books and manga online — live-verified, ad-free, and instant.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)

[Demo](#-demo) · [Features](#-features) · [Quick Start](#-quick-start) · [Roadmap](#-roadmap) · [Clone Repo](https://github.com/tarunthiru06/Folio-Books.git)

</div>

---

##  Demo

<!-- DEMO VIDEO: replace the line below with a YouTube link or drag-and-drop an .mp4 here -->
> 🎥 Demo video
> 

https://github.com/user-attachments/assets/ff8d149c-c45f-4afe-b312-0e209039316a







---

##  About

**Folio Books** is a full-stack web reader that lets you search, discover, and read free English books and manga in one clean interface. It solves the usual dead-link problem by verifying every book live on Internet Archive (or Project Gutenberg) and every manga series on MangaDex before you open it.

---

##  Table of Contents

- [Demo](#-demo)
- [About](#-about)
- [Features](#-features)
- [Tech Stack](#-tech-stack)
- [How It Works](#️-how-it-works)
- [Quick Start](#-quick-start)
- [Environment Variables](#-environment-variables)
- [Project Structure](#-project-structure)
- [Screenshots](#️-screenshots)
- [Roadmap](#️-roadmap)
- [Contributing](#-contributing)
- [License](#-license)
- [Author](#-author)

---

##  Features

### Reader
- **0ms Page Flips:** Rolling off-screen canvas pre-renderer keeps the next 8 pages painted in RAM for zero-lag turns.
- **2-Page Book Spread:** Toggle between single-page and side-by-side open-book layout on desktop and tablet.
- **Reading Themes:** Switch between Light, warm `#f4ecd8` Sepia paper tint, and Dark mode.
- **Page-Curl & Focus Mode:** Smooth page-turn animation plus double-click / double-tap distraction-free reading.
- **Pinch Zoom & Local PDF Upload:** Smooth zoom/pan gestures and support for opening local PDF files.

### Discovery & Search
- **Live-Verified Search:** Hybrid Open Library, Internet Archive, and MangaDex search that filters out unreadable editions and fixes typos automatically.
- **Author & Publisher Support:** Dedicated author search plus direct Internet Archive comic/digest lookup (e.g., *Tinkle*).
- **Curated Explore & Monthly Shelves:** Rotating monthly Home shelves and pure genre-filtered Explore pills backed by live Internet Archive PDFs.
- **Smart Recommendations:** Stable 7-day / completed-book *"Because you read…"* card that matches Book → Book and Manga → Manga.

### AI Scholar (Folio Concierge)
- **Verified AI Recommendations:** Tool-calling reading guide that checks Internet Archive and MangaDex live before recommending any title.
- **Bring Your Own Key:** Works with Google Gemini, Groq, OpenAI, or OpenRouter keys pasted right in the UI or configured on the server.
- **Ephemeral Sessions:** Preserves chat and temporary book URLs while you preview/read a book and press Back, then resets cleanly when closed.

### Library & Progress
- **Continue Reading & Auto-Resume:** Remembers your exact page for books and exact chapter + page for manga.
- **Reading Vault & Streaks:** Save books to Want to Read, track Currently Reading and Completed shelves, and view daily reading activity.
- **Temporary Session URLs:** Never stores permanent PDF links in the repo; active session URLs clear automatically on leave or completion.

---

##  Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 5, Tailwind CSS 4, React Router 7, Lucide React, PDF.js |
| **Backend** | Node.js, Express 4, CORS, dotenv, nodemon |
| **Book & Manga Sources** | Internet Archive, Open Library, MangaDex, Project Gutenberg (Gutendex), Google Books / Apple Books (synopses) |
| **AI Providers** | Google Gemini, Groq, OpenAI, OpenRouter |

---

##  How It Works

```mermaid
flowchart LR
  U["Browser (React + PDF.js)"] -->|"/api/books/* & /api/ai/*"| B["Express Backend (:5000)"]
  B -->|"Search & metadata"| OL["Open Library"]
  B -->|"Live PDF verify & stream"| IA["Internet Archive / Gutenberg"]
  B -->|"Hosted EN chapters & ratings"| MD["MangaDex API"]
  B -->|"Tool-calling chat"| AI["Gemini / Groq / OpenAI / OpenRouter"]
  U -->|"/api/proxy-pdf"| B
  B -->|"RAM cache / HTTP Range stream"| IA
```

---

##  Quick Start

### Prerequisites
- **Node.js 18+** and **npm** <!-- TODO: Pin exact Node version in package.json engines if needed -->

### Run Locally

1. **Clone the repository** ([HTTPS](https://github.com/tarunthiru06/Folio-Books.git)):
   ```bash
   git clone https://github.com/tarunthiru06/Folio-Books.git
   cd Folio-Books
   ```

2. **Install all dependencies (root, backend, and frontend):**
   ```bash
   npm run install:all
   ```

3. **Optional — configure backend environment:**
   ```bash
   cp backend/.env.example backend/.env
   ```
   *(You can also skip this and paste an AI API key directly inside the **AI Scholar** page.)*

4. **Start both servers with one command:**
   ```bash
   npm run dev
   ```

| Service | Local URL |
| --- | --- |
| **Frontend (Vite)** | `http://localhost:5173` |
| **Backend API (Express)** | `http://localhost:5000` |

---

##  Environment Variables

<details>
<summary>View all variables from <code>backend/.env.example</code></summary>

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | Backend server port (defaults to `5000`). |
| `AI_API_KEY` | No | Optional server-side API key for AI Scholar (Gemini, Groq, OpenAI, or OpenRouter). Users can also supply a key in the UI. |
| `AI_INSTRUCTIONS_PATH` | No | Path to the Folio Concierge system prompt (`./src/prompts/folio-concierge.md`). |
| `GOOGLE_CLIENT_ID` | No | Google OAuth 2.0 Web Client ID for optional Sign in with Google library sync. |

</details>

---

##  Project Structure

<details>
<summary>View project folder tree</summary>

```text
Folio-Books/
├── backend/
│   ├── src/
│   │   ├── catalog/         # Curated Internet Archive metadata & genre pools (no stored PDF URLs)
│   │   ├── controllers/     # Express route handlers for books, search, recommendations, and resolution
│   │   ├── prompts/         # System instructions for Folio Concierge (AI Scholar)
│   │   ├── routes/          # API routes (/api/books, /api/progress, /api/auth)
│   │   ├── services/        # Book/Manga detectors, Open Library, Internet Archive, Gutenberg, PDF cache, AI service
│   │   └── index.js         # Express entry point & /api/proxy-pdf streamer
│   └── .env.example         # Public environment variable template
├── frontend/
│   ├── src/
│   │   ├── components/      # Header, Sidebar, MobileNav, BookRow, TrendingSlider, BookCover
│   │   ├── context/         # LibraryContext & AuthContext (browser localStorage state)
│   │   ├── pages/           # Home, Browse (Explore), SearchResults, BookDetail, Reader, Library, AiCompanion
│   │   ├── services/        # API client, book descriptions, and temporary session stores
│   │   └── utils/           # Manga detection, cover palette extraction
│   └── package.json
├── scripts/
│   └── dev.js               # Single-command launcher for backend + frontend
├── docs/                    # Documentation & screenshot asset placeholders
├── LICENSE                  # MIT License
└── package.json             # Root scripts (install:all, dev, start, build)
```

</details>

---

##  Screenshots

| Reader (2-Page & Sepia) | Explore & Trending |
| :---: | :---: |
| ![Reader Screenshot](docs/reader-spread.png) | ![Explore Screenshot](docs/explore.png) |

| Personalized Recommendations | AI Scholar (Folio Concierge) |
| :---: | :---: |
| ![Explore Recommendations Screenshot](docs/explore-recommendations.png) | ![AI Scholar Screenshot](docs/ai.png) |

---
##  Screenshots(mobile)

| Reader | Explore  |
| :---: | :---: |
| (<img width="752" height="1600" alt="reader" src="https://github.com/user-attachments/assets/6520edd9-0fef-44d6-b18d-8613c456cae4" />
 | (<img width="752" height="1600" alt="expl1" src="https://github.com/user-attachments/assets/c3782376-9940-4d44-ab1f-140eb96e0bd4" />
) | <img width="752" height="1600" alt="exp2" src="https://github.com/user-attachments/assets/a8263121-dee3-4460-8850-707aa5747428" />|


| Personalized Recommendations | AI Scholar (Folio Concierge) |
| :---: | :---: |
| ![Explore Recommendations Screenshot](<img width="752" height="1600" alt="exp3" src="https://github.com/user-attachments/assets/845bab38-cb5a-422d-892b-82117fc6c25f" />|

) | ![AI Scholar Screenshot](<img width="752" height="1600" alt="ai_sc" src="https://github.com/user-attachments/assets/2b1f986f-17c5-4b89-a7fb-27314161528e" />|
)
) 


##  Roadmap

- [ ] **In-Reader Table of Contents:** Auto-detect PDF chapter bookmarks (`pdf.getOutline()`) for one-click chapter jumping.
- [ ] **Offline Reading Cache:** Temporary browser `IndexedDB` cache for instant `0.2s` re-opening of Currently Reading books.
- [ ] **Highlights & Bookmarks:** Save favorite passages and page notes per book.
- [ ] **EPUB Support:** Native reflowable EPUB rendering alongside PDF and plain-text books.
- [ ] **Cloud Library Sync:** Optional cross-device sync for reading progress and saved shelves.

---

##  Contributing

1. **Fork** the repository.
2. **Create a branch** for your change (`git checkout -b feat/your-feature`).
3. **Commit** your updates with a clear message (`git commit -m "Add your feature"`).
4. **Open a Pull Request** describing what you changed and why.

---

##  License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

---

<div align="center">

⭐ **Star this repo if you like it!**

</div>
