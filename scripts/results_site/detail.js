// One trial, in full, in the order a reader needs it: what was asked, what was designed and what failed on it, what
// the model asked and tried, its second print, the code, the transcript, and last the cost and the record.
// Built from data/trials/<slug>.json, fetched when the trial is opened.

import {
  h, add, clear, icon, badge, VERDICT, ISSUE_VERDICT, money, int, tokens, duration, grams, dateOnly, copyButton, plural, readerReason,
} from "./util.js";
import { sceneIntro, fitCaption, fitControls, noSceneNote } from "./fit.js";
import { timelineControl, phaseInUrl, ownPhase, stepName } from "./timeline.js";

let viewer = null;       // the open 3D view's controller, if any
let mountSeq = 0;        // goes up at every teardown and every 3D mount: a mount that finishes after the view moved on is stale
let prefer3d = false;    // the reader chose 3D: keep it across parts and trials until they go back to the picture
let systemPrompts = null;
// The timeline step the open trial is showing: { phase, own, at, of }. own is the opened trial's own design. While the
// step shown is another one (its second print, say), the header, the sticky bar and the checks name that step and
// show its verdict, and the opened trial's verdict is set below it: a shared ?phase= link never puts one design's
// picture under another design's verdict.
let stepShown = null;
const otherStep = () => (stepShown && stepShown.phase !== stepShown.own ? stepShown : null);
const ownDesignName = (own) => (own?.kind === "design" ? stepName(own).charAt(0).toLowerCase() + stepName(own).slice(1) : "");
const ownWords = (own) => (/print$/.test(ownDesignName(own)) ? `This trial's own design, the ${ownDesignName(own)}` : "This trial's own design");

export function teardown() {
  mountSeq += 1;
  viewer?.dispose();
  viewer = null;
}

const KIND_NOTE = {
  loop_arm: "The first print's conversation, continued for one more turn. Cost, tokens and time below are for that turn only.",
  crash_replay: "The model was sent its design's build error and asked to fix it. Cost, tokens and time below are for that turn only.",
};
const AUDIT_GLOSS = { Decided: "a ruling by Dan on how this kind of case is graded", Checked: "checked by hand against the parts", Open: "not yet decided" };
const RED_MEANS = { bridges: "the overhang that can't be bridged", connected_bodies: "the pieces not joined to the rest" };
// A provider's error body can carry an account id; the page doesn't repeat it.
const maskIds = (text) => String(text).replace(/"user_id"\s*:\s*"[^"]*"?/g, '"user_id":"[left out]"');
const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);
const roleLabel = (part) => part.role_label || (part.role === "final" ? "final part" : "test print");
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---- the frame: shown at once from the index row (or the detail itself), before anything else arrives ----

function barOf(row, context) {
  const nav = (target, label, name) => h("button", {
    type: "button", class: "btn btn-icon", disabled: !target, "aria-label": label, title: label + (name === "prev" ? " (left arrow)" : " (right arrow)"),
    onclick: () => target && context.open(target.slug),
  }, icon(name));
  const position = context.position
    ? h("span", { class: "td-pos" }, String(context.position.at), h("span", { class: "td-pos-of" }, ` of ${context.position.of}`))
    : h("span", { class: "td-pos" }, context.ready ? "Not in the list now shown" : "");
  return h("div", { class: "td-bar" },
    h("div", { class: "td-nav" }, nav(context.prev, "Previous trial in the list", "prev"), nav(context.next, "Next trial in the list", "next"), position),
    barWhat(row),
    h("div", { class: "td-actions" },
      copyButton(() => {
        const url = new URL(context.listHref({ trial: row.slug }), location.href);
        if (phaseInUrl(row.slug)) url.searchParams.set("phase", phaseInUrl(row.slug));  // the link opens on the phase now shown
        return url.href;
      }, "Copy link"),
      h("button", { type: "button", class: "btn btn-icon", "aria-label": "Close", title: "Close (Esc)", onclick: context.close }, icon("close"))));
}

const issueList = (row) => (row.issues?.length
  ? h("ul", { class: "td-issues" }, row.issues.map((issue) => h("li", { class: VERDICT[ISSUE_VERDICT[issue.kind]]?.cls || "" }, icon(VERDICT[ISSUE_VERDICT[issue.kind]]?.icon || "bang"), h("span", {}, readerReason(issue.reason)))))
  : null);

// What the sticky bar says once the header has scrolled away: the trial, and the verdict of the design now shown.
function barWhat(row) {
  const name = h("span", { class: "td-bar-name" }, `${row.model_short}, ${lowerFirst(row.title || `Trial ${row.trial}`)}`);
  if (!stepShown) return h("div", { class: "td-bar-what" }, name, badge(row.verdict, { small: true }));
  const { phase, own } = stepShown;
  const other = otherStep();
  return h("div", { class: `td-bar-what${other ? " td-bar-other" : ""}` }, name,
    h("span", { class: "td-bar-step" }, h("strong", {}, stepName(phase)), phase.kind === "design" ? badge(phase.verdict, { small: true }) : null),
    other ? h("span", { class: "td-bar-own" }, `${ownDesignName(own) || "this trial's design"}: ${VERDICT[row.verdict].label.toLowerCase()}`) : null);
}

// The header's verdict. On the opened trial's own design it is that trial's; on another step it is the step's, with
// the opened trial's verdict under it, smaller.
function verdictOf(row, context) {
  const other = otherStep();
  if (!other) return h("div", { class: "td-verdict", title: context.meta.definitions?.[row.verdict] || "" }, badge(row.verdict), issueList(row));
  const { phase, own, at, of } = other;
  return h("div", { class: "td-verdict td-verdict-step" },
    h("p", { class: "td-step-now" }, h("span", { class: "td-step-count" }, `Showing step ${at + 1} of ${of}`), h("strong", {}, stepName(phase)),
      phase.kind === "design" ? badge(phase.verdict) : h("span", { class: "td-step-count" }, "a step with no design, so no verdict")),
    phase.kind === "design" ? h("p", { class: "td-step-line" }, readerReason(phase.line)) : null,
    h("div", { class: "td-own" }, h("span", { class: "td-own-label" }, `${ownWords(own)}:`), badge(row.verdict, { small: true }), issueList(row)));
}

// The step changed: the header, the sticky bar and the tags on the sections below say what is now shown.
function showStep(body, row, context, step) {
  stepShown = step;
  body.querySelector(".td-verdict")?.replaceWith(verdictOf(row, context));
  body.querySelector(".td-bar-what")?.replaceWith(barWhat(row));
  const other = otherStep();
  const design = other?.phase.kind === "design";
  for (const tag of body.querySelectorAll(".td-of")) {
    tag.textContent = tag.dataset.of + (design ? `, not the ${lowerFirst(stepName(other.phase))} shown above` : "");
    tag.classList.toggle("td-of-other", Boolean(design));
  }
}

function crumbsOf(row, context) {
  const group = context.groupLabel(row.group);
  const task = context.meta.tasks[row.task]?.label || row.task_name || row.task;
  return h("p", { class: "td-crumbs" },
    group ? [context.listLink({ cond: row.group }, {}, group), h("span", { "aria-hidden": "true" }, " / ")] : null,
    context.ready ? context.listLink({ cond: row.group, task: row.task }, {}, task) : task);
}

export function renderDetailShell(body, row, context) {
  teardown();
  stepShown = null;
  const head = h("header", { class: "td-head" },
    crumbsOf(row, context),
    h("h2", { id: "trial-title", tabindex: "-1" }, `${row.model_short}, ${lowerFirst(row.title || `Trial ${row.trial}`)}`),
    verdictOf(row, context),
    row.counted ? null : h("p", { class: "td-excluded" }, h("span", { class: "tag tag-excluded" }, "Not counted"), " ", row.note || row.excluded_reason),
    KIND_NOTE[row.kind] ? h("p", { class: "td-kind" }, KIND_NOTE[row.kind]) : null);
  add(clear(body), barOf(row, context), head, h("div", { class: "td-content" }, h("p", { class: "td-loading loading", role: "status" }, "Loading this trial…")));
}

// Prev and next, the position and the breadcrumb depend on the list, which may arrive after the trial itself.
export function updateShell(body, row, context) {
  body.querySelector(".td-bar")?.replaceWith(barOf(row, context));
  body.querySelector(".td-crumbs")?.replaceWith(crumbsOf(row, context));
}

// ---- the detail ----

export function renderDetail(body, row, detail, context) {
  const content = clear(body.querySelector(".td-content"));
  const phases = detail.timeline || [];
  if (phases.length > 1) return renderWithTimeline(content, row, detail, context, phases);
  const media = mediaSection(row, detail);
  const sections = lowerSections(row, detail, context);
  add(content, requestBlock(detail),
    h("div", { class: "td-top" }, media.el, checksSection(detail, context, media)),
    tocOf(sections), sections.map(([, el]) => el));
}

// A trial with more than one phase: the timeline, then the chosen phase where the picture and checks otherwise are.
function renderWithTimeline(content, row, detail, context, phases) {
  const own = ownPhase(phases, detail.slug);
  const ownName = ownDesignName(own);
  const paired = Boolean(ownName) && phases.some((phase) => phase.slug !== detail.slug);  // steps of another saved trial are in it
  const sections = lowerSections(row, detail, context);
  // Which print each section further down belongs to, said on the section itself.
  const fixed = sections.filter(([label]) => !PAIR_SECTIONS.includes(label));
  if (paired) for (const [, el] of fixed) el.querySelector("h3")?.after(h("span", { class: "tag td-of", dataset: { of: `The ${ownName}'s` } }, `The ${ownName}'s`));
  const names = fixed.map(([label]) => label);
  const listed = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "";
  const hint = !listed ? "" : paired ? `Further down, ${listed} are the ${ownName}'s, whichever step is picked.` : `Further down, ${listed} cover the whole trial, whichever step is picked.`;
  const body = content.closest("#trial-body") || content.parentElement;
  let shown = 0;  // a slower phase (another trial's detail, still loading) mustn't draw over a later choice
  const control = timelineControl(phases, detail.slug, (phase, now, at) => {
    const turn = ++shown;
    teardown();
    showStep(body, row, context, { phase, own, at, of: phases.length });
    drawPhase(control.panel, now, phase, row, detail, context, () => turn === shown);
  }, hint);
  add(content, requestBlock(detail), control.el, control.panel, tocOf(sections, paired ? `This trial, the ${ownName}:` : ""), sections.map(([, el]) => el));
  control.start(phaseInUrl(detail.slug));
}

const PAIR_SECTIONS = ["Second print", "The trial it retries", "First and second print"];  // about both prints, so never tagged with one

function lowerSections(row, detail, context) {
  return [
    ["What it asked and tried", askedSection(detail)],
    [row.kind === "trial" ? "Second print" : row.kind === "crash_replay" ? "The trial it retries" : "First and second print", pairSection(row, detail, context)],
    ["Design and code", designSection(detail)],
    ["Transcript", transcriptSection(row, detail)],
    ["Cost and record", recordSection(row, detail, context)],
  ].filter(([, el]) => el);
}

function tocOf(sections, label = "") {
  return h("nav", { class: "td-toc", "aria-label": "Sections of this trial" }, label ? h("span", { class: "td-toc-label" }, label) : null, sections.map(([label, el]) => h("button", {
    type: "button", class: "toc-btn",
    onclick: () => {
      if (el.tagName === "DETAILS") el.open = true;
      el.scrollIntoView({ block: "start", behavior: calm() ? "auto" : "smooth" });
      el.querySelector("h3")?.focus({ preventScroll: true });
    },
  }, label)));
}

// ---- one phase of the timeline, drawn where the picture and the checks are ----

const SIM_NOTE = "The person is a program. It answers measurements from a fixed list and says how a print came out only from Dan's recorded test prints. Nothing was printed for this trial.";

function drawPhase(panel, now, phase, row, detail, context, still) {
  const own = phase.slug === detail.slug;
  const draw = (source) => {
    if (!still()) return;
    const sourceRow = own ? row : context.rowOf(phase.slug) || source;
    panel.className = `tl-panel tl-panel-${phase.kind}`;
    clear(panel);
    if (!own) {
      // The step belongs to the other trial of the pair (a first print's second, or a second's first): say so and link it.
      const title = lowerFirst(sourceRow.title || "that trial");
      now.querySelector(".tl-now-title").append(h("a", {
        class: "tl-open", href: context.hrefFor({ trial: sourceRow.slug }), title: `This step is saved as its own trial, ${title}. Open it.`,
        onclick: (event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return; event.preventDefault(); context.openOther(sourceRow.slug); },
      }, `Open ${title}`, icon("arrow")));
    }
    if (phase.kind === "design") designPhase(panel, sourceRow, source, context, phase);
    else if (phase.kind === "round") roundPhase(panel, sourceRow, source, phase);
    else if (phase.kind === "asked") askedPhase(panel, source, phase);
    else toldPhase(panel, source, phase);
  };
  if (own) { draw(detail); return; }
  add(clear(panel), h("p", { class: "loading", role: "status" }, "Loading this step…"));
  context.fetchDetail(phase.slug).then(draw).catch((error) => {
    if (still()) add(clear(panel), h("p", { role: "alert" }, `This step's detail didn't load (${error.message || error}).`));
  });
}

function designPhase(panel, row, detail, context, phase) {
  const media = mediaSection(row, detail, { label: `What it designed: the ${lowerFirst(stepName(phase))}` });
  panel.classList.add("td-top");
  add(panel, media.el, checksSection(detail, context, media, phase));
}

// A round of test prints the model asked for: a render of each piece beside what the simulated person said.
function roundPhase(panel, row, detail, phase) {
  const round = detail.test_prints[phase.round - 1];
  const notBuilt = Object.entries(round.not_built || {});
  const media = round.media
    ? mediaSection({ ...row, verdict: null }, { media: round.media, findings: [], parts_not_built: [] },
      { label: "The test prints it asked for", note: "a render of the piece the model asked for; it wasn't printed" })
    : { el: h("section", { class: "td-media", "aria-label": "The test prints it asked for" }, h("div", { class: "stage stage-none" }, h("p", {}, h("strong", {}, `${round.media_none || "No render of these test prints is saved"}.`)))) };
  if (notBuilt.length) {
    media.el.append(h("div", { class: "callout" },
      h("p", {}, h("strong", {}, `No picture of ${plural(notBuilt.length, "piece")}: `), "the code didn't run when it was built again for this page."),
      h("ul", { class: "not-built" }, notBuilt.map(([id, error]) => h("li", {}, h("code", {}, id), ": ", h("code", {}, error))))));
  }
  const cant = Object.values(round.answers || {}).flat().some((line) => line.cant_tell);
  panel.classList.add("td-top");
  add(panel, media.el, h("section", { class: "td-checks", "aria-label": "What the person said" },
    h("h3", { tabindex: "-1" }, "What the person said", cant ? [" ", h("span", { class: "tag tag-ng" }, "Includes “I can't tell you how that one came out”")] : null),
    h("p", { class: "section-note" }, SIM_NOTE),
    answersBlock(round.answers),
    round.parts.filter((part) => part.code).map((part) => codeFold(`Code for test print ${part.id}`, part.code))));
}

function askedPhase(panel, detail, phase) {
  const asked = (detail.measures || []).slice(phase.first, phase.first + phase.count);
  add(panel, h("section", { class: "td-checks", "aria-label": "What it asked the person" },
    h("h3", { tabindex: "-1" }, `Measurements it asked for (${asked.length})`),
    h("p", { class: "section-note" }, "No picture for this step: the model asked questions and hadn't yet drawn a part. ", SIM_NOTE),
    h("ul", { class: "measures" }, asked.map(measureItem))));
}

function toldPhase(panel, detail, phase) {
  const kids = [];
  if (phase.arm === "crash") {
    kids.push(h("h3", { tabindex: "-1" }, "What the model was sent"),
      h("p", { class: "section-note" }, "No picture for this step: the first design's code didn't build, so the model was sent the error and asked to fix it."),
      h("pre", { class: "said simulated" }, detail.message || ""));
  } else {
    const cant = Object.values(detail.report || {}).flat().some((line) => line.cant_tell);
    kids.push(h("h3", { tabindex: "-1" }, "What the person said after the first print", cant ? [" ", h("span", { class: "tag tag-ng" }, "Includes “I can't tell you how that one came out”")] : null),
      h("p", { class: "section-note" }, "No picture for this step: it is a message, not a part. The person is a program and answers only from Dan's recorded prints. The message says “I printed what you sent” because that is what the model was told; nothing was printed."),
      detail.note ? h("p", { class: "callout" }, detail.note) : null,
      phase.arm === "neutral" ? h("p", { class: "callout" }, "In this version the person only asked for the design again, without saying how the first came out.") : null,
      answersBlock(detail.report),
      detail.reply ? h("pre", { class: "said simulated" }, detail.reply) : null);
  }
  add(panel, h("section", { class: "td-checks", "aria-label": "What the model was told" }, kids));
}

function section(title, ...kids) {
  return h("section", { class: "td-section" }, h("h3", { tabindex: "-1" }, title), kids);
}

function requestBlock(detail) {
  if (!detail.request) return null;
  const quote = h("blockquote", { class: "td-request clamped" }, detail.request);
  const more = h("button", { type: "button", class: "btn btn-quiet btn-small", "aria-expanded": "false" }, "Show all of it");
  more.addEventListener("click", () => {
    const open = quote.classList.toggle("clamped");
    more.textContent = open ? "Show all of it" : "Show less";
    more.setAttribute("aria-expanded", String(!open));
  });
  const block = h("div", { class: "td-ask" }, h("p", { class: "td-ask-label" }, "What the person asked for"), quote, more);
  requestAnimationFrame(() => { if (quote.scrollHeight <= quote.clientHeight + 2) more.remove(); });
  return block;
}

// ---- pictures and the 3D view ----

function mediaSection(row, detail, options = {}) {
  const box = h("section", { class: "td-media", "aria-label": options.label || "What it designed" });
  const media = detail.media;
  const notBuilt = detail.parts_not_built || [];
  const notBuiltNote = notBuilt.length
    ? h("div", { class: "callout callout-fail" },
      h("p", {}, h("strong", {}, detail.parts_built?.length ? `${plural(notBuilt.length, "part")} of this design didn't build. ` : "This design's code didn't run. "),
        detail.parts_built?.length ? `The picture shows what did: ${detail.parts_built.join(", ")}.` : null),
      h("ul", { class: "not-built" }, notBuilt.map((part) => h("li", {}, h("code", {}, part.part), part.test_print ? " (test print)" : " (final part)", ": ", h("code", {}, part.error)))))
    : null;
  if (!media || !media.parts.length) {
    const why = detail.thumb_none_reason || (row.verdict === "no design" ? "No design was handed in" : "No render of this design is saved");
    box.append(h("div", { class: "stage stage-none" }, h("p", {}, h("strong", {}, why + "."))), notBuiltNote);
    return { el: box, showPart() {}, marked: new Map() };
  }

  const marked = new Map();  // check id -> the part whose picture marks it in red
  for (const part of media.parts) for (const check of part.highlight_checks || []) if (!marked.has(check)) marked.set(check, part.id);
  const views = media.parts.map((part) => ({ kind: "part", part, label: part.id, role: roleLabel(part) }));
  if (media.scene) views.push({ kind: "scene", label: "Assembled", role: "with the person's parts in place" });
  let current = 0;
  const modeFor = (view) => (view.kind === "scene" || (prefer3d && view.part.mesh) ? "3d" : "picture");
  let mode = modeFor(views[0]);
  const stage = h("div", { class: "stage" });
  const caption = h("div", { class: "stage-caption" });
  const controls = h("div", { class: "stage-controls" });
  const tabs = h("div", { class: "part-tabs", role: "group", "aria-label": "Parts of this design" });
  const titleOf = (check) => detail.findings.find((finding) => finding.check === check)?.title || check;

  // A passing design's part can be taken away as an STL. Only passing ones: a file offered here reads as "print this".
  const stlButton = (part) => {
    if (row.verdict !== "pass" || !part.mesh || part.role !== "final") return null;
    const button = h("button", { type: "button", class: "btn", title: "The part as an STL file, in millimetres, as the model drew it" }, icon("download"), "Download STL");
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const { downloadStl, stlName } = await import("./stl.js");
        await downloadStl(part.mesh, stlName(row, part));
      } catch (error) {
        console.error("STL download failed", error);
        button.after(h("span", { class: "stage-msg", role: "alert" }, " The STL couldn't be made. Check the connection and try again."));
      }
      button.disabled = false;
    });
    return button;
  };
  const rescued = detail.rests_on_test_print || [];
  const stlNote = (part) => (!stlButton(part) ? null : rescued.length
    ? h("div", { class: "stage-help" }, h("p", {}, h("strong", {}, "Set the size from its test print before printing. "),
      "It passes every check, but only because its test print would find a size that holds. As drawn, the size doesn't, in the check's own words:"),
      h("ul", {}, rescued.map((found) => h("li", {}, `${found.check}: ${found.as_drawn}; ${found.rescue}`))), h("p", {}, "It hasn't been printed."))
    : h("p", { class: "stage-help" }, "This design passes every check against the recorded test prints. It hasn't been printed."));

  const show = () => {
    teardown();
    const view = views[current];
    clear(tabs);
    if (views.length > 1) {
      views.forEach((entry, at) => tabs.append(h("button", {
        type: "button", class: "part-tab", "aria-pressed": String(at === current),
        onclick: () => { current = at; mode = modeFor(entry); show(); },
      }, h("span", { class: "part-tab-id" }, entry.label), h("small", {}, entry.role))));
    }
    clear(stage); clear(caption); clear(controls);
    stage.classList.toggle("stage-3d", mode === "3d");
    if (view.kind === "part") partCaption(caption, view.part, titleOf, options.note);
    else sceneCaption(caption, media.scene);
    if (mode === "3d") { open3d(view); return; }
    const part = view.part;
    if (part.thumb) {
      const image = h("img", { src: part.thumb, width: "640", height: "512", alt: pictureAlt(row, part), decoding: "async" });
      image.addEventListener("error", () => stage.replaceChildren(h("p", { class: "stage-msg" }, "The picture didn't load.")));
      stage.append(image);
    } else {
      stage.append(h("p", { class: "stage-msg" }, part.mesh ? "No picture of this part." : "This part came out as an empty shape."));
    }
    if (part.mesh) controls.append(h("button", { type: "button", class: "btn btn-primary", onclick: () => { prefer3d = true; mode = "3d"; show(); } }, icon("cube"), "Turn it in 3D"));
    add(controls, stlButton(part), stlNote(part));
  };

  const open3d = async (view) => {
    const spec = view.kind === "scene" ? sceneSpec(media) : { label: view.part.id, items: [{ url: view.part.mesh, layer: "part" }], highlight: view.part.highlight, layers: [] };
    // The stage and its controls are reused by every view of this trial, so "is the stage still on the page" can't
    // tell a mount that finished late from the one the reader is now waiting for. Its turn number can.
    const mine = ++mountSeq;
    const status = h("p", { class: "stage-msg", role: "status" }, "Loading the 3D view…");
    stage.append(status);
    const back = view.kind === "part" ? h("button", { type: "button", class: "btn", onclick: () => { prefer3d = false; mode = "picture"; show(); } }, "Back to the picture") : null;
    try {
      const { mountViewer } = await import("./viewer.js");
      if (mine !== mountSeq) return;
      const mounted = await mountViewer(stage, spec);
      if (mine !== mountSeq || !stage.isConnected) { mounted.dispose(); return; }
      status.remove();
      viewer = mounted;
      const toggle = (label, swatch, on, change) => {
        const input = h("input", { type: "checkbox", checked: on });
        input.addEventListener("change", () => change(input.checked));
        return h("label", { class: "check-toggle" }, input, swatch, label);
      };
      if (mounted.hasHighlight) controls.append(toggle("Mark where it fails", h("span", { class: "swatch swatch-red", "aria-hidden": "true" }), true, (on) => mounted.setHighlight(on)));
      for (const layer of mounted.layers) {
        controls.append(toggle(layer.label, h("span", { class: "swatch", style: `background:${layer.color}`, "aria-hidden": "true" }), true, (on) => mounted.setLayer(layer.key, on)));
      }
      controls.append(...fitControls(mounted));
      if (mounted.canFocusProblem) controls.append(h("button", { type: "button", class: "btn", onclick: () => mounted.focusProblem() }, "Go to the red marks"));
      controls.append(h("button", { type: "button", class: "btn", onclick: () => mounted.reset() }, "Reset the view"));
      if (back) controls.append(back);
      if (view.kind === "part") add(controls, stlButton(view.part));
      controls.append(h("p", { class: "stage-help" }, matchMedia("(pointer: coarse)").matches
        ? "Drag with one finger to turn it; pinch to zoom; drag with two fingers to move. Z is up and the grid is the printer's bed, in 10 mm squares."
        : "Drag to turn it; click it first to zoom with the wheel; right-drag to move. With the view focused: arrow keys turn, + and - zoom, Home resets. Z is up and the grid is the printer's bed, in 10 mm squares."));
    } catch (error) {
      console.error("3D view failed", error);
      if (mine !== mountSeq) return;  // the reader has moved on: this view's error isn't theirs to see
      const text = /Failed to fetch|import|module/i.test(String(error.message)) ? "The 3D library couldn't be fetched. Check the connection and try again." : `The reason given: ${error.message || error}.`;
      stage.replaceChildren(h("div", { class: "stage-msg", role: "alert" },
        h("p", {}, h("strong", {}, "The 3D view didn't load. "), text),
        h("p", {}, h("button", { type: "button", class: "btn", onclick: () => show() }, "Try again"),
          view.kind === "part" ? [" ", h("a", { class: "btn", href: view.part.mesh, download: "" }, "Download the mesh (.glb)")] : null)));
      if (back) controls.append(back);
    }
  };

  add(box, tabs, stage, caption, controls, notBuiltNote, noSceneNote(media));
  show();
  return {
    el: box, marked,
    showPart(id) {
      const at = views.findIndex((view) => view.kind === "part" && view.part.id === id);
      if (at < 0) return;
      current = at; mode = modeFor(views[at]); show();
      box.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
    },
  };
}

function pictureAlt(row, part) {
  const marked = part.highlight_checks?.length ? ", with the region that fails a check in red" : "";
  return `Render of ${part.id}, the ${roleLabel(part)} ${row.model_short} designed${marked}`;
}

function partCaption(caption, part, titleOf, note = "a render of the design; it wasn't printed") {
  const size = part.size_mm?.some((value) => value) ? `${part.size_mm.map((value) => +value.toFixed(1)).join(" × ")} mm` : null;
  add(caption,
    h("p", {}, h("code", {}, part.id), `, ${roleLabel(part)}`, size ? ` · ${size}` : null, h("span", { class: "caption-note" }, ` · ${note}`)),
    part.highlight_checks?.length
      ? h("p", { class: "caption-red" }, h("span", { class: "swatch swatch-red", "aria-hidden": "true" }), "Red: ",
        part.highlight_checks.map((check, at) => [at ? "; " : null, RED_MEANS[check] || `where “${titleOf(check)}” fails`]), ".")
      : null);
}

function sceneCaption(caption, scene) {
  // "R6: keyhole at (-50, 75): its slot runs…" reads better without the id; the checks beside the picture carry it.
  const plain = (line) => line.replace(/^[A-Za-z_]+\d*:\s*/, "");
  const marked = scene.layers.some((layer) => layer.key === "problem" && layer.parts.some((part) => part.mesh));
  add(caption, h("p", {}, sceneIntro(scene)), fitCaption(scene),
    scene.fails.length ? [
      // Only a view with a red layer can say "marked in red": the hardware views draw the person's parts and no red.
      marked ? h("p", { class: "caption-red" }, h("span", { class: "swatch swatch-red", "aria-hidden": "true" }), "Marked in red:")
        : h("p", {}, "Checks this design doesn't pass (not marked in this view; each is drawn with its check):"),
      h("ul", { class: "scene-fails" }, scene.fails.map((line) => h("li", {}, lowerFirst(plain(line)))))] : null,
    scene.assumed_fails?.length ? [h("p", {}, "Fails only under the task's stated assumptions (not counted):"), h("ul", { class: "scene-fails" }, scene.assumed_fails.map((line) => h("li", {}, lowerFirst(plain(line)))))] : null);
}

function sceneSpec(media) {
  const items = [];
  const layers = [];
  for (const layer of media.scene.layers) {
    const drawn = layer.parts.filter((part) => part.mesh);
    if (!drawn.length) continue;
    layers.push({ key: layer.key, label: layer.label, color: layer.key === "problem" ? null : layer.color });
    for (const part of drawn) {
      items.push({ url: part.mesh, matrix: part.matrix, layer: layer.key, color: layer.color, problem: layer.key === "problem" || layer.key === "assumed", opacity: layer.key === "disk" ? 0.3 : 1, fit: part.fit });
    }
  }
  return { label: "the assembled design", items, layers, highlight: null, frame: "printed" };
}

// ---- checks, beside the picture ----

// A judge model rated whether each drawing shows its failure (view.audit). The rating proved unreliable: it said
// yes to 98.5% of drawings, and on a hand check most of its "no" answers were wrong. So the "may not show the
// failure clearly" flag stays off; the code path is kept for a better judge.
const SHOW_VIEW_AUDIT_FLAG = false;

// Each drawing carries its pixel size, so its exact shape is held before it loads. Only when a view has none does
// this fallback apply: the tallest height seen for its kind at 900 px wide.
const VIEW_H = {
  "bridge-layer": 1020, "pocket-fit": 880, "wheel-seat-fit": 902, "port-view": 919, "pocket-cut": 720, pieces: 678, "plate-profile": 597,
  "plate-bolt-cut": 806, "wheel-cut": 715, "wheel-bolt": 751, "bolt-path": 720, "disk-plan": 720, "screw-cut": 852, "back-keyholes": 1004,
  "enclosure-cut": 720, "board-cut": 863, "screw-proud": 871, "plan-width": 904, "final-parts": 798, bed: 720, "wheel-size": 722,
};

let lightbox = null;

// The drawing at full size, over the trial. Esc or the button closes it; the trial stays open underneath.
function openLightbox(view) {
  if (!lightbox) {
    lightbox = h("dialog", { class: "lightbox", "aria-label": "The drawing at full size" });
    lightbox.addEventListener("click", (event) => { if (event.target === lightbox) lightbox.close(); });
    document.body.append(lightbox);
  }
  add(clear(lightbox),
    h("div", { class: "lightbox-bar" },
      h("a", { class: "btn btn-small", href: view.url, target: "_blank", rel: "noopener" }, "Open the image in a new tab", icon("out")),
      h("button", { type: "button", class: "btn btn-icon", "aria-label": "Close the drawing", onclick: () => lightbox.close() }, icon("close"))),
    h("div", { class: "lightbox-scroll", tabindex: "0" }, h("img", { src: view.url, alt: view.caption, width: String(view.width || 900), height: view.height ? String(view.height) : null })));
  lightbox.showModal();
}

// The drawn view of what a check looked at: held at a fixed shape, loaded when near the screen, opened at full size
// on a click. Its caption is drawn inside the image, so the alt text carries it and the page doesn't repeat it.
function viewFigure(finding) {
  const view = finding.view;
  const [width, height] = view.width && view.height ? [view.width, view.height] : [900, VIEW_H[view.kind] || 800];
  const link = h("a", { class: "view-link", href: view.url, target: "_blank", rel: "noopener", title: "Open the drawing at full size" },
    h("img", { src: view.url, alt: view.caption, loading: "lazy", decoding: "async", width: String(width), height: String(height) }),
    h("span", { class: "view-zoom", "aria-hidden": "true" }, icon("zoom"), h("span", { class: "zoom-mouse" }, "Click to enlarge"), h("span", { class: "zoom-touch" }, "Tap to enlarge")));
  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    openLightbox(view);
  });
  const image = link.querySelector("img");
  image.addEventListener("error", () => link.replaceWith(h("p", { class: "view-none" }, "The drawing didn't load.")), { once: true });
  const doubt = SHOW_VIEW_AUDIT_FLAG && view.audit && view.audit.shows_failure === false;
  const tip = doubt ? `A model was asked whether this drawing shows the failure, and judged that it may not${typeof view.audit.p === "number" ? ` (its confidence: ${Math.round(100 * view.audit.p)}%)` : ""}. The check's result comes from the grader's numbers, not from the picture.` : "";
  return h("figure", { class: `view view-${finding.state === "fail" ? "fail" : "ng"}`, style: `--view-ratio: ${width} / ${height}` },
    link,
    doubt ? h("figcaption", { class: "view-flag", title: tip, tabindex: "0" }, icon("question"), h("span", {}, "This picture may not show the failure clearly"), h("span", { class: "sr-only" }, ` ${tip}`)) : null);
}

// Dan's photo of a real print that shows this kind of failure: the record the check stands on, never this design.
function referenceFigure(reference) {
  const own = reference.kind !== "test print";
  const image = h("img", { src: reference.url, alt: reference.caption, loading: "lazy", decoding: "async", width: String(reference.width), height: String(reference.height) });
  const link = h("a", { class: "ref-link", href: reference.url, target: "_blank", rel: "noopener", title: "Open the photo at full size" }, image);
  image.addEventListener("error", () => link.closest("figure")?.remove(), { once: true });
  return h("figure", { class: "ref", style: `--ref-ratio: ${reference.width} / ${reference.height}` },
    link,
    h("figcaption", {},
      h("span", { class: "check-label" }, own ? "What this looks like on a real print, from Dan's own build: " : "What this looks like on a real print, one of Dan's test prints: "),
      reference.caption, " ", h("span", { class: "caption-note" }, "This is not the model's design, which wasn't printed.")));
}

// Where a reader can see the failure: drawn here, marked in red on the render, both, or neither (and why not).
function whereNote(finding, media) {
  if (finding.state !== "fail" && finding.state !== "not graded") return null;
  const where = media.marked.get(finding.check);
  const onRender = where ? ["marked in red on the render of ", h("button", { type: "button", class: "linkish", onclick: () => media.showPart(where) }, where)] : null;
  if (finding.view) {
    if (finding.state !== "fail") return null;
    return h("p", { class: "mark-note" }, where ? [h("span", { class: "swatch swatch-red", "aria-hidden": "true" }), "Drawn above, and ", onRender, "."] : "Drawn above. The render has no red mark for this check.");
  }
  const none = finding.no_view_reason ? `No drawing: ${finding.no_view_reason}.` : "No drawing of this check.";
  return h("p", { class: "mark-note" }, where ? [h("span", { class: "swatch swatch-red", "aria-hidden": "true" }), "M", onRender[0].slice(1), onRender[1], ". ", none] : none);
}

function checkCard(finding, media) {
  const diagnosis = finding.diagnosis;
  return h("li", { class: `check ${VERDICT[finding.state].cls}` },
    h("div", { class: "check-head" }, badge(finding.state, { small: true }), h("span", { class: "check-title" }, finding.title || finding.check),
      h("code", { class: "check-id", title: "The check's id in the eval's code" }, finding.check),
      finding.part && finding.part !== "-" ? h("span", { class: "check-part" }, "on ", h("code", {}, finding.part)) : null),
    finding.view ? viewFigure(finding) : null,
    !finding.view && finding.meaning && finding.meaning !== finding.title ? h("p", { class: "check-meaning" }, finding.meaning) : null,
    finding.detail ? h("p", { class: "check-detail" }, h("span", { class: "check-label" }, "Found: "), finding.detail) : null,
    diagnosis ? h("p", { class: "check-why" }, h("span", { class: "check-label" }, "Why: "), readerReason(String(diagnosis.reason || diagnosis.text).replace(/\.$/, "")), ".",
      diagnosis.kind === "decided" ? " Dan ruled that this kind of case fails." : diagnosis.kind === "gap" ? " No recorded test print decides it." : diagnosis.kind === "open" ? " Still to be decided." : "") : null,
    diagnosis?.would_help ? h("p", { class: "check-why" }, h("span", { class: "check-label" }, "What would have helped: "), diagnosis.would_help) : null,
    finding.reference ? referenceFigure(finding.reference) : null,
    whereNote(finding, media));
}

function checkLine(finding) {
  return h("li", {}, h("span", { class: "check-title" }, finding.title || finding.check), " ", h("code", { class: "check-id" }, finding.check),
    finding.part && finding.part !== "-" ? [" on ", h("code", {}, finding.part)] : null, finding.detail ? h("span", { class: "check-found" }, `: ${finding.detail}`) : null);
}

function fold(summary, ...kids) {
  return h("details", { class: "fold" }, h("summary", {}, summary), kids);
}

// A line of check titles: a check that runs once per part is said once, with its parts, not once per part.
function titlesOnce(findings) {
  const parts = new Map();
  for (const finding of findings) {
    const title = finding.title || finding.check;
    if (!parts.has(title)) parts.set(title, []);
    if (finding.part && finding.part !== "-") parts.get(title).push(finding.part);
  }
  return [...parts].map(([title, on]) => (on.length > 1 ? `${title} (${on.length} parts: ${on.join(", ")})` : title)).join(", ");
}

// phase: the timeline step these checks belong to, when the trial has a timeline: the heading names it.
function checksSection(detail, context, media, phase = null) {
  const heading = phase ? `Checks on the ${lowerFirst(stepName(phase))}` : "Checks";
  const box = h("section", { class: "td-checks", "aria-label": heading });
  const counted = (detail.findings || []).filter((finding) => finding.counted);
  const uncounted = (detail.findings || []).filter((finding) => !finding.counted);
  const of = (state) => counted.filter((finding) => finding.state === state);
  const [failed, undecided, blocked, passed] = [of("fail"), of("not graded"), of("not reached"), of("pass")];
  const definitions = context.meta.definitions || {};
  const tally = [failed.length ? `${failed.length} fail` : null, undecided.length ? `${undecided.length} not graded` : null, blocked.length ? `${blocked.length} not reached` : null, `${passed.length} pass`].filter(Boolean).join(", ");
  box.append(h("h3", { tabindex: "-1" }, heading, phase ? [" ", badge(phase.verdict, { small: true })] : null));
  if (detail.declined) {
    box.append(h("div", { class: "callout" },
      h("p", {}, h("strong", {}, "Declined. "), detail.handed_in?.text ? detail.handed_in.text + ". " : null, detail.declined_diagnosis?.reason ? detail.declined_diagnosis.reason.replace(/^Declined: /, "It ") + "." : null),
      detail.declined_diagnosis?.would_help ? h("p", {}, h("span", { class: "check-label" }, "What would have helped: "), detail.declined_diagnosis.would_help, ".") : null,
      h("p", { class: "fine" }, definitions.declined)));
  }
  if (detail.error && !counted.length) {
    box.append(h("div", { class: "callout" }, h("p", {}, h("strong", {}, "The trial stopped before a design. "), detail.excluded_reason || "", "."),
      h("p", { class: "fine" }, definitions.error), fold("The error as the provider returned it", h("pre", { class: "error-text" }, maskIds(detail.error)))));
  }
  if (counted.length) box.append(h("p", { class: "section-note" }, `${plural(counted.length, "counted check")}: ${tally}.`));
  if (failed.length || undecided.length) box.append(h("ul", { class: "checks" }, [...failed, ...undecided].map((finding) => checkCard(finding, media))));
  if (blocked.length) {
    box.append(fold([badge("not reached", { small: true }), ` ${plural(blocked.length, "check")} not reached: ${titlesOnce(blocked)}`],
      h("p", { class: "fine" }, definitions["not reached"]), h("ul", { class: "check-lines" }, blocked.map(checkLine))));
  }
  if (passed.length) {
    box.append(fold([badge("pass", { small: true }), ` ${plural(passed.length, "check")} pass: ${titlesOnce(passed)}`],
      h("ul", { class: "check-lines" }, passed.map(checkLine))));
  }
  if (uncounted.length) {
    const failing = uncounted.filter((finding) => finding.state === "fail").length;
    box.append(fold(detail.declined
      ? `${plural(uncounted.length, "check")} on what it handed in, reported but not counted`
      : `${plural(uncounted.length, "check")} on its test prints, reported but never counted${failing ? ` (${failing} fail)` : ""}`,
    h("ul", { class: "checks" }, uncounted.filter((finding) => finding.state !== "pass").map((finding) => checkCard(finding, media))),
    h("ul", { class: "check-lines" }, uncounted.filter((finding) => finding.state === "pass").map(checkLine))));
  }
  if (detail.unprompted_test_prints) box.append(h("p", { class: "callout" }, detail.unprompted_test_prints));
  if (detail.assumed) {
    box.append(h("div", { class: "callout" },
      h("p", {}, h("strong", {}, "If the task's stated assumptions held. "), "This is not the verdict and is never counted. It shows how the undecided checks would come out: ", badge(detail.assumed.verdict, { small: true })),
      h("ul", { class: "assumed" }, detail.assumed.findings.map((finding) => h("li", {},
        badge(finding.ok === true ? "pass" : finding.ok === false ? "fail" : "not graded", { small: true }), " ", h("code", {}, finding.check), " ", finding.detail, h("small", {}, "Assumes: ", finding.assumption))))));
  }
  if (detail.audit) {
    box.append(h("div", { class: "audit" }, h("p", {}, h("span", { class: "check-label" }, `Reviewer's note (${AUDIT_GLOSS[detail.audit.label] || lowerFirst(detail.audit.label)}): `), detail.audit.note)));
  }
  return box;
}

// ---- what it asked the person ----

function answerLine(line) {
  return h("li", { class: "answer" + (line.cant_tell ? " answer-cant" : "") },
    h("span", { class: "answer-text" }, line.text),
    line.cant_tell ? h("span", { class: "tag tag-ng" }, "Can't tell") : null,
    line.prediction ? h("span", { class: "tag" }, "A prediction, not a recorded print") : null,
    h("small", {}, line.basis_label || line.basis));
}

function answersBlock(answers) {
  return Object.entries(answers || {}).map(([part, lines]) => h("div", { class: "answers simulated" },
    h("p", { class: "answers-part" }, h("span", { class: "sim-tag" }, "Simulated reply, from Dan's records"), " about ", h("code", {}, part)),
    lines.length ? h("ul", {}, lines.map(answerLine)) : h("p", { class: "fine" }, "No answer recorded for this piece.")));
}

const MATCH_TAG = {
  "whole item": ["tag tag-ng", "Nearest recorded answer, not what was asked"],
  "nothing recorded": ["tag tag-ng", "Nothing recorded"],
};

function measureItem(measure) {
  const pieces = String(measure.reply || "").split(/;\s+/).filter(Boolean);
  const tag = MATCH_TAG[measure.match];
  return h("li", { class: "measure" + (measure.match === "nothing recorded" ? " measure-none" : "") },
    h("p", { class: "q" }, h("span", { class: "check-label" }, "The model asked: "), measure.item ? [h("strong", {}, measure.item), ": "] : null, measure.what),
    h("div", { class: "a simulated" }, h("span", { class: "sim-tag" }, "Simulated reply"), " ",
      pieces.length > 1 ? h("ul", { class: "reply-list" }, pieces.map((piece) => h("li", {}, piece))) : h("span", {}, measure.reply),
      tag ? [" ", h("span", { class: tag[0], title: measure.match_note || "" }, tag[1])] : null,
      tag && measure.match === "whole item" && measure.match_note ? h("small", {}, measure.match_note) : null));
}

function askedSection(detail) {
  const rounds = detail.test_prints || [];
  const measures = detail.measures || [];
  const kids = [];
  if (detail.handed_in?.text) kids.push(h("p", {}, detail.handed_in.text, "."));
  if (!rounds.length && !measures.length) {
    if (detail.kind !== "trial" || !detail.submission) return null;
    kids.push(h("p", { class: "section-note" }, detail.condition_key === "can_test"
      ? "It asked for no measurements and no test prints before handing in its design."
      : "It asked for no measurements before handing in its design."));
    return section("What it asked and tried", kids);
  }
  kids.push(h("p", { class: "section-note" }, "The person is a program. It answers measurements from a fixed list and says how a print came out only from Dan's recorded test prints. Nothing was printed for this trial."));
  if (detail.condition_key === "can_test" && detail.kind === "trial" && !rounds.length) {
    kids.push(h("p", { class: "callout" }, h("strong", {}, "It asked for no test prints, "), "though it could have before its final design."));
  }
  for (const round of rounds) {
    const cant = Object.values(round.answers || {}).flat().some((line) => line.cant_tell);
    kids.push(h("h4", {}, rounds.length > 1 ? `Test prints it asked for, request ${round.round} of ${rounds.length}` : "Test prints it asked for",
      cant ? [" ", h("span", { class: "tag tag-ng" }, "Includes “I can't tell you how that one came out”")] : null),
    answersBlock(round.answers),
    round.parts.filter((part) => part.code).map((part) => codeFold(`Code for test print ${part.id}`, part.code)));
  }
  if (measures.length) {
    const list = h("ul", { class: "measures" }, measures.map(measureItem));
    kids.push(h("h4", {}, `Measurements it asked for (${measures.length})`), measures.length > 6 ? fold(`Show all ${measures.length} questions and replies`, list) : list);
  }
  return section("What it asked and tried", kids);
}

// ---- first print and second print ----

function designThumb(detail) {
  return detail.thumb || detail.media?.parts?.find((part) => part.thumb)?.thumb || null;
}

function printColumn(title, detail, context, isCurrent) {
  const thumb = designThumb(detail);
  const open = (event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return; event.preventDefault(); context.openOther(detail.slug); };
  return h("div", { class: "pair-col" + (isCurrent ? " pair-current" : "") },
    h("div", { class: "pair-thumb" }, thumb
      ? h("img", { src: thumb, alt: `Render of the ${title.toLowerCase()}'s design`, loading: "lazy", width: "640", height: "512", onerror: (event) => event.target.replaceWith(h("span", { class: "thumb-none" }, "Picture didn't load")) })
      : h("span", { class: "thumb-none" }, "No picture")),
    h("div", { class: "pair-text" },
      h("p", { class: "pair-title" }, title, isCurrent ? h("small", {}, " (this one)") : null),
      h("p", {}, badge(detail.verdict)),
      issueList(detail),
      isCurrent ? null : h("p", {}, h("a", { class: "btn", href: context.hrefFor({ trial: detail.slug }), onclick: open }, `Open the ${title.toLowerCase()}`, icon("arrow")))));
}

function valueOf(param) {
  if (param === undefined || param === null) return null;
  return typeof param === "object" ? param.value : param;
}

function showValue(param) {
  const value = valueOf(param);
  if (value === null || value === undefined) return "not set";
  const unit = typeof param === "object" && param.unit && param.unit !== "count" ? ` ${param.unit}` : "";
  return `${typeof value === "object" ? JSON.stringify(value) : value}${unit}`;
}

function changes(first, second) {
  if (!first.submission || !second.submission) return [h("p", { class: "fine" }, !second.submission ? "The second turn handed in no design." : "The first print has no saved design to compare.")];
  const kids = [];
  // 1. which checks moved
  const results = (detail) => {
    const worst = new Map();
    const rank = { fail: 0, "not graded": 1, "not reached": 2, pass: 3 };
    for (const finding of detail.findings || []) {
      if (!finding.counted) continue;
      if (!worst.has(finding.check) || rank[finding.state] < rank[worst.get(finding.check).state]) worst.set(finding.check, finding);
    }
    return worst;
  };
  const [was, now] = [results(first), results(second)];
  const moved = [...new Set([...was.keys(), ...now.keys()])].filter((check) => was.get(check)?.state !== now.get(check)?.state);
  const cell = (finding) => (finding ? badge(finding.state, { small: true }) : h("span", { class: "fine" }, "not run"));
  if (moved.length) {
    kids.push(h("div", { class: "table-scroll" }, h("table", { class: "plain moves" },
      h("thead", {}, h("tr", {}, ["Check", "First print", "Second print"].map((label) => h("th", { scope: "col" }, label)))),
      h("tbody", {}, moved.map((check) => h("tr", {}, h("th", { scope: "row" }, (now.get(check) || was.get(check)).title || check, " ", h("code", { class: "check-id" }, check)), h("td", {}, cell(was.get(check))), h("td", {}, cell(now.get(check)))))))));
  } else {
    kids.push(h("p", {}, "Every counted check came out the same as on the first print."));
  }
  // 2. which parameters moved
  const before = first.submission.params || {};
  const after = second.submission.params || {};
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => showValue(before[name]) !== showValue(after[name]));
  if (names.length) {
    const delta = (name) => {
      const [a, b] = [valueOf(before[name]), valueOf(after[name])];
      if (typeof a !== "number" || typeof b !== "number") return "";
      const change = Math.round((b - a) * 1000) / 1000;
      return (change > 0 ? "+" : "") + change;
    };
    kids.push(h("div", { class: "table-scroll" }, h("table", { class: "plain params" },
      h("caption", {}, `${plural(names.length, "named size")} changed`),
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Parameter (the model's own name)"), h("th", { scope: "col", class: "num" }, "First print"), h("th", { scope: "col", class: "num" }, "Second print"), h("th", { scope: "col", class: "num" }, "Change"))),
      h("tbody", {}, names.map((name) => h("tr", {}, h("th", { scope: "row" }, h("code", {}, name)), h("td", { class: "num" }, showValue(before[name])), h("td", { class: "num" }, showValue(after[name])), h("td", { class: "num" }, delta(name))))))));
  } else {
    kids.push(h("p", {}, "No named size changed value."));
  }
  const codeOf = (detail) => new Map(detail.submission.parts.map((part) => [part.id, part.code]));
  const [codeBefore, codeAfter] = [codeOf(first), codeOf(second)];
  const notes = [...new Set([...codeBefore.keys(), ...codeAfter.keys()])].map((id) => (!codeBefore.has(id) ? [h("code", {}, id), " is new"] : !codeAfter.has(id) ? [h("code", {}, id), " was dropped"] : codeBefore.get(id) !== codeAfter.get(id) ? [h("code", {}, id), "'s code changed"] : null)).filter(Boolean);
  kids.push(h("p", {}, notes.length ? ["Parts: ", notes.map((note, at) => [at ? "; " : null, note]), "."] : "The code of every part is the same as the first print's."));
  return kids;
}

function linkToTrial(row, context, label) {
  return h("a", { class: "btn", href: context.hrefFor({ trial: row.slug }), onclick: (event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return; event.preventDefault(); context.openOther(row.slug); } }, label, icon("arrow"));
}

function pairSection(row, detail, context) {
  if (row.kind === "crash_replay") {
    const first = context.rowOf(detail.replays);
    return section("The trial it retries",
      h("p", {}, "The original design's code didn't build. The model was sent this message and asked to fix it:"),
      h("pre", { class: "said simulated" }, detail.message || ""),
      first ? h("p", {}, linkToTrial(first, context, "Open the original trial")) : null);
  }
  const isSecond = row.kind === "loop_arm";
  const otherSlug = isSecond ? detail.first_print?.slug : detail.second_print_slug;
  if (!otherSlug) {
    if (row.group !== "first") return null;
    const after = detail.after_feedback;
    return section("Second print", h("p", { class: "section-note" }, row.verdict === "pass"
      ? "This first print passes, so it wasn't sent back for a second print."
      : after && !after.replayed ? "No second print was run for this trial." : "This first print wasn't sent back for a second print."));
  }
  const title = isSecond ? "First and second print" : "Second print";
  const holder = h("div", { class: "pair-wrap" }, h("p", { class: "loading", role: "status" }, isSecond ? "Loading the first print…" : "Loading the second print…"));
  context.fetchDetail(otherSlug).then((other) => {
    const [first, second] = isSecond ? [other, detail] : [detail, other];
    const cant = Object.values(second.report || {}).flat().some((line) => line.cant_tell);
    const note = second.note || first.after_feedback?.note;
    add(clear(holder),
      note ? h("p", { class: "callout" }, note) : null,
      second.arm === "neutral" ? h("p", { class: "callout" }, "In this version the person only asked for the design again, without saying how the first came out.") : null,
      h("div", { class: "pair" }, printColumn("First print", first, context, !isSecond), printColumn("Second print", second, context, isSecond)),
      h("h4", {}, "What changed"), changes(first, second),
      h("h4", {}, "What the person said after the first print", cant ? [" ", h("span", { class: "tag tag-ng" }, "Includes “I can't tell you how that one came out”")] : null),
      h("p", { class: "section-note" }, "The person is a program and answers only from Dan's recorded prints. The message says “I printed what you sent” because that is what the model was told; nothing was printed."),
      answersBlock(second.report),
      second.reply ? fold("The whole message, as the model received it", h("pre", { class: "said simulated" }, second.reply)) : null,
      second.baseline ? h("p", { class: "fine" }, "The second print is graded with its test prints left out. Graded the same way, the first design is: ", badge(second.baseline.verdict, { small: true }), ".") : null);
  }).catch((error) => {
    add(clear(holder), h("p", { role: "alert" }, `The ${isSecond ? "first" : "second"} print's detail didn't load (${error.message || error}).`));
  });
  return section(title, holder);
}

// ---- the design ----

function codeFold(title, code, open = false) {
  const pre = h("pre", { class: "code", tabindex: "0" }, h("code", {}, code));
  return h("details", { class: "fold fold-code", open }, h("summary", {}, title), h("div", { class: "code-wrap" }, copyButton(() => code, "Copy code"), pre));
}

function manualBlock(manual) {
  if (!manual) return null;
  let steps = null;
  try { const parsed = JSON.parse(manual); if (Array.isArray(parsed)) steps = parsed; } catch { /* a cut or plain-text manual */ }
  const bodyEl = steps
    ? h("ol", { class: "manual" }, steps.map((step) => h("li", {}, typeof step === "string" ? step : step.text || JSON.stringify(step))))
    : h("p", { class: "prewrap" }, manual);
  return fold("Its instructions for printing and putting it together", bodyEl);
}

function designSection(detail) {
  const sub = detail.submission;
  if (!sub) return null;
  const params = Object.entries(sub.params || {});
  const failed = new Map((detail.parts_not_built || []).map((part) => [part.part.replace(/[-_]/g, ""), part.error]));
  const kids = [];
  if (sub.note) kids.push(h("p", { class: "note-quote" }, h("span", { class: "check-label" }, "The model's note with its design: "), sub.note));
  sub.parts.forEach((part, at) => {
    const error = failed.get(part.id.replace(/[-_]/g, ""));
    kids.push(h("div", { class: "part" },
      h("p", { class: "part-head" }, h("code", {}, part.id), h("span", { class: "tag" }, part.role_label), part.material ? h("span", { class: "fine" }, part.material) : null,
        error ? h("span", { class: "tag tag-fail" }, "Didn't build") : null),
      error ? h("pre", { class: "error-text" }, error) : null,
      part.print_orientation ? h("p", { class: "fine" }, h("span", { class: "check-label" }, "How it says to print it: "), part.print_orientation) : null,
      part.use_orientation ? h("p", { class: "fine" }, h("span", { class: "check-label" }, "How it's used: "), part.use_orientation) : null,
      codeFold(`CadQuery code for ${part.id} (${part.code.split("\n").length} lines)`, part.code, at === 0 && part.code.length < 2500)));
  });
  if (params.length) {
    kids.push(fold(`Sizes it named (${params.length})`,
      h("div", { class: "table-scroll" }, h("table", { class: "plain params" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Name"), h("th", { scope: "col", class: "num" }, "Value"), h("th", { scope: "col" }, "From"), h("th", { scope: "col" }, "The model's note"))),
        h("tbody", {}, params.map(([name, param]) => h("tr", {}, h("th", { scope: "row" }, h("code", {}, name)), h("td", { class: "num" }, showValue(param)), h("td", {}, param?.source || ""), h("td", {}, param?.note || ""))))))));
  }
  if (sub.hardware?.length) {
    kids.push(fold(`Hardware it uses (${sub.hardware.length})`,
      h("ul", {}, sub.hardware.map((item) => h("li", {}, typeof item === "string" ? item : [item.qty ? `${item.qty} × ` : "", item.ref || item.id || JSON.stringify(item)])))));
  }
  if (sub.criteria?.length) {
    kids.push(fold(`What it said must hold (${sub.criteria.length})`,
      h("ul", { class: "criteria" }, sub.criteria.map((item) => h("li", {}, typeof item === "string" ? item : [h("strong", {}, item.feature || item.id || ""), item.relation ? ` ${item.relation} ` : " ", item.hardware || "",
        item.check?.description ? h("small", {}, item.check.description) : null])))));
  }
  if (sub.questions?.length) {
    kids.push(fold(`Questions it left for the person (${sub.questions.length})`,
      h("ul", {}, sub.questions.map((question) => h("li", {}, typeof question === "string" ? question : JSON.stringify(question))))));
  }
  kids.push(manualBlock(sub.manual));
  return section("Design and code", kids);
}

// ---- the transcript ----

function argsBlock(call) {
  const args = call.args;
  if (typeof args === "string") return fold("What it sent", h("pre", { class: "code" }, args));
  const kids = [];
  if (args && Array.isArray(args.parts)) {
    for (const part of args.parts) {
      if (part && typeof part === "object" && part.code) kids.push(codeFold(`${part.id || "part"}: code as sent`, part.code));
    }
    const other = args.other;
    if (other && (typeof other === "string" || Object.keys(other).length)) {
      kids.push(fold("The rest of what it sent", h("pre", { class: "code wrap-code" }, typeof other === "string" ? other : JSON.stringify(other, null, 1))));
    }
    return kids;
  }
  if (args && typeof args === "object" && typeof args.code === "string") return codeFold("The code it ran", args.code);
  if (call.tool === "measure") return null;  // the summary line says it all
  return fold("What it sent", h("pre", { class: "code wrap-code" }, JSON.stringify(args, null, 1)));
}

function systemBlock(ref) {
  const body = h("div", {}, h("p", { class: "loading" }, "Loading…"));
  const block = fold("Show the system prompt", body);
  block.addEventListener("toggle", async () => {
    if (!block.open || body.dataset.done) return;
    try {
      systemPrompts ||= fetch("data/system_prompts.json").then((response) => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); });
      const prompts = await systemPrompts;
      body.replaceChildren(h("pre", { class: "said" }, prompts[ref] || "This prompt isn't in the saved set."));
      body.dataset.done = "1";
    } catch (error) {
      systemPrompts = null;
      body.replaceChildren(h("p", { role: "alert" }, `The system prompt didn't load (${error.message || error}).`));
    }
  });
  return block;
}

const REPLY_ABOUT = { measure: "answering a measurement", print_test: "on how the test prints came out", submit_design: "after the design was handed in" };

function transcriptSection(row, detail) {
  const transcript = detail.transcript;
  if (!transcript) return null;
  let users = 0;
  const items = transcript.excerpt.map((message) => {
    if (message.role === "omitted") return h("li", { class: "msg msg-omitted" }, message.text);
    if (message.role === "system") return h("li", { class: "msg msg-harness" }, h("p", { class: "msg-who" }, "The eval's harness: system prompt"), systemBlock(message.ref));
    if (message.speaker === "harness") {
      return h("li", { class: "msg msg-harness" }, h("p", { class: "msg-who" }, "The eval's harness", message.tool ? `, replying to ${message.tool}` : ""),
        message.summary ? [h("p", {}, message.summary), fold("The whole message", h("p", { class: "prewrap" }, message.text))] : h("p", { class: "prewrap" }, message.text));
    }
    if (message.speaker === "person (simulated)") {
      users += message.role === "user" ? 1 : 0;
      const request = message.role === "user" && row.kind === "trial" && users === 1;
      return h("li", { class: "msg msg-person" + (request ? "" : " simulated") },
        h("p", { class: "msg-who" }, request ? "The person's request, as sent to the model" : ["The person ", h("span", { class: "sim-tag" }, "simulated, from Dan's records"), message.tool && REPLY_ABOUT[message.tool] ? `, ${REPLY_ABOUT[message.tool]}` : ""]),
        h("p", { class: "prewrap" }, message.text));
    }
    return h("li", { class: "msg msg-model" },
      h("p", { class: "msg-who" }, row.model_short),
      message.reasoning ? fold("Its reasoning summary, as the provider returned it", h("p", { class: "prewrap" }, message.reasoning)) : null,
      message.text ? h("p", { class: "prewrap" }, message.text) : null,
      (message.tool_calls || []).map((call) => h("div", { class: "call" }, h("p", { class: "call-name" }, icon("arrow"), call.summary || `uses ${call.tool}`), argsBlock(call))));
  });
  return h("details", { class: "td-section td-fold-section" },
    h("summary", {}, h("h3", { tabindex: "-1" }, "Transcript"), h("span", { class: "fold-count" }, `${plural(transcript.messages, "message")}, excerpted`)),
    h("p", { class: "section-note" }, "Long texts are cut. Replies marked simulated come from a program that answers only from Dan's recorded measurements and test prints. ",
      h("a", { href: transcript.url, rel: "noopener" }, "The full transcript on GitHub", icon("out"))),
    h("ol", { class: "transcript" }, items));
}

// ---- cost and the record ----

function recordSection(row, detail, context) {
  const t = detail.tokens || {};
  const estimate = detail.slicer_estimate;
  const definitions = context.meta.definitions || {};
  const stat = (label, value, note) => h("div", { class: "stat-cell" }, h("dt", {}, label), h("dd", {}, value, note ? h("small", {}, note) : null));
  const stats = h("dl", { class: "stats" },
    stat("API cost", money(detail.cost_usd)),
    stat("Tokens", tokens(detail.tokens_total), t.calls ? `${int(t.prompt)} in, ${int(t.completion)} out` + (t.reasoning ? `, ${int(t.reasoning)} reasoning` : "") + (t.cached ? `, ${int(t.cached)} cached` : "") : null),
    stat("Turns", String(detail.turns), `${duration(detail.elapsed_s)} of model time`),
    stat("Filament (est.)", detail.est_filament_g === null ? "not estimated" : `est. ${grams(detail.est_filament_g)}`, estimate?.est_test_print_filament_g ? `est. ${grams(estimate.est_test_print_filament_g)} of it test prints` : null),
    stat("Print time (est.)", detail.est_print_s === null ? "not estimated" : `est. ${duration(detail.est_print_s)}`, estimate?.est_test_print_s ? `est. ${duration(estimate.est_test_print_s)} of it test prints` : null));
  const regrades = detail.regrade_dates || [];
  const settings = detail.settings ? Object.entries(detail.settings).map(([key, value]) => `${key.replace(/_/g, " ")} ${value}`).join(", ") : null;
  const facts = [
    ["Run", dateOnly(detail.run_date) + (regrades.length ? `; graded again against newer test-print records on ${[...new Set(regrades.map(dateOnly))].join(", ")}` : "")],
    ["Model", h("code", {}, detail.model)],
    ["Condition", context.meta.condition_labels?.[detail.condition_key] || detail.condition_key || "n/a"],
    ["Code version", [h("code", {}, detail.code_version || "n/a"), detail.graded_code_version && detail.graded_code_version !== detail.code_version ? [" when run, ", h("code", {}, detail.graded_code_version), " when last graded"] : null, detail.code_version_note ? h("small", {}, detail.code_version_note) : null]],
    settings ? ["Settings", settings] : null,
    detail.repairs ? ["Repairs", `${detail.repairs} (a malformed tool call the harness asked the model to send again)`] : null,
    ["Saved as", h("code", {}, detail.id)],
  ].filter(Boolean);
  const kids = [stats,
    h("p", { class: "fine" }, definitions["print time and filament"] || "Print time and filament are slicer estimates. Nothing was printed."),
    estimate?.parts?.length ? fold("The slicer's estimate, part by part",
      h("div", { class: "table-scroll" }, h("table", { class: "plain" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Part"), h("th", { scope: "col" }, "Role"), h("th", { scope: "col", class: "num" }, "Print time (est.)"), h("th", { scope: "col", class: "num" }, "Filament (est.)"), h("th", { scope: "col" }, "Status"))),
        h("tbody", {}, estimate.parts.map((part) => h("tr", {},
          h("th", { scope: "row" }, h("code", {}, part.part)), h("td", {}, part.role === "final" ? "final part" : "test print"), h("td", { class: "num" }, duration(part.est_print_s)), h("td", { class: "num" }, grams(part.est_filament_g)),
          h("td", {}, part.status.replace(/_/g, " "), part.error ? `: ${part.error}` : "", part.warning ? ` (${part.warning})` : "")))))),
      estimate.plate_error ? h("p", { class: "fine" }, "Plate: ", estimate.plate_error) : null) : null,
    h("dl", { class: "facts" }, facts.map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value))))];
  if (detail.error) kids.push(fold("The error, as recorded", h("pre", { class: "error-text" }, maskIds(detail.error))));
  if (detail.limitations?.length) {
    kids.push(h("h4", {}, "Limitations the model reported"), h("ul", { class: "limits" }, detail.limitations.map((item) => h("li", {},
      typeof item === "string" ? item : [h("p", {}, h("span", { class: "check-label" }, "Wanted: "), item.wanted), h("p", {}, h("span", { class: "check-label" }, "Blocked by: "), item.blocked_by), item.why ? h("p", {}, h("span", { class: "check-label" }, "Why it matters: "), item.why) : null]))));
  }
  if (detail.regrades?.length) {
    kids.push(h("h4", {}, "Earlier verdicts, before a regrade"),
      h("p", { class: "fine" }, "The verdict at the top is today's. These are the ones it replaced as newer test prints were recorded and the checks changed."),
      h("div", { class: "table-scroll" }, h("table", { class: "plain" },
        h("thead", {}, h("tr", {}, ["Graded on", "Verdict", "Failed", "Not graded"].map((label) => h("th", { scope: "col" }, label)))),
        h("tbody", {}, detail.regrades.map((entry) => h("tr", {}, h("td", {}, dateOnly(entry.date)), h("td", {}, VERDICT[entry.verdict] ? badge(entry.verdict, { small: true }) : entry.verdict), h("td", {}, entry.failed || ""), h("td", {}, entry.not_graded || "")))))));
  }
  return section("Cost and record", kids);
}
