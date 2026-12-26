// Set the app icon and version on the unsigned, unpacked Windows build only.
// Signed release builds are handled exclusively by electron-builder.
const path = require("node:path"),
  fs = require("node:fs");
const {
  NtExecutable,
  NtExecutableResource,
  Data,
  Resource,
} = require("resedit");
const pkg = require("../package.json");
const folder = path.resolve(__dirname, "../release/win-unpacked");
const src = path.join(folder, pkg.productName + ".exe");
const dest = path.join(folder, "6 Field Lot Lens.exe");
const exe = NtExecutable.from(fs.readFileSync(src));
const res = NtExecutableResource.from(exe);
const ico = Data.IconFile.from(
  fs.readFileSync(path.join(__dirname, "../build/icon.ico")),
);
Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  1,
  1033,
  ico.icons.map((i) => i.data),
);
const version = Resource.VersionInfo.fromEntries(res.entries)[0];
version.setStringValues(
  { lang: 1033, codepage: 1200 },
  {
    CompanyName: "DMC Finishing School Pvt. Ltd.",
    FileDescription: "6 Field Lot Lens",
    ProductName: "6 Field Lot Lens",
    OriginalFilename: path.basename(dest),
    InternalName: "6 Field Lot Lens",
    LegalCopyright: "Developed by Pranav Phalke",
  },
);
version.setProductVersion(pkg.version, 1033);
version.setFileVersion(pkg.version, 1033);
version.outputToResourceEntries(res.entries);
res.outputResource(exe);
const bytes = Buffer.from(exe.generate());
const updated = NtExecutableResource.from(NtExecutable.from(bytes));
const info = Resource.VersionInfo.fromEntries(
  updated.entries,
)[0].getStringValues({ lang: 1033, codepage: 1200 });
if (
  info.ProductName !== "6 Field Lot Lens" ||
  !info.FileVersion.startsWith(pkg.version)
)
  throw Error("Version resource validation failed.");
fs.writeFileSync(dest, bytes);
console.log("Created " + dest);
