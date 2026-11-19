# Folio Books

This project consists of a React frontend and an Express Node.js backend. 

### ⚠️ Important: Running the Project
The frontend depends on the backend API being available. You must run both servers simultaneously for real book data and search to work.

1. **Start the backend server (Port 5000):**
   ```bash
   cd backend
   npm run dev
   ```

2. **Start the frontend server (Port 5173):**
   ```bash
   cd frontend
   npm run dev
   ```
Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.
