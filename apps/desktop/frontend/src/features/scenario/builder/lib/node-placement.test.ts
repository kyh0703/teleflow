import { describe, expect, it } from 'vitest';
import { findInsertionPosition } from './node-placement';

const size = { width: 560, height: 208 };
const center = { x: 0, y: 0 };
const existing = { id: 'phone', position: { x: 170, y: -50 }, measured: { width: 228, height: 188 }, data: {} };

describe('click insertion', () => {
  it('uses the new card’s measured width, not the width of a small command', () => {
    const { position: { x, y }, panTo } = findInsertionPosition([existing], 'answer', size, center, 1300, 900);
    expect(panTo).toBeNull();
    expect(x + size.width <= 170 || x >= 398 || y + size.height <= -50 || y >= 138).toBe(true);
    expect(x).toBeGreaterThanOrEqual(-650);
    expect(y + size.height).toBeLessThanOrEqual(450);
  });

  it('does not collide with its own first render when the viewport is panned', () => {
    const panned = { x: 220, y: 90 };
    const next = findInsertionPosition([existing], existing.id, size, panned, 640, 380);
    expect(next.position).toEqual({ x: -60, y: -14 });
    expect(next.panTo).toBeNull();
  });

  it('aligns the incoming handle to the drop unless a measured neighbor blocks that spot', () => {
    const anchor = { x: 180, y: 35 };
    const clear = findInsertionPosition([], 'next', size, center, 1600, 960, anchor);
    expect(clear.position).toEqual({ x: 180, y: -69 });
    expect(clear.panTo).toBeNull();

    const blocked = findInsertionPosition([existing], 'next', size, center, 1600, 960, anchor);
    expect(blocked.position.x).toBeGreaterThanOrEqual(180);
    expect(blocked.position.x >= 398 || blocked.position.y >= 138 || blocked.position.y + size.height <= -50).toBe(true);
  });

  it('reveals rightward continuations that would otherwise be off screen', () => {
    const next = findInsertionPosition([], 'next', size, center, 840, 600, { x: 490, y: 0 });
    expect(next.position.x).toBe(490);
    expect(next.panTo!.x + 420).toBeGreaterThanOrEqual(1050);
  });

  it('keeps both ends of a new connection visible when they fit together', () => {
    const source = { id: 'from', position: { x: -100, y: -40 }, measured: { width: 228, height: 80 }, data: {} };
    const next = findInsertionPosition([source], 'next', { width: 228, height: 100 }, center, 620, 400, { x: 200, y: 0 });
    expect(next.panTo!.x - 310).toBeLessThanOrEqual(source.position.x);
    expect(next.panTo!.x + 310).toBeGreaterThanOrEqual(next.position.x + 228);
    expect(next.panTo!.y).toBe(0);
  });

  it('reveals a new card beside a full canvas instead of covering the occupied area', () => {
    const { position, panTo } = findInsertionPosition([existing], 'answer', size, center, 580, 240);
    expect(position.x).toBeGreaterThanOrEqual(398);
    expect(panTo!.x - 290).toBeLessThanOrEqual(position.x);
    expect(panTo!.x + 290).toBeGreaterThanOrEqual(position.x + size.width);
  });
});
