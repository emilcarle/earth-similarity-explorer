import { easeInOut } from "../animation";
import { SLIDER_GLIDE_MS, SLIDER_STEPS } from "../settings";
import { store } from "./store";

// The slider's moves that take a moment, so the highlight follows them visibly

let glideFrame = 0;

/** Set the slider to a position, kept within its ends. */
export function setSliderPosition(position: number): void {
  store.setState({
    sliderPosition: Math.min(Math.max(Math.round(position), 0), SLIDER_STEPS),
  });
}

/** Glide the slider to a position, eased in and out from where it stands. */
export function glideSlider(target: number): void {
  cancelAnimationFrame(glideFrame);
  const from = store.getState().sliderPosition;
  const start = performance.now();
  const step = () => {
    const t = Math.min((performance.now() - start) / SLIDER_GLIDE_MS, 1);
    setSliderPosition(from + (target - from) * easeInOut(t));
    if (t < 1) {
      glideFrame = requestAnimationFrame(step);
    }
  };
  step();
}
