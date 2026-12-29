/**
 * @jest-environment jsdom
 */

require("../../src/renderer/components/app-icon.js");
const { showToast, showConfirmModal, copyToClipboard } = require("../../src/renderer/feedback.js");
const { canonicalHost, formatAddress } = require("../../src/renderer/favoriteIdentity.js");
const { calculateTrustScore } = require("../../src/renderer/trustScore.js");

describe("app-icon security and rendering", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  test("moving an icon reuses its SVG and detached attribute changes still render", () => {
    const icon = document.createElement("app-icon");
    icon.setAttribute("name", "shield");
    document.body.append(icon);
    const svg = icon.querySelector("svg");
    expect(svg).not.toBeNull();
    icon.remove();
    document.body.append(icon);
    expect(icon.querySelector("svg")).toBe(svg);
    icon.remove();
    icon.setAttribute("stroke", "red");
    document.body.append(icon);
    expect(icon.querySelector("svg").getAttribute("stroke")).toBe("red");
    icon.setAttribute("name", "invalid");
    expect(icon.children).toHaveLength(0);
  });

  test("ignores prototype properties like constructor and toString", () => {
    for (const badName of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const el = document.createElement("app-icon");
      el.setAttribute("name", badName);
      document.body.appendChild(el);
      expect(el.querySelector("svg")).toBeNull();
      expect(el.innerHTML).toBe("");
    }
  });

  test("renders the sliders icon used for the filter menu button", () => {
    const icon = document.createElement("app-icon");
    icon.setAttribute("name", "sliders");
    document.body.appendChild(icon);
    expect(icon.querySelector("svg")).not.toBeNull();
  });

  test("safely sets attributes without HTML injection breakout", () => {
    const el = document.createElement("app-icon");
    el.setAttribute("name", "check");
    el.setAttribute("fill", '"><img src=x onerror=alert(1)>');
    document.body.appendChild(el);

    expect(el.querySelector("img")).toBeNull();
    const svg = el.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg.getAttribute("fill")).toBe('"><img src=x onerror=alert(1)>');
  });
});

describe("feedback toast and confirm modal", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="confirmModal" style="display:none">
        <p id="confirmModalMessage"></p>
        <button id="confirmModalOkBtn" type="button">OK</button>
        <button id="confirmModalCancelBtn" type="button">Cancel</button>
      </div>
    `;
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  test("showToast renders non-identifier icon strings as plain text, never HTML", () => {
    showToast("Hello", "#2ec4b6", '<img src="x" onerror="window.__pwn=1">');
    expect(document.querySelector(".toast img")).toBeNull();
    expect(document.querySelector(".toast").textContent).toContain('<img src="x"');
  });

  test("showToast creates an <app-icon> element for valid icon identifiers", () => {
    showToast("Saved", "#2ec4b6", "save");
    const icon = document.querySelector(".toast app-icon");
    expect(icon).not.toBeNull();
    expect(icon.getAttribute("name")).toBe("save");
  });

  test("showToast stacks up to 4 notifications, sets ARIA roles, and supports manual dismiss", () => {
    const onClick = jest.fn();
    showToast("Notice 1", "#2ec4b6", "check", onClick);
    showToast("Error 2", "#ff5a5f", "alert");
    showToast("Notice 3", "#2ec4b6", "save");
    showToast("Notice 4", "#2ec4b6", "save");
    showToast("Notice 5", "#2ec4b6", "save");

    const container = document.getElementById("toastContainer");
    expect(container).not.toBeNull();
    expect(container.getAttribute("aria-live")).toBe("polite");

    const toasts = Array.from(container.querySelectorAll(".toast"));
    expect(toasts).toHaveLength(4);
    expect(toasts[0].textContent).toContain("Error 2");
    expect(toasts[0].getAttribute("role")).toBe("alert");
    expect(toasts[1].getAttribute("role")).toBe("status");

    toasts[0].querySelector(".toast-close").click();
    expect(container.querySelectorAll(".toast")).toHaveLength(3);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("copyToClipboard supports custom success message", async () => {
    const writeText = jest.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    copyToClipboard("123456", "Mod ID copied to clipboard");
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith("123456");
    expect(document.querySelector(".toast").textContent).toContain("Mod ID copied to clipboard");
  });

  test("overlapping showConfirmModal cancels the prior prompt and closes on Escape", async () => {
    const first = showConfirmModal("First prompt?");
    const second = showConfirmModal("Second prompt?");

    await expect(first).resolves.toBe(false);
    expect(document.getElementById("confirmModalMessage").textContent).toBe("Second prompt?");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await expect(second).resolves.toBe(false);
    expect(document.getElementById("confirmModal").style.display).toBe("none");
  });

  test("showConfirmModal traps Tab and Shift+Tab focus within its controls", async () => {
    const pending = showConfirmModal("Confirm?");
    const okBtn = document.getElementById("confirmModalOkBtn");
    const cancelBtn = document.getElementById("confirmModalCancelBtn");

    // Cancel button is focused initially (last focusable element in fixture)
    expect(document.activeElement).toBe(cancelBtn);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
    expect(document.activeElement).toBe(okBtn);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, cancelable: true }));
    expect(document.activeElement).toBe(cancelBtn);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await expect(pending).resolves.toBe(false);
  });
});

describe("favoriteIdentity and trustScore edge cases", () => {
  test("canonicalHost handles IPv6 zone IDs without throwing TypeError", () => {
    expect(canonicalHost("fe80::1%eth0")).toBe("fe80::1%eth0");
    expect(formatAddress("2001:db8::1", 2302)).toBe("[2001:db8::1]:2302");
  });

  test("calculateTrustScore ignores null or undefined mod entries", () => {
    const res = calculateTrustScore({
      password: false,
      players: 10,
      maxPlayers: 60,
      mods: [null, undefined, { name: "CF" }],
    });
    expect(res.score).toBeGreaterThanOrEqual(10);
  });
});
