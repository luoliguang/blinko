import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

type TurnstileTheme = "auto" | "light" | "dark";

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: TurnstileTheme;
      size?: "normal" | "flexible" | "compact";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    }
  ) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;

const loadTurnstile = () => {
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-blinko-turnstile]');
    if (existing) existing.remove();

    const script = document.createElement("script");
    const cleanup = () => {
      script.removeEventListener("load", handleLoad);
      script.removeEventListener("error", handleError);
    };
    const handleLoad = () => {
      cleanup();
      if (window.turnstile) {
        resolve();
      } else {
        script.remove();
        scriptPromise = null;
        reject(new Error("Turnstile unavailable"));
      }
    };
    const handleError = () => {
      cleanup();
      script.remove();
      scriptPromise = null;
      reject(new Error("Turnstile failed to load"));
    };
    script.addEventListener("load", handleLoad);
    script.addEventListener("error", handleError);
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.blinkoTurnstile = "true";
    document.head.appendChild(script);
  });

  return scriptPromise;
};

export type TurnstileWidgetHandle = {
  reset: () => void;
};

type Props = {
  siteKey: string;
  theme?: TurnstileTheme;
  onVerify: (token: string) => void;
  onExpire: () => void;
  onError: () => void;
  className?: string;
};

export const TurnstileWidget = forwardRef<TurnstileWidgetHandle, Props>(function TurnstileWidget(
  { siteKey, theme = "auto", onVerify, onExpire, onError, className = "" },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [retryKey, setRetryKey] = useState(0);
  const { t } = useTranslation();
  const callbacksRef = useRef({ onVerify, onExpire, onError });
  callbacksRef.current = { onVerify, onExpire, onError };

  useEffect(() => {
    let cancelled = false;
    callbacksRef.current.onExpire();
    setLoadState("loading");

    loadTurnstile()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        const widgetId = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme,
          size: "flexible",
          callback: (token) => {
            setLoadState("ready");
            callbacksRef.current.onVerify(token);
          },
          "expired-callback": () => callbacksRef.current.onExpire(),
          "error-callback": () => {
            setLoadState("error");
            callbacksRef.current.onError();
          },
        });
        widgetIdRef.current = widgetId;
        setLoadState("ready");
      })
      .catch(() => {
        if (!cancelled) {
          setLoadState("error");
          callbacksRef.current.onError();
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Widget may already be removed by a failed script load.
        }
      }
      widgetIdRef.current = null;
    };
  }, [siteKey, theme, retryKey]);

  useImperativeHandle(ref, () => ({
    reset: () => {
      callbacksRef.current.onExpire();
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(widgetIdRef.current);
          setLoadState("loading");
          return;
        } catch {
          // Fall through to a fresh render below.
        }
      }
      setRetryKey((value) => value + 1);
    },
  }));

  return (
    <div className={`flex min-h-[65px] w-full flex-col items-center justify-center gap-2 ${className}`}>
      <div ref={containerRef} className="flex w-full justify-center" />
      {loadState === "loading" && (
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-default-300 border-t-primary" aria-hidden="true" />
      )}
      {loadState === "error" && (
        <button
          type="button"
          className="text-small text-primary underline-offset-4 hover:underline"
          onClick={() => {
            setLoadState("loading");
            if (widgetIdRef.current && window.turnstile) {
              try {
                window.turnstile.reset(widgetIdRef.current);
                return;
              } catch {
                // Fall through to a fresh render below.
              }
            }
            setRetryKey((value) => value + 1);
          }}
        >
          {t("retry-verification")}
        </button>
      )}
    </div>
  );
});
