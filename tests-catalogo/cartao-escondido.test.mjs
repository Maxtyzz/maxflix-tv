import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const app=fs.readFileSync(new URL("../maxflix-publish/assets/app.js",import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../maxflix-publish/assets/style.css",import.meta.url),"utf8");
test("cartao so aparece ao clicar em Cartao",()=>{
 assert.match(app,/<form id="card-form" hidden style="display:none">/);
 assert.match(app,/cf\.style\.display=isCard\?"grid":"none"/);
 assert.match(css,/#card-form\[hidden\]\{display:none!important\}/);});
