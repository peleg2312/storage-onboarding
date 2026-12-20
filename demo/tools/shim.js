// Minimal browser shim for running src/backend.js under plain node.
"use strict";
var fs = require("fs"), path = require("path"), vm = require("vm");
var ROOT = path.resolve(__dirname, "..");
/* the demo's own copy of the content, as tools/build.py wrote it (the real seed plus the demo's exams) */
var BUILT = path.join(ROOT, "dist/demo/content.js");
var CONTENT = process.env.ONB_CONTENT_JSON || BUILT;

function makeStorage(store) {
  store = store || {};
  return {
    _store: store,
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; },
    clear: function () { Object.keys(store).forEach(function (k) { delete store[k]; }); },
    key: function (i) { return Object.keys(store)[i] === undefined ? null : Object.keys(store)[i]; },
    get length() { return Object.keys(store).length; }
  };
}

if (!fs.existsSync(CONTENT)) throw new Error(CONTENT + " is missing: run python3 tools/build.py first");
var contentText = fs.readFileSync(CONTENT, "utf8");
if (/\.js$/.test(CONTENT)) contentText = contentText.slice(contentText.indexOf("window.ONB_CONTENT=") + 19).replace(/;\s*$/, "");
var contentObj = JSON.parse(contentText);
var gdSrc = fs.readFileSync(path.join(ROOT, "src/gameday-data.js"), "utf8");
var beSrc = fs.readFileSync(path.join(ROOT, "src/backend.js"), "utf8");

/* A fresh "page": new window, the given localStorage (shared to simulate a reload). */
function boot(storage) {
  var win = {localStorage: storage, console: console, ONB_CONTENT: contentObj};
  win.window = win;
  var ctx = vm.createContext(win);
  vm.runInContext(gdSrc, ctx, {filename: "gameday-data.js"});
  vm.runInContext(beSrc, ctx, {filename: "backend.js"});
  return win.DemoBackend;
}
/* the generated GameDay data, read on its own (tests compare the demo's output with the recorded real output) */
function gameday() { var w = {}; w.window = w; vm.runInContext(gdSrc, vm.createContext(w)); return w.ONB_GAMEDAY; }
module.exports = {boot: boot, makeStorage: makeStorage, content: contentObj, gameday: gameday()};
