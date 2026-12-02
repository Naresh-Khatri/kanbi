import confetti from "canvas-confetti";

import { CONFETTI_COLORS } from "@/lib/palette";

const KEY = "kanbi:celebrated-on";

// first completion of the day only; delight fades if it fires on every drop
function claimToday(): boolean {
  const today = new Date().toDateString();
  try {
    if (localStorage.getItem(KEY) === today) return false;
    localStorage.setItem(KEY, today);
  } catch {
    // storage blocked -> still celebrate
  }
  return true;
}

export function celebrate() {
  if (!claimToday()) return;
  const end = Date.now() + 500;
  const shared = {
    particleCount: 4,
    spread: 70,
    startVelocity: 45,
    colors: CONFETTI_COLORS,
    disableForReducedMotion: true,
  };
  (function frame() {
    confetti({ ...shared, angle: 60, origin: { x: 0, y: 0.9 } });
    confetti({ ...shared, angle: 120, origin: { x: 1, y: 0.9 } });
    if (Date.now() < end) requestAnimationFrame(frame);
  })();
}
