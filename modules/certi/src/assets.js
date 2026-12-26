// Resolve runtime asset URLs relative to the page so they work from the Vite dev
// server (http://127.0.0.1:5173/) and the packaged app (certiscan://app/).
export function assetUrl(relativePath) {
  return new URL(relativePath, new URL(import.meta.env.BASE_URL, window.location.href)).href;
}
