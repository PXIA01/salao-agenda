import { useCallback, useEffect, useRef, useState } from "react";
import {
  clearDeferredInstallPrompt,
  getDeferredInstallPrompt,
  installPlatform,
  isStandaloneApp,
  onInstallPromptChange,
} from "./pwa.js";

function DownloadIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M12 3v11m0 0 4.2-4.2M12 14 7.8 9.8M4.5 17.5v1.2A2.3 2.3 0 0 0 6.8 21h10.4a2.3 2.3 0 0 0 2.3-2.3v-1.2"
        stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="m4.5 12.5 5 5L19.5 6.5" stroke="currentColor" strokeWidth="2.4"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function InstallApp() {
  const [installed, setInstalled] = useState(() => isStandaloneApp());
  const [hasPrompt, setHasPrompt] = useState(() => Boolean(getDeferredInstallPrompt()));
  const [showHelp, setShowHelp] = useState(false);
  const [message, setMessage] = useState("");
  const closeRef = useRef(null);
  const buttonRef = useRef(null);
  const platform = installPlatform();

  useEffect(() => {
    const sync = () => {
      setHasPrompt(Boolean(getDeferredInstallPrompt()));
      if (isStandaloneApp()) setInstalled(true);
    };
    const off = onInstallPromptChange(sync);
    const onInstalled = () => {
      setInstalled(true);
      setHasPrompt(false);
      setShowHelp(false);
      setMessage("App instalado. Abra pelo ícone do Salão Agenda na tela inicial.");
    };
    window.addEventListener("appinstalled", onInstalled);
    const media = window.matchMedia("(display-mode: standalone)");
    const onDisplay = () => { if (media.matches) setInstalled(true); };
    if (media.addEventListener) media.addEventListener("change", onDisplay);
    sync();
    return () => {
      off();
      window.removeEventListener("appinstalled", onInstalled);
      if (media.removeEventListener) media.removeEventListener("change", onDisplay);
    };
  }, []);

  useEffect(() => {
    if (!showHelp) return undefined;
    if (closeRef.current) closeRef.current.focus();
    const onKey = (event) => {
      if (event.key === "Escape") {
        setShowHelp(false);
        if (buttonRef.current) buttonRef.current.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showHelp]);

  const closeHelp = useCallback(() => {
    setShowHelp(false);
    if (buttonRef.current) buttonRef.current.focus();
  }, []);

  async function install() {
    const promptEvent = getDeferredInstallPrompt();
    if (!promptEvent) {
      setMessage("");
      setShowHelp(true);
      return;
    }
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      clearDeferredInstallPrompt();
      setHasPrompt(false);
      if (choice && choice.outcome === "accepted") {
        setMessage("Instalando… o ícone do Salão Agenda vai aparecer na tela inicial.");
      } else {
        setMessage("Instalação não concluída. Você pode tentar de novo pelo menu do navegador:");
        setShowHelp(true);
      }
    } catch {
      clearDeferredInstallPrompt();
      setHasPrompt(false);
      setMessage("O navegador não abriu a instalação automática. Faça assim:");
      setShowHelp(true);
    }
  }

  // Não atrapalhar a conferência do pagamento.
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/pagamento/")) {
    return null;
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={"pwa-install" + (installed ? " is-installed" : "")}
        onClick={installed ? undefined : install}
        disabled={installed}
        aria-label={installed ? "Salão Agenda já instalado neste aparelho" : "Baixar app Salão Agenda"}
        title={installed ? "App já instalado" : "Instalar o Salão Agenda neste aparelho"}
      >
        {installed ? <CheckIcon /> : <DownloadIcon />}
        <span>{installed ? "App instalado" : "Baixar app"}</span>
      </button>

      {message && !showHelp ? (
        <div className="pwa-install-message" role="status">{message}</div>
      ) : null}

      {showHelp ? (
        <div className="modal-back pwa-help-back" onClick={(event) => {
          if (event.target === event.currentTarget) closeHelp();
        }}>
          <div className="modal pwa-help" role="dialog" aria-modal="true" aria-labelledby="pwa-help-title">
            <div className="modal-head">
              <h2 id="pwa-help-title">Instalar o Salão Agenda</h2>
              <button ref={closeRef} type="button" className="icon-btn" onClick={closeHelp} aria-label="Fechar">✕</button>
            </div>
            {message ? <p className="alert info">{message}</p> : null}
            <p>
              É um <strong>app instalável (PWA)</strong>: fica com ícone na tela inicial e abre em
              tela cheia, sem passar por loja de aplicativos e sem baixar APK.
            </p>
            {platform === "ios" ? (
              <ol className="pwa-steps">
                <li>Abra esta página no <strong>Safari</strong>.</li>
                <li>Toque em <strong>Compartilhar</strong> (quadrado com seta para cima).</li>
                <li>Escolha <strong>Adicionar à Tela de Início</strong>.</li>
                <li>Toque em <strong>Adicionar</strong>. O ícone “Salão Agenda” aparece na tela inicial.</li>
              </ol>
            ) : platform === "android" ? (
              <ol className="pwa-steps">
                <li>Abra esta página no <strong>Chrome</strong>.</li>
                <li>Toque no menu <strong>⋮</strong> (três pontos).</li>
                <li>Escolha <strong>Instalar app</strong> ou <strong>Adicionar à tela inicial</strong>.</li>
                <li>Confirme em <strong>Instalar/Adicionar</strong>.</li>
              </ol>
            ) : (
              <ol className="pwa-steps">
                <li><strong>Android (Chrome):</strong> menu ⋮ → Instalar app / Adicionar à tela inicial.</li>
                <li><strong>iPhone (Safari):</strong> Compartilhar → Adicionar à Tela de Início.</li>
                <li><strong>Computador (Chrome/Edge):</strong> ícone de instalar na barra de endereço, ou menu → Instalar Salão Agenda.</li>
              </ol>
            )}
            {hasPrompt ? (
              <button type="button" className="btn btn-rose btn-block" onClick={install}>
                Instalar agora
              </button>
            ) : null}
            <p className="small muted pwa-note">
              Agenda, login, pagamentos e dados do salão continuam online: o app precisa de
              internet para funcionar. Sem internet, só a tela inicial do app abre.
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
