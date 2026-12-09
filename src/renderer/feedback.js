// No utils needed here

export function showToast(message, borderHex = "var(--accent)", icon = "clipboard", onClick = null) {
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.className = "toast";
  toast.style.borderLeftColor = borderHex;

  if (typeof onClick === "function") {
    toast.style.cursor = "pointer";
    toast.addEventListener("click", () => {
      onClick();
      toast.remove();
    });
  }

  const iconSpan = document.createElement("span");
  if (typeof icon === "string" && /^[a-z0-9-]+$/.test(icon)) {
    const appIcon = document.createElement("app-icon");
    appIcon.setAttribute("name", icon);
    appIcon.style.width = "1.1rem";
    appIcon.style.height = "1.1rem";
    appIcon.style.verticalAlign = "middle";
    iconSpan.appendChild(appIcon);
  } else if (typeof icon === "string") {
    iconSpan.textContent = icon;
  }
  toast.appendChild(iconSpan);
  toast.appendChild(document.createTextNode("\u00A0 \u00A0 "));
  toast.appendChild(document.createTextNode(message));

  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(15px)";
    toast.style.transition = "all 0.3s ease";
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

export function copyToClipboard(text, successMessage = "IP address copied to system clipboard") {
  navigator.clipboard.writeText(text).then(() => {
    showToast(successMessage, "#2ec4b6", "clipboard");
  }).catch((err) => {
    console.error("Clipboard copy failed", err);
    showToast("Failed to copy to clipboard", "#ef233c", "alert");
  });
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
      }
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
