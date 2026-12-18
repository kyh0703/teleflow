import { fireEvent } from '@testing-library/react';

export function seekSlider(thumb: HTMLElement, fraction: number) {
  const slider = thumb.closest<HTMLElement>('[data-slot="slider"]')!;
  const bounds = new DOMRect(0, 0, 1200, 20);
  slider.getBoundingClientRect = () => bounds;
  let captured: number | undefined;
  slider.setPointerCapture = id => { captured = id; };
  slider.hasPointerCapture = id => captured === id;
  slider.releasePointerCapture = () => { captured = undefined; };
  const pointer = { pointerId: 1, clientX: fraction * bounds.width };
  fireEvent.pointerDown(slider, pointer);
  fireEvent.pointerUp(slider, pointer);
}
