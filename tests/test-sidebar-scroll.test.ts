import { describe, expect, it } from "vitest";
import { handleSidebarWheel } from "../src/builtin-plugins/core-sidebar";

/** A scroller that clamps `scrollTop` the way the browser does. */
function scroller(scrollHeight: number, clientHeight: number) {
  let top = 0;
  return {
    scrollHeight,
    clientHeight,
    get scrollTop() {
      return top;
    },
    set scrollTop(next: number) {
      top = Math.max(0, Math.min(next, scrollHeight - clientHeight));
    },
  };
}

function setup() {
  const inList = {};
  const list = Object.assign(scroller(900, 500), {
    contains: (node: unknown) => node === inList,
    dispatchEvent: () => true,
  });
  // 120px of navigation above a list region as tall as the viewport.
  const viewport = Object.assign(scroller(620, 500), { querySelector: () => list });
  const wheel = (deltaY: number, target: unknown = inList) => {
    let prevented = false;
    handleSidebarWheel(viewport as unknown as HTMLElement, {
      deltaY,
      deltaX: 0,
      deltaMode: 0,
      ctrlKey: false,
      cancelable: true,
      defaultPrevented: false,
      target,
      preventDefault: () => {
        prevented = true;
      },
    } as unknown as WheelEvent);
    return prevented;
  };
  return { viewport, list, wheel };
}

describe("sidebar wheel hand-off", () => {
  it("scrolls the navigation away before the list, carrying the rest of one step over", () => {
    const { viewport, list, wheel } = setup();
    wheel(100);
    expect([viewport.scrollTop, list.scrollTop]).toEqual([100, 0]);
    wheel(100);
    expect([viewport.scrollTop, list.scrollTop]).toEqual([120, 80]);
  });

  it("leaves a step the list can take alone to native scrolling", () => {
    const { wheel } = setup();
    wheel(200);
    expect(wheel(100)).toBe(false);
  });

  it("returns the list to its top before the navigation reappears", () => {
    const { viewport, list, wheel } = setup();
    wheel(200);
    wheel(-100);
    expect([viewport.scrollTop, list.scrollTop]).toEqual([100, 0]);
  });
});
