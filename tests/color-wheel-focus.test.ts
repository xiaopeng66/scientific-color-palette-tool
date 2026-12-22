// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ColorWheel } from '../src/ColorWheel';
import { useStudio, type Studio } from '../src/use-studio';

let root: Root;
let host: HTMLDivElement;
let wheel: HTMLDivElement;
let red: HTMLInputElement;
let studio: Studio;
const colors = ['#1B9E77', '#D95F02'];

function Editor({ linked = false }: { linked?: boolean }) {
  studio = useStudio(linked ? { editMode: 'linked', colors: ['#FF0000', '#2288AA', '#779911'], locks: [false, false, true] } : { editMode: 'single', colors });
  return createElement(ColorWheel, { studio, ok: linked });
}

const enterRed = (value: string) => act(async () => {
  red.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(red, value);
  red.dispatchEvent(new Event('input', { bubbles: true }));
});

const pointer = (target: Element, type: string, x: number, pointerId = 1) => act(async () => {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 50, button: 0, pointerId }));
});

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Editor)));
  red = host.querySelector<HTMLInputElement>('[aria-label="R 通道"]')!;
  wheel = host.querySelector<HTMLDivElement>('.hue-wheel')!;
  wheel.setPointerCapture = vi.fn();
  wheel.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each(['', '999', '-1', '88.5'])('discards the partial RGB preview before leaving an invalid draft %s', async text => {
  await enterRed('7');
  expect(studio.r.colors[0]).toBe('#079E77');
  await enterRed(text);
  expect(red.getAttribute('aria-invalid')).toBe('true');
  await act(async () => red.blur());
  expect(studio.notice).toContain('0–255');
  expect(studio.r.colors).toEqual(colors);
  expect(red.valueAsNumber).toBe(27);
  expect(studio.canUndo).toBe(false);
});

it.each(['Escape', 'full rotation', 'invalid RGB'])('restores all groups and the redo branch after %s', async action => {
  await act(async () => root.render(createElement(Editor, { key: 'linked', linked: true })));
  const initial = studio.r;
  await act(async () => studio.adjust('hue', 15));
  const future = studio.r;
  await act(async () => studio.step('past'));
  if (action === 'full rotation') {
    const marker = host.querySelector<HTMLButtonElement>('.wheel-marker')!;
    const rotate = (type: string) => act(async () => {
      marker.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', bubbles: true, shiftKey: true, cancelable: true }));
    });
    for (let n = 0; n < 18; n++) await rotate('keydown');
    expect(studio.r.colors[1]).not.toBe(initial.colors[1]);
    expect(studio.r.colors[2]).toBe(initial.colors[2]);
    for (let n = 0; n < 18; n++) await rotate('keydown');
    await rotate('keyup');
  } else {
    red = host.querySelector<HTMLInputElement>('[aria-label="R 通道"]')!;
    await enterRed('75');
    expect(studio.r.colors[1]).not.toBe(initial.colors[1]);
    if (action === 'invalid RGB') {
      await enterRed('999');
      await act(async () => red.blur());
    } else await act(async () => { red.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(document.activeElement).not.toBe(red);
  }
  expect(studio.r).toEqual(initial);
  expect(studio.canUndo).toBe(false);
  await act(async () => studio.step('future'));
  expect(studio.r).toEqual(future);
});

it('ends the focused channel draft before a wheel marker changes the selected group', async () => {
  await enterRed('75');
  await pointer(host.querySelectorAll('.wheel-marker')[1], 'pointerdown', 82);
  await pointer(wheel, 'pointerup', 82);
  expect(studio.r.anchorIndex).toBe(1);
  expect(document.activeElement).not.toBe(red);
  expect(red.valueAsNumber).toBe(217);
  await enterRed('85');
  expect(studio.r.colors).toEqual(['#4B9E77', '#555F02']);
  await act(async () => studio.step('past'));
  expect(studio.r.colors).toEqual(['#4B9E77', colors[1]]);
});

it('keeps a same-group wheel drag and the preceding numeric edit independently undoable', async () => {
  await enterRed('75');
  await pointer(wheel, 'pointerdown', 94);
  await pointer(wheel, 'pointermove', 6);
  await pointer(wheel, 'pointerup', 6);
  expect(red.valueAsNumber).toBe(0);
  expect(studio.r.colors[1]).toBe(colors[1]);
  await act(async () => studio.step('past'));
  expect(studio.r.colors).toEqual(['#4B9E77', colors[1]]);
  await act(async () => studio.step('past'));
  expect(studio.r.colors).toEqual(colors);
});

it('ignores secondary touches through cancellation and releases the correct marker at the end', async () => {
  const second = host.querySelectorAll<HTMLButtonElement>('.wheel-marker')[1];
  await pointer(wheel, 'pointerdown', 94);
  await pointer(second, 'pointerdown', 82, 2);
  await pointer(wheel, 'pointermove', 20, 2);
  await pointer(wheel, 'pointercancel', 20, 2);
  await pointer(wheel, 'lostpointercapture', 20, 2);
  expect(studio.r.anchorIndex).toBe(0);
  await pointer(wheel, 'pointermove', 6);
  await pointer(wheel, 'pointerup', 6);
  expect(studio.r.colors).toEqual(['#009E9E', colors[1]]);
  await act(async () => studio.step('past'));
  expect(studio.r.colors).toEqual(colors);
  await act(async () => second.click());
  expect(studio.r.anchorIndex).toBe(1);
});

it.each(['#editor-h', '[aria-label="色相数值"]'])('restores the linked palette and redo branch after an OKLCH gamut excursion on %s', async selector => {
  await act(async () => root.render(createElement(Editor, { key: 'linked', linked: true })));
  const initial = studio.r;
  await act(async () => { studio.adjust('hue', 15); });
  const future = studio.r;
  await act(async () => studio.step('past'));
  const field = host.querySelector<HTMLInputElement>(selector)!;
  const change = (value: number) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, String(value));
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(field.valueAsNumber).toBe(29);
  await act(async () => field.focus());
  if (field.type === 'range') await pointer(field, 'pointerdown', 0);
  await change(150);
  expect(studio.r.colors[0]).toBe('#00A44B');
  expect(studio.r.colors[1]).not.toBe(initial.colors[1]);
  expect(studio.r.colors[2]).toBe(initial.colors[2]);
  await change(29);
  if (field.type === 'range') await pointer(field, 'pointerup', 0);
  await act(async () => field.blur());
  expect(studio.r).toEqual(initial);
  await act(async () => studio.step('future'));
  expect(studio.r).toEqual(future);
});
