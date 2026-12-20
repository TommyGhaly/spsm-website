"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";

/*
 * The shopper's category row, scrolled sideways — with a way to scroll it.
 *
 * ---------------------------------------------------------------------------
 * The row stopped wrapping so a long list of categories would not push the
 * books down the page, and its scrollbar was hidden because a grey bar under a
 * line of pills looks borrowed from the operating system. That left a row that
 * a phone could flick and nothing else could move: a mouse wheel scrolls the
 * page, there is no bar to grab, and the last categories sat off the edge with
 * no sign they were there.
 *
 * So four things, all of them only while the row actually overflows:
 *
 * - hold and drag with the mouse, the way a phone flicks it;
 * - an arrow at each end that has somewhere to go, over a fade, which both says
 *   "there is more this way" and is the button that goes there;
 * - the mouse wheel turns into a sideways scroll while the pointer is on the
 *   row — until the row reaches its end, and then the page scrolls as normal,
 *   so the row is never a trap in the middle of reading down the shop;
 * - the chosen pill is brought into view, so picking a category from a link
 *   (or a subcategory row opening) never leaves the lit pill off screen.
 *
 * The arrows are out of the tab order: a keyboard already walks the pills one
 * by one and the browser scrolls each into view as it gets focus.
 * ---------------------------------------------------------------------------
 */
export function FilterRow({
  label,
  sub = false,
  activeKey,
  children,
}: {
  label: string;
  /** The subcategory row, set a step in under the first. */
  sub?: boolean;
  /** Changes when the chosen pill does, to bring it into view. */
  activeKey?: unknown;
  children: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    // A pixel of slack: fractional widths leave scrollLeft a hair short of max.
    const max = row.scrollWidth - row.clientWidth;
    setCanLeft(row.scrollLeft > 1);
    setCanRight(row.scrollLeft < max - 1);
  }, []);

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    measure();
    row.addEventListener("scroll", measure, { passive: true });
    const resized = new ResizeObserver(measure);
    resized.observe(row);
    // The pills themselves change width when counts or labels load, and come
    // and go when the parish adds a category or the clearance toggle appears.
    const watch = () => {
      for (const child of Array.from(row.children)) resized.observe(child);
      measure();
    };
    watch();
    const added = new MutationObserver(watch);
    added.observe(row, { childList: true, subtree: true, characterData: true });
    return () => {
      row.removeEventListener("scroll", measure);
      resized.disconnect();
      added.disconnect();
    };
  }, [measure]);

  /*
   * Vertical wheel → sideways, only while there is room to go that way.
   * Not passive, because it has to be able to stop the page scrolling; and
   * a trackpad's own sideways swipe (deltaX) is left to the browser.
   */
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const max = row.scrollWidth - row.clientWidth;
      if (max <= 0) return;
      const going = event.deltaY > 0 ? 1 : -1;
      if ((going > 0 && row.scrollLeft >= max - 1) || (going < 0 && row.scrollLeft <= 1)) return;
      event.preventDefault();
      // Lines (Firefox) are about 16px; pages are the row's width.
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? row.clientWidth : 1;
      row.scrollLeft += event.deltaY * unit;
    };
    row.addEventListener("wheel", onWheel, { passive: false });
    return () => row.removeEventListener("wheel", onWheel);
  }, []);

  /*
   * Hold and drag, with a mouse. A finger already scrolls the row natively, so
   * only `pointerType === "mouse"` is taken over here.
   *
   * A press that moves less than a few pixels is still a click on the tag under
   * it; past that it becomes a drag, and the click the browser sends when the
   * button comes up is swallowed so a drag never also picks a category. The
   * pointer is captured only once it is a drag, so a plain click is untouched.
   */
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const SLOP = 5;
    let down: { id: number; x: number; scroll: number } | null = null;
    let dragging = false;
    let swallowClick = false;

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      if (row.scrollWidth <= row.clientWidth) return;
      down = { id: event.pointerId, x: event.clientX, scroll: row.scrollLeft };
      dragging = false;
    };

    const onMove = (event: PointerEvent) => {
      if (!down || event.pointerId !== down.id) return;
      if (!(event.buttons & 1)) {
        end();
        return;
      }
      const dx = event.clientX - down.x;
      if (!dragging) {
        if (Math.abs(dx) < SLOP) return;
        dragging = true;
        row.setPointerCapture(down.id);
        row.classList.add("is-grabbing");
      }
      event.preventDefault();
      row.scrollLeft = down.scroll - dx;
    };

    const end = () => {
      if (down && dragging) {
        swallowClick = true;
        // If no click follows (released off the row), stop waiting for one.
        window.setTimeout(() => (swallowClick = false), 0);
        if (row.hasPointerCapture(down.id)) row.releasePointerCapture(down.id);
      }
      row.classList.remove("is-grabbing");
      down = null;
      dragging = false;
    };

    const onClick = (event: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    };

    // Buttons and text would otherwise start the browser's own drag.
    const onDragStart = (event: DragEvent) => event.preventDefault();

    row.addEventListener("pointerdown", onDown);
    row.addEventListener("pointermove", onMove);
    row.addEventListener("pointerup", end);
    row.addEventListener("pointercancel", end);
    row.addEventListener("lostpointercapture", end);
    row.addEventListener("click", onClick, true);
    row.addEventListener("dragstart", onDragStart);
    return () => {
      row.removeEventListener("pointerdown", onDown);
      row.removeEventListener("pointermove", onMove);
      row.removeEventListener("pointerup", end);
      row.removeEventListener("pointercancel", end);
      row.removeEventListener("lostpointercapture", end);
      row.removeEventListener("click", onClick, true);
      row.removeEventListener("dragstart", onDragStart);
    };
  }, []);

  /* The chosen tag into view — sideways only, never moving the page. */
  useEffect(() => {
    const row = rowRef.current;
    const on = row?.querySelector<HTMLElement>(".is-on");
    if (!row || !on) return;
    const pad = fadeWidth();
    const left = on.offsetLeft - row.offsetLeft;
    const right = left + on.offsetWidth;
    if (left < row.scrollLeft + pad) {
      row.scrollTo({ left: Math.max(0, left - pad), behavior: "smooth" });
    } else if (right > row.scrollLeft + row.clientWidth - pad) {
      row.scrollTo({ left: right - row.clientWidth + pad, behavior: "smooth" });
    }
  }, [activeKey]);

  /*
   * A page at a time: after a press, every tag on show is one that was not on
   * show before.
   *
   * Going right, the first tag that was not wholly in view — cut off by the
   * edge or lying under the fade — becomes the first one after the left fade.
   * Going left, the last tag that was not wholly in view becomes the last one
   * before the right fade. Measured from the tags themselves rather than a
   * fraction of the width, so nothing seen is shown twice and nothing unseen is
   * jumped over.
   */
  const nudge = (going: 1 | -1) => {
    const row = rowRef.current;
    if (!row) return;
    const fade = fadeWidth();
    const tags = Array.from(row.children) as HTMLElement[];
    const startOf = (tag: HTMLElement) => tag.offsetLeft - row.offsetLeft;
    const endOf = (tag: HTMLElement) => startOf(tag) + tag.offsetWidth;
    const from = row.scrollLeft;
    const seenFrom = from + (canLeft ? fade : 0);
    const seenTo = from + row.clientWidth - (canRight ? fade : 0);
    let to: number;

    if (going > 0) {
      const next = tags.find((tag) => endOf(tag) > seenTo + 1);
      to = next ? startOf(next) - fade : row.scrollWidth;
      // One tag wider than the view would leave nowhere new to go.
      if (to <= from + 1) to = seenTo - fade;
    } else {
      const prev = [...tags].reverse().find((tag) => startOf(tag) < seenFrom - 1);
      to = prev ? endOf(prev) - row.clientWidth + fade : 0;
      if (to >= from - 1) to = seenFrom - row.clientWidth + fade;
    }

    const max = row.scrollWidth - row.clientWidth;
    row.scrollTo({ left: Math.min(max, Math.max(0, to)), behavior: "smooth" });
  };

  return (
    <div
      className={[
        "shop-filters-frame",
        sub && "shop-filters--sub",
        canLeft && "can-left",
        canRight && "can-right",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <button
        type="button"
        className="shop-filters__nudge shop-filters__nudge--left"
        aria-label="Scroll categories left"
        tabIndex={-1}
        hidden={!canLeft}
        onClick={() => nudge(-1)}
      >
        <Icon name="chevron" size={16} />
      </button>

      <div ref={rowRef} className="shop-filters" role="group" aria-label={label}>
        {children}
      </div>

      <button
        type="button"
        className="shop-filters__nudge shop-filters__nudge--right"
        aria-label="Scroll categories right"
        tabIndex={-1}
        hidden={!canRight}
        onClick={() => nudge(1)}
      >
        <Icon name="chevron" size={16} />
      </button>
    </div>
  );
}

/** How far the fade at an end reaches: `3rem`, as `.shop-filters-frame` sets it. */
function fadeWidth() {
  return 3 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
}
