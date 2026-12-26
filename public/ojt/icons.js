'use strict';
// Offline, self-contained Lucide-style outline icons (24x24, stroke 1.8).
// The same line-icon visual language used by shadcn/ui. No CDN requests.
const paths={
 'layers':'<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 17l9 5 9-5"/>',
 'file-spreadsheet':'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8M12 11v9"/>',
 'file-check':'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6m-12 7 3 3 5-5"/>',
 'files':'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
 'folder-open':'<path d="M6 14 4 20h15a2 2 0 0 0 2-1.6l1-5A2 2 0 0 0 20 11H7a2 2 0 0 0-2 1.5L3 20V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v2"/>',
 'scan-text':'<path d="M4 7V5a1 1 0 0 1 1-1h2m10 0h2a1 1 0 0 1 1 1v2M4 17v2a1 1 0 0 0 1 1h2m10 0h2a1 1 0 0 0 1-1v-2M7 9h10M7 13h10M7 17h7"/>',
 'shield-check':'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
 'file-stack':'<path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M8 4V2h9l3 3v11H8a2 2 0 0 1-2-2V4zM17 2v4h4"/>',
 'merge':'<path d="M8 3v2a5 5 0 0 0 5 5h4M8 21v-2a5 5 0 0 1 5-5h4m-4-4 3-3 3 3-3 3m-3 4 3-3 3 3-3 3"/>',
 'arrow-right':'<path d="M5 12h14m-7-7 7 7-7 7"/>',
 'arrow-up-right':'<path d="M7 17 17 7M7 7h10v10"/>',
 'arrow-down-to-line':'<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>',
 'sun':'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
 'moon':'<path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/>',
 'monitor':'<rect x="2" y="3" width="20" height="15" rx="2"/><path d="M8 22h8m-4-4v4"/>',
 'settings':'<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8.3 6.7 1-2.7-1-2.7-2.5-.4-1.4-2.4.9-2.4L14.5 2l-2.5 1.3L9.5 2 7 4.1l.9 2.4-1.4 2.4-2.5.4-1 2.7 1 2.7 2.5.4 1.4 2.4L7 19.9 9.5 22l2.5-1.3 2.5 1.3 2.8-2.1-.9-2.4 1.4-2.4z"/>',
 'check-circle':'<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
 'alert-circle':'<circle cx="12" cy="12" r="10"/><path d="M12 8v4m0 4h.01"/>',
 'clock':'<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
 'refresh-cw':'<path d="M20 11a8 8 0 0 0-14.9-4L3 9m0-6v6h6m-5 4a8 8 0 0 0 14.9 4L21 15m0 6v-6h-6"/>',
 'play':'<path d="m8 5 12 7-12 7V5z"/>',
 'pause':'<path d="M8 5v14m8-14v14"/>',
 'square':'<rect x="5" y="5" width="14" height="14" rx="1"/>',
 'eye':'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
 'search':'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
 'file-text':'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8m-8 4h8"/>',
 'list-checks':'<path d="m3 7 2 2 3-3M12 8h9M3 15l2 2 3-3m4 2h9"/>',
 'sparkles':'<path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Zm7-2 .7 2.3L22 4l-2.3.7L19 7l-.7-2.3L16 4l2.3-.7L19 1Z"/>',
 'stamp':'<path d="M8 10c-.6-1-1-2-1-3a5 5 0 1 1 10 0c0 1-.4 2-1 3l-1 3H9l-1-3ZM5 16h14l2 5H3l2-5Zm-2-2h18"/>',
 'signature':'<path d="M3 19c4 0 6-15 9-15 2 0-1 9 1 9 2 0 3-6 5-6 1 0 0 3 2 3M2 21h20"/>',
 'building':'<rect x="3" y="2" width="18" height="20" rx="2"/><path d="M7 6h2m6 0h2M7 10h2m6 0h2M7 14h2m6 0h2M9 22v-4h6v4"/>',
 'info':'<circle cx="12" cy="12" r="10"/><path d="M12 11v5m0-8h.01"/>',
 'rotate-ccw':'<path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5"/>',
 'chevron-down':'<path d="m6 9 6 6 6-6"/>',
 'sliders-horizontal':'<path d="M4 7h9m4 0h3M4 17h3m4 0h9M13 5v4M7 15v4"/>'
};
function mountIcons(root=document){
 root.querySelectorAll('[data-icon]').forEach(el=>{
  const name=el.dataset.icon,content=paths[name]||paths['info'];
  el.innerHTML=`<svg class="lucide" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
 });
}
window.mountIcons=mountIcons;
mountIcons();
