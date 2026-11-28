import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import css from "./styles.css";

// Styles ship inside app.js so the page and its CSS can never be out of sync in the cache.
const style = document.createElement("style");
style.setAttribute("data-tichu", "");
style.textContent = css;
document.head.appendChild(style);

createRoot(document.getElementById("root")).render(<App />);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch((e) => console.error("SW registration failed:", e));
  });
}
