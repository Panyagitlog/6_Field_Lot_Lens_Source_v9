"use strict";
// Where each application saved its work. Used only to offer those files for sharing; nothing here changes how they are made.
const providers = new Map();
let since = Date.now();
module.exports = {
  /** Files older than this belong to an earlier sign-in and are not offered. */
  since: () => since,
  reset: () => void (since = Date.now()),
  /** `find` returns the current output paths (files or folders) of an application. */
  provide: (app, find) => void providers.set(app, find),
  places: (app) => [...new Set((providers.get(app)?.() || []).filter((p) => typeof p === "string" && p))],
};
