// No utils needed here

const MAX_VISIBLE_TOASTS = 4;
const TOAST_DURATION_MS = 3500;
const TOAST_EXIT_MS = 250;

function getOrCreateToastContainer() {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    container.className = "toast-container";
    container.setAttribute("aria-live", "polite");
    container.setAttribute("aria-atomic", "false");
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(message, borderHex = "var(--accent)", icon = "clipboard", onClick = null) {
  const container = getOrCreateToastContainer();
  while (container.children.length >= MAX_VISIBLE_TOASTS) {
    const oldest = container.firstElementChild;
    if (!oldest) break;
    if (typeof oldest._cancelTimers === "function") oldest._cancelTimers();
    oldest.remove();
  }

  const toast = document.createElement("div");
  toast.className = "toast";
  const isAlert =
    icon === "alert" ||
    icon === "x" ||
    (typeof borderHex === "string" && /#(?:ff5a5f|ef233c)|accent-red/i.test(borderHex));
  toast.setAttribute("role", isAlert ? "alert" : "status");
  toast.style.borderLeftColor = borderHex;

  let dismissed = false;
  let hideTimer = null;
  let removeTimer = null;
  let remainingMs = TOAST_DURATION_MS;
  let startedAt = Date.now();

  const cancelTimers = () => {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (removeTimer) {
      clearTimeout(removeTimer);
      removeTimer = null;
    }
  };
  toast._cancelTimers = cancelTimers;

  const dismiss = (immediate = false) => {
    if (dismissed) return;
    dismissed = true;
    cancelTimers();
    if (immediate) {
      toast.remove();
      return;
    }
    toast.classList.add("toast-leaving");
    removeTimer = setTimeout(() => {
      toast.remove();
    }, TOAST_EXIT_MS);
  };

  const startTimer = () => {
    if (dismissed) return;
    cancelTimers();
    startedAt = Date.now();
    hideTimer = setTimeout(() => dismiss(false), Math.max(remainingMs, 500));
  };

  const pauseTimer = () => {
    if (dismissed || !hideTimer) return;
    const elapsed = Date.now() - startedAt;
    remainingMs = Math.max(500, remainingMs - elapsed);
    cancelTimers();
  };

  toast.addEventListener("mouseenter", pauseTimer);
  toast.addEventListener("mouseleave", startTimer);
  toast.addEventListener("focusin", pauseTimer);
  toast.addEventListener("focusout", startTimer);

  if (typeof onClick === "function") {
    toast.classList.add("toast-clickable");
    toast.addEventListener("click", () => {
      onClick();
      dismiss(true);
    });
  }

  const iconSpan = document.createElement("span");
  iconSpan.className = "toast-icon";
  if (typeof icon === "string" && /^[a-z0-9-]+$/.test(icon)) {
    const appIcon = document.createElement("app-icon");
    appIcon.setAttribute("name", icon);
    appIcon.setAttribute("aria-hidden", "true");
    appIcon.style.width = "1.1rem";
    appIcon.style.height = "1.1rem";
    appIcon.style.verticalAlign = "middle";
    iconSpan.appendChild(appIcon);
  } else if (typeof icon === "string") {
    iconSpan.textContent = icon;
  }

  const messageSpan = document.createElement("span");
  messageSpan.className = "toast-message";
  messageSpan.textContent = message;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.title = "Dismiss";
  const closeIcon = document.createElement("app-icon");
  closeIcon.setAttribute("name", "x");
  closeIcon.setAttribute("aria-hidden", "true");
  closeIcon.style.width = "0.85rem";
  closeIcon.style.height = "0.85rem";
  closeBtn.appendChild(closeIcon);
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dismiss(true);
  });

  toast.appendChild(iconSpan);
  toast.appendChild(messageSpan);
  toast.appendChild(closeBtn);

  container.appendChild(toast);
  startTimer();
}

export function copyToClipboard(text, successMessage = "IP address copied to system clipboard") {
  navigator.clipboard.writeText(text).then(() => {
    showToast(successMessage, "#2ec4b6", "clipboard");
  }).catch((err) => {
    console.error("Clipboard copy failed", err);
    showToast("Failed to copy to clipboard", "#ef233c", "alert");
  });
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
    let cur = el;
    while (cur && cur !== container) {
      if (cur.hidden || cur.style?.display === "none") return false;
      cur = cur.parentElement;
    }
    return true;
  });
}

export function trapFocusInModal(container, e) {
  if (e.key !== "Tab" || !container) return;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (e.shiftKey) {
    if (active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (active === last || !container.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}

let activeConfirmCleanup = null;

export function showConfirmModal(message) {
  if (activeConfirmCleanup) {
    activeConfirmCleanup(false);
  }
  return new Promise((resolve) => {
    const overlay = document.getElementById("confirmModal");
    const msgEl = document.getElementById("confirmModalMessage");
    const okBtn = document.getElementById("confirmModalOkBtn");
    const cancelBtn = document.getElementById("confirmModalCancelBtn");
    const previousFocus = document.activeElement;

    msgEl.textContent = message;
    overlay.style.display = "flex";

    const cleanup = (result) => {
      if (activeConfirmCleanup === cleanup) {
        activeConfirmCleanup = null;
      }
      overlay.style.display = "none";
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      overlay.removeEventListener("click", onOverlayClick);
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus && typeof previousFocus.focus === "function") {
        previousFocus.focus();
      }
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onOverlayClick = (e) => {
      if (e.target === overlay) cleanup(false);
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cleanup(false);
        return;
      }
      trapFocusInModal(overlay, e);
    };

    activeConfirmCleanup = cleanup;
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    overlay.addEventListener("click", onOverlayClick);
    document.addEventListener("keydown", onKeyDown);
    if (typeof cancelBtn.focus === "function") {
      cancelBtn.focus();
    }
  });
}
