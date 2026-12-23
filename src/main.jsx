import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { captureInstallPrompt, registerServiceWorker } from "./pwa.js";
import "./styles.css";

captureInstallPrompt();
registerServiceWorker();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
