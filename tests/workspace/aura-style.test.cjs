const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = p => fs.readFileSync(path.join(__dirname, "../..", p), "utf8");
const css = read("src/styles/aura.css");
function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map(x => parseInt(x, 16)/255).map(x => x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4);
  return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
}
function ratio(a,b) {const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
function tokens(mode) {
  const block = css.match(new RegExp("\\.ll-frame\\.aura\\."+mode+"\\s*\\{([^}]+)\\}"))[1];
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]+)\s*;/gi)].map(([,key,value])=>[key,value.length===4?"#"+value.slice(1).split("").map(x=>x+x).join(""):value]));
}
test("Aura light and dark design token text pairings meet WCAG AA contrast",()=>{
  for(const mode of ["day","night"]) {
    const t=tokens(mode);
    for(const [text,bg] of [["ink","canvas"],["ink","panel"],["muted","panel"],["accent","panel"],["on","cta"],["wc-feature-ink","wc-feature"],["wc-feature-soft","wc-feature"],["wc-feature-on","wc-feature-action"],["aura-hot-ink","aura-hot"],["aura-hot-ink","aura-hot-end"],["aura-mint-ink","aura-mint"]]){
      assert.ok(t[text]&&t[bg],`${mode}: missing pair ${text}/${bg}`);
      assert.ok(ratio(t[text],t[bg])>=4.5,`${mode}: ${text}/${bg} contrast ${ratio(t[text],t[bg])}`);
    }
  }
});
test("Aura remains a selectable style alongside six existing options",()=>{
  const s=read("src/workspace/Settings.jsx");
  for(const id of ["classic","luxe","glass","forest","emerald","slate","aura"]) assert.match(s,new RegExp('\\["'+id+'",'));
  assert.match(read("src/main.jsx"),/import "\.\/styles\/aura\.css"/);
  assert.match(read("src/workspace/Home.jsx"),/look === "aura"/);
});
