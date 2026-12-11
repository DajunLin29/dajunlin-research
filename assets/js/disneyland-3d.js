/*! Interactive 3D photo viewer. Third-party licenses: ./disneyland-3d-LICENSES.txt */

// src/viewer.js
var root = document.getElementById("photo3d-viewer");
if (root) setupViewer(root);
function setupViewer(root2) {
  const stage = document.getElementById("photo3d-stage");
  const host = document.getElementById("photo3d-canvas-host");
  const poster = document.getElementById("photo3d-poster");
  const loadButton = document.getElementById("photo3d-load");
  const resetButton = document.getElementById("photo3d-reset");
  const status = document.getElementById("photo3d-status");
  if (![stage, host, poster, loadButton, resetButton, status].every(Boolean)) return;
  let viewer = null;
  let abortController = null;
  let attempt = 0;
  let loading = false;
  let visible = true;
  let autoOpened = false;
  const autoOpen = root2.hasAttribute("data-auto-open");
  const followMouse = root2.hasAttribute("data-follow-mouse");
  const viewHint = followMouse ? "Move your mouse over the photo, swipe, or use the arrow keys." : "Drag gently left or right, or use the arrow keys.";
  root2.dataset.state = "idle";
  host.hidden = true;
  function cleanup() {
    abortController?.abort();
    abortController = null;
    viewer?.dispose();
    viewer = null;
    host.replaceChildren();
    host.hidden = true;
    poster.hidden = false;
    resetButton.disabled = true;
    root2.removeAttribute("aria-busy");
  }
  function fail(error, thisAttempt) {
    if (thisAttempt !== attempt) return;
    console.warn("The 3D photo could not be opened.", error);
    attempt += 1;
    cleanup();
    loading = false;
    root2.dataset.state = "error";
    loadButton.hidden = false;
    loadButton.disabled = false;
    loadButton.textContent = "Try again";
    status.textContent = "The 3D photo could not open. Please try again, or enjoy the original photo.";
  }
  function updateVisibility() {
    const active = visible && !document.hidden;
    viewer?.setActive(active);
    if (active && autoOpen && !autoOpened) {
      autoOpened = true;
      void openPhoto();
    }
  }
  const observer = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    updateVisibility();
  }, { threshold: 0 }) : null;
  observer?.observe(stage);
  document.addEventListener("visibilitychange", updateVisibility);
  async function openPhoto(focusOnReady = false) {
    if (loading || viewer) return;
    const thisAttempt = ++attempt;
    loading = true;
    root2.dataset.state = "loading";
    root2.setAttribute("aria-busy", "true");
    loadButton.disabled = true;
    loadButton.textContent = "Opening\u2026";
    status.textContent = "Opening the 3D photo\u2026";
    abortController = new AbortController();
    const signal = abortController.signal;
    try {
      const response = await fetch(root2.dataset.cameraUrl, { signal });
      if (!response.ok) throw new Error(`Camera request failed (${response.status}).`);
      const metadata = await response.json();
      for (const key of ["width", "height", "focalPx", "centerDepth"]) {
        if (!Number.isFinite(metadata[key]) || metadata[key] <= 0) throw new Error(`Invalid camera field: ${key}`);
      }
      const [engine, fileBytes] = await Promise.all([
        import("./disneyland-3d-engine.js?v=3"),
        downloadScene(root2.dataset.sceneUrl, metadata.sceneBytes, signal, (percent) => {
          if (thisAttempt === attempt) status.textContent = `Opening the 3D photo\u2026 ${percent}%`;
        })
      ]);
      if (signal.aborted || thisAttempt !== attempt) return;
      status.textContent = "Preparing your view\u2026";
      host.hidden = false;
      const nextViewer = await engine.createPhotoViewer({
        stage,
        host,
        metadata,
        fileBytes,
        followMouse,
        sceneUrl: root2.dataset.sceneUrl,
        signal,
        active: visible && !document.hidden,
        onReady() {
          if (thisAttempt !== attempt) return;
          root2.dataset.state = "ready";
          root2.removeAttribute("aria-busy");
          loading = false;
          poster.hidden = true;
          loadButton.hidden = true;
          resetButton.disabled = false;
          status.textContent = viewHint;
          const canvas = host.querySelector("canvas");
          if (canvas && root2.dataset.viewLabel) {
            canvas.setAttribute("aria-label", `${root2.dataset.viewLabel}. ${viewHint} Press Home to reset.`);
          }
          if (focusOnReady) canvas?.focus({ preventScroll: true });
        },
        onError: (error) => fail(error, thisAttempt)
      });
      if (signal.aborted || thisAttempt !== attempt) {
        nextViewer.dispose();
        return;
      }
      viewer = nextViewer;
      updateVisibility();
    } catch (error) {
      if (thisAttempt === attempt) fail(error, thisAttempt);
    }
  }
  if (root2.hasAttribute("data-open-on-hover")) {
    stage.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "mouse" || autoOpened || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      autoOpened = true;
      void openPhoto();
    });
  }
  const background = document.getElementById("photo3d-background");
  if (background) {
    const baseLabel = root2.dataset.viewLabel || "Interactive 3D portrait";
    const displayBackground = () => {
      const option = background.selectedOptions[0];
      if (!option?.dataset.poster || !option.dataset.sceneUrl || !option.dataset.cameraUrl) return false;
      const name = option.textContent.trim();
      root2.dataset.sceneUrl = option.dataset.sceneUrl;
      root2.dataset.cameraUrl = option.dataset.cameraUrl;
      root2.dataset.viewLabel = `${baseLabel} · ${name}`;
      poster.src = option.dataset.poster;
      poster.alt = `Dajun Lin · ${name}`;
      return true;
    };
    displayBackground();
    background.disabled = false;
    background.addEventListener("change", () => {
      if (!displayBackground()) return;
      attempt += 1;
      cleanup();
      autoOpened = true;
      loading = false;
      loadButton.hidden = false;
      void openPhoto();
    });
  }
  loadButton.addEventListener("click", () => void openPhoto(true));
  if (!observer) updateVisibility();
  resetButton.addEventListener("click", () => {
    viewer?.reset();
    status.textContent = `Original viewpoint restored. ${viewHint}`;
  });
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) {
      viewer?.setActive(false);
      return;
    }
    attempt += 1;
    cleanup();
    observer?.disconnect();
    document.removeEventListener("visibilitychange", updateVisibility);
  });
  window.addEventListener("pageshow", updateVisibility);
}
async function downloadScene(url, expectedBytes, signal, onProgress) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Photo request failed (${response.status}).`);
  const total = Number(response.headers.get("content-length")) || Number(expectedBytes) || 0;
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  let lastPercent = -1;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.length;
      const percent = total > 0 ? Math.min(100, Math.floor(length / total * 100)) : -1;
      if (percent >= 0 && percent !== lastPercent) {
        lastPercent = percent;
        onProgress(percent);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
