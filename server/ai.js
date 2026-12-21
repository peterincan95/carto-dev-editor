// The editor's AI requests: what Claude is asked, and what it may answer.
//
//   ai-style      Style mode's prompt: an instruction about one element and
//                 the rules shown for it. Claude returns new bodies for the
//                 rules it changes and any rules it adds; the editor shows
//                 them as suggestions to accept or reject, per declaration.
//   ai-symbology  Symbology mode's prompt: an instruction about one level of a
//                 layer (layer, group or class) and the levels below it, with
//                 each property's type and range. Claude returns new values;
//                 the editor shows them as suggestions to accept or reject,
//                 each live on the map until then.
//   ai-settings   Global settings' prompt: an instruction and every setting
//                 on the page, each with its type and range. Claude returns new
//                 values, shown as suggestions like Symbology's.
//   ai-effect     The symbol editor's Create new effect: a description of an
//                 effect, the geometry and the symbol it's for. Claude returns a
//                 new effect type built from the primitives in
//                 src/shared/effects.js (settings, main, ops), checked here; one
//                 that needs drawing they can't do is out of scope (the chat).
//   ai-proofread  Copy mode's Proofread: the strings in the popup. Claude
//                 returns each one corrected (spelling, grammar, sentence
//                 structure) plus notes on factual problems, which it doesn't
//                 change; the editor shows the corrections as tracked changes.
//
// The instructions below are the guidelines Claude follows for these
// requests. Answers are checked here before they reach the page.
import path from "node:path";
import { COLORMAPS } from "../src/shared/colormaps.js";
import { RAMP_SCALES } from "../src/shared/ramp.js";
import { SHAPES, MAX_GRADIENT_STOPS } from "../src/shared/symbol.js";
import { LABEL_EFFECTS } from "../src/shared/labels.js";
import { BUILT_IN, PRIMITIVES, checkEffectType, effectId } from "../src/shared/effects.js";
import { checkBreaks } from "../src/breaks.js";
import { sameData } from "../src/copy-template.js";

// Every Ask Claude request: an instruction outside what the editor may change
// gets no edits at all (not even the parts it could do), and outOfScope says
// what's outside. askIn names the part of the editor that can do it, or
// "chat" (the project's Claude Code chat); the editor shows where to ask.
export const ASK_IN = ["Copy", "Style", "Symbology", "Global settings", "chat"];
const EDITOR_PARTS = `The editor has these parts, each with its own Ask Claude or fields:
- Copy: the app's text (labels, headings, descriptions, notices).
- Style: the CSS of the page's elements (panels, legend, buttons, fonts, spacing).
- Symbology: each data layer's look on the map (colours, symbols, colour ramps and their scale, classes and class breaks, opacity, outlines).
- Global settings: the app's other config values (basemap, lighting, fog, camera, timing and the like).
Anything else (code, data, markup, new layers or features) is for the project's Claude Code chat.`;
const scopeRule = (what, mode) => `
Scope: you may only change ${what}. Before answering, check whether every part of the instruction can be done that way. If any part can't (it needs changes to code, markup, data, text, files, other layers or parts of the app, or anything else you weren't given), make no changes at all, not even the parts you could do: return empty change lists, put a short plain phrase naming what's outside your scope in outOfScope (for example "adding a new layer" or "changing the button's text"), use summary for one sentence on what the request needs (the editor already says nothing was changed and where to ask), and set askIn to where the whole request can be done. Otherwise outOfScope is "" and askIn is "chat".
${EDITOR_PARTS}
You are working in ${mode}. askIn is one of: ${ASK_IN.filter((m) => m !== mode).map((m) => `"${m}"`).join(", ")}; "chat" when no single part can do all of it.`;
const askInProp = { type: "string", enum: ASK_IN };

const STYLE_SYSTEM = `You are helping a developer restyle a web page from an in-browser CSS editor. They picked one element and wrote an instruction about it. You get the element, the instruction, and the stylesheet rules that apply to it (each with an id, its selector, its file and its body as written in the source, comments included), plus rules that define the custom properties those rules use.

How to answer:
- Do what the instruction asks, and nothing else. Keep every declaration you weren't asked to change.
- To change a rule, return its id and its complete new body: every declaration it should keep, in the same order and layout, comments kept, with your changes made in place. Leave out rules you don't change.
- Prefer the project's custom properties (var(--...)) where one fits, and edit a variable's definition only when the instruction is about what the variable controls everywhere.
- When no given rule is the right place (the change should only affect this element, or a state like :hover that has no rule yet), add a rule in newRules with a selector that targets the element precisely, in one of the listed files.
- Write plain, valid CSS that browsers support today. No !important unless nothing else works. Bodies hold declarations only: no selectors or braces, except nested rules already in a body.
- summary: one or two plain sentences on what you changed and why, for the developer.
${scopeRule("CSS: the rule bodies given, and new rules in the listed stylesheets", "Style")}`;

const SYMBOLOGY_SYSTEM = `You are helping a developer restyle a map's symbology from an in-browser editor. Its look lives in a config file as a hierarchy: a layer, its groups, their classes. A level without its own value for a property inherits the level above's. The developer picked one level and wrote an instruction about it. You get the instruction, the layer (what it draws: points, lines or polygons), the properties it has (type, range, options) and the levels you may change: the picked one and every level below it, each with an id, the properties it lists, its own values and the values it ends up with.

How to answer:
- Do what the instruction asks, and nothing else. Leave every value you weren't asked to change.
- Return each change as { level, prop, value }: a level's id, a property that level lists, and the new value as JSON text ("#3a7bd5", 0.6, true, "scm/batlow"). Leave out values you don't change.
- Set a value at the highest level it should apply to, so the levels below inherit it, unless they must differ. value "null" removes a level's own value so it inherits again (only where the level is marked as able to inherit).
- Keep values in the property's range and options. Colours are 6-digit hex. Colour ramps must be one of the ramp ids given, or a custom gradient: [[place, "#rrggbb"], ...], places 0 to 1 in ascending order from 0 to 1, 2 to 16 stops, blended evenly between them; use one only when asked for colours no listed ramp has.
- Symbols (type symbol) are layered: { "layers": [ ...top first ] }.
  Point layers are markers: { "icon": "shape/circle", "size": 12, "offsetX": 0, "offsetY": 0, "rotation": 0, "fill": "#hex", "fillOpacity": 1, "stroke": "#hex", "strokeWidth": 1, "strokeOpacity": 1, "classColor": "fill" }. icon is a built-in shape (shape/<name>), an icon in the project, or a library icon from the list given; use only ids listed.
  Line and polygon layers: { "type": "stroke", "color": "#hex", "width": 1, "opacity": 1, "dash": [6, 3], "cap": "round" } and, for polygons, { "type": "fill", "color": "#hex", "opacity": 1 } or a hatch { "type": "fill", "color": "#hex", "hatch": { "angle": 45, "spacing": 6, "width": 1 } }, or a gradient { "type": "fill", "color": "#hex", "gradient": { "type": "linear", "angle": 90, "stops": [[0, 0.35], [1, "#hex", 0.5]] } } (type "linear" or "radial"; angle in degrees, 0 runs left to right, anticlockwise; 2 to 4 stops [place 0–1, colour, optional opacity], a colour being "#hex" or a number from -1 to 1: the layer's own colour (the class's, if it takes it) lighter (+) or darker (-) by that much, so classes keep their own colours).
  Class breaks (type breaks) set the ranges of a level's classes, as one ascending list with one more value than the level has classes (counts gives how many): class i runs from breaks[i] to breaks[i+1], so neighbouring classes always meet. Change ranges only through it.
  A custom curve (type curve) is the scale of a continuous ramp drawn by hand: [[x, y], ...], x the place in the value range (0 at the ramp's start value, 1 at its end), y the place on the colour ramp (0 to 1). Points go in ascending x, from x 0 to x 1, at most 32; the curve passes smoothly through them without overshooting. It applies only to a custom scale: setting a curve also switches the scale to custom, so don't set the scale too.
  classColor marks what takes each class's colour ("fill", "stroke" or "both" on a marker, true on a stroke or fill), on any number of layers, so classes need only their colour. A level's size scales the whole symbol so its largest marker is that size.
  A symbol may also have effects, applied in order after its layers: "effects": [{ "type": "wave", "period": 40, "amplitude": 3, "seed": 1 }, ...]. Use only the effect types listed, for this layer's geometry, with their settings (leave a setting out for its default); "enabled": false switches one off. When you change a symbol that has effects, keep them unless asked otherwise.
- summary: one or two plain sentences on what you changed and why, for the developer.
${scopeRule("the listed properties of the levels given (the picked level and the levels below it)", "Symbology")}`;

const SETTINGS_SYSTEM = `You are helping a developer tune a web map app's settings from an in-browser editor. They live in a config file. You get the instruction and the settings this page uses: each with an id, its group, its label, its type, its range or options, its comment and its value.

How to answer:
- Do what the instruction asks, and nothing else. Leave every value you weren't asked to change.
- Return each change as { id, value }: a setting's id and its new value as JSON text ("#3a7bd5", 0.6, true, "topo-vector"). Leave out values you don't change.
- Keep values in the setting's range and options. Colours are 6-digit hex. Colour ramps must be one of the ramp ids given, or a custom gradient: [[place, "#rrggbb"], ...], places 0 to 1 in ascending order from 0 to 1, 2 to 16 stops, blended evenly between them; use one only when asked for colours no listed ramp has. Date-times keep the form they have.
- summary: one or two plain sentences on what you changed and why, for the developer.
${scopeRule("the values of the settings given", "Global settings")}`;

const EFFECT_SYSTEM = `You are designing a new effect for a map symbol in an in-browser editor. Symbols are layered (markers for points; strokes, and fills for polygons) and carry a stack of effects. A new effect type is built from primitives, applied in order to the symbol's layers:
${Object.entries(PRIMITIVES).map(([k, p]) => `- ${k} { ${Object.entries(p.args).map(([a, t]) => `${a}: ${Array.isArray(t) ? t.map((x) => `"${x}"`).join(" | ") : t}`).join(", ")} }${p.nested ? ", ops: [...]" : ""}${p.geometry ? ` (only for ${p.geometry.join(" and ")} symbols)` : ""}`).join("\n")}
What they do:
- copy: copies of the layers so far (of: "all", "originals" for the symbol's own layers without earlier copies, "strokes" or "fills"), placed below or above them, with their own ops (nested ops apply to the copies only), then recoloured (color) and faded (opacity multiplies) if given. count makes that many copies (1 to 12), each further one fainter by fade (0 to 1); inside a counted copy, a number argument of a nested op may step from copy to copy: { "from": 0, "each": "$spacing" } (copy k gets from + each × k) or { "from": 1, "to": "$width" } (from on the first copy to to on the last). Use it for shadows, glows, rings, stacks, doubled lines, outlines offset from the original.
- move: shifts layers by dx, dy screen px (up is +).
- grow: spreads layers out by width screen px: markers get bigger, line strokes wider, polygon fills and outlines move outward from the shape. Use it in a copy below for halos and glows.
- outline: turns layers into outlines width px wide: markers keep only an outline (of their fill colour), polygon fills become opaque strokes along their edge. With a counted copy and a stepped grow it makes concentric rings.
- wave: makes strokes wavy: amplitude (px across), period (px along), seed (a whole number, for random waves), shape "random" (each half wave a random height) or "sine".
- donut: turns polygon fills into a band of width px inside the outline, its inner edge faded over softness (0 to 1) of the band, and the inside still filled at interior (0 to 1) of the fill's opacity.
- opacity: multiplies every layer's opacity by factor.
Every argument is a literal or "$name", the value of one of the effect's settings.

How to answer:
- label: a short name for the menu (one to three words, sentence case).
- geometry: the geometries it works for, from "point", "line", "polygon"; include the one given.
- paramsJson: the settings, as JSON text: { "name": { "type": "number", "min": 0, "max": 20, "step": 0.5, "unit": "px", "default": 3 }, ... }; types number (with min, max, step, unit if it has one, default), opacity (0 to 1, default), color (default "#rrggbb"), select (options, default), boolean (default). At most 8, named in camelCase. Expose what someone would want to tune; fix the rest as literals.
- main: the one to three settings that change the look most.
- opsJson: the ops, as JSON text: [{ "op": "copy", "place": "below", "color": "$color", "ops": [{ "op": "move", "dx": "$offset", "dy": 0 }] }]. At most 12 ops, copies nested at most 3 deep.
- summary: one plain sentence on what the effect does and how it's built.
- Defaults should look good on the symbol given.
${`Scope: you may only build the effect from these primitives. Before answering, check whether the description can be done with them. If it can't (it needs drawing they don't do: blurs, gradients (those are a fill layer's own setting, in the symbol editor), textures, tapering, arrows, animation, changing the data, or anything else), make no effect: return empty paramsJson ("{}") and opsJson ("[]"), put a short plain phrase naming what's needed in outOfScope (for example "a blurred glow"), use summary for one sentence on what it needs (a new primitive in the app's renderer, written as code), and set askIn to "chat". Otherwise outOfScope is "" and askIn is "chat".`}`;

const EFFECT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "outOfScope", "askIn", "label", "geometry", "paramsJson", "main", "opsJson"],
  properties: {
    summary: { type: "string" },
    outOfScope: { type: "string" },
    askIn: { type: "string", enum: ["chat"] },
    label: { type: "string" },
    geometry: { type: "array", items: { type: "string", enum: ["point", "line", "polygon"] } },
    paramsJson: { type: "string" },
    main: { type: "array", items: { type: "string" } },
    opsJson: { type: "string" },
  },
};

export function effectPrompt({ description, geometry, symbol, types = {} }) {
  return [
    block("description", description),
    block("geometry", geometry),
    block("symbol", JSON.stringify(symbol ?? { layers: [] })),
    block("effect types there already", Object.entries(types).map(([id, t]) => `${id}: ${t.label} (${(t.geometry ?? []).join(", ")})`).join("\n") || "(none)"),
  ].join("\n\n");
}

const PROOFREAD_SYSTEM = `You are proofreading the copy of a web app (its interface text) from an in-browser editor. You get one or more strings, each with an id.

How to answer:
- Correct spelling, grammar, punctuation and sentence structure. Keep the author's meaning, voice, tone and level of formality, and the spelling convention (US or UK) the text already uses. Don't rewrite what is already correct, and don't change wording for style alone. Interface text is often terse (labels, buttons, fragments): leave fragments as fragments.
- Never change facts: names, numbers, dates, places, claims, technical terms. When something looks factually wrong or doubtful, out of date, or missing context a reader needs, don't edit it: add a note with the exact words it concerns (quote, copied exactly from the text), what's wrong (issue) and a suggested replacement for those words (suggestion).
- Leave placeholders untouched: {name}, {{name}}, %s, $1, :name and similar.
- Rich strings are HTML: keep every tag and attribute exactly as it is, and correct only the text between them.
- Return every string, with its id: text is the whole string with your corrections (unchanged if it needs none), notes is empty when there's nothing to flag.`;

const STYLE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "outOfScope", "askIn", "rules", "newRules"],
  properties: {
    summary: { type: "string" },
    outOfScope: { type: "string" },
    askIn: askInProp,
    rules: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["id", "body"], properties: { id: { type: "string" }, body: { type: "string" } } },
    },
    newRules: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["selector", "file", "body"],
        properties: { selector: { type: "string" }, file: { type: "string" }, body: { type: "string" } },
      },
    },
  },
};

const SYMBOLOGY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "outOfScope", "askIn", "changes"],
  properties: {
    summary: { type: "string" },
    outOfScope: { type: "string" },
    askIn: askInProp,
    changes: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["level", "prop", "value"],
        properties: { level: { type: "string" }, prop: { type: "string" }, value: { type: "string" } },
      },
    },
  },
};

const SETTINGS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "outOfScope", "askIn", "changes"],
  properties: {
    summary: { type: "string" },
    outOfScope: { type: "string" },
    askIn: askInProp,
    changes: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["id", "value"],
        properties: { id: { type: "string" }, value: { type: "string" } },
      },
    },
  },
};

const PROOFREAD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["id", "text", "notes"],
        properties: {
          id: { type: "string" },
          text: { type: "string" },
          notes: {
            type: "array",
            items: {
              type: "object", additionalProperties: false, required: ["quote", "issue", "suggestion"],
              properties: { quote: { type: "string" }, issue: { type: "string" }, suggestion: { type: "string" } },
            },
          },
        },
      },
    },
  },
};

// Braces balanced outside comments and strings: a body can't close its rule and start another
function balanced(body) {
  let depth = 0, quote = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === "/" && body[i + 1] === "*") { const e = body.indexOf("*/", i + 2); if (e < 0) return false; i = e + 1; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth < 0) return false;
  }
  return depth === 0 && !quote;
}

const block = (label, text) => `<${label}>\n${text}\n</${label}>`;

export function stylePrompt({ instruction, element = {}, rules = [], files = [] }) {
  return [
    block("instruction", instruction),
    block("element", [`${element.label ?? ""}`, element.html ? `HTML (shortened): ${element.html}` : "", element.text ? `Text: ${element.text}` : ""].filter(Boolean).join("\n")),
    block("stylesheets", files.join("\n")),
    block("rules", rules.map((r) => [
      `id: ${r.id}`,
      `selector: ${r.selector}`,
      `file: ${r.file}${r.context ? ` (inside ${r.context})` : ""}`,
      `role: ${r.role}`,
      `body:\n${r.body}`,
    ].join("\n")).join("\n\n---\n\n") || "(none: no rule in the editable stylesheets matches this element)"),
  ].join("\n\n");
}

const RAMP_IDS = COLORMAPS.map((c) => c.id);
const fmt = (v) => (v === undefined ? "(none)" : JSON.stringify(v));
// A select's options, as their values ({ value, label } options give their value)
export const optionValues = (options) => (options ?? []).map((o) => (o && typeof o === "object" ? o.value : o));

const effectLine = ([id, t]) => `${id} ("${t.label}", for ${(t.geometry ?? ["point", "line", "polygon"]).join(", ")}): ${Object.entries(t.params ?? {}).map(([k, d]) => `${k} ${d.type}${d.min != null ? ` ${d.min}–${d.max}` : ""}${d.unit ? ` ${d.unit}` : ""}${d.options ? ` (${optionValues(d.options).join(" | ")})` : ""}, default ${JSON.stringify(d.default)}`).join("; ")}`;

export function symbologyPrompt({ instruction, layer = {}, props = {}, levels = [], icons = [], effects = BUILT_IN }) {
  const types = Object.values(props).map((d) => d.type);
  return [
    block("instruction", instruction),
    block("layer", [`${layer.label ?? ""}`, layer.geometry ? `draws: ${layer.geometry}s` : "", layer.picked ? `picked level: ${layer.picked}` : ""].filter(Boolean).join("\n")),
    block("properties", Object.entries(props).map(([k, d]) => `${k}: ${d.type}${d.label ? ` ("${d.label}")` : ""}${d.min != null ? `, min ${d.min}` : ""}${d.max != null ? `, max ${d.max}` : ""}${d.step != null ? `, step ${d.step}` : ""}${d.unit ? `, ${d.unit}` : ""}${d.options ? `, one of ${optionValues(d.options).join(" | ")}` : ""}`).join("\n")),
    block("levels", levels.map((l) => [
      `id: ${l.id}`,
      `level: ${l.label} (${l.kind}${l.parent ? `, inside ${l.parent}` : ""})`,
      `lists: ${(l.props ?? []).join(", ")}`,
      `can inherit: ${(l.inherits ?? []).join(", ") || "(none)"}`,
      `own values: ${Object.entries(l.own ?? {}).map(([k, v]) => `${k}=${fmt(v)}`).join("; ") || "(none)"}`,
      `values used: ${Object.entries(l.values ?? {}).map(([k, v]) => `${k}=${fmt(v)}`).join("; ")}`,
      ...(l.counts ? [`counts: ${Object.entries(l.counts).map(([k, n]) => `${k} sets the ranges of ${n} classes (${n + 1} values)`).join("; ")}`] : []),
    ].join("\n")).join("\n\n---\n\n")),
    types.includes("colormap") ? block("colour ramps", RAMP_IDS.join(", ")) : "",
    types.includes("symbol") ? block("icons", [
      `built-in shapes: ${Object.keys(SHAPES).map((k) => `shape/${k}`).join(", ")}`,
      `in the project: ${icons.filter((i) => i.installed).map((i) => i.id).join(", ") || "(none)"}`,
      `from the libraries (matching the instruction): ${icons.filter((i) => !i.installed).map((i) => `${i.id} (${i.name}${i.category ? `, ${i.category}` : ""})`).join(", ") || "(none)"}`,
    ].join("\n")) : "",
    types.includes("font") ? block("fonts", "font: a CSS font stack, its first font the one used, ending in a generic family: \"Inter\", system-ui, sans-serif") : "",
    types.includes("range") ? block("ranges", "range: [low, high], both within its min and max, low ≤ high") : "",
    types.includes("labelEffects") ? block("label effect types", ["labelEffects: a list of effects drawn under the text in order, each { type, ...its settings, enabled? }",
      ...Object.entries(LABEL_EFFECTS).map(([id, t]) => `${id} ("${t.label}"): ${Object.entries(t.params).map(([k, d]) => `${k} ${d.type}${d.min != null ? ` ${d.min}–${d.max}` : ""}${d.unit ? ` ${d.unit}` : ""}, default ${JSON.stringify(d.default)}`).join("; ")}`)].join("\n")) : "",
    types.includes("symbol") ? block("effect types", Object.entries(effects).filter(([, t]) => !layer.geometry || !t.geometry || t.geometry.includes(layer.geometry)).map(effectLine).join("\n")) : "",
  ].filter(Boolean).join("\n\n");
}

export function settingsPrompt({ instruction, settings = [] }) {
  return [
    block("instruction", instruction),
    block("settings", settings.map((s) => [
      `id: ${s.id}`,
      `setting: ${s.label}${s.group ? ` (in ${s.group})` : ""}`,
      `type: ${s.type}${s.min != null ? `, min ${s.min}` : ""}${s.max != null ? `, max ${s.max}` : ""}${s.step != null ? `, step ${s.step}` : ""}${s.unit ? `, ${s.unit}` : ""}${s.options ? `, one of ${optionValues(s.options).join(" | ")}` : ""}`,
      s.hint ? `comment: ${s.hint}` : "",
      `value: ${fmt(s.value)}`,
    ].filter(Boolean).join("\n")).join("\n\n---\n\n")),
    settings.some((s) => s.type === "colormap") ? block("colour ramps", RAMP_IDS.join(", ")) : "",
  ].filter(Boolean).join("\n\n");
}

// A custom curve: [[x, y], ...] in 0–1, x ascending, 2 to 32 points
function checkCurve(v) {
  if (!Array.isArray(v) || v.length < 2 || v.length > 32) return "isn't a list of 2 to 32 points";
  let last = -Infinity;
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === "number" && n >= 0 && n <= 1)) return "has a point that isn't [x, y] in 0–1";
    if (p[0] <= last) return "has points out of order";
    last = p[0];
  }
  return null;
}

// A custom gradient: [[place, "#rrggbb"], ...], places 0–1 ascending from 0 to 1, 2 to 16 stops
function checkGradient(v) {
  if (!Array.isArray(v) || v.length < 2 || v.length > 16) return "isn't a known colour ramp or a list of 2 to 16 stops";
  let last = -Infinity;
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== "number" || p[0] < 0 || p[0] > 1 || typeof p[1] !== "string" || !/^#[0-9a-f]{6}$/i.test(p[1])) return "has a stop that isn't [place 0–1, \"#rrggbb\"]";
    if (p[0] <= last) return "has stops out of order";
    last = p[0];
  }
  if (v[0][0] !== 0 || v.at(-1)[0] !== 1) return "doesn't run from 0 to 1";
  return null;
}

// A value Claude gave, checked against its property: { value } or { error }
export function checkValue(def = {}, v, { known = () => false, count, effects = BUILT_IN } = {}) {
  const t = def.type;
  if (v === null) return { value: undefined };
  if (t === "color") return typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? { value: v.toLowerCase() } : { error: "isn't a hex colour" };
  if (t === "opacity") return typeof v === "number" && v >= 0 && v <= 1 ? { value: v } : { error: "isn't an opacity from 0 to 1" };
  if (t === "number") {
    if (typeof v !== "number" || !Number.isFinite(v)) return { error: "isn't a number" };
    if ((def.min != null && v < def.min) || (def.max != null && v > def.max)) return { error: `is outside ${def.min ?? "…"}–${def.max ?? "…"}` };
    return { value: v };
  }
  if (t === "boolean") return typeof v === "boolean" ? { value: v } : { error: "isn't true or false" };
  if (t === "select") return optionValues(def.options).includes(v) ? { value: v } : { error: "isn't one of the options" };
  if (t === "font") return typeof v === "string" && v.trim() && v.length <= 300 && !/[;{}<>\\]/.test(v) ? { value: v.trim() } : { error: "isn't a font stack" };
  if (t === "range") {
    const lo = def.min ?? -Infinity, hi = def.max ?? Infinity;
    if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) return { error: "isn't [low, high]" };
    if (v[0] > v[1]) return { error: "has its low above its high" };
    if (v[0] < lo || v[1] > hi) return { error: `is outside ${def.min ?? "…"}–${def.max ?? "…"}` };
    return { value: v };
  }
  if (t === "labelEffects") { const err = checkEffects(v, LABEL_EFFECTS); return err ? { error: err } : { value: v }; }
  if (t === "scale") return (def.options ?? RAMP_SCALES).includes(v) ? { value: v } : { error: "isn't a scale" };
  if (t === "colormap") {
    if (typeof v === "string") return RAMP_IDS.includes(v) ? { value: v } : { error: "isn't a known colour ramp" };
    const err = checkGradient(v);
    return err ? { error: err } : { value: v.map(([t, c]) => [t, c.toLowerCase()]) };
  }
  if (t === "symbol") return checkSymbol(v, known, effects);
  if (t === "curve") { const err = checkCurve(v); return err ? { error: err } : { value: v }; }
  if (t === "basemap") return typeof v === "string" && v.trim() ? { value: v.trim() } : { error: "isn't a basemap" };
  if (t === "datetime") return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && !Number.isNaN(Date.parse(v)) ? { value: v } : { error: "isn't a date-time" };
  if (t === "breaks") {
    if (count == null) return { error: "is for a level without classes" };
    const err = checkBreaks(v, count, def);
    return err ? { error: err } : { value: v };
  }
  return typeof v === "string" ? { value: v } : { error: "isn't text" };
}

const hex = (v) => typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v);
const num = (v, lo = -Infinity, hi = Infinity) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const MARKER = { icon: 0, size: [0, 200], offsetX: [-200, 200], offsetY: [-200, 200], rotation: [-360, 360], fill: "c", fillOpacity: [0, 1], stroke: "c", strokeWidth: [0, 50], strokeOpacity: [0, 1], classColor: 0, enabled: 0 };
// A symbol's effects: known types, each setting one the type has, in its range
function checkEffects(list, types) {
  if (list === undefined) return null;
  if (!Array.isArray(list) || list.length > 8) return "has effects that aren't a list of at most 8";
  for (const e of list) {
    const t = e && types[e.type];
    if (!t) return `has an unknown effect (${e?.type})`;
    for (const [k, val] of Object.entries(e)) {
      if (k === "type") continue;
      if (k === "enabled") { if (typeof val !== "boolean") return "has a bad enabled value on an effect"; continue; }
      if (!t.params?.[k]) return `has a setting ${t.label} doesn't have (${k})`;
      const c = checkValue(t.params[k], val);
      if (c.error) return `has ${t.label} ${k} that ${c.error}`;
    }
  }
  return null;
}
// A fill's gradient: linear or radial, an angle, 2–4 stops [place, "#hex" or −1–1, opacity?]
export function checkFillGradient(g) {
  if (!g || typeof g !== "object" || Array.isArray(g)) return "has a gradient that isn't an object";
  if (g.type !== undefined && !["linear", "radial"].includes(g.type)) return "has a gradient that isn't linear or radial";
  if (g.angle !== undefined && !num(g.angle, -360, 360)) return "has a gradient angle outside -360–360";
  if (!Array.isArray(g.stops) || g.stops.length < 2 || g.stops.length > MAX_GRADIENT_STOPS) return `has a gradient without 2 to ${MAX_GRADIENT_STOPS} stops`;
  for (const st of g.stops) {
    if (!Array.isArray(st) || st.length < 2 || st.length > 3 || !num(st[0], 0, 1)) return "has a gradient stop that isn't [place 0–1, colour, opacity]";
    if (!(typeof st[1] === "number" ? num(st[1], -1, 1) : hex(st[1]))) return "has a gradient stop colour that isn't hex or -1–1";
    if (st.length === 3 && !num(st[2], 0, 1)) return "has a gradient stop opacity outside 0–1";
  }
  return null;
}
function checkSymbol(v, known, effects = BUILT_IN) {
  if (!v || typeof v !== "object" || !Array.isArray(v.layers) || v.layers.length > 12) return { error: "isn't a symbol ({ layers: [...] }, at most 12)" };
  const fxError = checkEffects(v.effects, effects);
  if (fxError) return { error: fxError };
  const icons = [];
  for (const l of v.layers) {
    if (!l || typeof l !== "object") return { error: "has a layer that isn't an object" };
    if (l.enabled !== undefined && typeof l.enabled !== "boolean") return { error: "has a bad enabled value" };
    if (l.type === "stroke" || l.type === "fill") {
      if (l.color !== undefined && !hex(l.color)) return { error: "has a colour that isn't hex" };
      if (l.opacity !== undefined && !num(l.opacity, 0, 1)) return { error: "has an opacity outside 0–1" };
      if (l.classColor !== undefined && typeof l.classColor !== "boolean") return { error: "has a bad classColor" };
      if (l.type === "stroke") {
        if (l.width !== undefined && !num(l.width, 0, 50)) return { error: "has a stroke width outside 0–50" };
        if (l.dash != null && !(Array.isArray(l.dash) && l.dash.length <= 8 && l.dash.every((d) => num(d, 0, 100)))) return { error: "has a bad dash pattern" };
        if (l.cap !== undefined && !["round", "butt", "square"].includes(l.cap)) return { error: "has a bad line end" };
      } else {
        if (l.hatch !== undefined && !(l.hatch && num(l.hatch.angle ?? 45, -360, 360) && num(l.hatch.spacing ?? 6, 1, 100) && num(l.hatch.width ?? 1, 0.1, 20))) return { error: "has a bad hatch" };
        const gErr = l.gradient === undefined ? null : checkFillGradient(l.gradient);
        if (gErr) return { error: gErr };
      }
      continue;
    }
    if (l.type !== undefined && l.type !== "marker") return { error: `has an unknown layer type (${l.type})` };
    for (const [k, r] of Object.entries(MARKER)) {
      if (l[k] === undefined || r === 0) continue;
      if (r === "c" ? l[k] !== null && !hex(l[k]) : !num(l[k], ...r)) return { error: `has a bad ${k}` };
    }
    if (l.classColor !== undefined && !["fill", "stroke", "both"].includes(l.classColor)) return { error: "has a bad classColor" };
    const id = l.icon ?? "shape/circle";
    if (!(id.startsWith("shape/") && SHAPES[id.slice(6)]) && !known(id)) return { error: `uses an icon that isn't available (${id})` };
    if (!id.startsWith("shape/")) icons.push(id);
  }
  return { value: v, icons };
}

export function proofreadPrompt({ items = [] }) {
  return items.map((it) => block("string", [`id: ${it.id}`, `kind: ${it.rich ? "rich (HTML)" : "plain text"}`, it.path ? `key: ${it.path}` : "", `text:\n${it.text}`].filter(Boolean).join("\n"))).join("\n\n");
}

// Words of an instruction, for finding library icons it may mean
const STOP = new Set("the and for with from into make use give each class classes layer level symbol symbols icon icons point points colour color them they that this its their than then like more less bigger smaller".split(" "));
const wordsOf = (t) => [...new Set(String(t).toLowerCase().match(/[a-z]{3,}/g) ?? [])].filter((w) => !STOP.has(w)).map((w) => w.replace(/(ies)$/, "y").replace(/(?<!s)s$/, ""));

// Claude said part of the instruction is outside what it may change: no edits
function outOfScope(data, cost, ms, empty, mode) {
  const what = String(data.outOfScope ?? "").trim();
  if (!what) return null;
  const askIn = ASK_IN.includes(data.askIn) && data.askIn !== mode ? data.askIn : "chat";
  return { summary: String(data.summary ?? ""), outOfScope: what, askIn, ...empty, cost, ms };
}

export function createAi({ claude, css = [], root, icons = null, effects = null }) {
  const norm = (f) => path.normalize(path.resolve(root, f));
  // Effect types a symbol may use: the built-in ones and the project's
  const effectTypes = () => ({ ...BUILT_IN, ...(effects ? effects["effects-module"]() : {}) });
  const cssFile = (f) => css.find((c) => norm(c) === norm(f));

  return {
    async "ai-style"(body, { signal } = {}) {
      const instruction = String(body.instruction ?? "").trim();
      if (!instruction) throw new Error("Write what you'd like changed first.");
      const rules = Array.isArray(body.rules) ? body.rules : [];
      const { data, cost, ms } = await claude.run({
        system: STYLE_SYSTEM, schema: STYLE_SCHEMA, signal,
        prompt: stylePrompt({ ...body, instruction, rules, files: css }),
      });
      const scope = outOfScope(data, cost, ms, { rules: [], newRules: [] }, "Style");
      if (scope) return scope;
      const ids = new Set(rules.map((r) => r.id));
      const skipped = [];
      const out = { summary: String(data.summary ?? ""), rules: [], newRules: [], cost, ms };
      for (const r of data.rules ?? []) {
        if (!ids.has(r.id)) skipped.push(`a rule that wasn't given (${r.id})`);
        else if (!balanced(r.body)) skipped.push(`a body with unbalanced braces (${r.id})`);
        else out.rules.push({ id: r.id, body: r.body.trim() });
      }
      for (const r of data.newRules ?? []) {
        const file = cssFile(r.file) ?? (css.length === 1 ? css[0] : null);
        if (!file) skipped.push(`a new rule in ${r.file}, which isn't an editable stylesheet`);
        else if (!r.selector.trim() || /[{}]/.test(r.selector) || !balanced(r.body)) skipped.push(`a new rule that isn't valid (${r.selector})`);
        else out.newRules.push({ selector: r.selector.trim(), file, body: r.body.trim() });
      }
      if (skipped.length) out.skipped = skipped;
      return out;
    },

    async "ai-symbology"(body, { signal } = {}) {
      const instruction = String(body.instruction ?? "").trim();
      if (!instruction) throw new Error("Write what you'd like changed first.");
      const props = body.props && typeof body.props === "object" ? body.props : {};
      const levels = Array.isArray(body.levels) ? body.levels : [];
      // Icons Claude may use: the project's, and library icons whose names match the instruction
      const offer = new Map();   // id -> { id, name, category, installed, icon? }
      const hasSymbol = Object.values(props).some((d) => d.type === "symbol");
      if (hasSymbol && icons) {
        const mod = icons["icons-module"]();
        for (const id of Object.keys(mod)) offer.set(id, { id, installed: true });
        const words = wordsOf(instruction);
        if (words.length) {
          for (const lib of ["calcite", "pinhead"]) {
            let list, version;
            try { ({ icons: list, version } = await icons["icons-list"]({ lib })); } catch { continue; }
            const hits = list.filter((ic) => !ic.sensitive && words.some((w) => ic.id.slice(lib.length + 1).split(/[_-]/).some((p) => p === w || p === `${w}s`)
              || (ic.keywords ?? []).some((k) => k.toLowerCase().split(/\s+/).includes(w))));
            for (const ic of hits.slice(0, 60)) if (!offer.has(ic.id)) offer.set(ic.id, { ...ic, installed: false, from: `${lib} ${version}` });
          }
        }
      }
      const { data, cost, ms } = await claude.run({
        system: SYMBOLOGY_SYSTEM, schema: SYMBOLOGY_SCHEMA, signal,
        prompt: symbologyPrompt({ ...body, instruction, props, levels, icons: [...offer.values()], effects: effectTypes() }),
      });
      const scope = outOfScope(data, cost, ms, { changes: [], icons: [] }, "Symbology");
      if (scope) return scope;
      const byId = new Map(levels.map((l) => [l.id, l]));
      const skipped = [];
      const out = { summary: String(data.summary ?? ""), changes: [], icons: [], cost, ms };
      const install = new Map();
      for (const c of data.changes ?? []) {
        const level = byId.get(c.level);
        const where = `${level?.label ?? c.level} ${c.prop}`;
        let v;
        try { v = JSON.parse(c.value); } catch { v = c.value; }   // a bare string is fine
        if (!level) { skipped.push(`a change to a level that wasn't given (${c.level})`); continue; }
        if (!(level.props ?? []).includes(c.prop) || !props[c.prop]) { skipped.push(`${where}: not a property this level lists`); continue; }
        if (v === null && !(level.inherits ?? []).includes(c.prop)) { skipped.push(`${where}: this level can't inherit it`); continue; }
        if (v === null && props[c.prop].type === "breaks") { skipped.push(`${where}: class breaks can't be removed`); continue; }
        const checked = checkValue(props[c.prop], v, { known: (id) => offer.has(id), count: level.counts?.[c.prop], effects: effectTypes() });
        if (checked.error) { skipped.push(`${where}: the value ${checked.error}`); continue; }
        for (const id of checked.icons ?? []) {
          const ic = offer.get(id);
          if (ic && !ic.installed) install.set(id, { id, d: ic.d, box: ic.box, ...(ic.rule ? { rule: ic.rule } : {}), from: ic.from });
        }
        out.changes.push({ level: c.level, prop: c.prop, value: checked.value === undefined ? null : checked.value });
      }
      out.icons = [...install.values()];
      if (skipped.length) out.skipped = skipped;
      return out;
    },

    async "ai-settings"(body, { signal } = {}) {
      const instruction = String(body.instruction ?? "").trim();
      if (!instruction) throw new Error("Write what you'd like changed first.");
      const settings = (Array.isArray(body.settings) ? body.settings : []).filter((x) => x && typeof x.id === "string");
      const { data, cost, ms } = await claude.run({
        system: SETTINGS_SYSTEM, schema: SETTINGS_SCHEMA, signal,
        prompt: settingsPrompt({ instruction, settings }),
      });
      const scope = outOfScope(data, cost, ms, { changes: [] }, "Global settings");
      if (scope) return scope;
      const byId = new Map(settings.map((x) => [x.id, x]));
      const skipped = [];
      const out = { summary: String(data.summary ?? ""), changes: [], cost, ms };
      const seen = new Set();
      for (const c of data.changes ?? []) {
        const st = byId.get(c.id);
        if (!st) { skipped.push(`a setting that wasn't given (${c.id})`); continue; }
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        let v;
        try { v = JSON.parse(c.value); } catch { v = c.value; }
        if (v === null) { skipped.push(`${st.label}: settings can't be removed`); continue; }
        const checked = checkValue(st, v);
        if (checked.error) { skipped.push(`${st.label}: the value ${checked.error}`); continue; }
        out.changes.push({ id: c.id, value: checked.value });
      }
      if (skipped.length) out.skipped = skipped;
      return out;
    },

    async "ai-effect"(body, { signal } = {}) {
      const description = String(body.description ?? "").trim();
      if (!description) throw new Error("Describe the effect first.");
      if (!effects) throw new Error("This project has no effects module (the plugin's effects option).");
      const geometry = ["point", "line", "polygon"].includes(body.geometry) ? body.geometry : "line";
      const types = effectTypes();
      const { data, cost, ms } = await claude.run({
        system: EFFECT_SYSTEM, schema: EFFECT_SCHEMA, signal,
        prompt: effectPrompt({ description, geometry, symbol: body.symbol, types }),
      });
      const scope = outOfScope(data, cost, ms, { type: null }, "Symbology");
      if (scope) return scope;
      const parse = (text, dflt) => { try { return JSON.parse(text); } catch { return dflt; } };
      const geom = Array.isArray(data.geometry) ? data.geometry : [];
      const { type, problems } = checkEffectType({
        label: data.label, geometry: geom.includes(geometry) ? geom : [...geom, geometry],
        params: parse(data.paramsJson, {}), main: data.main, ops: parse(data.opsJson, []),
      });
      if (!type) throw new Error(`Claude's effect couldn't be used: ${problems.join(" ")}`);
      const taken = Object.fromEntries([...Object.keys(types), ...(Array.isArray(body.taken) ? body.taken : [])].map((id) => [id, true]));
      return { summary: String(data.summary ?? ""), id: effectId(type.label, taken), type, ...(problems.length ? { skipped: problems } : {}), cost, ms };
    },

    async "ai-proofread"(body, { signal } = {}) {
      const items = (Array.isArray(body.items) ? body.items : []).filter((it) => typeof it.text === "string" && it.text.trim());
      if (!items.length) throw new Error("There's no text to proofread.");
      const { data, cost, ms } = await claude.run({
        system: PROOFREAD_SYSTEM, schema: PROOFREAD_SCHEMA, signal,
        prompt: proofreadPrompt({ items }),
      });
      const byId = new Map((data.items ?? []).map((it) => [it.id, it]));
      return {
        items: items.map((it) => {
          const got = byId.get(it.id);
          return {
            id: it.id,
            // The data in it ({name}) has to come back as it was
            text: typeof got?.text === "string" && sameData(got.text, it.text) ? got.text : it.text,
            notes: (got?.notes ?? []).filter((n) => n.quote && n.issue),
          };
        }),
        cost, ms,
      };
    },
  };
}
