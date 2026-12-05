import { useEffect, useRef } from "react";

// Optional Cloudflare Turnstile widget for the public booking form (S-04, T-09). Renders nothing unless
// REACT_APP_TURNSTILE_SITE_KEY is set at build time; the server checks the token only when
// TURNSTILE_SECRET_KEY is set.
export const turnstileSiteKey: string = (import.meta as any).env?.REACT_APP_TURNSTILE_SITE_KEY ?? "";

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: Record<string, unknown>) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

let scriptPromise: Promise<void> | null = null;
function loadScript() {
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { scriptPromise = null; reject(new Error("Turnstile failed to load")); };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

// `resetKey` changes after each submit so a used token is never sent twice.
export function Turnstile({ onToken, resetKey }: { onToken: (token: string) => void; resetKey: number }) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!turnstileSiteKey || !container.current) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !container.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(container.current, {
          sitekey: turnstileSiteKey,
          callback: (token: string) => onToken(token),
          "expired-callback": () => onToken(""),
          "error-callback": () => onToken(""),
        });
      })
      .catch(() => onToken(""));
    return () => {
      cancelled = true;
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = undefined;
    };
  }, [onToken]);

  useEffect(() => {
    if (resetKey && widgetId.current) {
      onToken("");
      window.turnstile?.reset(widgetId.current);
    }
  }, [resetKey, onToken]);

  if (!turnstileSiteKey) return null;
  return <div className="turnstile-slot" ref={container} />;
}
