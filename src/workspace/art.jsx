import React from "react";
/** Application artwork is drawn by scripts/make-art.mjs and shipped as PNG files. */
export const AppIcon = ({ id, size = 48, className = "" }) => <img className={"w-art-icon " + className} src={"./art/" + (id === "vox_studio" ? "vox" : id) + ".png"} width={size} height={size} alt="" draggable={false} />;
export const Art = ({ name, width = 190 }) => <img className="w-art" src={"./art/" + name + ".png"} width={width} alt="" draggable={false} />;
/** The desk: letters arrive, get checked and are filed. The three upper layers float gently unless motion is reduced. */
export const Scene = ({ className = "" }) => <div className={"w-scene " + className} aria-hidden="true">{["floor", "mail", "letter", "seal"].map((n) => <img key={n} className={"is-" + n} src={"./art/desk-" + n + ".png"} alt="" draggable={false} />)}</div>;
