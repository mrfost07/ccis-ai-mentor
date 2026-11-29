# Validation

- Production Next.js build and TypeScript validation.
- 12 automated tests covering request validation, streaming, project context,
  complete-turn trimming, oversized inputs, coding proposal boundaries, access
  cookie validation, credential handling, cross-origin requests, and cancellation.
- Headless Edge checks at desktop 1440px, tablet 768px, and mobile 390px: real
  rendered chat, history persistence, code blocks, history drawer, JavaScript
  execution in the actual browser sandbox, model proposal review/apply, and
  isolated preview with scripts removed.
- Dark by default, remembered light/dark switching across reloads and routes,
  embedded Thinking switch, AI Mentor display labels, and the official avatar.
- UI inference responses were a local test stub. The sandbox code really ran.
  This is not a claim that the live Kaggle model was tested from Vercel.
- Kaggle cell Python syntax and generated notebook contents validated locally.
  GPU runtime/model downloads and execution happen in Kaggle only.

The live deployment can show the offline state until the owner runs the Kaggle
API notebook and supplies the matching Vercel environment variables.
