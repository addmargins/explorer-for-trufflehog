import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./app.tsx";

// A meta CSP cannot set frame-ancestors. Refuse to run inside a frame, so another page on
// the same origin cannot wrap this one and watch what is uploaded.
if (window.top === window.self) {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
