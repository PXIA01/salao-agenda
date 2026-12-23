import { useEffect } from "react";
import InstallApp from "./InstallApp.jsx";

function Boot() {
  return (
    <div className="boot">
      <div className="logo-mark" aria-hidden="true">S</div>
      <p>Salão Agenda</p>
      <span>Carregando…</span>
    </div>
  );
}

export default function App() {
  useEffect(() => {
    let active = true;
    import("./legacy-app.js").then(({ startSalaoAgenda }) => {
      if (active) startSalaoAgenda();
    });
    return () => { active = false; };
  }, []);

  return (
    <>
      <div id="app" aria-live="polite"><Boot /></div>
      <InstallApp />
      <div id="modal-root" />
      <div id="toast-root" aria-live="assertive" aria-atomic="true" />
    </>
  );
}
