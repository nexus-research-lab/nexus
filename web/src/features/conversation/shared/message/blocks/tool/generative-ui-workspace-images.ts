/**
 * INPUT: show_widget HTML and the exact file scope identity (Agent workspace or project work dir) with its preview URL builder.
 * OUTPUT: HTML with authenticated workspace image references replaced by Blob URLs.
 * POS: Host-side resource bridge; the generated iframe never receives cookies or same-origin access.
 *      Blob URLs are cached per exact Agent + path, concurrent updates share one in-flight read,
 *      and no Blob URL is created after the owner's signal aborts.
 */

const WORKSPACE_IMAGE_SCHEME = "nexus:";

function workspaceImagePath(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== WORKSPACE_IMAGE_SCHEME || url.hostname !== "workspace") return null;
    const path = decodeURIComponent(url.pathname.replace(/^\/+/, "")).trim();
    return path && !url.search && !url.hash ? path : null;
  } catch {
    return null;
  }
}

// In-flight reads belong to the owner's cache map, so overlapping updates of one block fetch once.
const pendingReads = new WeakMap<Map<string, string>, Map<string, Promise<void>>>();

function objectUrlKey(agentId: string, path: string): string {
  return `${agentId}\u0000${path}`;
}

/**
 * `objectUrls` belongs to one mounted block; its owner revokes every entry and aborts `signal`
 * on unmount, so a fetch that resolves afterwards must not create an unowned Blob URL.
 */
export async function materializeWorkspaceImages(
  html: string,
  agentId: string | null | undefined,
  objectUrls: Map<string, string>,
  getPreviewUrl: (agentId: string, path: string) => string,
  signal?: AbortSignal,
): Promise<string> {
  if (!agentId || typeof DOMParser === "undefined" || signal?.aborted) return html;
  const document = new DOMParser().parseFromString(html, "text/html");
  const elements = Array.from(document.querySelectorAll("img[src], source[src], video[poster], audio[poster]"));
  const references = new Set<string>();
  for (const element of elements) {
    for (const attribute of ["src", "poster"]) {
      const path = workspaceImagePath(element.getAttribute(attribute) ?? "");
      if (path) references.add(path);
    }
  }
  let pending = pendingReads.get(objectUrls);
  if (!pending) {
    pending = new Map();
    pendingReads.set(objectUrls, pending);
  }
  const ownerReads = pending;
  await Promise.all(Array.from(references).map((path) => {
    const key = objectUrlKey(agentId, path);
    if (objectUrls.has(key)) return undefined;
    const existing = ownerReads.get(key);
    if (existing) return existing;
    const read = (async () => {
      try {
        const response = await fetch(getPreviewUrl(agentId, path), { credentials: "include", signal });
        if (!response.ok) return;
        const blob = await response.blob();
        if (signal?.aborted || objectUrls.has(key)) return;
        objectUrls.set(key, URL.createObjectURL(blob));
      } catch {
        // Keep the original reference so the iframe can report a broken image.
      } finally {
        ownerReads.delete(key);
      }
    })();
    ownerReads.set(key, read);
    return read;
  }));
  for (const element of elements) {
    for (const attribute of ["src", "poster"]) {
      const path = workspaceImagePath(element.getAttribute(attribute) ?? "");
      const objectUrl = path ? objectUrls.get(objectUrlKey(agentId, path)) : undefined;
      if (objectUrl) element.setAttribute(attribute, objectUrl);
    }
  }
  return document.body.innerHTML;
}
