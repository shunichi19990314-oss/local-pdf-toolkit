/**
 * App wiring: file loading (choose / drop / samples), the page grid with
 * lazy thumbnails, selection + range parsing, and the page-sequence actions.
 */
import {
  loadPdf,
  exportPdf,
  downloadPdf,
  exportMetadataReport,
  humanBytes,
  pageLabelSources,
  type PdfHandle,
} from "./core/pdfops";
import type { MetadataKind } from "./core/metadata";
import { parseRange } from "./core/range";
import {
  buildSequence,
  deletePages,
  extractPages,
  keyOf,
  removeFiles,
  reorderFile,
  rotatePages,
  type PageRef,
} from "./core/sequence";
import { ThumbRenderer } from "./core/thumbs";
import { compressToTarget, parseTargetSize } from "./core/compress";
import { imagesToPdf, moveItem, sniffImageKind, sortByName, type ImageInput } from "./core/images";
import { detectLang, t, type Lang } from "./ui/i18n";
import { cycleTheme, initTheme } from "./ui/theme";
import "./style.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const el = {
  btnLang: $<HTMLButtonElement>("btn-lang"),
  btnTheme: $<HTMLButtonElement>("btn-theme"),
  dropzone: $<HTMLElement>("dropzone"),
  btnChoose: $<HTMLButtonElement>("btn-choose"),
  btnSamples: $<HTMLButtonElement>("btn-samples"),
  fileInput: $<HTMLInputElement>("file-input"),
  workspace: $<HTMLElement>("workspace"),
  imageStage: $<HTMLElement>("image-stage"),
  stageGrid: $<HTMLElement>("stage-grid"),
  btnStageSort: $<HTMLButtonElement>("btn-stage-sort"),
  btnStageCancel: $<HTMLButtonElement>("btn-stage-cancel"),
  btnStageConfirm: $<HTMLButtonElement>("btn-stage-confirm"),
  fileList: $<HTMLElement>("file-list"),
  rangeInput: $<HTMLInputElement>("range-input"),
  btnRangeApply: $<HTMLButtonElement>("btn-range-apply"),
  btnAll: $<HTMLButtonElement>("btn-all"),
  btnNone: $<HTMLButtonElement>("btn-none"),
  selInfo: $<HTMLElement>("sel-info"),
  btnExtract: $<HTMLButtonElement>("btn-extract"),
  btnDelete: $<HTMLButtonElement>("btn-delete"),
  btnRotl: $<HTMLButtonElement>("btn-rotl"),
  btnRotr: $<HTMLButtonElement>("btn-rotr"),
  btnReset: $<HTMLButtonElement>("btn-reset"),
  btnExport: $<HTMLButtonElement>("btn-export"),
  targetSize: $<HTMLInputElement>("target-size"),
  btnCompress: $<HTMLButtonElement>("btn-compress"),
  grid: $<HTMLElement>("grid"),
  status: $<HTMLElement>("status"),
  toast: $<HTMLElement>("toast"),
  labelWarn: $<HTMLDialogElement>("label-warn"),
  labelWarnBody: $<HTMLElement>("label-warn-body"),
  labelWarnOk: $<HTMLButtonElement>("label-warn-ok"),
  labelWarnCancel: $<HTMLButtonElement>("label-warn-cancel"),
};

const renderer = new ThumbRenderer();
const observer = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      observer.unobserve(e.target);
      const key = (e.target as HTMLElement).dataset.key!;
      const [fileId, pageStr] = key.split(":");
      void renderer
        .render(fileId, Number(pageStr))
        .then((url) => {
          const img = (e.target as HTMLElement).querySelector("img");
          if (img) img.src = url;
        })
        .catch(() => {
          const box = e.target as HTMLElement;
          box.textContent = "✕";
          box.classList.add("failed");
        });
    }
  },
  { root: el.grid, rootMargin: "300px" },
);

let lang: Lang = detectLang();
let handles: PdfHandle[] = [];
let sequence: PageRef[] = [];
let selection = new Set<string>();
let anchor: number | null = null;
let dragFrom: number | null = null;

/** Images waiting for the user to check the order before they become pages.
 *  Phone galleries often hand over multi-page scans out of order, so images
 *  are staged with thumbnails first instead of going straight to pages. */
interface PendingImage {
  file: File;
  url: string; // object URL for the thumbnail, revoked when it leaves the stage
}
let pendingImages: PendingImage[] = [];
let stageDragFrom: number | null = null;

// ---------- i18n ----------
function applyI18n(): void {
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    node.textContent = t(lang, node.dataset.i18n!);
  }
  for (const node of document.querySelectorAll<HTMLInputElement>("[data-i18n-ph]")) {
    node.placeholder = t(lang, node.dataset.i18nPh!);
  }
  for (const node of document.querySelectorAll<HTMLElement>("[data-i18n-html]")) {
    node.innerHTML = t(lang, node.dataset.i18nHtml!);
  }
  el.btnLang.title = lang === "ja" ? "Switch to English" : "日本語に切り替える";
  renderStage();
  renderStatus();
}

// ---------- toast ----------
let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(message: string, isError = false, ms = 3500): void {
  el.toast.textContent = message;
  el.toast.classList.toggle("error", isError);
  el.toast.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add("hidden"), ms);
}

/** After-export note naming the metadata that was kept out of the file
 *  just downloaded (Discussion #5) — or saying plainly that the sources
 *  carried none, instead of claiming a removal that never happened. */
function metadataNote(kinds: MetadataKind[]): string {
  if (kinds.length === 0) return t(lang, "metadataNone");
  const names = kinds.map((kind) => t(lang, `metaKind_${kind}`));
  return t(lang, "metadataRemoved", { name: names.join(lang === "ja" ? "、" : ", ") });
}

// ---------- loading ----------
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
const isPdf = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
const isImage = (f: File) => f.type.startsWith("image/") || IMAGE_EXT.test(f.name);

/** JPEG/PNG go in as-is; anything else the browser can decode (WebP, GIF,
 *  BMP, AVIF…) is re-encoded to JPEG on a canvas first. Returns null when
 *  the browser cannot decode the file at all (e.g. HEIC outside Safari). */
async function toEmbeddableImage(file: File): Promise<ImageInput | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (sniffImageKind(bytes) !== null) return { name: file.name, bytes };
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff"; // JPEG has no alpha; flatten transparency on white
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    if (!blob) return null;
    return { name: file.name, bytes: new Uint8Array(await blob.arrayBuffer()) };
  } catch {
    return null;
  }
}

/** Combine dropped/selected images into one PDF handle (one A4 page each),
 *  so scans flow into the same merge/extract/compress pipeline as PDFs. */
async function imagesToHandle(files: File[]): Promise<PdfHandle | null> {
  const inputs: ImageInput[] = [];
  const undecodable: string[] = [];
  for (const f of files) {
    const input = await toEmbeddableImage(f);
    if (input) inputs.push(input);
    else undecodable.push(f.name);
  }
  for (const name of undecodable) toast(t(lang, "imageFailed", { name }), true);
  if (inputs.length === 0) return null;
  const result = await imagesToPdf(inputs);
  for (const name of result.skipped) toast(t(lang, "imageFailed", { name }), true);
  const name =
    result.added.length === 1
      ? `${result.added[0]!.replace(/\.[^.]+$/, "")}.pdf`
      : `images-${new Date().toISOString().slice(0, 19).replaceAll(":", "")}.pdf`;
  const handle = await loadPdf(
    new File([result.bytes as BlobPart], name, { type: "application/pdf" }),
  );
  // Remember what was stripped from the photos so the after-export note
  // can still name it when these pages are exported as a PDF.
  handle.imageMetadata = result.metadataRemoved;
  return handle;
}

async function handleFiles(list: FileList | File[]): Promise<void> {
  const all = [...list];
  const files = all.filter(isPdf);
  const imageFiles = all.filter((f) => !isPdf(f) && isImage(f));
  if (files.length === 0 && imageFiles.length === 0) return;
  let loaded = 0;
  let pages = 0;
  if (imageFiles.length > 0) {
    // Stage, don't convert yet: the user checks/reorders first (see
    // confirmStagedImages). More images dropped later append to the stage.
    for (const f of imageFiles) pendingImages.push({ file: f, url: URL.createObjectURL(f) });
    renderAll();
  }
  for (const f of files) {
    try {
      const h = await loadPdf(f);
      handles.push(h);
      await renderer.register(h.id, h.bytes);
      for (let i = 0; i < h.pageCount; i++) sequence.push({ fileId: h.id, pageIndex: i, rotation: 0 });
      loaded++;
      pages += h.pageCount;
    } catch {
      toast(t(lang, "loadFailed", { name: f.name }), true);
    }
  }
  if (loaded > 0) {
    renderAll();
    toast(t(lang, "loadedInfo", { n: loaded, m: pages }));
  }
}

async function loadSamples(): Promise<void> {
  const names = ["sample-report.pdf", "sample-invoice.pdf"];
  const files: File[] = [];
  for (const name of names) {
    const res = await fetch(`samples/${name}`);
    if (!res.ok) continue;
    files.push(new File([await res.blob()], name, { type: "application/pdf" }));
  }
  await handleFiles(files);
}


// ---------- image staging (reorder before PDF) ----------
function renderStage(): void {
  el.imageStage.classList.toggle("hidden", pendingImages.length === 0);
  el.btnStageConfirm.textContent = `${t(lang, "stageConfirm")} (${pendingImages.length})`;
  el.stageGrid.replaceChildren();
  pendingImages.forEach((pending, i) => {
    const card = document.createElement("div");
    card.className = "stage-card";
    card.draggable = true;
    card.title = pending.file.name;

    const thumb = document.createElement("div");
    thumb.className = "thumb";
    const img = document.createElement("img");
    img.src = pending.url;
    img.alt = pending.file.name;
    img.draggable = false;
    thumb.append(img);

    const pos = document.createElement("span");
    pos.className = "badge pos";
    pos.textContent = String(i + 1);

    const name = document.createElement("div");
    name.className = "stage-name";
    name.textContent = pending.file.name;

    const controls = document.createElement("div");
    controls.className = "stage-controls";
    const mkBtn = (label: string, title: string, disabled: boolean, onClick: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ghost small";
      b.textContent = label;
      b.title = title;
      b.disabled = disabled;
      b.addEventListener("click", onClick);
      return b;
    };
    controls.append(
      mkBtn("←", t(lang, "stageMoveLeft"), i === 0, () => {
        pendingImages = moveItem(pendingImages, i, i - 1);
        renderStage();
      }),
      mkBtn("→", t(lang, "stageMoveRight"), i === pendingImages.length - 1, () => {
        pendingImages = moveItem(pendingImages, i, i + 1);
        renderStage();
      }),
      mkBtn("×", t(lang, "stageRemove"), false, () => {
        URL.revokeObjectURL(pending.url);
        pendingImages = pendingImages.filter((_, j) => j !== i);
        renderAll();
      }),
    );

    card.append(thumb, pos, name, controls);
    card.addEventListener("dragstart", (e) => {
      stageDragFrom = i;
      card.classList.add("dragging");
      e.dataTransfer?.setData("text/plain", String(i));
    });
    card.addEventListener("dragend", () => {
      stageDragFrom = null;
      card.classList.remove("dragging");
    });
    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (stageDragFrom !== null && stageDragFrom !== i) card.classList.add("drop-target");
    });
    card.addEventListener("dragleave", () => card.classList.remove("drop-target"));
    card.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation(); // not a file drop; don't let the document handler see it
      card.classList.remove("drop-target");
      if (stageDragFrom === null || stageDragFrom === i) return;
      pendingImages = moveItem(pendingImages, stageDragFrom, i);
      stageDragFrom = null;
      renderStage();
    });
    el.stageGrid.append(card);
  });
}

function clearStage(): void {
  for (const pending of pendingImages) URL.revokeObjectURL(pending.url);
  pendingImages = [];
}

/** Convert the staged images, in the order shown, into one PDF handle and
 *  append its pages to the sequence — from here it is a normal PDF in the
 *  merge/extract/compress flow. */
async function confirmStagedImages(): Promise<void> {
  if (pendingImages.length === 0 || el.btnStageConfirm.disabled) return;
  el.btnStageConfirm.disabled = true;
  try {
    const h = await imagesToHandle(pendingImages.map((p) => p.file));
    if (!h) return; // every image failed; toasts already shown, keep the stage
    handles.push(h);
    await renderer.register(h.id, h.bytes);
    for (let i = 0; i < h.pageCount; i++) sequence.push({ fileId: h.id, pageIndex: i, rotation: 0 });
    clearStage();
    renderAll();
    toast(t(lang, "loadedInfo", { n: 1, m: h.pageCount }));
  } catch {
    toast(t(lang, "imageFailed", { name: pendingImages[0]!.file.name }), true);
  } finally {
    el.btnStageConfirm.disabled = false;
    renderStage();
  }
}

// ---------- rendering ----------
function renderAll(): void {
  const hasFiles = handles.length > 0;
  el.dropzone.classList.toggle("hidden", hasFiles || pendingImages.length > 0);
  el.workspace.classList.toggle("hidden", !hasFiles);
  renderStage();
  renderFileList();
  renderGrid();
  renderStatus();
}

function renderFileList(): void {
  el.fileList.replaceChildren();
  handles.forEach((h, i) => {
    const chip = document.createElement("div");
    chip.className = "file-chip";
    chip.draggable = true;
    chip.dataset.index = String(i);
    chip.title = h.name;

    const grip = document.createElement("span");
    grip.className = "grip";
    grip.textContent = "⠿";

    const name = document.createElement("span");
    name.className = "fname";
    name.textContent = h.name;

    const meta = document.createElement("span");
    meta.className = "fmeta";
    meta.textContent = `${h.pageCount}p · ${humanBytes(h.size)}`;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove";
    remove.textContent = "×";
    remove.title = t(lang, "deletePages");
    remove.addEventListener("click", () => removeFile(h.id));

    chip.append(grip, name, meta, remove);
    chip.addEventListener("dragstart", (e) => {
      dragFrom = i;
      chip.classList.add("dragging");
      e.dataTransfer?.setData("text/plain", String(i));
    });
    chip.addEventListener("dragend", () => {
      dragFrom = null;
      chip.classList.remove("dragging");
    });
    chip.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (dragFrom !== null && dragFrom !== i) chip.classList.add("drop-target");
    });
    chip.addEventListener("dragleave", () => chip.classList.remove("drop-target"));
    chip.addEventListener("drop", (e) => {
      e.preventDefault();
      chip.classList.remove("drop-target");
      if (dragFrom === null || dragFrom === i) return;
      const result = reorderFile(sequence, handles, handles[dragFrom]!.id, i);
      handles = result.files;
      sequence = result.sequence;
      renderAll();
    });
    el.fileList.append(chip);
  });
}

function renderGrid(): void {
  el.grid.replaceChildren();
  const fileIndex = new Map(handles.map((h, i) => [h.id, i]));
  sequence.forEach((ref, i) => {
    const key = keyOf(ref);
    const card = document.createElement("div");
    card.className = `page-card${selection.has(key) ? " selected" : ""}`;
    card.dataset.key = key;
    card.dataset.pos = String(i + 1);

    const thumb = document.createElement("div");
    thumb.className = "thumb";
    thumb.dataset.key = key;
    const img = document.createElement("img");
    img.alt = `page ${i + 1}`;
    img.style.transform = `rotate(${ref.rotation}deg)`;
    thumb.append(img);
    observer.observe(thumb);

    const pos = document.createElement("span");
    pos.className = "badge pos";
    pos.textContent = String(i + 1);

    const fileBadge = document.createElement("span");
    fileBadge.className = "badge file";
    fileBadge.dataset.file = String(fileIndex.get(ref.fileId) ?? 0);
    const owner = handles.find((h) => h.id === ref.fileId);
    fileBadge.textContent = owner ? owner.name.replace(/\.pdf$/i, "").slice(0, 10) : "?";
    fileBadge.title = owner?.name ?? "";

    card.append(thumb, pos, fileBadge);
    if (ref.rotation !== 0) {
      const rot = document.createElement("span");
      rot.className = "badge rot";
      rot.textContent = `↻${ref.rotation}°`;
      card.append(rot);
    }
    card.addEventListener("click", (e) => {
      if (e.shiftKey && anchor !== null) {
        const [from, to] = anchor < i ? [anchor, i] : [i, anchor];
        for (let p = from; p <= to; p++) selection.add(keyOf(sequence[p]!));
      } else {
        if (selection.has(key)) selection.delete(key);
        else selection.add(key);
        anchor = i;
      }
      renderGrid();
      renderStatus();
    });
    el.grid.append(card);
  });
}

function renderStatus(): void {
  const sel = selection.size;
  el.status.textContent = [
    `${handles.length} ${t(lang, "filesLabel")}`,
    `${sequence.length} ${t(lang, "pagesLabel")}`,
    `${sel} ${t(lang, "selectedLabel")}`,
  ].join(" · ");
  el.selInfo.textContent = sel > 0 ? `${sel} ${t(lang, "selectedLabel")}` : "";
  el.btnExport.textContent = `${t(lang, "export")} (${sequence.length})`;
}

// ---------- actions ----------
function selectedPositions(): number[] {
  const out: number[] = [];
  sequence.forEach((ref, i) => {
    if (selection.has(keyOf(ref))) out.push(i + 1);
  });
  return out;
}

function clearSelection(): void {
  selection = new Set();
  anchor = null;
}

function actExtract(): void {
  const pos = selectedPositions();
  if (pos.length === 0) return toast(t(lang, "emptySelection"), true);
  sequence = extractPages(sequence, pos);
  clearSelection();
  renderGrid();
  renderStatus();
  toast(t(lang, "extractedInfo", { n: pos.length, m: sequence.length }));
}

function actDelete(): void {
  const pos = selectedPositions();
  if (pos.length === 0) return toast(t(lang, "emptySelection"), true);
  sequence = deletePages(sequence, pos);
  clearSelection();
  renderGrid();
  renderStatus();
  toast(t(lang, "deletedInfo", { n: pos.length, m: sequence.length }));
}

function actRotate(delta: number): void {
  const pos = selectedPositions();
  const targets = pos.length > 0 ? pos : [];
  sequence = rotatePages(sequence, targets, delta);
  renderGrid();
  renderStatus();
  toast(t(lang, "rotatedInfo", { n: targets.length || sequence.length, d: Math.abs(delta) }));
}

function actReset(): void {
  sequence = buildSequence(handles);
  clearSelection();
  renderGrid();
  renderStatus();
  toast(t(lang, "resetInfo", { n: sequence.length }));
}

function actRange(): void {
  const input = el.rangeInput.value.trim();
  if (!input) return;
  const { pages, warnings } = parseRange(input, sequence.length);
  if (warnings.length > 0) {
    toast(t(lang, "rangeInvalid", { name: warnings.join(", ") }), true);
  }
  if (pages.length === 0) return;
  clearSelection();
  for (const p of pages) selection.add(keyOf(sequence[p - 1]!));
  anchor = pages[pages.length - 1]! - 1;
  renderGrid();
  renderStatus();
  toast(t(lang, "rangeSelected", { n: pages.length }));
}

// ---------- pre-export warning: /PageLabels that cannot be preserved ----------
/** Ask the user to confirm an export that will drop custom page labels.
 *  Only fires for labeled files whose label tree export cannot recompute
 *  (pageLabelSources); parseable labels are preserved automatically.
 *  Resolves false when cancelled (button, Esc or dialog dismissal). */
function confirmExportWithLabelLoss(names: string[]): Promise<boolean> {
  el.labelWarnBody.textContent = t(lang, "labelWarnBody", {
    names: names.join(lang === "ja" ? "、" : ", "),
  });
  return new Promise<boolean>((resolve) => {
    const finish = (proceed: boolean): void => {
      el.labelWarnOk.removeEventListener("click", onOk);
      el.labelWarnCancel.removeEventListener("click", onCancel);
      el.labelWarn.removeEventListener("cancel", onCancel);
      if (el.labelWarn.open) el.labelWarn.close();
      resolve(proceed);
    };
    const onOk = (): void => finish(true);
    const onCancel = (): void => finish(false);
    el.labelWarnOk.addEventListener("click", onOk);
    el.labelWarnCancel.addEventListener("click", onCancel);
    el.labelWarn.addEventListener("cancel", onCancel); // Esc key / cancel event
    el.labelWarn.showModal();
  });
}

async function actExport(): Promise<void> {
  if (sequence.length === 0 || el.btnExport.disabled) return;
  const labelSources = pageLabelSources(handles, sequence);
  if (labelSources.length > 0 && !(await confirmExportWithLabelLoss(labelSources))) {
    toast(t(lang, "exportCancelled"));
    return;
  }
  el.btnExport.disabled = true;
  const label = el.btnExport.textContent;
  el.btnExport.textContent = t(lang, "exporting");
  try {
    const map = new Map(handles.map((h) => [h.id, h]));
    const bytes = await exportPdf(map, sequence);
    const name = `pdf-toolkit-${new Date().toISOString().slice(0, 19).replaceAll(":", "")}.pdf`;
    downloadPdf(bytes, name);
    const note = metadataNote(exportMetadataReport(map, sequence));
    toast(`${t(lang, "exportedInfo", { n: sequence.length, name })}\n${note}`, false, 7000);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
  } finally {
    el.btnExport.disabled = false;
    el.btnExport.textContent = label ?? t(lang, "export");
  }
}

async function actCompress(): Promise<void> {
  if (sequence.length === 0 || el.btnCompress.disabled) return;
  const target = parseTargetSize(el.targetSize.value);
  if (target === null) {
    toast(t(lang, "compressInvalid"), true);
    el.targetSize.focus();
    return;
  }
  el.btnCompress.disabled = true;
  const label = el.btnCompress.textContent;
  el.btnCompress.textContent = t(lang, "compressing");
  try {
    const map = new Map(handles.map((h) => [h.id, h]));
    const result = await compressToTarget(map, sequence, target);
    const name = `pdf-toolkit-compressed-${new Date().toISOString().slice(0, 19).replaceAll(":", "")}.pdf`;
    downloadPdf(result.bytes, name);
    const vars = { size: humanBytes(result.bytes.length), target: humanBytes(target), name };
    const note = metadataNote(exportMetadataReport(map, sequence));
    toast(
      `${t(lang, result.lossless && result.fits ? "compressedLossless" : result.fits ? "compressedInfo" : "compressedTooBig", vars)}\n${note}`,
      !result.fits,
      7000,
    );
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
  } finally {
    el.btnCompress.disabled = false;
    el.btnCompress.textContent = label ?? t(lang, "compress");
  }
}

function removeFile(id: string): void {
  const target = handles.find((h) => h.id === id);
  handles = handles.filter((h) => h.id !== id);
  sequence = removeFiles(sequence, new Set([id]));
  selection = new Set([...selection].filter((k) => !k.startsWith(`${id}:`)));
  void renderer.destroy(id);
  renderAll();
  if (target) toast(t(lang, "removedInfo", { name: target.name }));
}

// ---------- wiring ----------
function wire(): void {
  el.btnChoose.addEventListener("click", () => el.fileInput.click());
  el.fileInput.addEventListener("change", () => {
    void handleFiles(el.fileInput.files ?? []);
    el.fileInput.value = "";
  });
  el.btnSamples.addEventListener("click", () => void loadSamples());
  el.btnStageConfirm.addEventListener("click", () => void confirmStagedImages());
  el.btnStageCancel.addEventListener("click", () => {
    clearStage();
    renderAll();
  });
  el.btnStageSort.addEventListener("click", () => {
    pendingImages = sortByName(pendingImages.map((p) => ({ ...p, name: p.file.name })))
      .map(({ file, url }) => ({ file, url }));
    renderStage();
  });

  for (const zone of [el.dropzone, document]) {
    zone.addEventListener("dragover", (e) => {
      e.preventDefault();
      el.dropzone.classList.add("dragover");
    });
  }
  el.dropzone.addEventListener("dragleave", () => el.dropzone.classList.remove("dragover"));
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    el.dropzone.classList.remove("dragover");
    if (e.dataTransfer?.files.length) void handleFiles(e.dataTransfer.files);
  });

  el.btnRangeApply.addEventListener("click", actRange);
  el.rangeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      actRange();
    }
  });
  el.btnAll.addEventListener("click", () => {
    selection = new Set(sequence.map(keyOf));
    renderGrid();
    renderStatus();
  });
  el.btnNone.addEventListener("click", () => {
    clearSelection();
    renderGrid();
    renderStatus();
  });

  el.btnExtract.addEventListener("click", actExtract);
  el.btnDelete.addEventListener("click", actDelete);
  el.btnRotl.addEventListener("click", () => actRotate(-90));
  el.btnRotr.addEventListener("click", () => actRotate(90));
  el.btnReset.addEventListener("click", actReset);
  el.btnExport.addEventListener("click", () => void actExport());
  el.btnCompress.addEventListener("click", () => void actCompress());

  el.btnLang.addEventListener("click", () => {
    lang = lang === "en" ? "ja" : "en";
    localStorage.setItem("lpt.lang", lang);
    applyI18n();
  });
  const nextTheme = initTheme();
  el.btnTheme.addEventListener("click", () => cycleTheme(nextTheme()));
}

function main(): void {
  wire();
  applyI18n();
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => undefined);
  }
}

main();
