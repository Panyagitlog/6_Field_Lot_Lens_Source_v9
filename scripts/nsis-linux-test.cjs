// Optional Linux-only packaging for an unsigned QA NSIS installer.
// Use electron-builder's own NSIS uninstaller extractor for the intermediate
// helper so cross building does not need to execute a Windows binary.
const path = require("node:path");
const fs = require("node:fs");
const pkg = require("../package.json");
const {
  UninstallerReader,
} = require("app-builder-lib/out/targets/nsis/nsisUtil");
const wine = require("app-builder-lib/out/wine");
const { build, Platform, Arch } = require("electron-builder");
if (
  process.platform !== "linux" ||
  process.env.CSC_LINK ||
  process.env.WIN_CSC_LINK
)
  throw Error("Only for unsigned Linux cross builds.");
const out = path.resolve("release");
const name = "Enrolment-Letter-Verifier-Setup-" + pkg.version + ".exe";
wine.execWine = async (exe) => {
  if (path.resolve(exe) !== path.join(out, name))
    throw Error("Unexpected command in NSIS test build.");
  const dest = path.join(out, "__uninstaller-nsis-" + pkg.name + ".exe");
  await UninstallerReader.exec(exe, dest);
};
const config = require("js-yaml").load(
  fs.readFileSync("electron-builder.yml", "utf8"),
);
config.win.signAndEditExecutable = false;
config.compression = "normal";
build({
  targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64),
  config,
  prepackaged: path.join(out, "win-unpacked"),
  publish: "never",
}).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
