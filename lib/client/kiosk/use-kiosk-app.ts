"use client";

import { useCallback, useEffect, useState } from "react";

/** Chrome / Edge "install this site as an app" prompt, which TypeScript's DOM types lack. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface KioskApp {
  /** Already running as an installed app (its own window, no address bar). */
  standalone: boolean;
  /**
   * Ask the browser to install the station as an app. Resolves to "help" when the browser
   * offers no prompt (Safari, Firefox, or already dismissed): show how to do it by hand.
   */
  install: () => Promise<"accepted" | "dismissed" | "help">;
  fullscreen: boolean;
  toggleFullscreen: () => void;
}

/** Running the station as a kiosk: installed-app state, the install prompt and full screen. */
export function useKioskApp(): KioskApp {
  const [standalone, setStandalone] = useState(false);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    setStandalone(
      window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
        document.referrer.includes("android-app://")
    );
    setFullscreen(Boolean(document.fullscreenElement));

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    const onFullscreenChange = () => setFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, []);

  const install = useCallback(async () => {
    if (!prompt) return "help" as const;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") setPrompt(null);
    return choice.outcome;
  }, [prompt]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  }, []);

  return { standalone, install, fullscreen, toggleFullscreen };
}
