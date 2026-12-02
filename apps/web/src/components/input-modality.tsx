"use client";

import { useEffect } from "react";

// html[data-input] -> globals.css snaps overlays opened from the keyboard
export function InputModality(): null {
  useEffect(() => {
    const root = document.documentElement;
    const set = (mode: "keyboard" | "pointer") => {
      if (root.dataset.input !== mode) root.dataset.input = mode;
    };
    const onKey = (e: KeyboardEvent) => {
      // bare modifiers (⌘ before a click) aren't keyboard intent
      if (["Meta", "Control", "Shift", "Alt"].includes(e.key)) return;
      set("keyboard");
    };
    const onPointer = () => set("pointer");
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
  return null;
}
