<div align="center">

# ⚡ NEXT GEN AI

### Ultra-Fast Cyber HUD Multi-Model AI Workspace — Streaming, Search, Vision, Image Gen & Smart Review

[![Live App](https://img.shields.io/badge/LIVE%20DEMO-Launch%20Next%20Gen%20AI-22D3EE?style=for-the-badge&logo=vercel&logoColor=060B14)](https://next-gen-ai-web-nine.vercel.app/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI%20%2B%20SSE-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Vercel Fluid Compute](https://img.shields.io/badge/Runtime-Vercel%20Fluid%20300s-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://vercel.com/)
[![Zero Cost](https://img.shields.io/badge/Hosting-$0%2Fmo%20Zero--Sleep-10B981?style=for-the-badge)](https://next-gen-ai-web-nine.vercel.app/)

**[🚀 Try the Live App](https://next-gen-ai-web-nine.vercel.app/)**

</div>

---

## ✨ Overview

**Next Gen AI** is a zero-sleep, native web AI assistant engineered with a custom dark **Cyber HUD** interface (`#060B14` / `#22D3EE`). Designed for speed, reliability, and mobile responsiveness, it pairs a stateless **FastAPI** Server-Sent Events (SSE) backend with a lightweight **Vanilla HTML/CSS/JS** frontend running on **Vercel Fluid Compute (300s max duration)**.

---

## 🚀 Key Capabilities

* **⚡ Dual-Tier Multi-Model Routing (`Flash` & `Flagship`):** Instant low-latency responses on **Flash** and deep multi-step reasoning on **Flagship**, backed by automatic multi-provider failover.
* **🛡️ Independent Dual-Provider Smart Review:** Optional automated cross-model verification that audits high-stakes answers for accuracy and logic before finalizing.
* **🌐 Live Web Search & Direct URL Reader:** Real-time web retrieval with collapsible source citations, live weather lookup, and a built-in direct webpage reader.
* **🎨 Built-In Image Generation:** Native text-to-image generation directly inside the chat stream with one-click JPEG downloads and browser persistence.
* **📎 Multimodal Vision & Document Uploads:** Attach screenshots, photos, PDFs, and code/text files with automatic client-side image compression to stay fast and within serverless payload limits.
* **📐 Precision Markdown, Code & KaTeX Math:** Pre-parsed LaTeX protection (matrices, aligned equations, subscripts, and currency guards) with syntax-highlighted code blocks, copy buttons, and mobile-safe horizontal scrolling.
* **📂 Instant Local Archive:** Zero-account chat history saved locally in the browser with instant thread switching and refresh persistence.

---

## 🏗️ Architecture

| Path | Responsibility |
| :--- | :--- |
| `api/index.py` | FastAPI entrypoint handling `/api/health`, `/api/chat` (SSE streaming), and proxy-safe rate limiting |
| `core/engine.py` | Multi-provider orchestration, failover chains, image generation, code sandbox, and Smart Review consensus |
| `core/web.py` | Real-time web search pipeline, RSS fallbacks, and direct webpage extraction |
| `core/state.py` | Configuration, Fluid Compute timeout budgets, and session helpers |
| `public/index.html` | Semantic Cyber HUD shell, responsive sidebar, starter cards, and composer dock |
| `public/styles.css` | Custom dark neon theme, mobile overflow containment, and responsive layout rules |
| `public/app.js` | Native SSE stream consumer, pre-Markdown KaTeX math protection, file compression, and `localStorage` archive |
| `vercel.json` | Vercel Fluid Compute (`300s` `maxDuration`) and `/api/*` rewrite configuration |

---

## ⚙️ Deployment & Environment Variables

Next Gen AI deploys directly on **Vercel Hobby ($0/mo)** with **Application Preset** set to **Other** and **Fluid Compute** enabled.

Configure these variables privately in **Vercel Project Settings -> Environment Variables**:

```env
GEMINI_API_KEY=your_key_here
OPENROUTER_API_KEY=your_key_here
GROQ_API_KEY=your_key_here
CLOUDFLARE_ACCOUNT_ID=your_account_id_here
CLOUDFLARE_API_TOKEN=your_token_here
EXA_API_KEY=your_key_here
NEXTGEN_TRUST_PROXY_HEADERS=true
ENABLE_GEMINI_GOOGLE_SEARCH_GROUNDING=false
NEXTGEN_FLUID_COMPUTE=true
```

---

## 👤 Author

Built by **MD Rakibul Islam Rahan** ([@MdRahan](https://github.com/MdRahan))

Live deployment: **[https://next-gen-ai-web-nine.vercel.app/](https://next-gen-ai-web-nine.vercel.app/)**
