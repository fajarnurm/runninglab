import { readFileSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
const path = new URL("index.html", dist);
let html = readFileSync(path, "utf8");
const entry = html.match(/<script type="module"[^>]*src="\/assets\/(index-[^"]+\.js)"[^>]*><\/script>/);
if (!entry) throw new Error("Entry module tidak ditemukan.");
const script = readFileSync(new URL("assets/" + entry[1], dist), "utf8")
  .replace(/<\/script/gi, "<\\/script");
html = html.replace(entry[0], () => '<script type="module">' + script + '</script>');

const stylesheet = html.match(/<link rel="stylesheet"[^>]*href="\/assets\/(index-[^"]+\.css)"[^>]*>/);
if (!stylesheet) throw new Error("Stylesheet tidak ditemukan.");
const css = readFileSync(new URL("assets/" + stylesheet[1], dist), "utf8")
  .replace(/<\/style/gi, "<\\/style");
html = html.replace(stylesheet[0], () => "<style>" + css + "</style>");
writeFileSync(path, html);
