import { describe, it, expect } from "vitest";
import {
  drawReducer,
  initialDrawState,
  normalizeBox,
  boundingBox,
  shapesInMarquee,
  offsetShape,
  isSelectable,
  reflowBindings,
  bindAt,
  nearestBindableId,
  nearestEdgeBindableId,
  attachAt,
  OVERLAP_DEPTH,
  penSeedAt,
  distToSeg,
  PEN_MERGE_DIST,
  isDoodleGid,
  DOODLE_GID_PREFIX,
  groupActionFor,
  rootUnitKeyOf,
  growthOrigin,
  sideAnchor,
  migrateLabels,
  reflowAttachments,
  containedIds,
  moveClusterIds,
  clusterWeight,
  toClusterVariant,
  paintOrder,
  clonePastedShapes,
  toDoc,
  toSession,
  canUndo,
  canRedo,
  stepStroke,
  sizeSlotOf,
  slotTargetStep,
  fontForStroke,
  strokeForFont,
  dashFor,
  CONTRAST_INK,
  isContrastInk,
  NO_STROKE,
  isNoStroke,
  strokeColumnOf,
  INK_COLORS,
  HUE_FAMILIES,
  HUE_PRIORITY,
  visibleHueFamilies,
  resolveFeatures,
  MAX_PALETTE,
  SHAPE_TOOLS,
  SHAPE_VARIANTS,
  diamondPoints,
  clusterOf as shapeClusterOf,
  variantOf,
  baseShades,
  pastelShades,
  SHADES,
  BASE_SHADE,
  GRAYS,
  familyOf,
  shadeIndexOf,
  hexLum,
  isEnclosed,
  paintsFill,
  fillAt,
  cloneShape,
  seedNodes,
  nodesOf,
  flattenNodes,
  pathPolygon,
  pathData,
  normalizeNodes,
  pointInPolygon,
  isBox,
  isDistorted,
  CIRCLE_KAPPA,
  layerOf,
  selectionLayer,
  LAYER_SLOTS,
  selectionStrokes,
  selectionFills,
  contrastSolidOver,
  textBgBox,
  CONTRAST_DARK,
  CONTRAST_BRIGHT,
  type DrawFeatures,
  type DrawSession,
  type DrawState,
  type BoxShape,
  type PathNode,
  type TextShape,
  type Shape,
  type FreehandShape,
  type Attach,
} from "./drawModel.ts";
import { lineWidth } from "./textMetrics.ts";

const box = (id: string, over: Partial<BoxShape> = {}): BoxShape => ({
  id,
  type: "rect",
  stroke: "#000",
  strokeWidth: 3,
  x: 10,
  y: 10,
  width: 40,
  height: 30,
  ...over,
});

const text = (id: string, over: Partial<TextShape> = {}): TextShape => ({
  id,
  type: "text",
  stroke: "#000",
  strokeWidth: 3,
  x: 5,
  y: 5,
  text: "hi",
  fontSize: 18,
  ...over,
});

const seeded = (shapes: Shape[]): DrawState => initialDrawState({ shapes, width: 400, height: 300 });

describe("secret size ladder (stepStroke / sizeSlotOf / fontForStroke)", () => {
  it("steps the full ladder one rung per press, clamped at the secret ends", () => {
    // Up from default 3 all the way past the visible top.
    const up: number[] = [];
    let w = 3;
    for (let i = 0; i < 7; i++) up.push((w = stepStroke(w, 1)));
    expect(up).toEqual([6, 10, 14, 20, 28, 28, 28]); // clamps at 28
    // Down past the visible bottom.
    const down: number[] = [];
    w = 6;
    for (let i = 0; i < 5; i++) down.push((w = stepStroke(w, -1)));
    expect(down).toEqual([3, 2, 1, 1, 1]); // clamps at 1
  });

  it("off-ladder legacy widths step from the nearest rung", () => {
    expect(stepStroke(4, 1)).toBe(6); // nearest 3 → up
    expect(stepStroke(5, -1)).toBe(3); // nearest 6 → down
    expect(stepStroke(12, 1)).toBe(14);
  });

  it("sizeSlotOf lights the nearest visible dot — secrets land on the extremes", () => {
    expect([1, 2, 3].map(sizeSlotOf)).toEqual([0, 0, 0]);
    expect(sizeSlotOf(6)).toBe(1);
    expect([10, 14, 20, 28].map(sizeSlotOf)).toEqual([2, 2, 2, 2]);
  });

  it("fontForStroke covers the secret rungs (text keeps sizing past S/M/L)", () => {
    expect(fontForStroke(1)).toBeLessThan(fontForStroke(3));
    expect(fontForStroke(28)).toBeGreaterThan(fontForStroke(10));
    expect(fontForStroke(7)).toBe(24); // off-ladder fallback unchanged
  });

  it("strokeForFont inverts fontForStroke (a selected text lands on its dot)", () => {
    for (const w of [1, 2, 3, 6, 10, 14, 20, 28]) expect(strokeForFont(fontForStroke(w))).toBe(w);
    expect(strokeForFont(30)).toBe(6); // off-ladder font → nearest rung (28)
  });

  it("slotTargetStep — absolute dots in the normal zone, relative in the extended zone, mid always resets", () => {
    // Mid: absolute reset from anywhere.
    for (const step of [-3, -1, 0, 1, 4]) expect(slotTargetStep(step, 1)).toBe(0);
    // Normal zone: the extremes are absolute selectors…
    expect(slotTargetStep(0, 2)).toBe(1); // fresh (natural) → large
    expect(slotTargetStep(0, 0)).toBe(-1); // fresh → small
    expect(slotTargetStep(1, 0)).toBe(-1); // "if we are large, we become small"
    expect(slotTargetStep(-1, 2)).toBe(1); // …and symmetrically small → large
    // …and re-pressing the extreme you're at enters the extended zone.
    expect(slotTargetStep(1, 2)).toBe(2);
    expect(slotTargetStep(3, 2)).toBe(4); // keeps growing
    expect(slotTargetStep(-1, 0)).toBe(-2);
    // Extended zone: the OPPOSITE extreme is one step back in, not absolute.
    expect(slotTargetStep(2, 0)).toBe(1); // "above large → only step downstairs once"
    expect(slotTargetStep(5, 0)).toBe(4);
    expect(slotTargetStep(-2, 2)).toBe(-1);
    expect(slotTargetStep(-4, 2)).toBe(-3);
  });
});

describe("drawReducer — draw gesture", () => {
  it("draws a rect and (from the cursor base) auto-selects it, one history entry", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "setTool", tool: "select" }); // cursor base → snap back auto-selects
    s = drawReducer(s, { type: "setTool", tool: "rect" });
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 60, y: 50 } });
    s = drawReducer(s, { type: "endDraw" });
    expect(s.shapes).toHaveLength(1);
    expect(s.shapes[0]).toMatchObject({ id: "r1", width: 50, height: 40 });
    expect(s.selectedIds).toEqual(["r1"]);
    expect(s.tool).toBe("select"); // snapped back to the cursor
    expect(s.draftId).toBeNull();
    expect(s.past).toHaveLength(1);
  });

  it("normalizes a box dragged up-and-left at commit", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { x: 100, y: 100, width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 40, y: 30 } });
    s = drawReducer(s, { type: "endDraw" });
    expect(s.shapes[0]).toMatchObject({ x: 40, y: 30, width: 60, height: 70 });
  });

  it("discards a degenerate click-without-drag (no shape, no history)", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { width: 0, height: 0 }) });
    s = drawReducer(s, { type: "endDraw" });
    expect(s.shapes).toHaveLength(0);
    expect(s.past).toHaveLength(0);
  });

  it("accumulates freehand points then commits", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0] } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 5, y: 5 } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 9, y: 2 } });
    s = drawReducer(s, { type: "endDraw" });
    const pen = s.shapes[0];
    expect(pen.type === "pen" && pen.points).toEqual([0, 0, 5, 5, 9, 2]);
    expect(s.past).toHaveLength(1);
  });

  it("a pen TAP commits a dot (epsilon segment) — a pencil touch marks, undoably", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [100, 100] } });
    s = drawReducer(s, { type: "endDraw", minSize: 2 });
    const pen = s.shapes[0];
    expect(pen?.type === "pen" && pen.points).toEqual([100, 100, 100.001, 100]);
    expect(s.past).toHaveLength(1);
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes).toHaveLength(0);
  });

  it("zoomed out, a sub-threshold pen micro-scribble collapses to the dot too", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [100, 100] } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 102, y: 101 } });
    s = drawReducer(s, { type: "endDraw", minSize: 8 }); // deep zoom-out: 2 screen px ≫ 2 model px
    const pen = s.shapes[0];
    expect(pen?.type === "pen" && pen.points).toEqual([100, 100, 100.001, 100]);
  });
});

describe("drawReducer — move gesture (single + group)", () => {
  it("translates one shape, single history entry", () => {
    let s = seeded([box("r1")]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["r1"], dx: 15, dy: -5 });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes[0]).toMatchObject({ x: 25, y: 5 });
    expect(s.past).toHaveLength(1);
  });

  it("translates a whole multi-selection together, one history entry", () => {
    let s = seeded([box("r1"), box("r2", { x: 100, y: 100 })]);
    s = drawReducer(s, { type: "select", ids: ["r1", "r2"] });
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["r1", "r2"], dx: 10, dy: 10 });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes[0]).toMatchObject({ x: 20, y: 20 });
    expect(s.shapes[1]).toMatchObject({ x: 110, y: 110 });
    expect(s.past).toHaveLength(1);
  });

  it("records no history for a gesture that changed nothing", () => {
    let s = seeded([box("r1")]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.past).toHaveLength(0);
  });

  it("translates line points, not x/y", () => {
    let s = seeded([{ id: "l1", type: "arrow", stroke: "#000", strokeWidth: 3, points: [0, 0, 10, 10] }]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["l1"], dx: 5, dy: 7 });
    s = drawReducer(s, { type: "endGesture" });
    const l = s.shapes[0];
    expect(l.type === "arrow" && l.points).toEqual([5, 7, 15, 17]);
  });

  it("resizes via patchShape", () => {
    let s = seeded([box("r1")]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "patchShape", id: "r1", patch: { width: 80, height: 60 } });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes[0]).toMatchObject({ width: 80, height: 60 });
    expect(s.past).toHaveLength(1);
  });
});

describe("drawReducer — tool classes (persistent vs one-use snap-back)", () => {
  it("picking a selectable tool updates baseTool; a shape tool does not", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "setTool", tool: "pen" });
    expect(s.baseTool).toBe("pen");
    s = drawReducer(s, { type: "setTool", tool: "rect" });
    expect(s.tool).toBe("rect");
    expect(s.baseTool).toBe("pen"); // unchanged by a one-use tool
    s = drawReducer(s, { type: "setTool", tool: "select" });
    expect(s.baseTool).toBe("select");
  });

  it("a one-use shape snaps back to baseTool=select and auto-selects the shape", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "setTool", tool: "select" }); // baseTool = select
    s = drawReducer(s, { type: "setTool", tool: "rect" });
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 60, y: 50 } });
    s = drawReducer(s, { type: "endDraw" });
    expect(s.tool).toBe("select"); // snapped back
    expect(s.selectedIds).toEqual(["r1"]); // auto-selected (we returned to cursor)
  });

  it("a one-use shape snaps back to baseTool=pen with NO lingering selection", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "setTool", tool: "pen" }); // baseTool = pen
    s = drawReducer(s, { type: "setTool", tool: "rect" });
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 60, y: 50 } });
    s = drawReducer(s, { type: "endDraw" });
    expect(s.tool).toBe("pen"); // stayed in the pen base
    expect(s.selectedIds).toEqual([]); // no selection in pen mode
  });

  it("pen is persistent — drawing a stroke keeps the pen tool", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "setTool", tool: "pen" });
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0] } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 5, y: 5 } });
    s = drawReducer(s, { type: "endDraw" });
    expect(s.tool).toBe("pen");
  });

  it("isSelectable is true only for cursor + pen", () => {
    expect([isSelectable("select"), isSelectable("pen")]).toEqual([true, true]);
    expect([isSelectable("rect"), isSelectable("eraser"), isSelectable("text")]).toEqual([false, false, false]);
  });
});

describe("drawReducer — selection", () => {
  it("select replaces, toggleSelect adds/removes", () => {
    let s = seeded([box("r1"), box("r2")]);
    s = drawReducer(s, { type: "select", ids: ["r1"] });
    expect(s.selectedIds).toEqual(["r1"]);
    s = drawReducer(s, { type: "toggleSelect", id: "r2" });
    expect(s.selectedIds).toEqual(["r1", "r2"]);
    s = drawReducer(s, { type: "toggleSelect", id: "r1" });
    expect(s.selectedIds).toEqual(["r2"]);
  });

  it("resizeCanvas sets the logical canvas size (blank fills its container)", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "resizeCanvas", width: 1000, height: 620 });
    expect(s).toMatchObject({ width: 1000, height: 620 });
  });

  it("resizeCanvasCentered grows from center — shifts content AND history by half the delta", () => {
    let s = seeded([box("r1", { x: 100, y: 100, width: 20, height: 20 })]); // 400x300
    s = drawReducer(s, { type: "select", ids: ["r1"] });
    s = drawReducer(s, { type: "setColor", color: "#ff0000" }); // one history entry (pre-color)
    s = drawReducer(s, { type: "resizeCanvasCentered", width: 500, height: 340 }); // +100 w, +40 h
    expect(s).toMatchObject({ width: 500, height: 340 });
    expect(s.shapes[0]).toMatchObject({ x: 150, y: 120 }); // shifted +50, +20
    expect((s.past[s.past.length - 1][0] as BoxShape).x).toBe(150); // history shifted too
  });

  it("switching off select clears the selection", () => {
    let s = seeded([box("r1")]);
    s = drawReducer(s, { type: "select", ids: ["r1"] });
    s = drawReducer(s, { type: "setTool", tool: "pen" });
    expect(s.selectedIds).toEqual([]);
  });

  it("recolors ALL selected shapes as one undoable edit", () => {
    let s = seeded([box("r1"), box("r2")]);
    s = drawReducer(s, { type: "select", ids: ["r1", "r2"] });
    s = drawReducer(s, { type: "setColor", color: "#ff0000" });
    expect(s.shapes.every((sh) => sh.stroke === "#ff0000")).toBe(true);
    expect(s.color).toBe("#ff0000");
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.every((sh) => sh.stroke === "#000")).toBe(true);
  });

  it("recolors + resizes the in-progress draft mid-draw, without a history entry", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0] } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 5, y: 5 } });
    s = drawReducer(s, { type: "setColor", color: "#ff0000" });
    expect(s.shapes[0].stroke).toBe("#ff0000");
    expect(s.color).toBe("#ff0000");
    s = drawReducer(s, { type: "setStrokeWidth", width: 10 });
    expect(s.shapes[0].strokeWidth).toBe(10);
    expect(s.past).toHaveLength(0); // mid-gesture: no discrete commits
    s = drawReducer(s, { type: "endDraw" });
    expect(s.shapes[0].stroke).toBe("#ff0000");
    expect(s.past).toHaveLength(1); // one entry for the whole stroke
  });

  it("setColor with nothing selected only changes the active color", () => {
    let s = seeded([box("r1")]);
    s = drawReducer(s, { type: "setColor", color: "#00ff00" });
    expect(s.shapes[0].stroke).toBe("#000");
    expect(s.color).toBe("#00ff00");
    expect(canUndo(s)).toBe(false);
  });

  it("deletes every selected shape and clears selection", () => {
    let s = seeded([box("r1"), box("r2"), box("r3")]);
    s = drawReducer(s, { type: "select", ids: ["r1", "r3"] });
    s = drawReducer(s, { type: "deleteSelected" });
    expect(s.shapes.map((sh) => sh.id)).toEqual(["r2"]);
    expect(s.selectedIds).toEqual([]);
  });

  it("deleteShapes removes by id (eraser) and drops them from selection", () => {
    let s = seeded([box("r1"), box("r2")]);
    s = drawReducer(s, { type: "select", ids: ["r1", "r2"] });
    s = drawReducer(s, { type: "deleteShapes", ids: ["r1"] });
    expect(s.shapes.map((sh) => sh.id)).toEqual(["r2"]);
    expect(s.selectedIds).toEqual(["r2"]);
    // erasing a non-existent id is a no-op (no history churn)
    const before = s.past.length;
    s = drawReducer(s, { type: "deleteShapes", ids: ["nope"] });
    expect(s.past.length).toBe(before);
  });
});

describe("fills — setFill / enclosure / fillAt / contrast resolve", () => {
  // A closed-ish hand loop: square path whose end lands near its start.
  const loop = [0, 0, 100, 0, 100, 100, 0, 100, 2, 6];

  it("setFill fills the selection (fillable types only) as one undoable edit + sets the pref", () => {
    let s = seeded([
      box("r1"),
      { id: "l1", type: "line", stroke: "#000", strokeWidth: 3, points: [0, 0, 50, 50] } as Shape,
    ]);
    s = drawReducer(s, { type: "select", ids: ["r1", "l1"] });
    s = drawReducer(s, { type: "setFill", fill: "#f5a623" });
    expect(s.shapes.find((sh) => sh.id === "r1")).toMatchObject({ fill: "#f5a623" });
    expect("fill" in s.shapes.find((sh) => sh.id === "l1")!).toBe(false); // segments have no interior
    expect(s.fill).toBe("#f5a623");
    s = drawReducer(s, { type: "undo" });
    expect("fill" in s.shapes.find((sh) => sh.id === "r1")!).toBe(false);
  });

  it("setFill null STRIPS the field (docs stay slim), nothing selected sets only the pref", () => {
    let s = seeded([box("r1", { fill: "#30a46c" })]);
    s = drawReducer(s, { type: "select", ids: ["r1"] });
    s = drawReducer(s, { type: "setFill", fill: null });
    expect("fill" in s.shapes[0]).toBe(false);
    s = drawReducer(s, { type: "select", ids: [] });
    s = drawReducer(s, { type: "setFill", fill: "#3b82f6" });
    expect("fill" in s.shapes[0]).toBe(false);
    expect(s.fill).toBe("#3b82f6");
  });

  it("refills the in-progress draft live, without a history entry", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0] } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 5, y: 5 } });
    s = drawReducer(s, { type: "setFill", fill: "#e5484d" });
    expect(s.shapes[0]).toMatchObject({ fill: "#e5484d" });
    expect(s.past).toHaveLength(0);
  });

  it("isEnclosed: a loop that lands near its start closes; open strokes and long-gap scribbles don't", () => {
    expect(isEnclosed(loop)).toBe(true);
    expect(isEnclosed([0, 0, 100, 0, 200, 0])).toBe(false); // straight line
    expect(isEnclosed([0, 0, 10, 10])).toBe(false); // too few points
    // 1000-long path ending 100 away: over the capped tolerance.
    expect(isEnclosed([0, 0, 500, 0, 500, 500, 100, 0])).toBe(false);
  });

  it("paintsFill: pen fills only while enclosed; segments/images never", () => {
    expect(paintsFill(box("r", { fill: "#e5484d" }))).toBe(true);
    expect(paintsFill(box("r"))).toBe(false);
    expect(paintsFill({ id: "p", type: "pen", stroke: "#000", strokeWidth: 3, points: loop, fill: "#e5484d" } as Shape)).toBe(true);
    expect(paintsFill({ id: "p", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0, 80, 0], fill: "#e5484d" } as Shape)).toBe(false);
    expect(paintsFill({ id: "l", type: "line", stroke: "#000", strokeWidth: 3, points: [0, 0, 9, 9] } as Shape)).toBe(false);
  });

  it("fillAt: topmost fill wins; ellipse corners miss; text bg spans the padded block", () => {
    const under = box("under", { x: 0, y: 0, width: 200, height: 200, fill: "#30a46c" });
    const over = box("over", { x: 50, y: 50, width: 60, height: 60, fill: "#e5484d" });
    expect(fillAt([under, over], 80, 80)).toBe("#e5484d");
    expect(fillAt([under, over], 10, 10)).toBe("#30a46c");
    expect(fillAt([under, over], 300, 300)).toBeNull();
    // Ellipse: bbox corner is OUTSIDE the curve → the fill below shows through.
    const ell = box("e", { type: "ellipse", x: 50, y: 50, width: 60, height: 60, fill: "#3b82f6" });
    expect(fillAt([under, ell], 52, 52)).toBe("#30a46c");
    expect(fillAt([under, ell], 80, 80)).toBe("#3b82f6");
    // Text bg: the PADDED block is the painted area.
    const t = text("t", { x: 100, y: 100, fontSize: 18, text: "hi", fill: "#f5a623" });
    const bg = textBgBox(t);
    expect(fillAt([t], bg.x + 1, bg.y + 1)).toBe("#f5a623");
    expect(fillAt([t], bg.x - 2, bg.y - 2)).toBeNull();
    // Enclosed doodle: point-in-polygon, not bbox.
    const pen = { id: "p", type: "pen", stroke: "#000", strokeWidth: 3, points: loop, fill: "#8267c1" } as Shape;
    expect(fillAt([pen], 50, 50)).toBe("#8267c1");
    expect(fillAt([pen], -10, 50)).toBeNull();
  });

  it("fillAt limit: only fills BELOW the reference shape count — its own fill and any covering it from above are foreground, not backdrop", () => {
    const under = box("under", { x: 0, y: 0, width: 200, height: 200, fill: "#f5a623" });
    const mid = box("mid", { x: 50, y: 50, width: 60, height: 60, fill: "#8267c1" });
    const above = box("above", { x: 40, y: 40, width: 100, height: 100, fill: "#30a46c" });
    expect(fillAt([under, mid, above], 80, 80)).toBe("#30a46c"); // no limit → topmost anywhere
    expect(fillAt([under, mid, above], 80, 80, "mid")).toBe("#f5a623"); // own AND the green above are skipped
    expect(fillAt([under, mid, above], 80, 80, "under")).toBeNull(); // bottom shape → bare paper
    expect(fillAt([under, mid], 80, 80, "unknown-id")).toBe("#8267c1"); // absent id → whole list (a draft floats on top)
  });

  it("contrastSolidOver: dark ink on light fills, bright on dark fills / bare paper", () => {
    expect(contrastSolidOver("#f5a623")).toBe(CONTRAST_DARK); // amber is light
    expect(contrastSolidOver("#e5484d")).toBe(CONTRAST_BRIGHT); // red is dark enough
    expect(contrastSolidOver(null)).toBe(CONTRAST_BRIGHT); // bare dark paper
    expect(contrastSolidOver("#ffffff")).toBe(CONTRAST_DARK);
  });
});

describe("color declaration — selectionStrokes / selectionFills / recolor / refill", () => {
  const red = "#e5484d";
  const blue = "#3b82f6";
  const green = "#30a46c";
  const image = (id: string, stroke = "#000"): Shape => ({
    id,
    type: "image",
    stroke,
    strokeWidth: 1,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    dataBase64: "",
    mediaType: "image/png",
  });

  it("selectionStrokes lists the distinct strokes of the selection — images excluded (their stroke never paints)", () => {
    const shapes = [box("r1", { stroke: red }), box("r2", { stroke: blue }), box("r3", { stroke: red }), image("i1", red)];
    expect(selectionStrokes(shapes, [])).toEqual([]);
    expect(selectionStrokes(shapes, ["r1", "r2", "r3", "i1"])).toEqual([red, blue]);
    expect(selectionStrokes(shapes, ["i1"])).toEqual([]); // image-only → nothing painted
  });

  it("selectionFills lists distinct fills of the fillable selection, none as null", () => {
    const shapes = [
      box("r1", { fill: red }),
      box("r2"),
      text("t1", { fill: red }),
      { id: "l1", type: "line", stroke: "#000", strokeWidth: 3, points: [0, 0, 9, 9] } as Shape,
    ];
    expect(selectionFills(shapes, ["r1", "r2", "t1", "l1"])).toEqual([red, null]);
    expect(selectionFills(shapes, ["l1"])).toEqual([]); // nothing fillable → empty declaration
  });

  it("recolor restrokes ONLY the matching color class within the selection — one undoable edit, pen pref untouched", () => {
    let s = seeded([
      box("r1", { stroke: red }),
      box("r2", { stroke: blue }),
      box("out", { stroke: red }), // same class, NOT selected — stays
    ]);
    s = drawReducer(s, { type: "select", ids: ["r1", "r2"] });
    const ink = s.color;
    s = drawReducer(s, { type: "recolor", from: red, to: green });
    expect(s.shapes.map((sh) => sh.stroke)).toEqual([green, blue, red]);
    expect(s.color).toBe(ink); // a declaration edit, not a pen pick
    expect(s.selectedIds).toEqual(["r1", "r2"]); // selection survives for further edits
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.map((sh) => sh.stroke)).toEqual([red, blue, red]);
  });

  it("recolor reaches grouped members (color edits are allowed on groups) but never images", () => {
    let s = seeded([box("g1", { stroke: red, groupPath: ["G"] }), box("g2", { stroke: blue, groupPath: ["G"] }), image("i1", red)]);
    s = drawReducer(s, { type: "select", ids: ["g1", "g2", "i1"] });
    s = drawReducer(s, { type: "recolor", from: red, to: green });
    expect(s.shapes.map((sh) => sh.stroke)).toEqual([green, blue, red]);
  });

  it("recolor no-ops without history churn: no selection, no match, or from === to", () => {
    let s = seeded([box("r1", { stroke: red })]);
    expect(drawReducer(s, { type: "recolor", from: red, to: green })).toBe(s); // no selection
    s = drawReducer(s, { type: "select", ids: ["r1"] });
    expect(drawReducer(s, { type: "recolor", from: blue, to: green })).toBe(s); // no match
    expect(drawReducer(s, { type: "recolor", from: red, to: red })).toBe(s); // self-drop
  });

  it("refill merges a fill class: none→c fills exactly the unfilled, c→none strips exactly that class", () => {
    let s = seeded([
      box("r1", { fill: red }),
      box("r2"),
      { id: "l1", type: "line", stroke: "#000", strokeWidth: 3, points: [0, 0, 9, 9] } as Shape,
    ]);
    const pref = s.fill;
    s = drawReducer(s, { type: "select", ids: ["r1", "r2", "l1"] });
    s = drawReducer(s, { type: "refill", from: null, to: green });
    expect(s.shapes.find((sh) => sh.id === "r2")).toMatchObject({ fill: green });
    expect(s.shapes.find((sh) => sh.id === "r1")).toMatchObject({ fill: red }); // other class untouched
    expect("fill" in s.shapes.find((sh) => sh.id === "l1")!).toBe(false); // segments can't fill
    s = drawReducer(s, { type: "refill", from: red, to: null });
    expect("fill" in s.shapes.find((sh) => sh.id === "r1")!).toBe(false); // stripped (docs stay slim)
    expect(s.shapes.find((sh) => sh.id === "r2")).toMatchObject({ fill: green }); // survives
    expect(s.past).toHaveLength(2); // two discrete refill commits (select doesn't push)
    expect(s.fill).toBe(pref); // ambient pref untouched
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.find((sh) => sh.id === "r1")).toMatchObject({ fill: red });
  });
});

describe("drawReducer — text size (S/M/L) via stroke slots", () => {
  it("stroke width sets fontSize on a selected TEXT (not strokeWidth)", () => {
    let s = seeded([text("t1", { fontSize: 18 })]);
    s = drawReducer(s, { type: "select", ids: ["t1"] });
    s = drawReducer(s, { type: "setStrokeWidth", width: 10 });
    const t = s.shapes[0] as TextShape;
    expect(t.fontSize).toBe(44); // fontForStroke(10)
    expect(s.strokeWidth).toBe(10);
  });
});

describe("legacy label migration — bound labels become free text shapes on load", () => {
  it("an area label becomes a centered text bonded to its old owner (and follows it)", () => {
    const s = initialDrawState({
      width: 400,
      height: 300,
      shapes: [box("r1", { x: 100, y: 100, width: 120, height: 80, label: "DB" })],
    });
    expect(s.shapes.find((sh) => sh.id === "r1")!.label).toBeUndefined();
    const t = s.shapes.find((sh) => sh.type === "text") as TextShape;
    expect(t.text).toBe("DB");
    expect(t.fontSize).toBe(26); // labelFont of a 120×80 box — the size it rendered at
    const b = boundingBox(t);
    expect(b.x + b.width / 2).toBeCloseTo(160); // centered where the label sat
    expect(b.y + b.height / 2).toBeCloseTo(140);
    expect(t.attach).toMatchObject({ id: "r1", kind: "box", ax: 0.5, ay: 0.5 });
    let s2 = drawReducer(s, { type: "beginGesture" });
    // Drag as the editor does: the move cluster expands to glued followers.
    s2 = drawReducer(s2, { type: "translateShapes", ids: moveClusterIds(s.shapes, ["r1"]), dx: 20, dy: 0 });
    s2 = drawReducer(s2, { type: "endGesture" });
    const t2 = s2.shapes.find((sh) => sh.type === "text") as TextShape;
    expect(t2.x).toBeCloseTo(t.x + 20); // the bond carries the caption along
  });

  it("a stroke chip label becomes a free text at the chip position (strokes aren't attach parents)", () => {
    const s = initialDrawState({
      width: 400,
      height: 300,
      shapes: [{ id: "l1", type: "line", stroke: "#e5484d", strokeWidth: 3, points: [40, 40, 140, 40], label: "wire" }],
    });
    expect(s.shapes.find((sh) => sh.id === "l1")!.label).toBeUndefined();
    const t = s.shapes.find((sh) => sh.type === "text") as TextShape;
    expect(t.text).toBe("wire");
    expect(t.fontSize).toBe(15); // the chip's fixed size
    const b = boundingBox(t);
    expect(b.x + b.width / 2).toBeCloseTo(90); // segment midpoint — where the chip hung
    expect(b.y + b.height / 2).toBeCloseTo(40);
    expect(t.attach).toBeUndefined();
  });

  it("label-free shape arrays pass through migrateLabels untouched (identity)", () => {
    const shapes: Shape[] = [box("r1"), text("t1")];
    expect(migrateLabels(shapes)).toBe(shapes);
  });
});

describe("drawReducer — marquee hit-test", () => {
  it("selects shapes whose bbox intersects the marquee", () => {
    const shapes: Shape[] = [box("r1", { x: 0, y: 0, width: 20, height: 20 }), box("r2", { x: 200, y: 200, width: 20, height: 20 })];
    expect(shapesInMarquee(shapes, { x: -5, y: -5, width: 40, height: 40 })).toEqual(["r1"]);
    expect(shapesInMarquee(shapes, { x: -5, y: -5, width: 300, height: 300 })).toEqual(["r1", "r2"]);
    expect(shapesInMarquee(shapes, { x: 50, y: 50, width: 20, height: 20 })).toEqual([]);
  });

  it("handles a marquee dragged up-left (negative extent)", () => {
    const shapes: Shape[] = [box("r1", { x: 0, y: 0, width: 20, height: 20 })];
    expect(shapesInMarquee(shapes, { x: 30, y: 30, width: -40, height: -40 })).toEqual(["r1"]);
  });
});

describe("drawReducer — clipboard (addShapes) + paste offset", () => {
  it("addShapes appends, selects the new ones, one history entry", () => {
    let s = seeded([box("r1")]);
    s = drawReducer(s, { type: "addShapes", shapes: [box("r2"), box("r3")] });
    expect(s.shapes.map((sh) => sh.id)).toEqual(["r1", "r2", "r3"]);
    expect(s.selectedIds).toEqual(["r2", "r3"]);
    expect(s.past).toHaveLength(1);
  });

  it("offsetShape shifts box x/y and segment points", () => {
    expect(offsetShape(box("r1"), 5, 5)).toMatchObject({ x: 15, y: 15 });
    const seg = offsetShape({ id: "l", type: "line", stroke: "#000", strokeWidth: 3, points: [0, 0, 10, 0] }, 4, 4);
    expect(seg.type === "line" && seg.points).toEqual([4, 4, 14, 4]);
  });
});

describe("drawReducer — text", () => {
  it("adds and edits text, each an undoable commit", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "addShapes", shapes: [text("t1", { text: "hi" })] });
    s = drawReducer(s, { type: "setText", id: "t1", text: "hello" });
    const t = s.shapes[0];
    expect(t.type === "text" && t.text).toBe("hello");
    expect(s.past).toHaveLength(2);
  });
});

describe("drawReducer — undo/redo", () => {
  it("undo restores prior shapes and redo re-applies; selection survives if the shape does", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 60, y: 50 } });
    s = drawReducer(s, { type: "endDraw" });
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes).toHaveLength(0);
    expect(s.selectedIds).toEqual([]);
    expect(canRedo(s)).toBe(true);
    s = drawReducer(s, { type: "redo" });
    expect(s.shapes).toHaveLength(1);
    expect(canRedo(s)).toBe(false);
  });

  it("a fresh commit clears the redo stack", () => {
    let s = seeded([box("r1")]);
    s = drawReducer(s, { type: "select", ids: ["r1"] });
    s = drawReducer(s, { type: "deleteSelected" });
    s = drawReducer(s, { type: "undo" });
    expect(canRedo(s)).toBe(true);
    s = drawReducer(s, { type: "select", ids: ["r1"] });
    s = drawReducer(s, { type: "setColor", color: "#123456" });
    expect(canRedo(s)).toBe(false);
  });

  it("undo is a no-op with empty history", () => {
    const s = initialDrawState();
    expect(drawReducer(s, { type: "undo" })).toBe(s);
  });
});

describe("bindings (arrow/line cling to shapes) + containment", () => {
  const arrow = (id: string, pts: [number, number, number, number], over: Partial<Shape> = {}): Shape =>
    ({ id, type: "arrow", stroke: "#fff", strokeWidth: 3, points: pts, ...over } as Shape);

  it("nearestBindableId finds a nearby area shape, not a far one", () => {
    const rect = box("r1", { x: 100, y: 100, width: 50, height: 50 });
    expect(nearestBindableId({ x: 160, y: 125 }, [rect], "a1")).toBe("r1"); // ~10px past the border
    expect(nearestBindableId({ x: 400, y: 400 }, [rect], "a1")).toBeUndefined();
  });

  it("bindAt captures the drawn point; reflow reproduces it unchanged", () => {
    const rect = box("r1", { x: 100, y: 100, width: 50, height: 50 }); // center (125,125)
    // endpoint (160,125), other endpoint to the right at (300,125)
    const b = bindAt({ x: 160, y: 125 }, { x: 300, y: 125 }, [rect], "a1")!;
    expect(b.id).toBe("r1");
    const a = arrow("a1", [300, 125, 160, 125], { bindEnd: b });
    const out = reflowBindings([rect, a]);
    const seg = out.find((s) => s.id === "a1") as Shape & { points: number[] };
    expect(seg.points[2]).toBeCloseTo(160); // stays exactly where drawn
    expect(seg.points[3]).toBeCloseTo(125);
  });

  it("the bound endpoint ROTATES around the shape when the other end swings", () => {
    const rect = box("r1", { x: 100, y: 100, width: 50, height: 50 }); // center (125,125)
    // drawn: endpoint at (160,125) — to the RIGHT of the rect — other end at (300,125).
    const b = bindAt({ x: 160, y: 125 }, { x: 300, y: 125 }, [rect], "a1")!;
    // now the other end swings to directly ABOVE (125,-100); the bound endpoint
    // should rotate to the TOP of the rect (~x=125, y<125), not stay on the right.
    const a = arrow("a1", [125, -100, 0, 0], { bindEnd: b });
    const seg = reflowBindings([rect, a]).find((s) => s.id === "a1") as Shape & { points: number[] };
    expect(seg.points[2]).toBeCloseTo(125); // rotated to the top (x back to center)
    expect(seg.points[3]).toBeCloseTo(90); // 125 - 35 radius, above the center
  });

  it("reflowBindings drops a binding whose target no longer exists", () => {
    const out = reflowBindings([arrow("a1", [200, 200, 150, 150], { bindEnd: { id: "gone", angle: 0, gap: 10 } })]);
    expect((out[0] as Shape & { bindEnd?: unknown }).bindEnd).toBeUndefined();
  });

  it("a bound endpoint clings to a RECTANGLE's border (not a circular path) as it rotates", () => {
    // Non-square rect so a rect border differs clearly from a circle/ellipse.
    const rect = box("r1", { x: 0, y: 0, width: 200, height: 40 }); // center (100,20), hx=100 hy=20
    // draw the endpoint just past the right edge (205,20): on-border + tiny gap.
    const b = bindAt({ x: 205, y: 20 }, { x: 400, y: 20 }, [rect], "a1")!; // gap ≈ 5
    // swing the other end straight DOWN → endpoint should drop to the BOTTOM edge
    // (y ≈ 20 + 20 + gap = ~45), a rect-edge distance, not the ~105 a circle would give.
    const a = arrow("a1", [100, 400, 0, 0], { bindEnd: b });
    const seg = reflowBindings([rect, a]).find((s) => s.id === "a1") as Shape & { points: number[] };
    expect(seg.points[2]).toBeCloseTo(100); // straight below center
    expect(seg.points[3]).toBeCloseTo(45); // bottom edge (20 + hy 20) + gap 5 — NOT ~105
  });

  it("moving the bound shape drags the endpoint along (translation preserves the spot)", () => {
    const rect = box("r1", { x: 100, y: 100, width: 50, height: 50 });
    const b = bindAt({ x: 160, y: 125 }, { x: 300, y: 125 }, [rect], "a1")!;
    let s = seeded([box("r1", { x: 100, y: 100, width: 50, height: 50 }), arrow("a1", [300, 125, 160, 125], { bindEnd: b })]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["r1"], dx: 100, dy: 0 });
    s = drawReducer(s, { type: "endGesture" });
    const seg = s.shapes.find((x) => x.id === "a1") as Shape & { points: number[] };
    // rect center now (225,125); the free other end is still at 300 (to the right),
    // so the endpoint keeps its +35 right offset → 225+35 = 260.
    expect(seg.points[2]).toBeCloseTo(260);
  });

  it("moveEndpoint re-aims one end: rebinds onto a new shape, unbinds in empty space, one undo step", () => {
    const r1 = box("r1", { x: 100, y: 100, width: 50, height: 50 });
    const r2 = box("r2", { x: 400, y: 100, width: 50, height: 50 });
    const b = bindAt({ x: 160, y: 125 }, { x: 300, y: 125 }, [r1], "a1")!;
    const a = arrow("a1", [300, 125, 160, 125], { bindEnd: b });
    const pts = (st: DrawState) => (st.shapes.find((x) => x.id === "a1") as Shape & { points: number[]; bindStart?: { id: string }; bindEnd?: { id: string } });
    let s = seeded([r1, r2, a]);
    s = drawReducer(s, { type: "beginGesture" });
    // Drag the bound END off r1 onto r2 — it binds to r2 and stays under the pointer.
    s = drawReducer(s, { type: "moveEndpoint", id: "a1", end: "end", x: 420, y: 160 });
    expect(pts(s).bindEnd?.id).toBe("r2");
    expect(pts(s).points).toEqual([300, 125, expect.closeTo(420), expect.closeTo(160)]);
    // …then on into empty space: unbound, and moving r1 never snaps it back.
    s = drawReducer(s, { type: "moveEndpoint", id: "a1", end: "end", x: 250, y: 300 });
    s = drawReducer(s, { type: "endGesture" });
    expect(pts(s).bindEnd).toBeUndefined();
    s = drawReducer(s, { type: "translateShapes", ids: ["r1"], dx: 5, dy: 0 });
    expect(pts(s).points).toEqual([300, 125, 250, 300]);
    // The START end binds onto r1 with the other end untouched.
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "moveEndpoint", id: "a1", end: "start", x: 110, y: 110 });
    s = drawReducer(s, { type: "endGesture" });
    expect(pts(s).bindStart?.id).toBe("r1");
    expect(pts(s).points).toEqual([expect.closeTo(110), expect.closeTo(110), 250, 300]);
    // Each handle drag is one undo step: two undos restore the original binding.
    s = drawReducer(drawReducer(s, { type: "undo" }), { type: "undo" });
    expect(pts(s).points).toEqual([300, 125, 160, 125]);
    expect(pts(s).bindEnd?.id).toBe("r1");
  });

  it("containedIds returns shapes fully inside a container (area shapes only)", () => {
    const big = box("big", { x: 0, y: 0, width: 200, height: 200 });
    const small = box("small", { x: 20, y: 20, width: 30, height: 30 });
    const outside = box("out", { x: 300, y: 300, width: 10, height: 10 });
    expect(containedIds([big, small, outside], ["big"])).toEqual(["small"]);
    expect(containedIds([big, small, outside], ["small"])).toEqual([]); // small contains nothing
  });
});

describe("shape-to-shape attachment", () => {
  const attachOf = (sh: Shape) => (sh as Shape & { attach?: { kind: string; ax?: number; ay?: number; dx?: number } }).attach;

  it("attachAt (explicit) binds an edge-touching rect (box anchor on the near side), not a centered-inside one; auto never binds by proximity", () => {
    const parent = box("p", { x: 0, y: 0, width: 100, height: 100 });
    const rightChild = box("c", { x: 100, y: 40, width: 20, height: 20 }); // touching the right edge, v-centered
    expect(attachAt(rightChild, [parent], 1, true)).toEqual({ id: "p", kind: "box", ax: 1, ay: 0.5, dx: 10, dy: 0, explicit: true });
    expect(attachAt(rightChild, [parent])).toBeUndefined(); // touching alone never glues
    const insideChild = box("c2", { x: 40, y: 40, width: 20, height: 20 }); // centered inside → resting, not attached
    expect(attachAt(insideChild, [parent], 1, true)).toBeUndefined();
  });

  it("attachAt detects a child sitting just INSIDE a parent's edge (edge proximity, not center band)", () => {
    const parent = box("p", { x: 0, y: 0, width: 200, height: 100 });
    // right edge at 180, near the parent's right (200); center 165 is only rx=0.83 — a
    // wider child near the edge that the old center-band (>0.8 of *center*) would miss.
    const insideRight = box("c", { x: 150, y: 42, width: 30, height: 16 });
    expect(attachAt(insideRight, [parent], 1, true)).toMatchObject({ id: "p", kind: "box", ax: 1 });
    // genuinely centered inside → no attach (plain containment)
    const centered = box("c2", { x: 90, y: 42, width: 20, height: 16 });
    expect(attachAt(centered, [parent], 1, true)).toBeUndefined();
  });

  it("a shape resting DEEP inside a large parent is not attached (mere containment, no bind/highlight)", () => {
    const parent = box("p", { x: 0, y: 0, width: 600, height: 400 }); // large
    // 100px in from the left/top edges — well clear of any border. The old
    // parent-proportional band (25% = 150px) wrongly pinned this to the left edge.
    const resting = box("c", { x: 100, y: 100, width: 40, height: 40 });
    expect(attachAt(resting, [parent], 1, true)).toBeUndefined();
    // still binds when actually dragged snug against a border (within near-touch)
    const snug = box("c2", { x: 10, y: 180, width: 40, height: 40 }); // left edge 10px from parent left
    expect(attachAt(snug, [parent], 1, true)).toMatchObject({ id: "p", kind: "box", ax: 0 });
  });

  it("nearestEdgeBindableId glows near a border but NOT the deep interior (box-tool hover)", () => {
    const p = box("p", { x: 0, y: 0, width: 400, height: 300 });
    expect(nearestEdgeBindableId({ x: 200, y: 150 }, [p], "")).toBeUndefined(); // dead center → no glow
    expect(nearestEdgeBindableId({ x: 8, y: 150 }, [p], "")).toBe("p"); // 8px inside the left border → glow
    expect(nearestEdgeBindableId({ x: -10, y: 150 }, [p], "")).toBe("p"); // 10px outside → glow
    expect(nearestEdgeBindableId({ x: -40, y: 150 }, [p], "")).toBeUndefined(); // well outside → no glow
    // contrast: the interior-inclusive predicate DOES glow at the center
    expect(nearestBindableId({ x: 200, y: 150 }, [p], "")).toBe("p");
  });

  it("sideAnchor classifies a zero-size point-box to the hugged edge(s) — the hover preview's edge picker", () => {
    const p = { x: 100, y: 100, width: 200, height: 100 }; // 100..300 × 100..200
    const pt = (x: number, y: number) => ({ x, y, width: 0, height: 0 });
    expect(sideAnchor(pt(295, 150), p)).toEqual({ ax: 1, ay: 0.5 }); // 5px inside the right edge
    expect(sideAnchor(pt(310, 105), p)).toEqual({ ax: 1, ay: 0 }); // outside, hugging the top-right corner
    expect(sideAnchor(pt(200, 195), p)).toEqual({ ax: 0.5, ay: 1 }); // hugging the bottom, centered horizontally
    expect(sideAnchor(pt(200, 150), p)).toEqual({ ax: 0.5, ay: 0.5 }); // dead center — unpinned
  });

  it("attachAt uses a radial anchor for an ellipse parent", () => {
    const ell = { id: "e", type: "ellipse", stroke: "#fff", strokeWidth: 3, x: 0, y: 0, width: 100, height: 100 } as Shape;
    const child = box("c", { x: 100, y: 40, width: 20, height: 20 }); // right of the ellipse
    const a = attachAt(child, [ell], 1, true) as { kind: string; angle: number };
    expect(a.kind).toBe("radial");
    expect(a.angle).toBeCloseTo(0); // to the right of center
  });

  it("a ⌘-dropped right-attached child follows the parent on MOVE — via the cluster", () => {
    // NEW LAW (§2.2): followers ride by INCLUSION in the translated ids (the view
    // passes moveClusterIds), not by attachment reflow.
    let s = seeded([box("p", { x: 0, y: 0, width: 100, height: 100 }), box("c", { x: 100, y: 40, width: 20, height: 20 })]);
    s = drawReducer(s, { type: "reattach", ids: ["c"], explicitAttach: true }); // ⌘-attach c to p's right side
    expect(attachOf(s.shapes.find((x) => x.id === "c")!)).toMatchObject({ id: "p", ax: 1 });
    s = drawReducer(s, { type: "beginGesture" });
    const ids = moveClusterIds(s.shapes, ["p"]);
    expect(new Set(ids)).toEqual(new Set(["p", "c"]));
    s = drawReducer(s, { type: "translateShapes", ids, dx: 50, dy: 0 });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes.find((x) => x.id === "c")).toMatchObject({ x: 150 }); // followed +50
  });

  it("reflowAttachments makes a right-attached child follow the parent's RIGHT RESIZE", () => {
    let s = seeded([box("p", { x: 0, y: 0, width: 100, height: 100 }), box("c", { x: 100, y: 40, width: 20, height: 20 })]);
    s = drawReducer(s, { type: "reattach", ids: ["c"], explicitAttach: true });
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "patchShape", id: "p", patch: { width: 200 } }); // grow the right edge
    s = drawReducer(s, { type: "endGesture" });
    // child center was at x=110 (parent.right 100 + gap 10); now parent.right=200 → child center 210 → x=200
    expect(s.shapes.find((x) => x.id === "c")).toMatchObject({ x: 200 });
  });

  it("resize drags ATTACHED-inside children with the edge, but leaves contained-not-attached ones in place", () => {
    const parent = box("p", { x: 0, y: 0, width: 100, height: 100 });
    // attached just INSIDE the right edge (center 87.5,50), pinned to the right side
    const attachedInside = { ...box("a", { x: 80, y: 42.5, width: 15, height: 15 }), attach: { id: "p", kind: "box", ax: 1, ay: 0.5, dx: -12.5, dy: 0 } } as Shape;
    // resting in the CENTER, no attachment
    const restingCenter = box("c", { x: 42, y: 42, width: 16, height: 16 });
    let s = seeded([parent, attachedInside, restingCenter]);
    s = drawReducer(s, { type: "patchShape", id: "p", patch: { width: 200 } }); // grow the right edge 100 → 200
    // attached child follows the right edge (new right 200 + gap -12.5 → center 187.5 → x 180)
    expect(s.shapes.find((x) => x.id === "a")).toMatchObject({ x: 180 });
    // contained-not-attached stays put
    expect(s.shapes.find((x) => x.id === "c")).toMatchObject({ x: 42, y: 42 });
  });

  it("a box drawn edge-to-edge with a shape attaches to it only with ⌘ held as the draw finishes", () => {
    const draw = (explicitAttach?: boolean) => {
      let s = seeded([box("p", { x: 0, y: 0, width: 100, height: 100 })]);
      s = drawReducer(s, { type: "setTool", tool: "rect" });
      s = drawReducer(s, { type: "beginDraw", shape: { id: "d", type: "rect", stroke: "#fff", strokeWidth: 3, x: 100, y: 40, width: 0, height: 0 } });
      s = drawReducer(s, { type: "updateDraw", point: { x: 122, y: 62 } }); // right edge of parent
      s = drawReducer(s, { type: "endDraw", explicitAttach });
      return (s.shapes.find((x) => x.id === "d") as Shape & { attach?: Attach }).attach;
    };
    expect(draw()).toBeUndefined();
    expect(draw(true)).toMatchObject({ id: "p", ax: 1, explicit: true });
  });

  it("reflowAttachments drops an attachment whose parent is gone", () => {
    const out = reflowAttachments(
      [{ ...box("c"), attach: { id: "gone", kind: "box", ax: 1, ay: 0.5, dx: 0, dy: 0 } } as Shape],
      new Set()
    );
    expect(attachOf(out[0])).toBeUndefined();
  });
});

describe("bond-aware text growth (a bound text grows AWAY from its glued edge)", () => {
  const shapeOf = (s: DrawState, id: string) => s.shapes.find((x) => x.id === id)!;

  it("growthOrigin: the glued edge pins per axis — seam side from the offset sign, center bond pins the center", () => {
    // Text ABOVE a parent (bond at the top seam, text outside) → bottom pinned.
    expect(growthOrigin({ id: "p", kind: "box", ax: 0.5, ay: 0, dx: -7, dy: -10 })).toEqual({ gx: 0, gy: 1 });
    // Corner bond, text up-right of the parent's top-right → left + bottom pinned.
    expect(growthOrigin({ id: "p", kind: "box", ax: 1, ay: 0, dx: 9, dy: -10 })).toEqual({ gx: 0, gy: 1 });
    // Centered caption (pure-center containment bond) → grows symmetrically.
    expect(growthOrigin({ id: "p", kind: "box", ax: 0.5, ay: 0.5, dx: 0, dy: 0 })).toEqual({ gx: 0.5, gy: 0.5 });
    // Radial above the pole: bottom pinned, sideways symmetric (the bond centers on the ray).
    expect(growthOrigin({ id: "e", kind: "radial", angle: -Math.PI / 2, gap: 20 })).toEqual({ gx: 0.5, gy: 1 });
    // Unbound → today's top-left growth.
    expect(growthOrigin(undefined)).toEqual({ gx: 0, gy: 0 });
  });

  it("setText on a bottom-glued text grows UP (bottom edge pinned) and lifts a chip bound to its top", () => {
    const parent = box("p", { x: 0, y: 100, width: 100, height: 50 });
    // "a" @10 → block 5.56×10; box y∈[85,95], bottom 5 above the parent's top seam.
    const t = { ...text("t", { x: 40, y: 85, fontSize: 10, text: "a" }), attach: { id: "p", kind: "box", ax: 0.5, ay: 0, dx: -7.2, dy: -10 } } as Shape;
    // A chip riding the TEXT's top seam from above (its follower).
    const c = { ...box("c", { x: 40, y: 70, width: 10, height: 10 }), attach: { id: "t", kind: "box", ax: 0.5, ay: 0, dx: 2.2, dy: -10 } } as Shape;
    let s = seeded([parent, t, c]);
    s = drawReducer(s, { type: "setText", id: "t", text: "a\na\na" }); // 10 → 30 tall
    expect(shapeOf(s, "t")).toMatchObject({ y: 65 }); // bottom stays 95 (65 + 30)
    expect(shapeOf(s, "c")).toMatchObject({ y: 50 }); // lifted by the same 20
    expect(shapeOf(s, "p")).toMatchObject({ y: 100 }); // the parent never moves
  });

  it("setText on a top-glued text (below the parent) keeps y and pushes a follower under it DOWN", () => {
    const parent = box("p", { x: 0, y: 0, width: 100, height: 50 });
    const t = { ...text("t", { x: 40, y: 55, fontSize: 10, text: "a" }), attach: { id: "p", kind: "box", ax: 0.5, ay: 1, dx: -7.2, dy: 10 } } as Shape;
    const f = { ...box("f", { x: 40, y: 73, width: 10, height: 10 }), attach: { id: "t", kind: "box", ax: 0.5, ay: 1, dx: 2.2, dy: 13 } } as Shape;
    let s = seeded([parent, t, f]);
    s = drawReducer(s, { type: "setText", id: "t", text: "a\na\na" });
    expect(shapeOf(s, "t")).toMatchObject({ y: 55 }); // top glued — grows down as before
    expect(shapeOf(s, "f")).toMatchObject({ y: 93 }); // rides the bottom seam down 20
  });

  it("a centered caption grows symmetrically — its center never drifts", () => {
    const parent = box("p", { x: 0, y: 0, width: 100, height: 100 });
    // "a" @10 measures as an 8×10 BLOCK (min-box floor) — center it at (50,50).
    const t = { ...text("t", { x: 46, y: 45, fontSize: 10, text: "a" }), attach: { id: "p", kind: "box", ax: 0.5, ay: 0.5, dx: 0, dy: 0 } } as Shape;
    let s = seeded([parent, t]);
    s = drawReducer(s, { type: "setText", id: "t", text: "aaa\na\na" }); // 16.68×30
    const grown = shapeOf(s, "t") as TextShape;
    expect(grown.x + lineWidth("aaa", 10) / 2).toBeCloseTo(50, 1);
    expect(grown.y + 15).toBeCloseTo(50, 1);
  });

  it("an unbound text still grows down — but a follower attached to its bottom seam rides the growth", () => {
    const t = text("t", { x: 5, y: 5, fontSize: 10, text: "a" });
    const f = { ...box("f", { x: 5, y: 23, width: 10, height: 10 }), attach: { id: "t", kind: "box", ax: 0.5, ay: 1, dx: 2.2, dy: 13 } } as Shape;
    let s = seeded([t, f]);
    s = drawReducer(s, { type: "setText", id: "t", text: "a\na" });
    expect(shapeOf(s, "t")).toMatchObject({ y: 5 });
    expect(shapeOf(s, "f")).toMatchObject({ y: 33 }); // bottom seam moved 10 down
  });

  it("radial: a text above an ellipse keeps its border gap (bottom edge pinned)", () => {
    const ell = box("e", { x: 0, y: 100, width: 100, height: 60 }); // center (50,130), semi-minor 30
    const t = { ...text("t", { x: 47.22, y: 75, fontSize: 10, text: "a" }), attach: { id: "e", kind: "radial", angle: -Math.PI / 2, gap: 20 } } as Shape;
    let s = seeded([{ ...ell, type: "ellipse" } as Shape, t]);
    s = drawReducer(s, { type: "setText", id: "t", text: "a\na\na" });
    const grown = shapeOf(s, "t") as TextShape;
    expect(grown.y).toBeCloseTo(55, 1); // bottom stays at 85 (55 + 30)
  });

  it("setStrokeWidth (the font-size slots) grows a bottom-glued text upward and lifts its follower", () => {
    const parent = box("p", { x: 0, y: 100, width: 100, height: 50 });
    const t = { ...text("t", { x: 40, y: 85, fontSize: 10, text: "a" }), attach: { id: "p", kind: "box", ax: 0.5, ay: 0, dx: -7.2, dy: -10 } } as Shape;
    const c = { ...box("c", { x: 40, y: 70, width: 10, height: 10 }), attach: { id: "t", kind: "box", ax: 0.5, ay: 0, dx: 2.2, dy: -10 } } as Shape;
    let s = seeded([parent, t, c]);
    s = drawReducer(s, { type: "select", ids: ["t"] });
    s = drawReducer(s, { type: "setStrokeWidth", width: 2 }); // fontSize 10 → 14, one line → Δh 4
    expect(shapeOf(s, "t")).toMatchObject({ y: 81, fontSize: 14 }); // bottom stays 95
    expect(shapeOf(s, "c")).toMatchObject({ y: 66 }); // lifted 4
  });
});

describe("image crop", () => {
  const imageShape = (over: Partial<Shape> = {}): Shape =>
    ({ id: "i1", type: "image", stroke: "#000", strokeWidth: 1, x: 0, y: 0, width: 200, height: 200, dataBase64: "x", mediaType: "image/png", ...over } as Shape);

  it("cropImage sets the display box + source crop; undo reverts to the full image", () => {
    let s = seeded([imageShape()]);
    s = drawReducer(s, { type: "cropImage", id: "i1", box: { x: 10, y: 10, width: 100, height: 100 }, crop: { x: 20, y: 20, width: 100, height: 100 } });
    expect(s.shapes[0]).toMatchObject({ x: 10, y: 10, width: 100, height: 100, crop: { x: 20, y: 20, width: 100, height: 100 } });
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes[0]).toMatchObject({ x: 0, y: 0, width: 200, height: 200 });
    expect((s.shapes[0] as Shape & { crop?: unknown }).crop).toBeUndefined();
  });

  it("cropImage with no crop uncrops (clears it)", () => {
    let s = seeded([imageShape({ crop: { x: 20, y: 20, width: 50, height: 50 } })]);
    s = drawReducer(s, { type: "cropImage", id: "i1", box: { x: 0, y: 0, width: 200, height: 200 }, crop: undefined });
    expect((s.shapes[0] as Shape & { crop?: unknown }).crop).toBeUndefined();
  });
});

describe("helpers", () => {
  it("normalizeBox fixes negative extent", () => {
    expect(normalizeBox(box("x", { x: 100, y: 100, width: -60, height: -40 }))).toMatchObject({ x: 40, y: 60, width: 60, height: 40 });
  });

  it("boundingBox covers each shape kind", () => {
    expect(boundingBox(box("r", { x: 5, y: 5, width: 10, height: 20 }))).toMatchObject({ x: 5, y: 5, width: 10, height: 20 });
    expect(boundingBox({ id: "l", type: "line", stroke: "#000", strokeWidth: 3, points: [0, 30, 40, 0] })).toMatchObject({ x: 0, y: 0, width: 40, height: 30 });
    expect(boundingBox({ id: "p", type: "pen", stroke: "#000", strokeWidth: 3, points: [10, 10, 20, 40] })).toMatchObject({ x: 10, y: 10, width: 10, height: 30 });
  });

  it("toDoc deep-clones shapes (no aliasing into live state)", () => {
    const s = seeded([box("r1")]);
    const doc = toDoc(s);
    (doc.shapes[0] as BoxShape).x = 999;
    expect((s.shapes[0] as BoxShape).x).toBe(10);
  });

  it("initialDrawState defaults to the adaptive ink and always opens in pen", () => {
    expect(initialDrawState(undefined, { color: "#abcdef" }).color).toBe("#abcdef");
    expect(initialDrawState().color).toBe(CONTRAST_INK);
    expect(isContrastInk(initialDrawState().color)).toBe(true);
    expect(isContrastInk("#e5484d")).toBe(false);
    expect(initialDrawState({ shapes: [box("r1")], width: 1, height: 1 }).tool).toBe("pen");
    expect(initialDrawState().tool).toBe("pen");
    expect(initialDrawState().baseTool).toBe("pen");
  });
});

// ── Move propagation (moveClusterIds): ⌘-followers, overlap riders, contents ──────
// An EXPLICIT (⌘) edge, the only stored kind that drags; `auto` = legacy/unflagged.
const att = (id: string): Attach => ({ id, kind: "box", ax: 1, ay: 0.5, dx: 0, dy: 0, explicit: true });
const auto = (id: string): Attach => ({ id, kind: "box", ax: 1, ay: 0.5, dx: 0, dy: 0 });
const clusterOf = (shapes: Shape[], seeds: string[]) => new Set(moveClusterIds(shapes, seeds));
// square box of a given side, placed on the y=0 row (far apart → no overlap/containment)
const sq = (id: string, x: number, side: number, over: Partial<BoxShape> = {}): BoxShape =>
  box(id, { x, y: 0, width: side, height: side, ...over });

describe("moveClusterIds — ⌘-followers follow, overlap rides, contents ride", () => {
  it("1. ⌘-follow is DIRECTED and size-blind: dragging a target brings its followers (chain), a follower never pulls", () => {
    const L = sq("L", 0, 200);
    const M = sq("M", 300, 100, { attach: att("L") }); // M follows L
    const S = sq("S", 500, 40, { attach: att("M") }); // S follows M
    expect(clusterOf([L, M, S], ["L"])).toEqual(new Set(["L", "M", "S"]));
    expect(clusterOf([L, M, S], ["M"])).toEqual(new Set(["M", "S"]));
    expect(clusterOf([L, M, S], ["S"])).toEqual(new Set(["S"]));
    // A BIG follower of a small target still follows it; grabbing the big one leaves the target.
    const t = sq("t", 0, 20);
    const B = sq("B", 100, 300, { attach: att("t") });
    expect(clusterOf([t, B], ["t"])).toEqual(new Set(["t", "B"]));
    expect(clusterOf([t, B], ["B"])).toEqual(new Set(["B"]));
  });

  it("2. AUTO (legacy, unflagged) stored edges never drag, and drop on their holder's next drop", () => {
    const L = sq("L", 0, 200);
    const S = sq("S", 200, 40, { attach: auto("L") }); // touching L's right edge
    expect(clusterOf([L, S], ["L"])).toEqual(new Set(["L"]));
    let s = drawReducer(seeded([L, S]), { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["S"], dx: 2, dy: 0 }); // still touching
    s = drawReducer(s, { type: "reattach", ids: ["S"] });
    expect(s.shapes.find((x) => x.id === "S")!.attach).toBeUndefined();
  });

  it("3. two IDENTICAL stacked shapes are separable (equal box ≠ contained, equal weight never rides)", () => {
    const A = box("A", { x: 50, y: 50, width: 120, height: 90 });
    const B = box("B", { x: 50, y: 50, width: 120, height: 90 }); // exact overlay
    expect(containedIds([A, B], ["A"])).toEqual([]); // proper containment only
    expect(containedIds([A, B], ["B"])).toEqual([]);
    expect(clusterOf([A, B], ["A"])).toEqual(new Set(["A"]));
    expect(clusterOf([A, B], ["B"])).toEqual(new Set(["B"]));
    // A strictly smaller shape inside still rides (real containment unchanged).
    const S = box("S", { x: 60, y: 60, width: 40, height: 40 });
    expect(new Set(containedIds([A, S], ["A"]))).toEqual(new Set(["S"]));
  });

  it("4. multi-seed union — a selected big shape moves even beside a tiny seed", () => {
    const L = sq("L", 0, 200);
    const M = sq("M", 300, 100, { attach: att("L") });
    const S = sq("S", 600, 40); // tiny, isolated
    expect(clusterOf([L, M, S], ["S"])).toEqual(new Set(["S"]));
    expect(clusterOf([L, M, S], ["S", "L"])).toEqual(new Set(["S", "L", "M"]));
  });

  it("5. contained (and contained-of-contained) ride, and so do their ⌘-followers", () => {
    const P = box("P", { x: 0, y: 0, width: 200, height: 200 });
    const Q = box("Q", { x: 20, y: 20, width: 100, height: 100 }); // inside P
    const T = box("T", { x: 30, y: 30, width: 20, height: 20 }); // inside Q (& P)
    const F = box("F", { x: 300, y: 20, width: 400, height: 400, attach: att("Q") }); // big, outside P, follows Q
    expect(clusterOf([P, Q, T, F], ["P"])).toEqual(new Set(["P", "Q", "T", "F"]));
  });

  it("6. massless scribble encircling a rect rides it by geometry; grabbing it drags only itself", () => {
    const R = box("R", { x: 100, y: 100, width: 50, height: 50 }); // 2500
    const scribble: Shape = { id: "sc", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0, 300, 0, 300, 300, 0, 300, 0, 0] };
    expect(clusterWeight(scribble)).toBe(0); // massless
    expect(clusterOf([R, scribble], ["R"])).toEqual(new Set(["R", "sc"]));
    expect(clusterOf([R, scribble], ["sc"])).toEqual(new Set(["sc"]));
  });

  // A stroke is judged by its INK, not its bounding box: one whose box spans a
  // card it never touches stays put; one crossing it rides.
  it.each([
    ["a long diagonal past it", [0, 0, 400, 400], false],
    ["an L-bracket around its corner", [280, 0, 400, 0, 400, 100], false],
    ["a stroke grazing its corner", [355, 0, 405, 50], false],
    ["a stroke crossing it", [250, 40, 420, 40], true],
    ["an open U around it (3 sides)", [290, 0, 290, 80, 390, 80, 390, 0], false],
  ] as const)("6a. a pen stroke — %s — rides the card by its ink, not its box", (_, points, rides) => {
    const card = box("card", { x: 300, y: 20, width: 80, height: 40 });
    const pen: Shape = { id: "p", type: "pen", stroke: "#000", strokeWidth: 3, points: [...points] };
    expect(clusterOf([card, pen], ["card"]).has("p")).toBe(rides);
    // A manual group's stroke carries by its ink the same way (mass from the group).
    const g = (sh: Shape): Shape => ({ ...sh, groupPath: ["g"] });
    const dot = box("dot", { x: 0, y: 300, width: 400, height: 2, groupPath: ["g"] });
    expect(clusterOf([g(pen), dot, card], ["p"]).has("card")).toBe(rides);
  });

  it("6c. a ring rides only once everything it encircles moves: a frame around a list stays when one line leaves", () => {
    const lines = ["milk", "eggs and bread", "tea"].map((w, i) => text(`l${i}`, { x: 20, y: 20 + i * 18, text: w, fontSize: 18 }));
    const frame: Shape = { id: "F", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0, 300, 0, 300, 100, 0, 100, 0, 0] };
    for (const l of lines) expect(clusterOf([...lines, frame], [l.id])).toEqual(new Set([l.id]));
    expect(clusterOf([...lines, frame], lines.map((l) => l.id)).has("F")).toBe(true);
    // Snug: a frame whose top stroke runs along the first line, and a ring around
    // the middle line reaching into its neighbours — neither rides a line it crosses.
    const snug: Shape = { ...frame, id: "S", points: [10, 22, 300, 22, 300, 80, 10, 80, 10, 22] };
    expect(clusterOf([...lines, snug], ["l0"])).toEqual(new Set(["l0"]));
    const mid: Shape = { ...frame, id: "M", points: [10, 28, 200, 28, 200, 65, 10, 65, 10, 28] };
    for (const l of ["l0", "l2"]) expect(clusterOf([...lines, mid], [l])).toEqual(new Set([l]));
    expect(clusterOf([...lines, mid], ["l1"])).toEqual(new Set(["l1", "M"]));
    // A ring around a card AND the sticker riding it moves with the card.
    const card = box("card", { x: 20, y: 20, width: 200, height: 60 });
    const sticker = box("st", { x: 30, y: 30, width: 30, height: 30 });
    expect(clusterOf([frame, sticker, card], ["card"])).toEqual(new Set(["card", "st", "F"]));
  });

  it("6b. a ⌘-edge cycle terminates", () => {
    const A = box("A", { x: 0, y: 0, width: 100, height: 100, attach: att("B") });
    const B = box("B", { x: 300, y: 0, width: 100, height: 100, attach: att("A") });
    expect(clusterOf([A, B], ["A"])).toEqual(new Set(["A", "B"]));
  });

  // The person's list: ~25 separate, slightly misaligned text lines of different
  // widths, touching or overlapping by a few px — each must drag ALONE.
  it.each([
    [10, 0], [10, 4], [14, 0], [14, 4], [14, 6], [18, 0], [18, 4], [18, 6],
  ])("7. a stacked list of %ipx text lines overlapping by %ipx: every line drags alone", (fontSize, overlap) => {
    const words = ["-", "milk", "eggs and bread", "a much longer line of text", "x", "tea"];
    const lines = words.map((w, i) => text(`l${i}`, { x: 20 + (i % 2) * 3, y: i * (fontSize - overlap), text: w, fontSize }));
    for (const l of lines) expect(clusterOf(lines, [l.id])).toEqual(new Set([l.id]));
  });

  it("8. OVERLAP_DEPTH boundary: a lighter piece reaching ≥12px into a heavier one rides it; 11px doesn't", () => {
    expect(OVERLAP_DEPTH).toBe(12);
    const big = box("big", { x: 0, y: 0, width: 200, height: 40 });
    const at = (dy: number) => box("s", { x: 50, y: 40 - dy, width: 100, height: 40 });
    expect(clusterOf([big, at(11)], ["big"])).toEqual(new Set(["big"]));
    expect(clusterOf([big, at(13)], ["big"])).toEqual(new Set(["big", "s"]));
    expect(clusterOf([big, at(13)], ["s"])).toEqual(new Set(["s"])); // the lighter drags off alone
  });

  it("9. text over text: the bigger carries the smaller, equal sizes stay independent; a thin underline stroke rides", () => {
    const long = text("long", { x: 0, y: 0, text: "a long heading line", fontSize: 18 });
    const short = text("short", { x: 10, y: 4, text: "note", fontSize: 18 }); // deep on both axes
    const twin = text("twin", { x: 4, y: 6, text: "a long heading line", fontSize: 18 }); // same size
    const under: Shape = { id: "u", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 9, 80, 10] };
    expect(clusterOf([long, short], ["long"])).toEqual(new Set(["long", "short"]));
    expect(clusterOf([long, short], ["short"])).toEqual(new Set(["short"]));
    expect(clusterOf([long, twin], ["long"])).toEqual(new Set(["long"]));
    expect(clusterOf([long, under], ["long"])).toEqual(new Set(["long", "u"]));
  });

  it("10. a dragged follower leaves its ⌘-target behind even when it encloses it or a third piece overlaps both", () => {
    const F = box("F", { x: 0, y: 0, width: 300, height: 200, attach: att("T") }); // big follower
    const T = box("T", { x: 20, y: 20, width: 30, height: 30 }); // inside F
    const X = box("X", { x: 10, y: 10, width: 100, height: 100 }); // overlaps F and T, F > X > T
    expect(clusterOf([F, T, X], ["F"])).toEqual(new Set(["F", "X"]));
    expect(clusterOf([F, T, X], ["T"])).toEqual(new Set(["T", "F", "X"])); // the target still brings it (and its contents)
    // A selected frame holding the target still carries it when its follower is selected too.
    const C = box("C", { x: 0, y: 0, width: 200, height: 200 });
    const T2 = box("T2", { x: 50, y: 50, width: 40, height: 40 });
    const F2 = box("F2", { x: 300, y: 50, width: 40, height: 40, attach: att("T2") });
    expect(clusterOf([C, T2, F2], ["C", "F2"])).toEqual(new Set(["C", "T2", "F2"]));
    expect(clusterOf([C, T2, F2], ["F2"])).toEqual(new Set(["F2"]));
  });
});

describe("drawReducer — move freeze + reattach (crossing vs intra-cluster edges)", () => {
  const attachOf = (sh?: Shape) => (sh as (Shape & { attach?: Attach }) | undefined)?.attach;

  it("7. a stayer whose AUTO edge points INTO the moved set is frozen (not dragged)", () => {
    // X holds a legacy (unflagged) edge to M. Grabbing M drags only {M} — an auto
    // edge never drags — and the freeze must keep X put (reflow would yank it).
    const M = box("M", { x: 300, y: 0, width: 40, height: 40 });
    const X = box("X", { x: 0, y: 0, width: 200, height: 200, attach: auto("M") });
    let s = seeded([M, X]);
    s = drawReducer(s, { type: "beginGesture" });
    const ids = moveClusterIds(s.shapes, ["M"]);
    expect(new Set(ids)).toEqual(new Set(["M"])); // auto edge → not in the cluster
    s = drawReducer(s, { type: "translateShapes", ids, dx: 100, dy: 0 });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes.find((x) => x.id === "X")).toMatchObject({ x: 0, y: 0 }); // frozen
    expect(s.shapes.find((x) => x.id === "M")).toMatchObject({ x: 400 }); // moved +100
  });

  it("8. an intra-cluster edge is preserved through reattach (regression: latent bug #3)", () => {
    // Move a glued pair {p,c} rigidly, then reattach the moved set: c.attach must
    // survive (today it's dropped because candidates exclude the moved set).
    const p = box("p", { x: 0, y: 0, width: 100, height: 100 });
    const c = box("c", { x: 100, y: 40, width: 20, height: 20, attach: { id: "p", kind: "box", ax: 1, ay: 0.5, dx: 10, dy: 0, explicit: true } });
    let s = seeded([p, c]);
    s = drawReducer(s, { type: "beginGesture" });
    const ids = moveClusterIds(s.shapes, ["p"]); // {p,c}
    s = drawReducer(s, { type: "translateShapes", ids, dx: 200, dy: 0 });
    s = drawReducer(s, { type: "reattach", ids });
    s = drawReducer(s, { type: "endGesture" });
    expect(attachOf(s.shapes.find((x) => x.id === "c"))?.id).toBe("p"); // preserved
    expect(s.shapes.find((x) => x.id === "c")).toMatchObject({ x: 300 }); // rode along
  });

  it("9. a ⌘-follower dragged out of reach without the modifier detaches", () => {
    const L = box("L", { x: 0, y: 0, width: 100, height: 100 });
    const S: Shape = { ...box("S", { x: 100, y: 40, width: 20, height: 20 }), attach: { id: "L", kind: "box", ax: 1, ay: 0.5, dx: 10, dy: 0, explicit: true } } as Shape;
    let s = seeded([L, S]);
    s = drawReducer(s, { type: "beginGesture" });
    const ids = moveClusterIds(s.shapes, ["S"]); // {S} — a follower never pulls its target
    expect(new Set(ids)).toEqual(new Set(["S"]));
    s = drawReducer(s, { type: "translateShapes", ids, dx: 300, dy: 0 });
    s = drawReducer(s, { type: "reattach", ids });
    s = drawReducer(s, { type: "endGesture" });
    expect(attachOf(s.shapes.find((x) => x.id === "S"))).toBeUndefined(); // detached
    expect(s.shapes.find((x) => x.id === "L")).toMatchObject({ x: 0 }); // stayer unmoved
  });

  it("10. a stayer's stale edge is re-evaluated at drop (cleared when it abuts nothing)", () => {
    // X (heavy) is frozen while M departs; at drop X's stale edge to M is dropped.
    const M = box("M", { x: 300, y: 0, width: 40, height: 40 });
    const X = box("X", { x: 0, y: 0, width: 200, height: 200, attach: auto("M") });
    let s = seeded([M, X]);
    s = drawReducer(s, { type: "beginGesture" });
    const ids = moveClusterIds(s.shapes, ["M"]); // {M}
    s = drawReducer(s, { type: "translateShapes", ids, dx: 500, dy: 0 });
    s = drawReducer(s, { type: "reattach", ids });
    s = drawReducer(s, { type: "endGesture" });
    expect(attachOf(s.shapes.find((x) => x.id === "X"))).toBeUndefined(); // stale edge cleared
    expect(s.shapes.find((x) => x.id === "X")).toMatchObject({ x: 0 }); // never moved
  });

  it("11. sticky: a ⌘-follower re-dropped within reach WITHOUT the modifier stays attached, re-stamped", () => {
    const L = box("L", { x: 0, y: 0, width: 100, height: 100 });
    const S: Shape = { ...box("S", { x: 100, y: 40, width: 20, height: 20 }), attach: { id: "L", kind: "box", ax: 1, ay: 0.5, dx: 10, dy: 0, explicit: true } } as Shape;
    let s = seeded([L, S]);
    s = drawReducer(s, { type: "beginGesture" });
    const ids = moveClusterIds(s.shapes, ["S"]); // {S}
    s = drawReducer(s, { type: "translateShapes", ids, dx: 5, dy: 0 }); // still within ATTACH_DIST
    s = drawReducer(s, { type: "reattach", ids });
    s = drawReducer(s, { type: "endGesture" });
    expect(attachOf(s.shapes.find((x) => x.id === "S"))).toEqual({ id: "L", kind: "box", ax: 1, ay: 0.5, dx: 15, dy: 0, explicit: true });
  });

  it("11a. dropped touching a border: no attach without ⌘; with ⌘ only the GRABBED piece attaches (explicit), never a rider", () => {
    // B (grabbed) carries rider r (lying on it); both end up touching W's left edge.
    const W = box("W", { x: 200, y: 0, width: 100, height: 100 });
    const B = box("B", { x: 0, y: 0, width: 60, height: 100 });
    const r = box("r", { x: 30, y: 40, width: 30, height: 20 }); // inside B → rides
    const drop = (explicitAttach: boolean) => {
      let s = drawReducer(seeded([W, B, r]), { type: "beginGesture" });
      const ids = moveClusterIds(s.shapes, ["B"]);
      expect(new Set(ids)).toEqual(new Set(["B", "r"]));
      s = drawReducer(s, { type: "translateShapes", ids, dx: 135, dy: 0 }); // B's right edge at 195, 5px off W
      s = drawReducer(s, { type: "reattach", ids, seedIds: ["B"], explicitAttach });
      return drawReducer(s, { type: "endGesture" });
    };
    const plain = drop(false);
    expect(plain.shapes.map((x) => attachOf(x))).toEqual([undefined, undefined, undefined]);
    const glued = drop(true);
    expect(attachOf(glued.shapes.find((x) => x.id === "B"))).toMatchObject({ id: "W", ax: 0, explicit: true });
    expect(attachOf(glued.shapes.find((x) => x.id === "r"))).toBeUndefined();
    // …and now B FOLLOWS W, though B is the smaller.
    expect(clusterOf(glued.shapes, ["W"])).toEqual(new Set(["W", "B", "r"]));
  });
});

describe("drawReducer — direction-agnostic resize (commitResize / reflowChildrenTo / crop)", () => {
  const attachOf = (sh?: Shape) => (sh as (Shape & { attach?: Attach }) | undefined)?.attach;

  it("12. an in-edge child follows commitResize of its parent", () => {
    const P = box("P", { x: 0, y: 0, width: 100, height: 100 });
    const C = box("C", { x: 100, y: 40, width: 20, height: 20, attach: { id: "P", kind: "box", ax: 1, ay: 0.5, dx: 10, dy: 0 } });
    let s = seeded([P, C]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "P", patch: { width: 180 } });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes.find((x) => x.id === "C")).toMatchObject({ x: 180 }); // center 180+10=190
  });

  it("13. an OUT-edge neighbor follows resize — the 'attached-from-inside' repro", () => {
    // P.attach=C (edge stored the 'wrong way'): resizing P must STILL drag C.
    const P = box("P", { x: 0, y: 0, width: 100, height: 100, attach: { id: "C", kind: "box", ax: 0, ay: 0.5, dx: -50, dy: 0 } });
    const C = box("C", { x: 100, y: 40, width: 20, height: 20 });
    let s = seeded([P, C]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "P", patch: { width: 180 } });
    s = drawReducer(s, { type: "endGesture" });
    expect((s.shapes.find((x) => x.id === "C") as BoxShape).x).toBeCloseTo(180); // followed the moved edge
    expect(s.shapes.find((x) => x.id === "P")).toMatchObject({ x: 0, width: 180 }); // exactly the resize
  });

  it("14. commitResize never repositions the resized shape (no snap-back) + refreshes its anchor", () => {
    const N = box("N", { x: 0, y: 0, width: 100, height: 100 });
    const S = box("S", { x: 100, y: 40, width: 20, height: 20, attach: { id: "N", kind: "box", ax: 1, ay: 0.5, dx: 10, dy: 0, explicit: true } });
    let s = seeded([N, S]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "S", patch: { width: 40 } });
    s = drawReducer(s, { type: "endGesture" });
    const sNew = s.shapes.find((x) => x.id === "S")!;
    expect(sNew).toMatchObject({ x: 100, y: 40, width: 40 }); // EXACTLY the patch — no yank-back
    const a = attachOf(sNew)!;
    expect(a).toMatchObject({ id: "N", explicit: true }); // the refreshed edge keeps its kind
    expect(a.kind === "box" && a.dx).toBeCloseTo(20); // anchor consistent with the new geometry
  });

  it("15. shrinking a shape away from its neighbor drops the edge", () => {
    const N = box("N", { x: 0, y: 0, width: 200, height: 200 });
    // S is pinned to N's right edge but sits INSIDE N (so N is not edge-adjacent to
    // S → N won't chase); shrink S to N's dead center → the edge must drop.
    const S = box("S", { x: 170, y: 90, width: 20, height: 20, attach: { id: "N", kind: "box", ax: 1, ay: 0.5, dx: -20, dy: 0 } });
    let s = seeded([N, S]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "S", patch: { x: 90, y: 90, width: 20, height: 20 } });
    s = drawReducer(s, { type: "endGesture" });
    expect(attachOf(s.shapes.find((x) => x.id === "S"))).toBeUndefined(); // dropped
    expect(s.shapes.find((x) => x.id === "N")).toMatchObject({ x: 0, width: 200 }); // N never moved
  });

  it("16. resizing a container leaves a contained-not-attached shape in place", () => {
    const P = box("P", { x: 0, y: 0, width: 100, height: 100 });
    const C = box("C", { x: 42, y: 42, width: 16, height: 16 }); // centered inside, no attach
    let s = seeded([P, C]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "P", patch: { width: 200 } });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes.find((x) => x.id === "C")).toMatchObject({ x: 42, y: 42 });
  });

  it("17. the synthesized inverted anchor is never persisted (reflowChildrenTo & commitResize)", () => {
    const P = box("P", { x: 0, y: 0, width: 100, height: 100, attach: { id: "C", kind: "box", ax: 0, ay: 0.5, dx: -50, dy: 0 } });
    const C = box("C", { x: 100, y: 40, width: 20, height: 20 });
    let s = seeded([P, C]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "reflowChildrenTo", parentId: "P", box: { x: 0, y: 0, width: 180, height: 100 } });
    expect(attachOf(s.shapes.find((x) => x.id === "C"))).toBeUndefined(); // synthesis restored
    s = drawReducer(s, { type: "commitResize", id: "P", patch: { width: 180 } });
    s = drawReducer(s, { type: "endGesture" });
    expect(attachOf(s.shapes.find((x) => x.id === "C"))).toBeUndefined();
  });

  it("18. cropImage: an attached neighbor follows the new box; own anchor refreshed", () => {
    const I: Shape = {
      id: "I",
      type: "image",
      stroke: "#000",
      strokeWidth: 1,
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      dataBase64: "x",
      mediaType: "image/png",
      attach: { id: "R", kind: "box", ax: 0, ay: 0.5, dx: -100, dy: 0, explicit: true },
    } as Shape;
    const R = box("R", { x: 200, y: 40, width: 20, height: 20 });
    let s = seeded([I, R]);
    s = drawReducer(s, { type: "cropImage", id: "I", box: { x: 0, y: 0, width: 100, height: 100 }, crop: { x: 0, y: 0, width: 100, height: 100 } });
    expect((s.shapes.find((x) => x.id === "R") as BoxShape).x).toBeCloseTo(100); // R tracked the new right edge
    expect(attachOf(s.shapes.find((x) => x.id === "I"))?.id).toBe("R"); // own anchor refreshed
    expect((s.shapes.find((x) => x.id === "I") as Shape & { crop?: unknown }).crop).toBeTruthy();
  });

  it("18a. beginGesture→commitResize→endGesture = one history entry; undo restores both shapes", () => {
    const P = box("P", { x: 0, y: 0, width: 100, height: 100, attach: { id: "C", kind: "box", ax: 0, ay: 0.5, dx: -50, dy: 0 } });
    const C = box("C", { x: 100, y: 40, width: 20, height: 20 });
    let s = seeded([P, C]);
    const before = s.past.length;
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "P", patch: { width: 180 } });
    expect(s.past.length).toBe(before); // history-neutral
    s = drawReducer(s, { type: "endGesture" });
    expect(s.past.length).toBe(before + 1); // exactly one, from endGesture
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.find((x) => x.id === "P")).toMatchObject({ width: 100 }); // resized shape
    expect(s.shapes.find((x) => x.id === "C")).toMatchObject({ x: 100 }); // AND the followed neighbor
  });

  it("18b. commitResize on TEXT: neighbor follows the derived bbox; no snap-back", () => {
    const T = text("T", { x: 0, y: 0, text: "hello", fontSize: 20 });
    const R = box("R", { x: 60, y: 4, width: 16, height: 16, attach: { id: "T", kind: "box", ax: 1, ay: 0.5, dx: 8, dy: 0 } });
    let s = seeded([T, R]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "T", patch: { fontSize: 40 } });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes.find((x) => x.id === "T")).toMatchObject({ fontSize: 40, x: 0 }); // no snap-back
    // R's center rides T's (metric-true) right edge + dx(8) → x = edge + 8 - 8.
    expect((s.shapes.find((x) => x.id === "R") as BoxShape).x).toBeCloseTo(lineWidth("hello", 40));
  });

  it("18c. reflowChildrenTo converges — the neighbor's spot is frame-order-independent (D9)", () => {
    const mk = () => {
      const P = box("P", { x: 0, y: 0, width: 100, height: 100, attach: { id: "C", kind: "box", ax: 0, ay: 0.5, dx: -50, dy: 0 } });
      const C = box("C", { x: 100, y: 40, width: 20, height: 20 });
      return drawReducer(seeded([P, C]), { type: "beginGesture" });
    };
    const finalBox = { x: 0, y: 0, width: 200, height: 100 };
    let a = mk();
    a = drawReducer(a, { type: "reflowChildrenTo", parentId: "P", box: { x: 0, y: 0, width: 150, height: 100 } });
    a = drawReducer(a, { type: "reflowChildrenTo", parentId: "P", box: finalBox });
    let b = mk();
    b = drawReducer(b, { type: "reflowChildrenTo", parentId: "P", box: finalBox });
    const ca = a.shapes.find((x) => x.id === "C") as { x: number; y: number };
    const cb = b.shapes.find((x) => x.id === "C") as { x: number; y: number };
    expect(ca.x).toBeCloseTo(cb.x);
    expect(ca.y).toBeCloseTo(cb.y);
  });
});

describe("drawReducer — attach-on-create + paste glue", () => {
  const attachOf = (sh?: Shape) => (sh as (Shape & { attach?: Attach }) | undefined)?.attach;

  it("19. a pen stroke drawn just outside a shape edge attaches on release only with ⌘ held", () => {
    const draw = (explicitAttach?: boolean) => {
      let s = seeded([box("r", { x: 0, y: 0, width: 100, height: 100 })]);
      s = drawReducer(s, { type: "setTool", tool: "pen" });
      s = drawReducer(s, { type: "beginDraw", shape: { id: "pn", type: "pen", stroke: "#fff", strokeWidth: 3, points: [104, 20] } });
      s = drawReducer(s, { type: "extendFreehand", point: { x: 108, y: 50 } });
      s = drawReducer(s, { type: "extendFreehand", point: { x: 104, y: 80 } });
      return drawReducer(s, { type: "endDraw", explicitAttach });
    };
    const plain = draw();
    expect(attachOf(plain.shapes.find((x) => x.id === "pn"))).toBeUndefined();
    expect(new Set(moveClusterIds(plain.shapes, ["r"]))).toEqual(new Set(["r"])); // outside → independent
    const glued = draw(true);
    expect(attachOf(glued.shapes.find((x) => x.id === "pn"))).toMatchObject({ id: "r", explicit: true }); // r's right edge
    expect(new Set(moveClusterIds(glued.shapes, ["r"]))).toEqual(new Set(["r", "pn"])); // rect brings it
  });

  it("20. addShapes { detectAttach } bonds a text placed inside; an edge-adjacent one only with explicitAttach; off by default", () => {
    const p = box("p", { x: 0, y: 0, width: 100, height: 100 });
    // adjacent to p's right edge: no bond without ⌘, an explicit one with it
    let s = drawReducer(seeded([p]), { type: "addShapes", detectAttach: true, shapes: [text("adj", { x: 100, y: 44, text: "hi", fontSize: 18 })] });
    expect(attachOf(s.shapes.find((x) => x.id === "adj"))).toBeUndefined();
    s = drawReducer(seeded([p]), { type: "addShapes", detectAttach: true, explicitAttach: true, shapes: [text("adj", { x: 100, y: 44, text: "hi", fontSize: 18 })] });
    expect(attachOf(s.shapes.find((x) => x.id === "adj"))).toMatchObject({ id: "p", explicit: true });
    // centered inside + flag → TEXT center-anchors (typography: a caption keeps
    // its center offset through parent resizes; non-text stays containment-only)
    s = drawReducer(seeded([p]), { type: "addShapes", detectAttach: true, shapes: [text("mid", { x: 40, y: 44, text: "hi", fontSize: 18 })] });
    expect(attachOf(s.shapes.find((x) => x.id === "mid"))).toEqual({ id: "p", kind: "box", ax: 0.5, ay: 0.5, dx: expect.any(Number), dy: expect.any(Number) }); // auto (unflagged)
    // adjacent, WITHOUT the flag → never stamped
    s = drawReducer(seeded([p]), { type: "addShapes", shapes: [text("noflag", { x: 100, y: 44, text: "hi", fontSize: 18 })] });
    expect(attachOf(s.shapes.find((x) => x.id === "noflag"))).toBeUndefined();
  });

  it("21. paste (clonePastedShapes): intra-batch attach + binds remapped & kept; external edges dropped", () => {
    const P = box("P", { x: 0, y: 0, width: 100, height: 100 });
    const C = box("C", { x: 100, y: 40, width: 20, height: 20, attach: { id: "P", kind: "box", ax: 1, ay: 0.5, dx: 10, dy: 0, explicit: true } });
    const A: Shape = { id: "A", type: "arrow", stroke: "#fff", strokeWidth: 3, points: [200, 50, 100, 50], bindEnd: { id: "P", angle: 0, gap: 5 } };
    const E = box("E", { x: 400, y: 0, width: 20, height: 20, attach: { id: "outside", kind: "box", ax: 0, ay: 0.5, dx: 0, dy: 0 } });
    let n = 0;
    const out = clonePastedShapes([P, C, A, E], 16, 16, () => `new${n++}`);
    const [Pn, Cn, An, En] = out;
    expect(Pn.id).toBe("new0");
    expect(Pn).toMatchObject({ x: 16, y: 16 }); // translated by the offset
    expect(attachOf(Cn)).toMatchObject({ id: "new0", explicit: true }); // intra-batch attach remapped to the copy, kind kept
    expect((An as Shape & { bindEnd?: { id: string } }).bindEnd?.id).toBe("new0"); // bind remapped
    expect(attachOf(En)).toBeUndefined(); // external edge dropped, not re-detected
  });

  it("21a. pasting a copy at the paste offset does NOT glue it to its original (B1)", () => {
    const orig = box("orig", { x: 0, y: 0, width: 100, height: 100 });
    let n = 0;
    const [copy] = clonePastedShapes([orig], 16, 16, () => `copy${n++}`);
    expect(attachOf(copy)).toBeUndefined();
    expect(new Set(moveClusterIds([orig, copy], ["orig"]))).toEqual(new Set(["orig"])); // dragging orig leaves copy
  });

  it("21b. sequential addShapes without detectAttach never chains attaches (cascade)", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "addShapes", shapes: [box("a1", { x: 0, y: 0, width: 40, height: 40 })] });
    s = drawReducer(s, { type: "addShapes", shapes: [box("a2", { x: 12, y: 12, width: 40, height: 40 })] });
    s = drawReducer(s, { type: "addShapes", shapes: [box("a3", { x: 24, y: 24, width: 40, height: 40 })] });
    expect(s.shapes.every((sh) => !attachOf(sh))).toBe(true);
  });
});

// ── Paint order: images are a background layer; vector shapes always above ───────
const ids = (shapes: Shape[]) => paintOrder(shapes).map((s) => s.id);
const image = (id: string, over: Partial<Extract<Shape, { type: "image" }>> = {}): Shape => ({
  id, type: "image", stroke: "#000", strokeWidth: 1, x: 0, y: 0, width: 400, height: 300, dataBase64: "", mediaType: "image/png", ...over,
});

describe("paintOrder — unfilled marks above images, filled units size-sort", () => {
  it("a small UNFILLED rect paints above a big image (a stroke above a fill)", () => {
    const img = image("img", { width: 400, height: 300 });
    const small = box("r", { x: 20, y: 20, width: 40, height: 40 }); // no fill → stroke
    expect(ids([small, img])).toEqual(["img", "r"]); // rect on top whatever insertion order
    expect(ids([img, small])).toEqual(["img", "r"]);
  });

  it("even a LARGE UNFILLED rect stays above an image (strokes never sink under a fill)", () => {
    const img = image("img", { width: 100, height: 100 });
    const big = box("big", { width: 500, height: 500 }); // bigger, but unfilled → still a stroke
    expect(ids([img, big])).toEqual(["img", "big"]); // stroke still on top
    expect(ids([big, img])).toEqual(["img", "big"]);
  });

  it("UNFILLED shapes keep DRAW order (not size-sorted among themselves)", () => {
    const big = box("big", { width: 200, height: 200 });
    const small = box("small", { width: 30, height: 30 });
    expect(ids([big, small])).toEqual(["big", "small"]); // drawn big→small: small on top
    expect(ids([small, big])).toEqual(["small", "big"]); // drawn small→big: big on top
  });

  it("a stroke keeps draw order relative to other unfilled shapes (no forced top)", () => {
    const scribble: Shape = { id: "sc", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0, 500, 500] };
    const rect = box("rect", { width: 100, height: 100 });
    expect(ids([scribble, rect])).toEqual(["sc", "rect"]); // scribble drawn first → below
    expect(ids([rect, scribble])).toEqual(["rect", "sc"]);
  });

  it("FILLED shapes size-sort: the bigger occluder sinks, whatever insertion order", () => {
    const card = box("card", { width: 300, height: 200, fill: "#fdba74" });
    const badge = box("badge", { width: 40, height: 30, fill: "#f5a623" });
    expect(ids([badge, card])).toEqual(["card", "badge"]); // badge drawn FIRST still on top
    expect(ids([card, badge])).toEqual(["card", "badge"]);
  });

  it("a fill never swallows a stroke: unfilled marks paint above every filled unit", () => {
    const outline = box("outline", { width: 60, height: 60 }); // drawn first, no fill
    const scribble: Shape = { id: "sc", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0, 50, 50] };
    const card = box("card", { width: 400, height: 300, fill: "#fdba74" }); // drawn last, covers both
    expect(ids([outline, scribble, card])).toEqual(["card", "outline", "sc"]);
  });

  it("equal footprints keep insertion order (stable)", () => {
    const a = box("a", { width: 100, height: 100, fill: "#111" });
    const b = box("b", { x: 200, width: 100, height: 100, fill: "#222" });
    expect(ids([a, b])).toEqual(["a", "b"]);
    expect(ids([b, a])).toEqual(["b", "a"]);
  });

  it("a group stacks as ONE atom weighed by its FILLED members' union footprint", () => {
    const gid = "g1";
    // Group: a small filled chip + a giant unfilled outline (the outline must
    // not sink the group — footprint counts filled members only).
    const chip = box("chip", { width: 40, height: 30, fill: "#f5a623", groupPath: [gid] });
    const frame = box("frame", { width: 500, height: 400, groupPath: [gid] });
    const card = box("card", { width: 300, height: 200, fill: "#fdba74" }); // loose, bigger fill
    // Group members stay contiguous (insertion order within), above the card.
    expect(ids([chip, card, frame])).toEqual(["card", "chip", "frame"]);
    expect(ids([card, chip, frame])).toEqual(["card", "chip", "frame"]);
  });

  it("a fully unfilled group rides the top tier as one atom", () => {
    const gid = "g2";
    const m1 = box("m1", { width: 50, height: 50, groupPath: [gid] });
    const m2 = box("m2", { x: 100, width: 50, height: 50, groupPath: [gid] });
    const card = box("card", { width: 400, height: 300, fill: "#fdba74" });
    const loose = box("loose", { x: 200, width: 20, height: 20 });
    // card (filled tier) below; unfilled units in insertion order: m1's unit
    // formed first → both members precede the later loose outline.
    expect(ids([m1, card, loose, m2])).toEqual(["card", "m1", "m2", "loose"]);
  });

  it("fillAt follows paint order: adaptive ink reads the visually-top fill", () => {
    // Big amber card drawn LAST (insertion-top) but paint-BOTTOM; the small
    // filled badge paints above it. A point inside both must see the badge.
    const badge = box("badge", { x: 50, y: 50, width: 40, height: 40, fill: "#f5a623" });
    const card = box("card", { x: 0, y: 0, width: 300, height: 200, fill: "#fdba74" });
    expect(fillAt(paintOrder([badge, card]), 60, 60)).toBe("#f5a623");
    // limit walks paint order too: the card sees only what paints BELOW it — paper.
    expect(fillAt(paintOrder([badge, card]), 60, 60, "card")).toBe(null);
    // ...and the badge's ground is the card beneath it.
    expect(fillAt(paintOrder([badge, card]), 60, 60, "badge")).toBe("#fdba74");
  });

  it("within the image layer the larger image paints lower", () => {
    const bigImg = image("big", { width: 400, height: 400 });
    const smallImg = image("small", { width: 80, height: 80 });
    const rect = box("r", { width: 50, height: 50 });
    // both images below the rect; bigger image lowest.
    expect(ids([smallImg, rect, bigImg])).toEqual(["big", "small", "r"]);
  });

  it("does not mutate the input array (model keeps insertion order)", () => {
    const input = [box("a", { width: 20, height: 20 }), image("b", { width: 200, height: 200 })];
    const before = input.map((s) => s.id);
    paintOrder(input);
    expect(input.map((s) => s.id)).toEqual(before); // ["a","b"] unchanged
  });
});

// The explicit LAYER is the outer key of paint order: it overrides the whole
// fill/stroke/size law across layers, while each layer keeps that law internally.
describe("paintOrder — explicit layers override the z-law", () => {
  it("a lower layer sinks a stroke UNDER a fill it would normally top", () => {
    // An unfilled outline normally paints ABOVE a filled card; on layer -1 it goes under.
    const card = box("card", { width: 300, height: 200, fill: "#fdba74" }); // layer 0
    const mark = box("mark", { x: 10, y: 10, width: 30, height: 30, layer: -1 }); // stroke, forced below
    expect(ids([mark, card])).toEqual(["mark", "card"]);
    expect(ids([card, mark])).toEqual(["mark", "card"]);
  });

  it("a higher layer lifts a BIG fill above every layer-0 mark, stroke included", () => {
    const big = box("big", { width: 300, height: 200, fill: "#f00", layer: 1 }); // normally sinks
    const small = box("small", { x: 10, y: 10, width: 40, height: 40, fill: "#0f0" }); // layer 0
    const outline = box("outline", { width: 500, height: 500 }); // layer 0 stroke, normally topmost
    expect(ids([big, small, outline])).toEqual(["small", "outline", "big"]);
  });

  it("keeps today's fill/stroke/size law WITHIN a layer", () => {
    const card = box("card", { width: 300, height: 200, fill: "#fdba74", layer: 1 });
    const badge = box("badge", { width: 40, height: 30, fill: "#f5a623", layer: 1 });
    const mark = box("mark", { x: 5, y: 5, width: 20, height: 20, layer: 1 }); // stroke
    expect(ids([badge, card, mark])).toEqual(["card", "badge", "mark"]); // big fill, small fill, stroke
  });

  it("orders three bands back → front regardless of size or fill", () => {
    const back = image("back", { width: 20, height: 20, layer: -1 }); // tiny image, forced bottom
    const mid = box("mid", { width: 400, height: 400, fill: "#111" }); // huge fill, layer 0
    const front = box("front", { x: 5, y: 5, width: 10, height: 10, layer: 1 }); // tiny stroke, forced top
    expect(ids([mid, front, back])).toEqual(["back", "mid", "front"]);
  });

  it("defaults a shape with no layer to 0", () => {
    const a = box("a", { width: 100, height: 100, fill: "#111" }); // no layer → 0
    const b = box("b", { x: 200, width: 100, height: 100, fill: "#222", layer: 0 }); // explicit 0
    const up = box("up", { x: 400, width: 100, height: 100, fill: "#333", layer: 1 });
    expect(ids([a, b, up])).toEqual(["a", "b", "up"]); // a & b share band 0; up on top
  });

  it("a group rides ONE layer as a contiguous atom above a loose layer-0 fill", () => {
    const gid = "g";
    const m1 = box("m1", { width: 50, height: 50, groupPath: [gid], layer: 1 });
    const m2 = box("m2", { x: 100, width: 50, height: 50, groupPath: [gid], layer: 1 });
    const card = box("card", { width: 400, height: 300, fill: "#fdba74" }); // loose, layer 0
    expect(ids([m1, card, m2])).toEqual(["card", "m1", "m2"]);
  });

  it("a mixed-layer group rides its TOPMOST member's layer", () => {
    const gid = "g";
    const m1 = box("m1", { width: 50, height: 50, groupPath: [gid], layer: 0 });
    const m2 = box("m2", { x: 100, width: 50, height: 50, groupPath: [gid], layer: 1 });
    const front = box("front", { x: 5, y: 5, width: 10, height: 10, fill: "#111" }); // loose, layer 0
    expect(ids([m1, m2, front])).toEqual(["front", "m1", "m2"]); // unit layer = max(0,1) = 1
  });

  it("fillAt honors layers: a layer-1 fill is the ground for a stroke, not a buried layer-0 fill", () => {
    const under = box("under", { x: 0, y: 0, width: 300, height: 200, fill: "#fdba74" }); // layer 0
    const over = box("over", { x: 0, y: 0, width: 300, height: 200, fill: "#123456", layer: 1 }); // covers, on top
    expect(fillAt(paintOrder([under, over]), 60, 60)).toBe("#123456"); // topmost by layer
  });

  it("layerOf coerces a missing or malformed layer to 0", () => {
    expect(layerOf(box("a"))).toBe(0);
    expect(layerOf(box("b", { layer: 2 }))).toBe(2);
    expect(layerOf({ ...box("c"), layer: "x" as unknown as number })).toBe(0);
    expect(layerOf({ ...box("d"), layer: Number.NaN })).toBe(0);
  });
});

describe("setLayer + selectionLayer", () => {
  it("assigns the selection's layer, stores slim (drops 0), and is undoable", () => {
    let s = seeded([box("a"), box("b", { x: 200 })]);
    s = drawReducer(s, { type: "select", ids: ["a"] });
    s = drawReducer(s, { type: "setLayer", layer: 1 });
    expect(layerOf(s.shapes.find((x) => x.id === "a")!)).toBe(1);
    expect(s.shapes.find((x) => x.id === "b")).not.toHaveProperty("layer"); // untouched
    // Back to 0 drops the field (slim doc), not layer:0.
    s = drawReducer(s, { type: "setLayer", layer: 0 });
    expect(s.shapes.find((x) => x.id === "a")).not.toHaveProperty("layer");
    // Undo restores the layer-1 assignment.
    s = drawReducer(s, { type: "undo" });
    expect(layerOf(s.shapes.find((x) => x.id === "a")!)).toBe(1);
  });

  it("moves a whole GROUP together (selection normalizes to the unit)", () => {
    let s = seeded([box("m1", { groupPath: ["g"] }), box("m2", { x: 100, groupPath: ["g"] }), box("loose", { x: 300 })]);
    s = drawReducer(s, { type: "select", ids: ["m1"] }); // expands to the whole group
    s = drawReducer(s, { type: "setLayer", layer: -1 });
    expect(layerOf(s.shapes.find((x) => x.id === "m1")!)).toBe(-1);
    expect(layerOf(s.shapes.find((x) => x.id === "m2")!)).toBe(-1); // sibling moved too
    expect(layerOf(s.shapes.find((x) => x.id === "loose")!)).toBe(0); // loose untouched
  });

  it("a no-op assign (already on that layer) adds no history step", () => {
    let s = seeded([box("a")]);
    s = drawReducer(s, { type: "select", ids: ["a"] });
    const before = s;
    s = drawReducer(s, { type: "setLayer", layer: 0 }); // already 0
    expect(s.shapes).toBe(before.shapes); // same ref — nothing committed
  });

  it("selectionLayer reports the shared layer, null when mixed", () => {
    const shapes = [box("a", { layer: 1 }), box("b", { x: 100, layer: 1 }), box("c", { x: 200 })];
    expect(selectionLayer(shapes, ["a", "b"])).toBe(1); // agree
    expect(selectionLayer(shapes, ["a", "c"])).toBeNull(); // 1 vs 0 → mixed
    expect(selectionLayer(shapes, [])).toBeNull(); // empty
    expect(LAYER_SLOTS).toContain(0); // the default band is offered
  });

  it("expands a DEEP-selected group member to its whole unit — never splits a group across layers", () => {
    let s = seeded([box("m1", { groupPath: ["g"] }), box("m2", { x: 100, groupPath: ["g"] })]);
    s = drawReducer(s, { type: "select", ids: ["m1"], deep: true }); // deep = a raw member, NOT unit-expanded
    expect(s.selectedIds).toEqual(["m1"]);
    s = drawReducer(s, { type: "setLayer", layer: 1 });
    expect(layerOf(s.shapes.find((x) => x.id === "m1")!)).toBe(1);
    expect(layerOf(s.shapes.find((x) => x.id === "m2")!)).toBe(1); // sibling rode along — one layer per group
  });

  it("ignores a non-finite layer (no garbage stored, no phantom history step)", () => {
    let s = seeded([box("a")]);
    s = drawReducer(s, { type: "select", ids: ["a"] });
    const before = s;
    s = drawReducer(s, { type: "setLayer", layer: Number.NaN });
    expect(s).toBe(before); // rejected outright
    s = drawReducer(s, { type: "setLayer", layer: Number.POSITIVE_INFINITY });
    expect(s.shapes.find((x) => x.id === "a")).not.toHaveProperty("layer");
  });

  it("grouping mixed-layer shapes unifies them to the unit's top layer", () => {
    let s = seeded([box("a", { layer: 1 }), box("b", { x: 100 })]); // a front, b default
    s = drawReducer(s, { type: "select", ids: ["a", "b"] });
    s = drawReducer(s, { type: "groupSelection", gid: "g" });
    expect(layerOf(s.shapes.find((x) => x.id === "a")!)).toBe(1);
    expect(layerOf(s.shapes.find((x) => x.id === "b")!)).toBe(1); // b lifted to the group's layer
    // selectionLayer now reads a single band for the fresh group (not "mixed").
    expect(selectionLayer(s.shapes, s.selectedIds)).toBe(1);
  });
});

// The z-order invariant matrix. Two classes of mark decide everything:
//   FILL   = an image (opaque box) OR a shape/text carrying a `fill`
//   STROKE = an unfilled outline / pen / line / text
// FILLS size-sort (bigger footprint lower, so a small fill always peeks above a
// big one); STROKES ride on top in insertion order (a fill never buries a mark).
// An image is JUST a fill — it size-sorts WITH filled shapes, not in a separate
// basement. This matrix pins every cell, especially the image×fill mix the old
// three-tier model (images always at the bottom) got wrong.
describe("paintOrder — the fill/stroke z invariant matrix", () => {
  const bigFill = () => box("bigFill", { x: 0, y: 0, width: 200, height: 200, fill: "#f00" }); // area 40000
  const smallFill = () => box("smallFill", { x: 10, y: 10, width: 40, height: 40, fill: "#0f0" }); // area 1600
  const bigImg = () => image("bigImg", { width: 200, height: 200 }); // area 40000
  const smallImg = () => image("smallImg", { width: 40, height: 40 }); // area 1600
  const outline = () => box("outline", { x: 0, y: 0, width: 300, height: 300 }); // unfilled → stroke
  const pen = (id = "pen"): Shape => ({ id, type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0, 400, 400] });

  describe("fills size-sort — bigger footprint paints lower, whatever the insertion order", () => {
    it("fill vs fill", () => {
      expect(ids([smallFill(), bigFill()])).toEqual(["bigFill", "smallFill"]);
      expect(ids([bigFill(), smallFill()])).toEqual(["bigFill", "smallFill"]);
    });
    it("image vs image", () => {
      expect(ids([smallImg(), bigImg()])).toEqual(["bigImg", "smallImg"]);
      expect(ids([bigImg(), smallImg()])).toEqual(["bigImg", "smallImg"]);
    });
    it("image vs fill — an image is a fill, so a SMALL image paints above a BIG fill", () => {
      expect(ids([smallImg(), bigFill()])).toEqual(["bigFill", "smallImg"]);
      expect(ids([bigFill(), smallImg()])).toEqual(["bigFill", "smallImg"]);
    });
    it("fill vs image — a SMALL fill paints above a BIG image", () => {
      expect(ids([smallFill(), bigImg()])).toEqual(["bigImg", "smallFill"]);
      expect(ids([bigImg(), smallFill()])).toEqual(["bigImg", "smallFill"]);
    });
    it("equal-footprint fill and image tie-break by insertion order (stable)", () => {
      const f = box("f", { width: 100, height: 100, fill: "#f00" });
      const i = image("i", { width: 100, height: 100 }); // same area
      expect(ids([f, i])).toEqual(["f", "i"]);
      expect(ids([i, f])).toEqual(["i", "f"]);
    });
  });

  describe("strokes ride on top of every fill — a fill never buries a mark", () => {
    it("an unfilled shape sits above any fill and any image, whatever the size", () => {
      expect(ids([outline(), bigFill()])).toEqual(["bigFill", "outline"]);
      expect(ids([outline(), bigImg()])).toEqual(["bigImg", "outline"]);
    });
    it("a pen stroke sits above fills and images", () => {
      // Both 40000-area fills sink below the pen; equal area ties to insertion order.
      expect(ids([pen(), bigFill(), bigImg()])).toEqual(["bigFill", "bigImg", "pen"]);
    });
    it("strokes keep insertion order among themselves (never size-sorted)", () => {
      expect(ids([outline(), pen("p")])).toEqual(["outline", "p"]);
      expect(ids([pen("p"), outline()])).toEqual(["p", "outline"]);
    });
  });

  describe("the fill tier is what PAINTS a fill now — not merely what carries the field", () => {
    it("an ENCLOSED filled pen is a fill (size-sorts); an OPEN pen with a dormant fill stays a stroke", () => {
      // Closed loop, filled → a fill: it sinks below a smaller unfilled outline? No —
      // the outline is a stroke and rides on top; the closed pen sits in the fill tier.
      const closed: Shape = { id: "closed", type: "pen", stroke: "#000", strokeWidth: 3, fill: "#f00", points: [0, 0, 100, 0, 100, 100, 0, 100, 0, 0] };
      expect(ids([closed, outline()])).toEqual(["closed", "outline"]); // fill below, stroke on top
      // Same fill field, but the path is OPEN → paints no interior → a stroke, so it
      // keeps insertion order with other strokes (never sinks into the fill tier).
      const open: Shape = { id: "open", type: "pen", stroke: "#000", strokeWidth: 3, fill: "#f00", points: [0, 0, 100, 100] };
      expect(ids([open, bigFill()])).toEqual(["bigFill", "open"]); // open pen rides above the fill
      expect(ids([bigFill(), open])).toEqual(["bigFill", "open"]);
    });

    it("a text with a highlight fill joins the fill tier; a plain text is a stroke", () => {
      const hi: Shape = { id: "hi", type: "text", stroke: "#000", strokeWidth: 3, x: 0, y: 0, text: "hi", fontSize: 18, fill: "#ff0" };
      const plain: Shape = { id: "plain", type: "text", stroke: "#000", strokeWidth: 3, x: 0, y: 0, text: "yo", fontSize: 18 };
      expect(ids([hi, bigFill()])).toEqual(["bigFill", "hi"]); // small highlight above the big fill
      expect(ids([plain, bigImg()])).toEqual(["bigImg", "plain"]); // plain text (stroke) above the image
    });
  });
});

describe("drawReducer — one-use tool clusters (arm + cycle + variant memory)", () => {
  const fresh = () => initialDrawState({ shapes: [], width: 400, height: 300 });

  it("arming a cluster from a base tool selects its remembered variant (defaults)", () => {
    const s = fresh(); // shapeVariant "rect", lineVariant "arrow"
    const shape = drawReducer(s, { type: "armCluster", cluster: "shape" });
    expect(shape.tool).toBe("rect");
    const line = drawReducer(s, { type: "armCluster", cluster: "line" });
    expect(line.tool).toBe("arrow");
  });

  it("re-arming while already armed cycles the variant and remembers it", () => {
    let s = drawReducer(fresh(), { type: "armCluster", cluster: "shape" }); // rect
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // rect → ellipse
    expect(s.tool).toBe("ellipse");
    expect(s.shapeVariant).toBe("ellipse");
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // ellipse → diamond
    expect(s.tool).toBe("diamond");
    expect(s.shapeVariant).toBe("diamond");
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // diamond → rect (wraps)
    expect(s.tool).toBe("rect");
  });

  it("the connector cluster cycles line → arrow → double-arrow → line", () => {
    let s = fresh();
    s = drawReducer(s, { type: "setTool", tool: "line" }); // start on line
    expect(s.lineVariant).toBe("line");
    s = drawReducer(s, { type: "armCluster", cluster: "line" }); // line → arrow
    expect(s.tool).toBe("arrow");
    s = drawReducer(s, { type: "armCluster", cluster: "line" }); // arrow → darrow
    expect(s.tool).toBe("darrow");
    expect(s.lineVariant).toBe("darrow");
    s = drawReducer(s, { type: "armCluster", cluster: "line" }); // darrow → line (wraps)
    expect(s.tool).toBe("line");
  });

  it("the remembered variant survives a draw's snap-back to baseTool", () => {
    // Cycle the shape cluster to ellipse, then draw with it → tool resets, memory stays.
    let s = drawReducer(fresh(), { type: "armCluster", cluster: "shape" }); // rect
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // ellipse
    s = drawReducer(s, { type: "beginDraw", shape: { id: "e1", type: "ellipse", stroke: "#000", strokeWidth: 3, x: 0, y: 0, width: 0, height: 0 } });
    s = drawReducer(s, { type: "updateDraw", point: { x: 40, y: 40 } });
    s = drawReducer(s, { type: "endDraw" });
    expect(s.tool).toBe(s.baseTool); // one-use snap-back
    expect(s.shapeVariant).toBe("ellipse"); // but the choice persists
    s = drawReducer(s, { type: "armCluster", cluster: "shape" });
    expect(s.tool).toBe("ellipse"); // re-arm returns to it
  });

  it("selecting a variant directly (setTool) updates the cluster memory", () => {
    let s = drawReducer(fresh(), { type: "setTool", tool: "ellipse" });
    expect(s.shapeVariant).toBe("ellipse");
    s = drawReducer(s, { type: "setTool", tool: "darrow" });
    expect(s.lineVariant).toBe("darrow");
    // Non-variant tools leave the memory untouched.
    s = drawReducer(s, { type: "setTool", tool: "text" });
    expect(s.shapeVariant).toBe("ellipse");
    expect(s.lineVariant).toBe("darrow");
  });

  it("arming a cluster clears the current selection", () => {
    let s = initialDrawState({ shapes: [box("r")], width: 400, height: 300 });
    s = drawReducer(s, { type: "select", ids: ["r"] });
    s = drawReducer(s, { type: "armCluster", cluster: "line" });
    expect(s.selectedIds).toEqual([]);
  });

  it("a double-arrow is an arrow shape with doubleHead, preserved through draw + clone + paste", () => {
    let s = fresh();
    s = drawReducer(s, { type: "beginDraw", shape: { id: "d1", type: "arrow", doubleHead: true, stroke: "#000", strokeWidth: 3, points: [0, 0, 0, 0] } });
    s = drawReducer(s, { type: "updateDraw", point: { x: 50, y: 0 } });
    s = drawReducer(s, { type: "endDraw" });
    const drawn = s.shapes.find((x) => x.id === "d1") as Shape & { doubleHead?: boolean };
    expect(drawn.type).toBe("arrow");
    expect(drawn.doubleHead).toBe(true);
    // offset (move) keeps the flag; paste-clone keeps it too.
    expect((offsetShape(drawn, 5, 5) as { doubleHead?: boolean }).doubleHead).toBe(true);
    const pasted = clonePastedShapes([drawn], 16, 16, (() => { let n = 0; return () => `p${n++}`; })());
    expect((pasted[0] as { doubleHead?: boolean }).doubleHead).toBe(true);
  });
});

describe("drawReducer — cluster tools retype a matching selection", () => {
  const ell = (id: string, over: Partial<BoxShape> = {}) => box(id, { type: "ellipse", ...over });
  const seg = (id: string, type: "line" | "arrow", over: Partial<Shape> = {}): Shape =>
    ({ id, type, stroke: "#000", strokeWidth: 3, points: [0, 0, 20, 0], ...over } as Shape);
  const pen = (id: string): Shape => ({ id, type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0, 5, 5] });
  const armed = (shapes: Shape[], ids: string[], cluster: "shape" | "line", pre?: (s: DrawState) => DrawState) => {
    let s = initialDrawState({ shapes, width: 400, height: 300 });
    if (pre) s = pre(s);
    s = drawReducer(s, { type: "select", ids });
    return drawReducer(s, { type: "armCluster", cluster });
  };
  const typeOf = (s: DrawState, id: string) => s.shapes.find((x) => x.id === id)!.type;

  it("a MIXED shape selection unifies to the cluster's current variant (rect)", () => {
    const s = armed([box("r"), ell("e")], ["r", "e"], "shape"); // current shapeVariant = rect
    expect(typeOf(s, "r")).toBe("rect");
    expect(typeOf(s, "e")).toBe("rect"); // ellipse coerced to current
    expect(s.selectedIds).toEqual(["r", "e"]); // selection kept
    expect(s.past.length).toBe(1); // undoable
    expect(s.tool).toBe("pen"); // tool UNCHANGED — retype does NOT arm a draw tool
  });

  it("a UNIFORM selection already matching the current variant cycles to the next", () => {
    const s = armed([box("a"), box("b")], ["a", "b"], "shape"); // both rect == current
    expect(typeOf(s, "a")).toBe("ellipse");
    expect(typeOf(s, "b")).toBe("ellipse");
    expect(s.shapeVariant).toBe("ellipse"); // memory advances too
  });

  it("a uniform selection differing from the current variant coerces to current (no cycle)", () => {
    const s = armed([ell("a"), ell("b")], ["a", "b"], "shape"); // both ellipse, current rect
    expect(typeOf(s, "a")).toBe("rect");
    expect(typeOf(s, "b")).toBe("rect");
  });

  it("connectors: unify → cycle through line/arrow/double-arrow, doubleHead tracked", () => {
    // default lineVariant = arrow. Mixed line+arrow → unify to arrow.
    let s = armed([seg("l", "line"), seg("a", "arrow")], ["l", "a"], "line");
    expect(s.shapes.every((x) => x.type === "arrow" && !(x as { doubleHead?: boolean }).doubleHead)).toBe(true);
    // all arrow == current → next = darrow (arrow + doubleHead).
    s = drawReducer(s, { type: "armCluster", cluster: "line" });
    expect(s.lineVariant).toBe("darrow");
    expect(s.shapes.every((x) => x.type === "arrow" && (x as { doubleHead?: boolean }).doubleHead === true)).toBe(true);
    // all darrow == current → next = line (doubleHead dropped).
    s = drawReducer(s, { type: "armCluster", cluster: "line" });
    expect(s.shapes.every((x) => x.type === "line" && !("doubleHead" in x))).toBe(true);
  });

  it("a single selected shape cycles its own type", () => {
    const s = armed([seg("a", "arrow")], ["a"], "line"); // arrow == current → darrow
    const a = s.shapes[0] as { type: string; doubleHead?: boolean };
    expect(a.type).toBe("arrow");
    expect(a.doubleHead).toBe(true);
  });

  it("retyping preserves geometry through the reducer (box coords survive)", () => {
    const s = armed([box("r", { x: 12, y: 34, width: 56, height: 78 })], ["r"], "shape");
    const r = s.shapes[0] as BoxShape;
    expect(r.type).toBe("ellipse"); // rect == current → cycled
    expect([r.x, r.y, r.width, r.height]).toEqual([12, 34, 56, 78]); // box untouched
  });

  it("toClusterVariant preserves points + bindings verbatim (rect↔ellipse, line↔arrow↔darrow)", () => {
    // Pure conversion — no reflow, so dangling binds are kept (reflow drops them,
    // which is tested via the reducer path elsewhere).
    const a = seg("a", "arrow", { points: [1, 2, 3, 4], bindStart: { id: "p", angle: 1, gap: 2 }, bindEnd: { id: "x", angle: 0, gap: 0 } });
    const dd = toClusterVariant(a, "darrow") as Shape & { points: number[]; doubleHead?: boolean; bindStart?: unknown; bindEnd?: unknown };
    expect(dd.type).toBe("arrow");
    expect(dd.doubleHead).toBe(true);
    expect(dd.points).toEqual([1, 2, 3, 4]);
    expect(dd.bindStart).toEqual({ id: "p", angle: 1, gap: 2 });
    expect(dd.bindEnd).toEqual({ id: "x", angle: 0, gap: 0 });
    // darrow → line drops the head flag but keeps points/binds.
    const ln = toClusterVariant(dd, "line") as Shape & { doubleHead?: boolean; points: number[] };
    expect(ln.type).toBe("line");
    expect("doubleHead" in ln).toBe(false);
    expect(ln.points).toEqual([1, 2, 3, 4]);
    // rect → ellipse keeps the box + any attach edge.
    const rr = box("r", { width: 40, height: 20, attach: { id: "q", kind: "box", ax: 1, ay: 0.5, dx: 0, dy: 0 } });
    const ee = toClusterVariant(rr, "ellipse") as BoxShape;
    expect(ee.type).toBe("ellipse");
    expect([ee.width, ee.height]).toEqual([40, 20]);
    expect(ee.attach).toEqual({ id: "q", kind: "box", ax: 1, ay: 0.5, dx: 0, dy: 0 });
  });

  it("a selection NOT wholly in the cluster falls back to arming the draw tool", () => {
    // rect + pen selected → not all shapes → normal arm (selection cleared, no retype).
    const s = armed([box("r"), pen("p")], ["r", "p"], "shape");
    expect(s.tool).toBe("rect"); // armed the draw tool
    expect(s.selectedIds).toEqual([]);
    expect(typeOf(s, "r")).toBe("rect"); // unchanged
    // rect + arrow (spans both clusters) → shape cluster arm falls back too.
    const s2 = armed([box("r"), seg("a", "arrow")], ["r", "a"], "shape");
    expect(s2.tool).toBe("rect");
    expect(s2.selectedIds).toEqual([]);
  });
});

describe("arrows/lines bind, never attach (rotation-drift regression)", () => {
  const arw = (id: string, pts: [number, number, number, number], over: Partial<Shape> = {}): Shape =>
    ({ id, type: "arrow", stroke: "#fff", strokeWidth: 3, points: pts, ...over } as Shape);

  it("attachAt returns undefined for a line/arrow child even edge-touching a container", () => {
    const rect = box("b", { x: 100, y: 100, width: 60, height: 60 });
    // arrow end sits right on the rect's left edge — a box tool WOULD attach here.
    expect(attachAt(arw("a", [10, 130, 98, 130]), [rect])).toBeUndefined();
    expect(attachAt({ id: "l", type: "line", stroke: "#000", strokeWidth: 3, points: [10, 130, 98, 130] } as Shape, [rect])).toBeUndefined();
  });

  it("moving a bound arrow (drop near a shape) never gives it an attach edge", () => {
    const rect = box("b", { x: 100, y: 100, width: 60, height: 60 });
    const bindEnd = bindAt({ x: 98, y: 130 }, { x: 10, y: 130 }, [rect], "a")!;
    let s = initialDrawState({ shapes: [rect, arw("a", [10, 130, 98, 130], { bindEnd })], width: 400, height: 300 });
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["a"], dx: 0, dy: -8 });
    s = drawReducer(s, { type: "reattach", ids: ["a"] });
    s = drawReducer(s, { type: "endGesture" });
    const a = s.shapes.find((x) => x.id === "a") as Shape & { attach?: unknown; bindEnd?: unknown };
    expect(a.attach).toBeUndefined(); // NEVER attaches — it binds
    expect(a.bindEnd).toBeTruthy(); // bind survives
  });

  it("moving the target shape clings the bound end without dragging the free end (no drift)", () => {
    const rect = box("b", { x: 100, y: 100, width: 60, height: 60 }); // center (130,130)
    const bindEnd = bindAt({ x: 98, y: 130 }, { x: 10, y: 130 }, [rect], "a")!;
    let s = initialDrawState({ shapes: [rect, arw("a", [10, 130, 98, 130], { bindEnd })], width: 400, height: 300 });
    // Move ONLY the target (like dragging the shape, arrow not in the move set).
    for (let i = 0; i < 5; i++) {
      s = drawReducer(s, { type: "beginGesture" });
      s = drawReducer(s, { type: "translateShapes", ids: ["b"], dx: 5, dy: 0 });
      s = drawReducer(s, { type: "reattach", ids: ["b"] });
      s = drawReducer(s, { type: "endGesture" });
    }
    const a = s.shapes.find((x) => x.id === "a") as Shape & { points: number[]; attach?: unknown };
    expect(a.attach).toBeUndefined();
    expect(a.points[0]).toBeCloseTo(10); // free end pinned — no rotary drift pulling it
    expect(a.points[1]).toBeCloseTo(130);
    // Bound end clings 2px (gap) outside the rect's left edge: rect moved +25 → left edge 125 → 123.
    expect(a.points[2]).toBeCloseTo(123);
    expect(a.points[3]).toBeCloseTo(130);
  });
});

describe("drawReducer — viewport-scaled thresholds (minSize / distScale)", () => {
  it("cancelDraw aborts the draft, restores the pre-draw shapes, no history", () => {
    let s = seeded([box("keep")]);
    s = drawReducer(s, { type: "beginDraw", shape: box("draft", { x: 200, y: 200, width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 260, y: 240 } });
    s = drawReducer(s, { type: "cancelDraw" });
    expect(s.shapes.map((sh) => sh.id)).toEqual(["keep"]);
    expect(s.draftId).toBeNull();
    expect(s.gestureBase).toBeNull();
    expect(s.past).toHaveLength(0);
  });

  it("cancelDraw without a draft is a no-op", () => {
    const s = seeded([box("keep")]);
    expect(drawReducer(s, { type: "cancelDraw" })).toBe(s);
  });

  it("endDraw minSize drops a draft that would survive the default threshold", () => {
    // A 60×40 rect is a real shape at scale 1 — but at 0.05x zoom it's a 3-screen-px
    // accidental drag; the view passes minSize = 4/scale = 80 and it must be dropped.
    let s = seeded([]);
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { x: 0, y: 0, width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 60, y: 40 } });
    s = drawReducer(s, { type: "endDraw", minSize: 80 });
    expect(s.shapes).toHaveLength(0);
    expect(s.past).toHaveLength(0);
  });

  it("endDraw minSize judges a multi-point pen micro-scribble degenerate (bbox under threshold) → it collapses to a tap-dot", () => {
    let s = seeded([]);
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0] } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 3, y: 2 } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 5, y: 4 } });
    s = drawReducer(s, { type: "endDraw", minSize: 40 });
    const dot = s.shapes[0];
    expect(dot?.type === "pen" && dot.points).toEqual([0, 0, 0.001, 0]); // a dot, not the scribble (and not a drop)
    // …while the default threshold keeps the same stroke intact (legacy behavior).
    let k = seeded([]);
    k = drawReducer(k, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0] } });
    k = drawReducer(k, { type: "extendFreehand", point: { x: 3, y: 2 } });
    k = drawReducer(k, { type: "endDraw" });
    const pen = k.shapes[0];
    expect(pen?.type === "pen" && pen.points).toEqual([0, 0, 3, 2]);
  });

  it("endDraw distScale widens line-endpoint binding at zoom-out", () => {
    // Endpoint 60 logical px from the rect: beyond BIND_DISTANCE (22) at scale 1,
    // but within it on SCREEN at 0.25x zoom (distScale 4 → 88 logical).
    const target = box("t", { x: 100, y: 100, width: 40, height: 30 });
    const drawLine = (distScale?: number) => {
      let s = seeded([target]);
      s = drawReducer(s, { type: "beginDraw", shape: { id: "l1", type: "line", stroke: "#000", strokeWidth: 3, points: [300, 115, 300, 115] } });
      s = drawReducer(s, { type: "updateDraw", point: { x: 200, y: 115 } });
      s = drawReducer(s, { type: "endDraw", distScale });
      return s.shapes.find((sh) => sh.id === "l1") as Shape & { bindEnd?: { id: string } };
    };
    expect(drawLine(undefined).bindEnd).toBeUndefined(); // 60px gap > 22 → no bind
    expect(drawLine(4).bindEnd?.id).toBe("t"); // 60px gap < 88 → binds
  });

  it("endDraw distScale widens box attach detection at zoom-out", () => {
    // A rect drawn 40 logical px right of the target: beyond ATTACH_DIST (16) at
    // scale 1, within it on screen at 0.25x (distScale 4 → 64 logical).
    const target = box("t", { x: 0, y: 0, width: 100, height: 100 });
    const drawRect = (distScale?: number) => {
      let s = seeded([target]);
      s = drawReducer(s, { type: "beginDraw", shape: box("r1", { x: 140, y: 20, width: 0, height: 0 }) });
      s = drawReducer(s, { type: "updateDraw", point: { x: 220, y: 80 } });
      s = drawReducer(s, { type: "endDraw", distScale, explicitAttach: true });
      return s.shapes.find((sh) => sh.id === "r1")!;
    };
    expect(drawRect(undefined).attach).toBeUndefined();
    expect(drawRect(4).attach?.id).toBe("t");
  });

  it("reattach distScale glues a shape dropped near-but-not-touching at zoom-out", () => {
    const target = box("t", { x: 0, y: 0, width: 100, height: 100 });
    const mover = box("m", { x: 140, y: 20, width: 40, height: 40 });
    const run = (distScale?: number) => {
      let s = seeded([target, mover]);
      s = drawReducer(s, { type: "beginGesture" });
      s = drawReducer(s, { type: "reattach", ids: ["m"], distScale, explicitAttach: true });
      return s.shapes.find((sh) => sh.id === "m")!;
    };
    expect(run(undefined).attach).toBeUndefined(); // 40px gap > 16
    expect(run(4).attach?.id).toBe("t"); // 40px gap < 64
  });

  it("addShapes distScale scales detectAttach the same way", () => {
    const target = box("t", { x: 0, y: 0, width: 100, height: 100 });
    const run = (distScale?: number) => {
      let s = seeded([target]);
      s = drawReducer(s, {
        type: "addShapes",
        detectAttach: true,
        explicitAttach: true,
        distScale,
        shapes: [text("n", { x: 130, y: 40 })],
      });
      return s.shapes.find((sh) => sh.id === "n")!;
    };
    expect(run(undefined).attach).toBeUndefined();
    expect(run(4).attach?.id).toBe("t");
  });

  it("attachAt / bindAt / nearest* default distances are unchanged (legacy pins)", () => {
    const target = box("t", { x: 0, y: 0, width: 100, height: 100 });
    // 10px gap: inside every default range.
    expect(nearestBindableId({ x: 110, y: 50 }, [target], "")).toBe("t");
    expect(nearestEdgeBindableId({ x: 110, y: 50 }, [target], "")).toBe("t");
    // 30px gap: beyond BIND_DISTANCE(22)/EDGE_TOUCH(24) — undefined by default.
    expect(nearestBindableId({ x: 130, y: 50 }, [target], "")).toBeUndefined();
    expect(nearestEdgeBindableId({ x: 130, y: 50 }, [target], "")).toBeUndefined();
    // …but reachable with an explicit dist.
    expect(nearestBindableId({ x: 130, y: 50 }, [target], "", 40)).toBe("t");
    expect(nearestEdgeBindableId({ x: 130, y: 50 }, [target], "", 40)).toBe("t");
  });
});

describe("contentBounds", () => {
  it("unions all shape boxes and returns null when empty", async () => {
    const { contentBounds } = await import("./drawModel.ts");
    expect(contentBounds([])).toBeNull();
    const b = contentBounds([box("a", { x: -50, y: 10, width: 40, height: 30 }), box("b", { x: 100, y: -20, width: 10, height: 10 })]);
    expect(b).toEqual({ x: -50, y: -20, width: 160, height: 60 });
  });
});

describe("drawReducer — zoom-glued edges survive resize/crop (distScale on commitResize/cropImage)", () => {
  // An edge created at zoom-out (large logical gap, screen-adjacent) must not be
  // silently dropped when the shape is resized or cropped — the same screen-true
  // judgment reattach uses must apply.
  const glued = () => {
    const a = box("A", { x: 0, y: 0, width: 100, height: 100 });
    // 40px gap: valid glue at distScale 4 (ATTACH_DIST 16 → 64), invalid at 1.
    const b = box("B", { x: 140, y: 20, width: 40, height: 40, attach: { id: "A", kind: "box", ax: 1, ay: 0, dx: 60, dy: 20, explicit: true } as Attach });
    return seeded([a, b]);
  };

  it("commitResize keeps a zoom-glued attach when given the creating distScale", () => {
    let s = glued();
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "B", patch: { width: 42 }, distScale: 4 });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes.find((sh) => sh.id === "B")!.attach?.id).toBe("A");
  });

  it("commitResize at default distScale drops the same edge (screen-true at 1x)", () => {
    let s = glued();
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "B", patch: { width: 42 } });
    s = drawReducer(s, { type: "endGesture" });
    expect(s.shapes.find((sh) => sh.id === "B")!.attach).toBeUndefined();
  });

  it("cropImage keeps a zoom-glued attach when given the creating distScale", () => {
    const a = box("A", { x: 0, y: 0, width: 100, height: 100 });
    const img: Shape = { id: "I", type: "image", stroke: "#000", strokeWidth: 1, x: 140, y: 20, width: 40, height: 40, dataBase64: "", mediaType: "image/png", attach: { id: "A", kind: "box", ax: 1, ay: 0, dx: 60, dy: 20, explicit: true } };
    let s = seeded([a, img]);
    s = drawReducer(s, { type: "cropImage", id: "I", box: { x: 140, y: 20, width: 38, height: 38 }, crop: { x: 1, y: 1, width: 30, height: 30 }, distScale: 4 });
    expect(s.shapes.find((sh) => sh.id === "I")!.attach?.id).toBe("A");
  });
});

describe("drawReducer — history is inert while a gesture/draft is in flight", () => {
  it("undo mid-draft is a no-op (no half-drawn draft can reach the redo stack)", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: box("r1", { width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 60, y: 50 } });
    s = drawReducer(s, { type: "endDraw" }); // committed rect, past=1
    s = drawReducer(s, { type: "beginDraw", shape: { id: "p1", type: "pen", stroke: "#000", strokeWidth: 3, points: [0, 0] } });
    s = drawReducer(s, { type: "extendFreehand", point: { x: 30, y: 30 } });
    const held = s;
    expect(drawReducer(held, { type: "undo" })).toBe(held); // inert mid-draft
    // Release, then undo/redo behave normally and never resurrect a half-draft.
    s = drawReducer(s, { type: "endDraw" });
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.map((sh) => sh.id)).toEqual(["r1"]);
    s = drawReducer(s, { type: "redo" });
    expect(s.shapes.map((sh) => sh.id)).toEqual(["r1", "p1"]);
  });

  it("undo/redo/deleteSelected are inert during a move gesture; endGesture still pushes once", () => {
    let s = seeded([box("A"), box("B", { x: 200, y: 200 })]);
    s = drawReducer(s, { type: "select", ids: ["A"] });
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["A"], dx: 5, dy: 5 });
    const held = s;
    expect(drawReducer(held, { type: "undo" })).toBe(held);
    expect(drawReducer(held, { type: "redo" })).toBe(held);
    expect(drawReducer(held, { type: "deleteSelected" })).toBe(held);
    s = drawReducer(s, { type: "endGesture" });
    expect(s.past).toHaveLength(1); // the move committed exactly once
    expect(s.shapes.find((sh) => sh.id === "A")).toMatchObject({ x: 15, y: 15 });
  });

  it("an eraser drag (deleteShapes inside a gesture) is ONE history entry", () => {
    let s = seeded([box("A"), box("B", { x: 200, y: 200 }), box("C", { x: 300, y: 100 })]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "deleteShapes", ids: ["A"] });
    s = drawReducer(s, { type: "deleteShapes", ids: ["B"] });
    s = drawReducer(s, { type: "deleteShapes", ids: ["C"] });
    expect(s.past).toHaveLength(0); // riding the gesture, no per-hit commits
    s = drawReducer(s, { type: "endGesture" });
    expect(s.past).toHaveLength(1); // one entry for the whole swipe
    expect(s.shapes).toHaveLength(0);
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.map((sh) => sh.id)).toEqual(["A", "B", "C"]); // one ⌘Z restores all
  });

  it("a lone deleteShapes (eraser CLICK, no gesture) still commits immediately", () => {
    let s = seeded([box("A")]);
    s = drawReducer(s, { type: "deleteShapes", ids: ["A"] });
    expect(s.shapes).toHaveLength(0);
    expect(s.past).toHaveLength(1);
  });
});

describe("stroke style (setStrokeStyle / dashFor)", () => {
  it("dashFor: solid → undefined; patterns scale with the width", () => {
    expect(dashFor(undefined, 3)).toBeUndefined();
    expect(dashFor("solid", 3)).toBeUndefined();
    expect(dashFor("dashed", 3)).toEqual([9, 6]);
    expect(dashFor("dashed", 10)).toEqual([30, 20]);
    expect(dashFor("dotted", 4)).toEqual([0.001, 10]);
  });

  it("nothing selected → just the pref, no history entry", () => {
    let s = initialDrawState();
    expect(s.strokeStyle).toBe("solid");
    s = drawReducer(s, { type: "setStrokeStyle", style: "dashed" });
    expect(s.strokeStyle).toBe("dashed");
    expect(s.past).toHaveLength(0);
  });

  it("restyles the selection (undoable); text is left alone", () => {
    let s = seeded([box("r1"), text("t1")]);
    s = drawReducer(s, { type: "select", ids: ["r1", "t1"] });
    s = drawReducer(s, { type: "setStrokeStyle", style: "dotted" });
    expect(s.shapes.find((sh) => sh.id === "r1")!.strokeStyle).toBe("dotted");
    expect(s.shapes.find((sh) => sh.id === "t1")!.strokeStyle).toBeUndefined();
    expect(s.strokeStyle).toBe("dotted");
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.find((sh) => sh.id === "r1")!.strokeStyle).toBeUndefined();
  });

  it("live-restyles a draft mid-draw; the style survives the commit", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "beginDraw", shape: box("d1", { width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 60, y: 50 } });
    s = drawReducer(s, { type: "setStrokeStyle", style: "dashed" });
    expect(s.shapes.find((sh) => sh.id === "d1")!.strokeStyle).toBe("dashed");
    s = drawReducer(s, { type: "endDraw" });
    expect(s.draftId).toBeNull();
    expect(s.shapes.find((sh) => sh.id === "d1")!.strokeStyle).toBe("dashed");
  });
});

describe("typography: text is a box (wrap width, containment anchors, box resizes)", () => {
  const tAt = (sh: Shape | undefined) => {
    const b = boundingBox(sh!);
    return { cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
  };

  it("bbox is wrap-aware: newlines stack lines, a boxed text is exactly its box wide", () => {
    const multi = boundingBox(text("t", { text: "aaa\nbbbbbb", fontSize: 10 }));
    expect(multi.height).toBe(20); // 2 lines × fontSize (Konva lineHeight 1)
    const boxed = boundingBox(text("t", { text: "aaa bbb ccc", fontSize: 10, width: 40 }));
    expect(boxed.width).toBe(40);
    expect(boxed.height).toBe(20); // wraps to ["aaa bbb", "ccc"]
  });

  it("text fully inside a container CENTER-anchors to it; edge-hugging text keeps the edge pin", () => {
    const r = box("r1", { x: 0, y: 0, width: 300, height: 200 });
    const centered = attachAt(text("t1", { x: 100, y: 80 }), [r]);
    expect(centered).toMatchObject({ id: "r1", kind: "box", ax: 0.5, ay: 0.5 });
    // Hugging the right edge (within EDGE_TOUCH) → the edge bond is preferred.
    const hugging = attachAt(text("t2", { x: 281, y: 90 }), [r]);
    expect(hugging).toMatchObject({ id: "r1", kind: "box", ax: 1 });
    // A rect centered inside stays plain containment — no weld for area shapes.
    expect(attachAt(box("inner", { x: 100, y: 80, width: 40, height: 30 }), [r])).toBeUndefined();
    // Nested containers: the INNERMOST wins.
    const outer = box("outer", { x: -50, y: -50, width: 500, height: 400 });
    expect(attachAt(text("t3", { x: 100, y: 80 }), [outer, r])).toMatchObject({ id: "r1" });
  });

  it("parent resize re-seats center-anchored text (offset from center preserved); edge-bonded rides its edge", () => {
    let s = seeded([box("r1", { x: 0, y: 0, width: 300, height: 200 })]);
    s = drawReducer(s, { type: "addShapes", detectAttach: true, shapes: [text("tc", { x: 100, y: 80 }), text("te", { x: 281, y: 90 })] });
    const cBefore = tAt(s.shapes.find((sh) => sh.id === "tc"));
    const eBefore = boundingBox(s.shapes.find((sh) => sh.id === "te")!);
    const edgeGap = 300 - (eBefore.x + eBefore.width); // its standoff from the right edge
    // Grow the rect 200px to the right.
    s = drawReducer(s, { type: "commitResize", id: "r1", patch: { x: 0, y: 0, width: 500, height: 200 } });
    const cAfter = tAt(s.shapes.find((sh) => sh.id === "tc"));
    expect(cAfter.cx - cBefore.cx).toBeCloseTo(100, 1); // new center moved +100
    expect(cAfter.cy - cBefore.cy).toBeCloseTo(0, 1);
    const eAfter = boundingBox(s.shapes.find((sh) => sh.id === "te")!);
    expect(500 - (eAfter.x + eAfter.width)).toBeCloseTo(edgeGap, 1); // same standoff from the NEW right edge
  });

  it("setText restamps the shape's own anchor from its new box — no jump on the next parent op", () => {
    let s = seeded([box("r1", { x: 0, y: 0, width: 300, height: 200 })]);
    s = drawReducer(s, { type: "addShapes", detectAttach: true, shapes: [text("t1", { x: 100, y: 80 })] });
    const before = tAt(s.shapes.find((sh) => sh.id === "t1"));
    s = drawReducer(s, { type: "setText", id: "t1", text: "longer caption" }); // grows, stays clear of the touch zone
    const t = s.shapes.find((sh) => sh.id === "t1") as TextShape;
    const c = tAt(t);
    // Center-bonded caption: the new box grows SYMMETRICALLY around the held
    // center (bond-aware growth) and the anchor restamps from the new box.
    expect(c.cx).toBeCloseTo(before.cx, 5);
    expect(c.cy).toBeCloseTo(before.cy, 5);
    expect(t.attach).toMatchObject({ ax: 0.5, ay: 0.5 });
    expect((t.attach as Attach & { dx: number }).dx).toBeCloseTo(c.cx - 150, 5); // dx refreshed to the NEW center
    // …and a text grown past its parent DETACHES (keep-or-drop).
    s = drawReducer(s, { type: "setText", id: "t1", text: "an enormously long caption that flows far past the right edge of the parent rectangle" });
    expect(s.shapes.find((sh) => sh.id === "t1")!.attach).toBeUndefined();
  });

  it("uniform unit scale scales the wrap box with the type; a side stretch reflows the box, glyphs unscaled", () => {
    let s = seeded([text("t1", { text: "aaa bbb ccc", fontSize: 10, width: 40 })]);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "scaleUnit", ids: ["t1"], factor: 2, origin: { x: 0, y: 0 } });
    s = drawReducer(s, { type: "endGesture" });
    let t = s.shapes.find((sh) => sh.id === "t1") as TextShape;
    expect(t.fontSize).toBe(20);
    expect(t.width).toBe(80); // same lines, bigger type
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "stretchUnit", ids: ["t1"], fx: 1.5, fy: 1, origin: { x: 0, y: 0 } });
    s = drawReducer(s, { type: "endGesture" });
    t = s.shapes.find((sh) => sh.id === "t1") as TextShape;
    expect(t.fontSize).toBe(20); // glyphs untouched
    expect(t.width).toBe(120); // the box stretched — lines reflow
  });
});

describe("the lane — hue families, shades, cycling (setShade / cyclePaint / cycleShade)", () => {
  const sel = (s: DrawState, ids: string[]) => drawReducer(s, { type: "select", ids });

  it("SHADES integrity: 5 lowercase distinct rungs per family, classic ink at BASE_SHADE; familyOf/shadeIndexOf round-trip", () => {
    for (const f of HUE_FAMILIES) {
      const ramp = SHADES[f];
      expect(ramp).toHaveLength(5);
      expect(new Set(ramp).size).toBe(5);
      ramp.forEach((c, i) => {
        expect(c).toBe(c.toLowerCase());
        expect(familyOf(c)).toBe(f);
        expect(familyOf(c.toUpperCase())).toBe(f); // case-insensitive
        expect(shadeIndexOf(c)).toBe(i);
      });
      // Adaptive ink stays honest over the extremes used as FILLS: bright ink
      // on the darkest rung, dark ink on the lightest tint.
      expect(contrastSolidOver(ramp[4])).toBe(CONTRAST_BRIGHT);
      expect(contrastSolidOver(ramp[0])).toBe(CONTRAST_DARK);
      // The ramp darkens strictly rung by rung, and its bright pole stays a
      // clearly-colored pastel — never washed toward white (lum ceiling).
      for (let i = 1; i < ramp.length; i++) expect(hexLum(ramp[i])).toBeLessThan(hexLum(ramp[i - 1]));
      expect(hexLum(ramp[0])).toBeLessThan(0.8);
      expect(hexLum(ramp[0])).toBeGreaterThan(0.55);
    }
    // The classic toolbar inks ARE the base rung of each family.
    expect(HUE_FAMILIES.map((f) => SHADES[f][BASE_SHADE])).toEqual([...INK_COLORS]);
    expect(familyOf(CONTRAST_INK)).toBeNull();
    expect(familyOf("#ffffff")).toBeNull();
    expect(shadeIndexOf("#ffffff")).toBe(-1);
  });

  it("selecting pulls the selection's shades into the lane (durable sync, no history)", () => {
    const s0 = seeded([
      box("A", { stroke: "#7a1e22", fill: "#86b2f9" }), // darkest red stroke, lightest blue fill
      box("B", { stroke: CONTRAST_INK }),
    ]);
    expect(s0.strokeShades.red).toBe("#e5484d");
    const s1 = sel(s0, ["A", "B"]);
    expect(s1.strokeShades.red).toBe("#7a1e22"); // pulled by the selection
    expect(s1.fillShades.blue).toBe("#86b2f9"); // pulled at the OTHER level
    expect(s1.strokeShades.blue).toBe("#3b82f6"); // stroke blue untouched
    expect(s1.fillShades.red).toBe(SHADES.red[0]); // fill red untouched (the default pastel)
    expect(s1.past).toHaveLength(0); // sync is pref-like — no history entry
    const s2 = sel(s1, []);
    expect(s2.strokeShades.red).toBe("#7a1e22"); // durable past deselect
  });

  it("setShade retunes the lane; nothing selected → it just stays; ambient follows only within its family", () => {
    const s0 = seeded([]);
    const s1 = drawReducer(s0, { type: "setShade", level: "stroke", family: "red", shade: "#b02f35" });
    expect(s1.strokeShades.red).toBe("#b02f35");
    expect(s1.fillShades.red).toBe(SHADES.red[0]); // levels are independent
    expect(s1.color).toBe(CONTRAST_INK); // adaptive ambient does NOT follow
    expect(s1.past).toHaveLength(0);
    // Ambient inside the family follows the retune (the pen keeps painting red).
    const s2 = drawReducer(s1, { type: "setColor", color: "#b02f35" });
    const s3 = drawReducer(s2, { type: "setShade", level: "stroke", family: "red", shade: "#7a1e22" });
    expect(s3.color).toBe("#7a1e22");
    // No-op / invalid picks return the state untouched (no churn).
    expect(drawReducer(s3, { type: "setShade", level: "stroke", family: "red", shade: "#7a1e22" })).toBe(s3);
    expect(drawReducer(s3, { type: "setShade", level: "stroke", family: "blue", shade: "#7a1e22" })).toBe(s3); // shade ∉ family
  });

  it("setShade with a selection repaints that family's classes at that level — one undo step, other families/levels untouched", () => {
    const s0 = sel(
      seeded([
        box("A", { stroke: "#e5484d" }),
        box("B", { stroke: "#b02f35", fill: "#e5484d" }), // a second red rung + a red fill
        box("C", { stroke: "#3b82f6" }),
      ]),
      ["A", "B", "C"]
    );
    const strokes = (st: DrawState) => st.shapes.map((sh) => sh.stroke);
    const s1 = drawReducer(s0, { type: "setShade", level: "stroke", family: "red", shade: "#7a1e22" });
    expect(strokes(s1)).toEqual(["#7a1e22", "#7a1e22", "#3b82f6"]); // the whole family unifies
    expect((s1.shapes[1] as BoxShape).fill).toBe("#e5484d"); // fill level untouched
    expect(s1.past).toHaveLength(1);
    expect(s1.selectedIds).toEqual(["A", "B", "C"]);
    expect(strokes(drawReducer(s1, { type: "undo" }))).toEqual(["#e5484d", "#b02f35", "#3b82f6"]);
    // Fill level: retune red's FILL rung — only B's fill moves, strokes stay.
    const s2 = drawReducer(s0, { type: "setShade", level: "fill", family: "red", shade: "#eb7074" });
    expect((s2.shapes[1] as BoxShape).fill).toBe("#eb7074");
    expect(strokes(s2)).toEqual(["#e5484d", "#b02f35", "#3b82f6"]);
    expect(s2.fillShades.red).toBe("#eb7074");
  });

  it("cyclePaint walks the lane with the ARMED shades; wraps through the specials; selection repaints like a click", () => {
    let st = seeded([]);
    st = drawReducer(st, { type: "setShade", level: "stroke", family: "red", shade: "#7a1e22" });
    st = drawReducer(st, { type: "cyclePaint", level: "stroke" });
    expect(st.color).toBe("#7a1e22"); // adaptive → red's ARMED shade, not the base
    st = drawReducer(st, { type: "cyclePaint", level: "stroke" });
    expect(st.color).toBe("#f5a623");
    st = drawReducer(st, { type: "cyclePaint", level: "stroke" });
    st = drawReducer(st, { type: "cyclePaint", level: "stroke" });
    expect(st.color).toBe("#3b82f6");
    st = drawReducer(st, { type: "cyclePaint", level: "stroke" });
    expect(st.color).toBe(CONTRAST_INK); // wraps to adaptive
    // Fill lane: none → red → … → blue → none, each column contributing its
    // ARMED fill shade — out of the box that's the pastels, not the bases.
    st = drawReducer(st, { type: "cyclePaint", level: "fill" });
    expect(st.fill).toBe(SHADES.red[0]);
    for (let i = 0; i < 3; i++) st = drawReducer(st, { type: "cyclePaint", level: "fill" });
    expect(st.fill).toBe(SHADES.blue[0]);
    st = drawReducer(st, { type: "cyclePaint", level: "fill" });
    expect(st.fill).toBeNull();
    // With a selection it applies exactly like a toolbar click.
    const s0 = sel(seeded([box("A", { stroke: CONTRAST_INK })]), ["A"]);
    const s1 = drawReducer(s0, { type: "cyclePaint", level: "stroke" });
    expect(s1.shapes[0].stroke).toBe("#e5484d");
    expect(s1.past).toHaveLength(1);
  });

  it("cycleShade digs into the current column (ambient, or the selection's single column); mixed → no-op", () => {
    let st = seeded([]);
    st = drawReducer(st, { type: "setColor", color: "#30a46c" });
    st = drawReducer(st, { type: "cycleShade", level: "stroke" });
    expect(st.strokeShades.green).toBe("#1f7a4e"); // base → one rung darker
    expect(st.color).toBe("#1f7a4e"); // ambient followed
    st = drawReducer(st, { type: "cycleShade", level: "stroke" });
    st = drawReducer(st, { type: "cycleShade", level: "stroke" });
    expect(st.color).toBe(SHADES.green[0]); // wrapped past darkest to the lightest tint
    expect(st.fillShades.green).toBe(SHADES.green[0]); // fill level independent (still its default pastel)
    // A single-family selection digs THAT family even under adaptive ambient.
    const s0 = sel(seeded([box("A", { stroke: "#e5484d" })]), ["A"]);
    const s1 = drawReducer(s0, { type: "cycleShade", level: "stroke" });
    expect(s1.shapes[0].stroke).toBe("#b02f35");
    expect(s1.color).toBe(CONTRAST_INK); // adaptive ambient stays put
    // Mixed families → no guessing, identity no-op.
    const m0 = sel(seeded([box("A", { stroke: "#e5484d" }), box("B", { stroke: "#3b82f6" })]), ["A", "B"]);
    expect(drawReducer(m0, { type: "cycleShade", level: "stroke" })).toBe(m0);
  });
});

describe("the specials column — smart / none + the gray ramp", () => {
  const sel = (s: DrawState, ids: string[]) => drawReducer(s, { type: "select", ids });

  it("GRAYS integrity: 5 distinct lowercase rungs, poles ARE the adaptive resolutions, strictly darkening; no hue family claims them", () => {
    expect(GRAYS).toHaveLength(5);
    expect(new Set(GRAYS).size).toBe(5);
    expect(GRAYS[0]).toBe(CONTRAST_BRIGHT); // "basically white" — the bright adaptive ink
    expect(GRAYS[4]).toBe(CONTRAST_DARK); // "basically black" — the dark adaptive ink
    for (const g of GRAYS) {
      expect(g).toBe(g.toLowerCase());
      expect(familyOf(g)).toBeNull();
      expect(shadeIndexOf(g)).toBe(-1);
    }
    for (let i = 1; i < GRAYS.length; i++) expect(hexLum(GRAYS[i])).toBeLessThan(hexLum(GRAYS[i - 1]));
    // Adaptive ink stays honest over grays used as fills.
    expect(contrastSolidOver(GRAYS[0])).toBe(CONTRAST_DARK);
    expect(contrastSolidOver(GRAYS[4])).toBe(CONTRAST_BRIGHT);
  });

  it("defaults: strokes arm the bases, fills arm the PASTEL pole; specials arm smart / none", () => {
    const s = initialDrawState();
    for (const f of HUE_FAMILIES) {
      expect(s.strokeShades[f]).toBe(SHADES[f][BASE_SHADE]); // classic inks up top
      expect(s.fillShades[f]).toBe(SHADES[f][0]); // softer fills out of the box
      expect(hexLum(s.fillShades[f])).toBeGreaterThan(hexLum(s.strokeShades[f]));
    }
    expect(s.strokeSpecial).toBe(CONTRAST_INK);
    expect(s.fillSpecial).toBeNull();
  });

  it("setShade on the gray column retunes the specials slot; ambient follows only when it operates in the column", () => {
    const s0 = seeded([]);
    const s1 = drawReducer(s0, { type: "setShade", level: "stroke", family: "gray", shade: "#7d7d7d" });
    expect(s1.strokeSpecial).toBe("#7d7d7d");
    expect(s1.color).toBe("#7d7d7d"); // adaptive ambient IS a specials class — it follows
    expect(s1.past).toHaveLength(0);
    // Arm smart back: the ambient (now a gray — still in-column) follows home.
    const s2 = drawReducer(s1, { type: "setShade", level: "stroke", family: "gray", shade: CONTRAST_INK });
    expect(s2.strokeSpecial).toBe(CONTRAST_INK);
    expect(s2.color).toBe(CONTRAST_INK);
    // A hue ambient is NOT in the column: the lane retunes, the pen stays red.
    const r0 = drawReducer(seeded([]), { type: "setColor", color: "#e5484d" });
    const r1 = drawReducer(r0, { type: "setShade", level: "stroke", family: "gray", shade: "#111111" });
    expect(r1.strokeSpecial).toBe("#111111");
    expect(r1.color).toBe("#e5484d");
    // Fill level: none ambient follows into the gray, and back to none.
    const f1 = drawReducer(s0, { type: "setShade", level: "fill", family: "gray", shade: "#454545" });
    expect(f1.fillSpecial).toBe("#454545");
    expect(f1.fill).toBe("#454545");
    const f2 = drawReducer(f1, { type: "setShade", level: "fill", family: "gray", shade: null });
    expect(f2.fillSpecial).toBeNull();
    expect(f2.fill).toBeNull();
    // No-ops / invalid picks return the state untouched.
    expect(drawReducer(s2, { type: "setShade", level: "stroke", family: "gray", shade: CONTRAST_INK })).toBe(s2);
    expect(drawReducer(s0, { type: "setShade", level: "stroke", family: "gray", shade: "#e5484d" })).toBe(s0); // a hue is not a gray
    expect(drawReducer(s0, { type: "setShade", level: "stroke", family: "gray", shade: null })).toBe(s0); // the stroke none is the NO_STROKE sentinel, never null
    expect(drawReducer(s0, { type: "setShade", level: "fill", family: "gray", shade: CONTRAST_INK })).toBe(s0); // fills can't be smart
    expect(drawReducer(s0, { type: "setShade", level: "stroke", family: "red", shade: null })).toBe(s0); // hue rungs are never none
  });

  it("setShade gray with a selection unifies the column's classes at that level — smart + grays (+ none for fills), hues untouched", () => {
    const s0 = sel(
      seeded([
        box("A", { stroke: CONTRAST_INK }), // smart stroke, unfilled
        box("B", { stroke: "#111111", fill: "#b8b8b8" }), // gray stroke + gray fill
        box("C", { stroke: "#e5484d", fill: "#f19a9d" }), // red operates elsewhere
      ]),
      ["A", "B", "C"]
    );
    const strokes = (st: DrawState) => st.shapes.map((sh) => sh.stroke);
    const s1 = drawReducer(s0, { type: "setShade", level: "stroke", family: "gray", shade: "#7d7d7d" });
    expect(strokes(s1)).toEqual(["#7d7d7d", "#7d7d7d", "#e5484d"]); // smart + gray unify, red stays
    expect(s1.strokeSpecial).toBe("#7d7d7d");
    expect(s1.past).toHaveLength(1); // one undo step
    expect(strokes(drawReducer(s1, { type: "undo" }))).toEqual([CONTRAST_INK, "#111111", "#e5484d"]);
    // Fill level: none IS a class of this column — unfilled shapes gain the gray.
    const f1 = drawReducer(s0, { type: "setShade", level: "fill", family: "gray", shade: "#454545" });
    expect((f1.shapes[0] as BoxShape).fill).toBe("#454545"); // none → gray
    expect((f1.shapes[1] as BoxShape).fill).toBe("#454545"); // gray → gray
    expect((f1.shapes[2] as BoxShape).fill).toBe("#f19a9d"); // red fill stays
    // …and picking none strips exactly the column's fills.
    const f2 = drawReducer(f1, { type: "setShade", level: "fill", family: "gray", shade: null });
    expect((f2.shapes[0] as BoxShape).fill).toBeUndefined();
    expect((f2.shapes[1] as BoxShape).fill).toBeUndefined();
    expect((f2.shapes[2] as BoxShape).fill).toBe("#f19a9d");
    expect(f2.fillSpecial).toBeNull();
  });

  it("selecting pulls specials classes into the lane (smart / a gray / none), durably", () => {
    const s0 = seeded([box("A", { stroke: "#454545", fill: "#b8b8b8" }), box("B", { stroke: CONTRAST_INK })]);
    const s1 = sel(s0, ["A"]);
    expect(s1.strokeSpecial).toBe("#454545");
    expect(s1.fillSpecial).toBe("#b8b8b8");
    expect(s1.past).toHaveLength(0);
    const s2 = sel(s1, []);
    expect(s2.strokeSpecial).toBe("#454545"); // durable past deselect
    const s3 = sel(s2, ["B"]);
    expect(s3.strokeSpecial).toBe(CONTRAST_INK); // smart is a class too
    expect(s3.fillSpecial).toBeNull(); // B is unfilled — none pulls in
  });

  it("cycleShade digs the specials strip: smart → none → grays → wrap (fill: none → grays), ambient riding along", () => {
    let st = seeded([]);
    st = drawReducer(st, { type: "cycleShade", level: "stroke" });
    expect(st.strokeSpecial).toBe(NO_STROKE); // smart digs into no-stroke first
    st = drawReducer(st, { type: "cycleShade", level: "stroke" });
    expect(st.strokeSpecial).toBe(GRAYS[0]); // then the brightest gray
    expect(st.color).toBe(GRAYS[0]);
    st = drawReducer(st, { type: "cycleShade", level: "stroke", dir: -1 });
    st = drawReducer(st, { type: "cycleShade", level: "stroke", dir: -1 });
    expect(st.color).toBe(CONTRAST_INK); // back up through none to smart
    st = drawReducer(st, { type: "cycleShade", level: "stroke", dir: -1 });
    expect(st.color).toBe(GRAYS[4]); // wraps to near-black
    st = drawReducer(st, { type: "cycleShade", level: "fill" });
    expect(st.fillSpecial).toBe(GRAYS[0]); // none digs the same ramp
    expect(st.fill).toBe(GRAYS[0]);
    st = drawReducer(st, { type: "cycleShade", level: "fill", dir: -1 });
    expect(st.fill).toBeNull();
    // An all-specials selection digs the strip even under a hue ambient…
    const s0 = sel(drawReducer(seeded([box("A", { stroke: CONTRAST_INK })]), { type: "setColor", color: "#e5484d" }), ["A"]);
    const s1 = drawReducer(s0, { type: "cycleShade", level: "stroke" });
    expect(s1.shapes[0].stroke).toBe(NO_STROKE);
    expect(s1.color).toBe("#e5484d"); // the red pen is not in the column — stays
    // …and smart + hue is a MIXED selection now: no guessing, no-op.
    const m0 = sel(seeded([box("A", { stroke: CONTRAST_INK }), box("B", { stroke: "#e5484d" })]), ["A", "B"]);
    expect(drawReducer(m0, { type: "cycleShade", level: "stroke" })).toBe(m0);
  });

  it("cyclePaint's specials stop paints the ARMED special, both levels", () => {
    let st = drawReducer(seeded([]), { type: "setShade", level: "stroke", family: "gray", shade: "#111111" });
    st = drawReducer(st, { type: "setColor", color: "#e5484d" });
    st = drawReducer(st, { type: "cyclePaint", level: "stroke", dir: -1 }); // red → the specials stop
    expect(st.color).toBe("#111111"); // not smart — the armed gray
    st = drawReducer(st, { type: "cyclePaint", level: "stroke" });
    expect(st.color).toBe("#e5484d"); // a gray sits AT the specials stop — steps into red
    let sf = drawReducer(seeded([]), { type: "setShade", level: "fill", family: "gray", shade: "#b8b8b8" });
    sf = drawReducer(sf, { type: "setFill", fill: SHADES.red[0] });
    sf = drawReducer(sf, { type: "cyclePaint", level: "fill", dir: -1 });
    expect(sf.fill).toBe("#b8b8b8");
  });
});

describe("the session slice — toSession / restore across reloads", () => {
  it("toSession → initialDrawState({session}) round-trips the whole toolbar + selection", () => {
    const shapes = [box("a"), box("b", { x: 200 })];
    const s: DrawState = {
      ...seeded(shapes),
      tool: "rect",
      baseTool: "select",
      shapeVariant: "ellipse",
      lineVariant: "darrow",
      color: SHADES.blue[3],
      fill: SHADES.red[0],
      strokeShades: { ...baseShades(), red: SHADES.red[4], blue: SHADES.blue[3] },
      fillShades: { ...pastelShades(), amber: SHADES.amber[1] },
      strokeSpecial: GRAYS[2],
      fillSpecial: GRAYS[1],
      strokeWidth: 6,
      strokeStyle: "dashed",
      selectedIds: ["a", "b"],
    };
    const restored = initialDrawState(toDoc(s), { session: toSession(s) });
    const keys = [
      "tool",
      "baseTool",
      "shapeVariant",
      "lineVariant",
      "color",
      "fill",
      "strokeShades",
      "fillShades",
      "strokeSpecial",
      "fillSpecial",
      "strokeWidth",
      "strokeStyle",
      "selectedIds",
    ] as const;
    for (const k of keys) expect(restored[k], k).toEqual(s[k]);
    // History + in-flight gesture state stay transient by design.
    expect(restored.past).toEqual([]);
    expect(restored.future).toEqual([]);
    expect(restored.draftId).toBeNull();
    expect(restored.gestureBase).toBeNull();
  });

  it("the restored selection keeps only ids that still exist in the doc, deduped", () => {
    const sess: DrawSession = { ...toSession(seeded([box("a")])), selectedIds: ["a", "ghost", "a"] };
    const restored = initialDrawState({ shapes: [box("a")], width: 400, height: 300 }, { session: sess });
    expect(restored.selectedIds).toEqual(["a"]);
  });

  it("cross-version garbage falls back field by field (valid fields still pull), never throws", () => {
    const junk = {
      tool: "laser",
      baseTool: "eraser", // not a selectable tool → pen
      shapeVariant: "blob",
      lineVariant: 7,
      color: "",
      fill: 7,
      strokeShades: { red: 5, blue: SHADES.blue[4] },
      fillShades: "nope",
      strokeSpecial: "",
      fillSpecial: 3,
      strokeWidth: -4,
      strokeStyle: "wavy",
      selectedIds: "a",
    } as unknown as DrawSession;
    const d = initialDrawState(undefined, { session: junk });
    const dflt = initialDrawState();
    expect(d.tool).toBe("pen"); // invalid tool falls to the (also-fallen) baseTool
    expect(d.baseTool).toBe("pen");
    expect(d.shapeVariant).toBe(dflt.shapeVariant);
    expect(d.lineVariant).toBe(dflt.lineVariant);
    expect(d.color).toBe(dflt.color);
    expect(d.fill).toBeNull();
    expect(d.strokeShades).toEqual({ ...dflt.strokeShades, blue: SHADES.blue[4] });
    expect(d.fillShades).toEqual(dflt.fillShades);
    expect(d.strokeSpecial).toBe(CONTRAST_INK);
    expect(d.fillSpecial).toBeNull();
    expect(d.strokeWidth).toBe(dflt.strokeWidth);
    expect(d.strokeStyle).toBe("solid");
    expect(d.selectedIds).toEqual([]);
  });

  it("a valid one-use tool restores as-is; a missing tool falls back to the restored baseTool", () => {
    const base = toSession(initialDrawState());
    expect(initialDrawState(undefined, { session: { ...base, tool: "eraser", baseTool: "select" } }).tool).toBe("eraser");
    const noTool: Partial<DrawSession> = { ...base, baseTool: "select" };
    delete noTool.tool;
    const d = initialDrawState(undefined, { session: noTool as DrawSession });
    expect(d.baseTool).toBe("select");
    expect(d.tool).toBe("select");
  });
});

describe("shape distortion — vector node geometry (pure)", () => {
  const rect = (o: Partial<BoxShape> = {}) => box("r", { type: "rect", x: 10, y: 20, width: 40, height: 30, ...o });
  const ell = (o: Partial<BoxShape> = {}) => box("e", { type: "ellipse", x: 0, y: 0, width: 100, height: 60, ...o });

  const bbox = (flat: number[]) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      minX = Math.min(minX, flat[i]); maxX = Math.max(maxX, flat[i]);
      minY = Math.min(minY, flat[i + 1]); maxY = Math.max(maxY, flat[i + 1]);
    }
    return { minX, minY, maxX, maxY };
  };
  const shoelace = (flat: number[]) => {
    let a = 0; const m = flat.length / 2;
    for (let i = 0, j = m - 1; i < m; j = i++) a += (flat[j * 2] + flat[i * 2]) * (flat[j * 2 + 1] - flat[i * 2 + 1]);
    return Math.abs(a / 2);
  };

  it("isBox / isDistorted narrow correctly (a ring needs >=3 nodes)", () => {
    expect(isBox(rect())).toBe(true);
    expect(isBox(text("t"))).toBe(false);
    expect(isDistorted(rect())).toBe(false); // parametric until edited
    const d = { ...rect(), nodes: seedNodes(rect()) };
    expect(isDistorted(d)).toBe(true);
    expect(isDistorted({ ...d, nodes: d.nodes.slice(0, 2) })).toBe(false);
  });

  it("seedNodes rect: four handleless corners spanning [0,w]×[0,h]", () => {
    const n = seedNodes(rect());
    expect(n.map((p) => [p.x, p.y])).toEqual([[0, 0], [40, 0], [40, 30], [0, 30]]);
    expect(n.every((p) => !p.hIn && !p.hOut)).toBe(true);
  });

  it("seedNodes diamond: four handleless edge-midpoints", () => {
    const n = seedNodes(box("d", { type: "diamond", x: 0, y: 0, width: 40, height: 30 }));
    expect(n.map((p) => [p.x, p.y])).toEqual([[20, 0], [40, 15], [20, 30], [0, 15]]);
    expect(n.every((p) => !p.hIn && !p.hOut)).toBe(true);
  });

  it("seedNodes ellipse: four κ-handled anchors whose flattened outline IS the ellipse", () => {
    const n = seedNodes(ell());
    expect(n).toHaveLength(4);
    expect(n.every((p) => p.hIn && p.hOut)).toBe(true);
    const flat = flattenNodes(n);
    const b = bbox(flat);
    expect(b.minX).toBeCloseTo(0, 1);
    expect(b.minY).toBeCloseTo(0, 1);
    expect(b.maxX).toBeCloseTo(100, 0);
    expect(b.maxY).toBeCloseTo(60, 0);
    // Area of the sampled outline ≈ π·rx·ry (proves it's a real ellipse, not a diamond).
    const exact = Math.PI * 50 * 30;
    expect(Math.abs(shoelace(flat) - exact) / exact).toBeLessThan(0.01);
  });

  it("nodesOf returns stored nodes, else the seed", () => {
    const s = rect();
    expect(nodesOf(s)).toEqual(seedNodes(s));
    const custom: PathNode[] = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }];
    expect(nodesOf({ ...s, nodes: custom })).toBe(custom);
  });

  it("flattenNodes: a straight ring is just its anchors; a curved ring subdivides", () => {
    expect(flattenNodes(seedNodes(rect()))).toHaveLength(4 * 2);
    expect(flattenNodes(seedNodes(ell()))).toHaveLength(4 * 20 * 2);
  });

  it("pathData: rect ring is all straight (M/L/Z); ellipse ring is cubic (C); offset shifts the start", () => {
    const rd = pathData(seedNodes(rect()));
    expect(rd).toMatch(/^M .* L .* L .* L .* Z$/);
    expect(rd).not.toContain("C");
    expect(pathData(seedNodes(ell()))).toContain("C");
    expect(pathData([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 100, 200).startsWith("M 100 200")).toBe(true);
  });

  it("pathPolygon is ABSOLUTE (nodes offset by shape x/y)", () => {
    const s = { ...rect(), nodes: seedNodes(rect()) }; // x=10, y=20
    const poly = pathPolygon(s);
    expect([poly[0], poly[1]]).toEqual([10, 20]); // first anchor (0,0) → (10,20)
    expect(pointInPolygon(30, 35, poly)).toBe(true); // interior
    expect(pointInPolygon(200, 200, poly)).toBe(false);
  });

  it("normalizeNodes re-origins to [0,w]×[0,h] + re-syncs x/y/w/h, holding absolute positions fixed", () => {
    const nodes: PathNode[] = [{ x: -10, y: -5 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];
    const s = { ...rect(), x: 100, y: 100, nodes } as BoxShape & { nodes: PathNode[] };
    const beforeAbs = pathPolygon(s).slice(0, 2); // (90, 95)
    const out = normalizeNodes(s);
    expect(out.nodes![0]).toMatchObject({ x: 0, y: 0 });
    expect([out.x, out.y]).toEqual([90, 95]); // origin shifted by the (-10,-5) poke
    expect([out.width, out.height]).toEqual([50, 35]);
    expect(pathPolygon(out).slice(0, 2)).toEqual(beforeAbs); // first anchor didn't move on screen
  });

  it("cloneShape deep-clones nodes — mutating the clone can't reach the original", () => {
    const s = { ...rect(), nodes: seedNodes(rect()) } as BoxShape;
    const c = cloneShape(s) as BoxShape;
    expect(c.nodes).not.toBe(s.nodes);
    expect(c.nodes![0]).not.toBe(s.nodes![0]);
    c.nodes![0].x = 999;
    expect(s.nodes![0].x).toBe(0);
  });

  it("fillAt: a distorted CONCAVE outline rejects clicks in its bbox 'dents'", () => {
    // An L: top strip (y 0..30, full width) + right column (x 30..60, y 30..60).
    const nodes: PathNode[] = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 30, y: 60 }, { x: 30, y: 30 }, { x: 0, y: 30 }];
    const s: BoxShape = { ...box("L"), type: "rect", x: 0, y: 0, width: 60, height: 60, fill: "#f00", nodes };
    expect(fillAt([s], 10, 10)).toBe("#f00"); // top strip
    expect(fillAt([s], 45, 45)).toBe("#f00"); // right column
    expect(fillAt([s], 10, 45)).toBe(null); // the notch — in the bbox, outside the outline
  });
});

describe("shape distortion — point-edit reducer", () => {
  const rectShape = box("r", { type: "rect", x: 0, y: 0, width: 40, height: 30 });
  const start = () => seeded([rectShape]);
  const enter = () => drawReducer(start(), { type: "enterPathEdit", id: "r" });
  const editing = (st: DrawState) => st.shapes.find((sh) => sh.id === st.editingPathId) as BoxShape | undefined;

  it("enterPathEdit selects + arms the sub-mode; exitPathEdit clears it", () => {
    let st = enter();
    expect(st.editingPathId).toBe("r");
    expect(st.selectedIds).toEqual(["r"]);
    st = drawReducer(st, { type: "exitPathEdit" });
    expect(st.editingPathId).toBe(null);
  });

  it("enterPathEdit no-ops off a box shape, a missing id, or a vectorEdit-off board", () => {
    expect(drawReducer(start(), { type: "enterPathEdit", id: "nope" }).editingPathId).toBe(null);
    expect(drawReducer(seeded([text("t")]), { type: "enterPathEdit", id: "t" }).editingPathId).toBe(null);
    const off = initialDrawState({ shapes: [rectShape], width: 400, height: 300 }, { features: { vectorEdit: false } });
    expect(drawReducer(off, { type: "enterPathEdit", id: "r" }).editingPathId).toBe(null);
  });

  it("moveNode seeds nodes on first edit, lands the anchor at the absolute target, re-syncs the bbox", () => {
    const st = drawReducer(enter(), { type: "moveNode", index: 0, x: -10, y: -5 });
    const sh = editing(st)!;
    expect(isDistorted(sh)).toBe(true);
    expect([sh.x, sh.y]).toEqual([-10, -5]);
    expect([sh.width, sh.height]).toEqual([50, 35]);
    expect(pathPolygon(sh).slice(0, 2)).toEqual([-10, -5]); // node 0 sits at the drag target
  });

  it("a node DRAG (beginGesture … moveNode×N … endGesture) is ONE undo entry; undo restores the parametric shape", () => {
    let st = enter();
    st = drawReducer(st, { type: "beginGesture" });
    st = drawReducer(st, { type: "moveNode", index: 1, x: 60, y: 0 });
    st = drawReducer(st, { type: "moveNode", index: 1, x: 80, y: 0 });
    expect(st.past).toHaveLength(0); // history-neutral mid-gesture
    st = drawReducer(st, { type: "endGesture" });
    expect(st.past).toHaveLength(1); // one entry for the whole drag
    expect(isDistorted(editing(st)!)).toBe(true);
    st = drawReducer(st, { type: "undo" });
    expect((st.shapes[0] as BoxShape).nodes).toBeUndefined();
  });

  it("moveHandle: a smooth anchor mirrors the opposite handle (mirror:false leaves it)", () => {
    const ell = seeded([box("e", { type: "ellipse", x: 0, y: 0, width: 100, height: 60 })]);
    const mirrored = drawReducer(drawReducer(ell, { type: "enterPathEdit", id: "e" }), { type: "moveHandle", index: 0, which: "out", x: 70, y: 0 });
    const n0 = editing(mirrored)!.nodes![0];
    expect(n0.hIn!.x).toBeCloseTo(2 * n0.x - n0.hOut!.x, 5); // point-reflected about the anchor
    expect(n0.hIn!.y).toBeCloseTo(2 * n0.y - n0.hOut!.y, 5);

    const free = drawReducer(drawReducer(ell, { type: "enterPathEdit", id: "e" }), { type: "moveHandle", index: 0, which: "out", x: 70, y: 0, mirror: false });
    const f0 = free.shapes.find((s) => s.id === "e") as BoxShape;
    expect(f0.nodes![0].hIn!.x).toBeCloseTo(50 - CIRCLE_KAPPA * 50, 4); // in-handle untouched
    expect(f0.nodes![0].hOut!.x).toBeCloseTo(70, 4);
  });

  it("addNode splits the nearest edge (a straight edge stays straight, area unchanged)", () => {
    const st = drawReducer(enter(), { type: "addNode", x: 20, y: 0 }); // midpoint of the top edge
    const sh = editing(st)!;
    expect(sh.nodes).toHaveLength(5);
    const onTop = sh.nodes!.find((n) => Math.abs(n.y) < 1e-6 && Math.abs(n.x - 20) < 1e-6)!;
    expect(onTop.hIn).toBeUndefined();
    expect(onTop.hOut).toBeUndefined();
    expect([sh.width, sh.height]).toEqual([40, 30]); // collinear insertion → same box
  });

  it("deleteNode removes an anchor but is floored at a 3-node ring", () => {
    let st = drawReducer(enter(), { type: "addNode", x: 20, y: 0 }); // 5
    st = drawReducer(st, { type: "deleteNode", index: 0 }); // 4
    st = drawReducer(st, { type: "deleteNode", index: 0 }); // 3
    expect(editing(st)!.nodes).toHaveLength(3);
    const floored = drawReducer(st, { type: "deleteNode", index: 0 });
    expect(floored).toBe(st); // no-op keeps identity
  });

  it("toggleNodeSmooth flips a corner to smooth (grows handles) and back", () => {
    // Distort first (a 5th node) so toggling one corner can't collapse to a clean primitive.
    let st = drawReducer(enter(), { type: "addNode", x: 20, y: 30 });
    st = drawReducer(st, { type: "toggleNodeSmooth", index: 0 });
    expect(editing(st)!.nodes![0].hIn).toBeDefined();
    expect(editing(st)!.nodes![0].hOut).toBeDefined();
    st = drawReducer(st, { type: "toggleNodeSmooth", index: 0 });
    expect(editing(st)!.nodes![0].hIn).toBeUndefined();
    expect(editing(st)!.nodes![0].hOut).toBeUndefined();
    expect(editing(st)!.nodes).toHaveLength(5); // still distorted (the extra node remains)
  });

  it("editing a box back to its clean primitive drops nodes (stays parametric)", () => {
    // Toggle a plain rect's corner smooth, then back → it's a clean rect again.
    let st = drawReducer(enter(), { type: "toggleNodeSmooth", index: 0 });
    expect(isDistorted(st.shapes[0])).toBe(true);
    st = drawReducer(st, { type: "toggleNodeSmooth", index: 0 });
    expect((st.shapes[0] as BoxShape).nodes).toBeUndefined();
  });

  it("resetPath drops nodes back to the parametric primitive, keeping the current bbox", () => {
    const st = drawReducer(drawReducer(enter(), { type: "moveNode", index: 2, x: 60, y: 50 }), { type: "resetPath" });
    const sh = editing(st)!;
    expect(sh.nodes).toBeUndefined();
    expect([sh.x, sh.y, sh.width, sh.height]).toEqual([0, 0, 60, 50]);
  });

  it("retyping a distorted box while editing (armCluster) strips nodes AND ends the point-edit session", () => {
    let st = drawReducer(enter(), { type: "addNode", x: 20, y: 0 });
    expect(isDistorted(st.shapes[0])).toBe(true);
    expect(st.editingPathId).toBe("r"); // still editing
    st = drawReducer(st, { type: "armCluster", cluster: "shape" }); // rect → next variant, retypes the selection
    const sh = st.shapes[0] as BoxShape;
    expect(sh.type).not.toBe("rect");
    expect(sh.nodes).toBeUndefined();
    expect(st.editingPathId).toBe(null); // no editing a ghost
  });

  it("a net-zero anchor drag on a pristine shape stays parametric — no phantom history, redo preserved", () => {
    // Seed a redo entry: distort once, then undo (redo now holds the distortion).
    let st = drawReducer(enter(), { type: "moveNode", index: 0, x: -5, y: -5 });
    st = drawReducer(st, { type: "undo" });
    expect(st.future).toHaveLength(1);
    const pastBefore = st.past.length;
    // Drag an anchor OUT then exactly BACK within one gesture → lands on the seed.
    st = drawReducer(st, { type: "beginGesture" });
    st = drawReducer(st, { type: "moveNode", index: 0, x: -8, y: -8 });
    st = drawReducer(st, { type: "moveNode", index: 0, x: 0, y: 0 });
    st = drawReducer(st, { type: "endGesture" });
    expect((st.shapes[0] as BoxShape).nodes).toBeUndefined(); // pristine → parametric
    expect(st.past).toHaveLength(pastBefore); // no phantom push
    expect(st.future).toHaveLength(1); // redo NOT wiped
  });

  it("editingPathId clears when its shape leaves — delete, tool-switch, select-away, undo-removal", () => {
    expect(drawReducer(enter(), { type: "deleteSelected" }).editingPathId).toBe(null);
    expect(drawReducer(enter(), { type: "setTool", tool: "pen" }).editingPathId).toBe(null);
    expect(drawReducer(enter(), { type: "select", ids: [] }).editingPathId).toBe(null);
    let st = drawReducer(seeded([]), { type: "addShapes", shapes: [rectShape] });
    st = drawReducer(st, { type: "enterPathEdit", id: "r" });
    st = drawReducer(st, { type: "undo" }); // undo the add → shape gone
    expect(st.shapes.find((sh) => sh.id === "r")).toBeUndefined();
    expect(st.editingPathId).toBe(null);
  });
});

describe("shape distortion — resize/scale carry the outline", () => {
  // A rect distorted with one extra node on the TOP edge at x=20 (still 40×30).
  const distortedRect = (over: Partial<BoxShape> = {}) => {
    let st = drawReducer(seeded([box("r", { type: "rect", x: 0, y: 0, width: 40, height: 30, ...over })]), { type: "enterPathEdit", id: "r" });
    st = drawReducer(st, { type: "addNode", x: 20, y: 0 });
    return st.shapes[0] as BoxShape;
  };
  const hasNodeAt = (sh: BoxShape, x: number, y: number) => sh.nodes!.some((n) => Math.abs(n.x - x) < 1e-6 && Math.abs(n.y - y) < 1e-6);

  it("commitResize scales a distorted shape's nodes with its box (top-edge node x:20 → 40 at ×2 width)", () => {
    let st = seeded([distortedRect()]);
    st = drawReducer(st, { type: "enterPathEdit", id: "r" });
    st = drawReducer(st, { type: "beginGesture" });
    st = drawReducer(st, { type: "commitResize", id: "r", patch: { x: 0, y: 0, width: 80, height: 30 } });
    st = drawReducer(st, { type: "endGesture" });
    const sh = st.shapes[0] as BoxShape;
    expect([sh.width, sh.height]).toEqual([80, 30]);
    expect(hasNodeAt(sh, 40, 0)).toBe(true);
  });

  it("scaleUnit (group proxy) scales a distorted member's nodes with the unit", () => {
    const r2 = box("r2", { type: "rect", x: 60, y: 0, width: 20, height: 20, groupPath: ["g"] });
    let st = seeded([distortedRect({ groupPath: ["g"] }), r2]);
    st = drawReducer(st, { type: "select", ids: ["r"] }); // expands to unit g → [r, r2]
    st = drawReducer(st, { type: "beginGesture" });
    st = drawReducer(st, { type: "scaleUnit", ids: st.selectedIds, factor: 2, origin: { x: 0, y: 0 } });
    st = drawReducer(st, { type: "endGesture" });
    const sh = st.shapes.find((s) => s.id === "r") as BoxShape;
    expect(sh.width).toBe(80);
    expect(hasNodeAt(sh, 40, 0)).toBe(true); // (20,0) × 2
  });

  it("stretchUnit (side-anchor) scales a distorted member's nodes per-axis", () => {
    const r2 = box("r2", { type: "rect", x: 60, y: 0, width: 20, height: 20, groupPath: ["g"] });
    let st = seeded([distortedRect({ groupPath: ["g"] }), r2]);
    st = drawReducer(st, { type: "select", ids: ["r"] });
    st = drawReducer(st, { type: "beginGesture" });
    st = drawReducer(st, { type: "stretchUnit", ids: st.selectedIds, fx: 2, fy: 1, origin: { x: 0, y: 0 } });
    st = drawReducer(st, { type: "endGesture" });
    const sh = st.shapes.find((s) => s.id === "r") as BoxShape;
    expect(sh.width).toBe(80);
    expect(hasNodeAt(sh, 40, 0)).toBe(true); // fx=2 → x:20→40, fy=1 → y stays
  });

  it("a plain MOVE carries a distorted shape's outline for free (relative nodes ride x/y)", () => {
    let st = seeded([distortedRect()]);
    st = drawReducer(st, { type: "translateShapes", ids: ["r"], dx: 100, dy: 50 });
    const sh = st.shapes[0] as BoxShape;
    expect([sh.x, sh.y]).toEqual([100, 50]);
    // nodes unchanged (relative), absolute outline shifted by the move
    expect(hasNodeAt(sh, 20, 0)).toBe(true);
    expect(pathPolygon(sh).slice(0, 2)).toEqual([100, 50]);
  });
});

describe("configurable features — palette width + the opt-outs", () => {
  const seededWith = (features: Partial<DrawFeatures>, shapes: Shape[] = []) =>
    initialDrawState({ shapes, width: 400, height: 300 }, { features });

  it("resolveFeatures: defaults, clamping, and the single-color collapse", () => {
    expect(resolveFeatures()).toEqual({ paletteSize: 4, paletteResize: true, fills: true, strokeStyling: true, grouping: true, layers: true, vectorEdit: true, penMerge: true, shapes: SHAPE_TOOLS });
    expect(resolveFeatures(null)).toEqual(resolveFeatures());
    expect(resolveFeatures({ paletteSize: 0 }).paletteSize).toBe(1);
    expect(resolveFeatures({ paletteSize: 99 }).paletteSize).toBe(MAX_PALETTE);
    expect(resolveFeatures({ paletteSize: 7.6 }).paletteSize).toBe(8);
    expect(resolveFeatures({ paletteSize: Number.NaN }).paletteSize).toBe(4);
    // A 1-wide palette has no lane at all — nothing can arm a fill, so fills resolve off.
    expect(resolveFeatures({ paletteSize: 1, fills: true }).fills).toBe(false);
    expect(resolveFeatures({ fills: false, strokeStyling: false, grouping: false })).toEqual({
      paletteSize: 4,
      paletteResize: true,
      fills: false,
      strokeStyling: false,
      grouping: false,
      layers: true,
      vectorEdit: true,
      penMerge: true,
      shapes: SHAPE_TOOLS,
    });
    expect(resolveFeatures({ layers: false }).layers).toBe(false);
    expect(resolveFeatures({ vectorEdit: false }).vectorEdit).toBe(false);
    expect(resolveFeatures({ penMerge: false }).penMerge).toBe(false);
  });

  it("resolveFeatures.shapes: sanitized to known kinds in canonical order; garbage → all; explicit [] honored", () => {
    expect(resolveFeatures({ shapes: ["text", "pen", "rect"] }).shapes).toEqual(["pen", "rect", "text"]); // canonical order
    expect(resolveFeatures({ shapes: ["pen", "pen", "pen"] }).shapes).toEqual(["pen"]); // deduped
    expect(resolveFeatures({ shapes: ["pen", "wobble"] as never }).shapes).toEqual(["pen"]); // unknowns dropped
    expect(resolveFeatures({ shapes: ["wobble", "blob"] as never }).shapes).toEqual(SHAPE_TOOLS); // garbage-only → default all
    expect(resolveFeatures({ shapes: [] }).shapes).toEqual([]); // a deliberate no-creation board
    expect(resolveFeatures({}).shapes).toEqual(SHAPE_TOOLS); // absent → all
  });

  it("visibleHueFamilies: wheel-ordered prefixes of the priority list; 4 = exactly the classic lane", () => {
    expect(visibleHueFamilies(4)).toEqual(["red", "amber", "green", "blue"]); // the locked classic default
    expect(visibleHueFamilies(5)).toEqual(["red", "amber", "green", "blue", "purple"]);
    expect(visibleHueFamilies(6)).toEqual(["red", "orange", "amber", "green", "blue", "purple"]);
    expect(visibleHueFamilies(MAX_PALETTE)).toEqual([...HUE_FAMILIES]); // the full wheel, wheel order
    expect(visibleHueFamilies(1)).toEqual(["red"]);
    // Every width shows the priority prefix — just re-sorted to wheel order.
    for (let n = 1; n <= MAX_PALETTE; n++) {
      expect(new Set(visibleHueFamilies(n))).toEqual(new Set(HUE_PRIORITY.slice(0, n)));
    }
  });

  it("the 12-wide maps: globally unique rungs (familyOf stays unambiguous), base/pastel per family", () => {
    expect(HUE_FAMILIES).toHaveLength(12);
    const all = HUE_FAMILIES.flatMap((f) => [...SHADES[f]]);
    expect(new Set(all).size).toBe(all.length);
    for (const f of HUE_FAMILIES) {
      expect(baseShades()[f]).toBe(SHADES[f][BASE_SHADE]);
      expect(pastelShades()[f]).toBe(SHADES[f][0]);
    }
  });

  it("cyclePaint cycles exactly the visible columns (specials + N)", () => {
    let s = seededWith({ paletteSize: 2 });
    s = drawReducer(s, { type: "cyclePaint", level: "stroke" }); // specials → red
    expect(s.color).toBe(SHADES.red[BASE_SHADE]);
    s = drawReducer(s, { type: "cyclePaint", level: "stroke" }); // red → amber
    expect(s.color).toBe(SHADES.amber[BASE_SHADE]);
    s = drawReducer(s, { type: "cyclePaint", level: "stroke" }); // amber → wraps to specials
    expect(s.color).toBe(CONTRAST_INK);
    // At full width the NEW families are real cycle stops (wheel neighbors pink → brown → wrap).
    let w = seededWith({ paletteSize: 12 });
    w = drawReducer(w, { type: "setColor", color: SHADES.pink[BASE_SHADE] });
    w = drawReducer(w, { type: "cyclePaint", level: "stroke" });
    expect(w.color).toBe(SHADES.brown[BASE_SHADE]);
    w = drawReducer(w, { type: "cyclePaint", level: "stroke" });
    expect(w.color).toBe(CONTRAST_INK);
    // A hidden family's color (e.g. restored from a wider session) cycles like any foreign hex.
    let h = seededWith({ paletteSize: 4 });
    h = drawReducer(h, { type: "setColor", color: SHADES.purple[BASE_SHADE] });
    h = drawReducer(h, { type: "cyclePaint", level: "stroke" });
    expect(h.color).toBe(SHADES.red[BASE_SHADE]); // enters the lane at the first visible family
  });

  it("paletteSize 1 = a single-color board: the default ink pins, cycles are inert", () => {
    const s0 = initialDrawState(undefined, {
      color: "#123456",
      features: { paletteSize: 1 },
      session: { ...toSession(initialDrawState()), color: SHADES.red[2], strokeSpecial: GRAYS[0], fill: SHADES.blue[0], strokeWidth: 9 },
    });
    expect(s0.color).toBe("#123456"); // the session's color loses to the pinned single ink
    expect(s0.strokeSpecial).toBe(CONTRAST_INK);
    expect(s0.fill).toBeNull(); // size 1 implies fills off
    expect(s0.features.fills).toBe(false);
    expect(s0.strokeWidth).toBe(9); // styling is its own flag — untouched here
    expect(drawReducer(s0, { type: "cyclePaint", level: "stroke" })).toBe(s0);
    expect(drawReducer(s0, { type: "cycleShade", level: "stroke" })).toBe(s0);
  });

  it("fills off: no ambient fill survives a session restore; fill cycling is inert", () => {
    const sess = { ...toSession(initialDrawState()), fill: SHADES.red[0], fillSpecial: GRAYS[1] };
    const s0 = initialDrawState(undefined, { features: { fills: false }, session: sess });
    expect(s0.fill).toBeNull();
    expect(s0.fillSpecial).toBeNull();
    expect(drawReducer(s0, { type: "cyclePaint", level: "fill" })).toBe(s0);
    expect(drawReducer(s0, { type: "cycleShade", level: "fill" })).toBe(s0);
    expect(drawReducer(s0, { type: "cyclePaint", level: "stroke" }).color).toBe(SHADES.red[BASE_SHADE]); // stroke unaffected
  });

  it("strokeStyling off: width/style pin to the defaults across a session restore", () => {
    const sess = { ...toSession(initialDrawState()), strokeWidth: 10, strokeStyle: "dotted" as const };
    const s0 = initialDrawState(undefined, { features: { strokeStyling: false }, session: sess });
    expect(s0.strokeWidth).toBe(3);
    expect(s0.strokeStyle).toBe("solid");
  });

  it("features are config, not user state — never in the session or the doc (the lane WIDTH alone rides the session, being handle-resizable)", () => {
    const s = seededWith({ paletteSize: 12, grouping: false });
    expect("features" in toSession(s)).toBe(false);
    expect("features" in toDoc(s)).toBe(false);
    // The width round-trips as a scalar pref (the resize handle's persistence):
    // a session saved under a wide lane restores that width on a resizable
    // board; the color survives outright.
    const wide = drawReducer(s, { type: "setColor", color: SHADES.brown[1] });
    const restored = initialDrawState(undefined, { session: toSession(wide) });
    expect(restored.features.paletteSize).toBe(12);
    expect(restored.color).toBe(SHADES.brown[1]);
    // Every OTHER feature stays config-only: grouping off in the saving state
    // leaves no trace in its session.
    expect(initialDrawState(undefined, { session: toSession(s) }).features.grouping).toBe(true);
  });
});

describe("palette resize — the lane's end handle (setPaletteSize / features.paletteResize)", () => {
  it("resolveFeatures: paletteResize defaults on, false honored", () => {
    expect(resolveFeatures().paletteResize).toBe(true);
    expect(resolveFeatures({ paletteResize: false }).paletteResize).toBe(false);
  });

  it("setPaletteSize: a PREF (no history), clamped 2..MAX_PALETTE, rounded", () => {
    let s = initialDrawState();
    s = drawReducer(s, { type: "setPaletteSize", size: 7 });
    expect(s.features.paletteSize).toBe(7);
    expect(canUndo(s)).toBe(false); // lane width is a pref, not content
    expect(drawReducer(s, { type: "setPaletteSize", size: 99 }).features.paletteSize).toBe(MAX_PALETTE);
    // Floor 2, not 1: width 1 unmounts the whole lane — the handle with it — a
    // trap a drag must never reach (single-color stays a host-only config).
    expect(drawReducer(s, { type: "setPaletteSize", size: -5 }).features.paletteSize).toBe(2);
    expect(drawReducer(s, { type: "setPaletteSize", size: 5.4 }).features.paletteSize).toBe(5);
    expect(drawReducer(s, { type: "setPaletteSize", size: Number.NaN })).toBe(s); // garbage → no-op
    expect(drawReducer(s, { type: "setPaletteSize", size: 7 })).toBe(s); // unchanged → same state (no re-render)
  });

  it("setPaletteSize no-ops where the handle can't exist: paletteResize off / a single-color board", () => {
    const fixed = initialDrawState(undefined, { features: { paletteResize: false } });
    expect(drawReducer(fixed, { type: "setPaletteSize", size: 8 })).toBe(fixed);
    const single = initialDrawState(undefined, { features: { paletteSize: 1 } });
    expect(drawReducer(single, { type: "setPaletteSize", size: 8 })).toBe(single);
  });

  it("round-trips through the session — except where the board isn't resizable", () => {
    const s = drawReducer(initialDrawState(), { type: "setPaletteSize", size: 6 });
    expect(toSession(s).paletteSize).toBe(6);
    expect(initialDrawState(undefined, { session: toSession(s) }).features.paletteSize).toBe(6);
    // Non-resizable host: the config pins the width; the session's is ignored.
    const fixed = initialDrawState(undefined, { session: toSession(s), features: { paletteSize: 5, paletteResize: false } });
    expect(fixed.features.paletteSize).toBe(5);
    // Single-color host: no lane at all — ditto.
    expect(initialDrawState(undefined, { session: toSession(s), features: { paletteSize: 1 } }).features.paletteSize).toBe(1);
    // A legacy session (no width stored) keeps the host's config.
    expect(initialDrawState(undefined, { session: { ...toSession(initialDrawState()), paletteSize: undefined } }).features.paletteSize).toBe(4);
  });
});

describe("no-stroke — the transparent stroke special (NO_STROKE)", () => {
  const seededWith = (features: Partial<DrawFeatures>, shapes: Shape[] = []) =>
    initialDrawState({ shapes, width: 400, height: 300 }, { features });
  const sel = (s: DrawState, ids: string[]) => drawReducer(s, { type: "select", ids });

  it("is a specials-column class: sentinel, column identity, no hue family", () => {
    expect(isNoStroke(NO_STROKE)).toBe(true);
    expect(isNoStroke(CONTRAST_INK)).toBe(false);
    expect(strokeColumnOf(NO_STROKE)).toBe("gray");
    expect(familyOf(NO_STROKE)).toBeNull();
  });

  it("setShade arms it; the in-column ambient follows; a selection of the column restrokes to none (one undo step)", () => {
    const s0 = sel(seeded([box("a", { stroke: CONTRAST_INK, fill: "#f19a9d" }), box("b", { stroke: "#e5484d" })]), ["a", "b"]);
    const s1 = drawReducer(s0, { type: "setShade", level: "stroke", family: "gray", shade: NO_STROKE });
    expect(s1.strokeSpecial).toBe(NO_STROKE);
    expect(s1.color).toBe(NO_STROKE); // adaptive ambient is in-column — it follows
    expect(s1.shapes.find((sh) => sh.id === "a")!.stroke).toBe(NO_STROKE); // smart is a specials class → unified
    expect(s1.shapes.find((sh) => sh.id === "b")!.stroke).toBe("#e5484d"); // red is another column — untouched
    expect(s1.past).toHaveLength(1);
    // Back to smart the same way — none is a class of the column, it unifies along.
    const s2 = drawReducer(s1, { type: "setShade", level: "stroke", family: "gray", shade: CONTRAST_INK });
    expect(s2.strokeSpecial).toBe(CONTRAST_INK);
    expect(s2.shapes.find((sh) => sh.id === "a")!.stroke).toBe(CONTRAST_INK);
  });

  it("cycleShade digs the stroke specials as [smart, none, ...GRAYS] — and skips none on a fills-off board", () => {
    const s0 = seeded([]);
    const s1 = drawReducer(s0, { type: "cycleShade", level: "stroke" });
    expect(s1.strokeSpecial).toBe(NO_STROKE); // smart → none
    const s2 = drawReducer(s1, { type: "cycleShade", level: "stroke" });
    expect(s2.strokeSpecial).toBe(GRAYS[0]); // none → the gray ramp
    expect(drawReducer(s1, { type: "cycleShade", level: "stroke", dir: -1 }).strokeSpecial).toBe(CONTRAST_INK);
    // Fills off: the palette omits none entirely — smart digs straight into the grays.
    const f0 = seededWith({ fills: false });
    expect(drawReducer(f0, { type: "cycleShade", level: "stroke" }).strokeSpecial).toBe(GRAYS[0]);
    expect(drawReducer(f0, { type: "setShade", level: "stroke", family: "gray", shade: NO_STROKE })).toBe(f0); // rejected
  });

  it("cyclePaint's specials stop paints an armed none; setColor none strips the selection's strokes", () => {
    const s0 = drawReducer(seeded([]), { type: "setShade", level: "stroke", family: "gray", shade: NO_STROKE });
    // Ambient followed to none — cycle forward into red, then wrap back onto the specials stop.
    const s1 = drawReducer(s0, { type: "cyclePaint", level: "stroke" });
    expect(s1.color).toBe(SHADES.red[BASE_SHADE]);
    expect(drawReducer(s1, { type: "cyclePaint", level: "stroke", dir: -1 }).color).toBe(NO_STROKE);
    // Clicking the none-armed swatch with a selection = strip strokes (mirror of no-fill).
    const s2 = sel(seeded([box("a", { stroke: "#e5484d", fill: "#f19a9d" })]), ["a"]);
    const s3 = drawReducer(s2, { type: "setColor", color: NO_STROKE });
    expect(s3.shapes[0].stroke).toBe(NO_STROKE);
    expect(s3.past).toHaveLength(1);
  });

  it("selecting a strokeless shape pulls none into the specials slot — except on a fills-off board", () => {
    const s = sel(seeded([box("a", { stroke: NO_STROKE })]), ["a"]);
    expect(s.strokeSpecial).toBe(NO_STROKE);
    // Fills-off: the shape stays selectable, but the slot never re-arms an ink the board can't offer.
    const f = sel(seededWith({ fills: false }, [box("a", { stroke: NO_STROKE })]), ["a"]);
    expect(f.selectedIds).toEqual(["a"]);
    expect(f.strokeSpecial).toBe(CONTRAST_INK);
  });

  it("recolor merges the none class both ways (drag-a-swatch semantics)", () => {
    const s0 = sel(seeded([box("a", { stroke: NO_STROKE }), box("b", { stroke: "#e5484d" })]), ["a", "b"]);
    const toRed = drawReducer(s0, { type: "recolor", from: NO_STROKE, to: "#e5484d" });
    expect(toRed.shapes.map((sh) => sh.stroke)).toEqual(["#e5484d", "#e5484d"]);
    const toNone = drawReducer(s0, { type: "recolor", from: "#e5484d", to: NO_STROKE });
    expect(toNone.shapes.map((sh) => sh.stroke)).toEqual([NO_STROKE, NO_STROKE]);
  });

  it("no-stroke rides the fills feature at init: a fills-off board scrubs it from the restored session", () => {
    const sess = { ...toSession(initialDrawState()), color: NO_STROKE, strokeSpecial: NO_STROKE };
    const f = initialDrawState(undefined, { features: { fills: false }, session: sess });
    expect(f.color).toBe(CONTRAST_INK);
    expect(f.strokeSpecial).toBe(CONTRAST_INK);
    // On a fills board the same session restores verbatim.
    const d = initialDrawState(undefined, { session: sess });
    expect(d.color).toBe(NO_STROKE);
    expect(d.strokeSpecial).toBe(NO_STROKE);
    // And the single-color forcing still wins over everything.
    const one = initialDrawState(undefined, { features: { paletteSize: 1 }, session: sess });
    expect(one.color).toBe(CONTRAST_INK);
    expect(one.strokeSpecial).toBe(CONTRAST_INK);
  });
});

describe("diamond — the third shape-cluster variant", () => {
  const dia = (id: string, over: Partial<BoxShape> = {}): BoxShape => ({
    id,
    type: "diamond",
    stroke: "#e5484d",
    strokeWidth: 3,
    x: 100,
    y: 100,
    width: 80,
    height: 60,
    ...over,
  });

  it("is a full cluster citizen: identity, retype round-trip, geometry preserved", () => {
    const d = dia("d");
    expect(SHAPE_VARIANTS).toEqual(["rect", "ellipse", "diamond"]);
    expect(shapeClusterOf(d)).toBe("shape"); // the model's clusterOf (aliased — a local drag-cluster helper shadows the name)
    expect(variantOf(d)).toBe("diamond");
    const asRect = toClusterVariant(d, "rect") as BoxShape;
    expect(asRect.type).toBe("rect");
    expect([asRect.x, asRect.y, asRect.width, asRect.height]).toEqual([100, 100, 80, 60]);
    expect((toClusterVariant(asRect, "diamond") as BoxShape).type).toBe("diamond");
  });

  it("draw lifecycle: drag defines the box, endDraw normalizes a negative drag, a click-tap is dropped", () => {
    let s = initialDrawState({ shapes: [], width: 400, height: 300 });
    s = drawReducer(s, { type: "beginDraw", shape: dia("d1", { x: 200, y: 150, width: 0, height: 0 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 140, y: 90 } }); // dragged up-left → negative box
    s = drawReducer(s, { type: "endDraw" });
    const drawn = s.shapes.find((sh) => sh.id === "d1") as BoxShape;
    expect(drawn.type).toBe("diamond");
    expect([drawn.x, drawn.y, drawn.width, drawn.height]).toEqual([140, 90, 60, 60]);
    expect(s.tool).toBe(s.baseTool); // one-use snap-back, like rect/ellipse
    // Degenerate: a no-drag tap commits nothing.
    let t = initialDrawState({ shapes: [], width: 400, height: 300 });
    t = drawReducer(t, { type: "beginDraw", shape: dia("d2", { x: 10, y: 10, width: 0, height: 0 }) });
    t = drawReducer(t, { type: "endDraw" });
    expect(t.shapes).toHaveLength(0);
  });

  it("diamondPoints: the four edge midpoints of the box, top→right→bottom→left", () => {
    expect(diamondPoints({ x: 100, y: 100, width: 80, height: 60 })).toEqual([140, 100, 180, 130, 140, 160, 100, 130]);
  });

  it("fillAt sees the precise rhombus interior — corners of the box are NOT inside", () => {
    const shapes: Shape[] = [dia("d", { fill: "#f5a623" })];
    expect(fillAt(shapes, 140, 130)).toBe("#f5a623"); // center
    expect(fillAt(shapes, 122, 116)).toBe("#f5a623"); // inside the top-left edge (nx+ny≈0.9)
    expect(fillAt(shapes, 106, 104)).toBeNull(); // box corner — outside the rhombus
    expect(fillAt(shapes, 178, 158)).toBeNull(); // bottom-right corner too
  });

  it("attaches radially like an ellipse: a box drawn edge-to-edge gets a radial anchor with the rhombus border distance", () => {
    // Diamond centered (140,130), hx=40, hy=30. A small rect just beyond its
    // RIGHT vertex (180,130): along dir 0 the border is at exactly hx=40.
    const target = dia("d");
    const child = box("r", { x: 184, y: 122, width: 16, height: 16 }); // center (192,130), 12 beyond the vertex
    const at = attachAt(child, [target, child], 1, true) as Attach & { kind: "radial" };
    expect(at).toBeTruthy();
    expect(at.kind).toBe("radial");
    expect(at.id).toBe("d");
    expect(at.angle).toBeCloseTo(0, 5);
    expect(at.gap).toBeCloseTo(12, 5);
  });

  it("resize + uniform scale treat it as a box member (width/height scale, position remaps)", () => {
    let s = initialDrawState({ shapes: [dia("d")], width: 400, height: 300 });
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "commitResize", id: "d", patch: { x: 50, y: 60, width: 160, height: 120 } });
    const r = s.shapes[0] as BoxShape;
    expect([r.x, r.y, r.width, r.height]).toEqual([50, 60, 160, 120]);
  });
});

describe("features.shapes — hosts list the shape tools a board mounts", () => {
  const withShapes = (shapes: DrawFeatures["shapes"], session?: Partial<DrawSession>) =>
    initialDrawState({ shapes: [], width: 400, height: 300 }, {
      features: { shapes },
      ...(session ? { session: { ...toSession(initialDrawState()), ...session } as DrawSession } : {}),
    });

  it("setTool re-guards: a disabled kind can't arm; select/eraser are never gated", () => {
    const s = withShapes(["pen", "rect"]);
    expect(drawReducer(s, { type: "setTool", tool: "diamond" }).tool).toBe(s.tool); // rejected
    expect(drawReducer(s, { type: "setTool", tool: "text" }).tool).toBe(s.tool); // rejected
    expect(drawReducer(s, { type: "setTool", tool: "rect" }).tool).toBe("rect"); // enabled kind arms
    expect(drawReducer(s, { type: "setTool", tool: "eraser" }).tool).toBe("eraser"); // board verb, ungated
    expect(drawReducer(s, { type: "setTool", tool: "select" }).tool).toBe("select");
  });

  it("armCluster cycles ONLY the enabled variants; an all-disabled cluster is inert", () => {
    // Diamond disabled → the shape cycle is rect⇄ellipse again.
    let s = withShapes(["pen", "rect", "ellipse", "line"]);
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // rect
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // → ellipse
    expect(s.tool).toBe("ellipse");
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // → rect (diamond skipped)
    expect(s.tool).toBe("rect");
    // Only diamond enabled → the cluster IS the diamond button.
    let d = withShapes(["diamond"]);
    d = drawReducer(d, { type: "armCluster", cluster: "shape" });
    expect(d.tool).toBe("diamond");
    d = drawReducer(d, { type: "armCluster", cluster: "shape" }); // one-member wrap: stays
    expect(d.tool).toBe("diamond");
    // No line variants at all → the connector key does nothing.
    const noLines = withShapes(["pen", "rect"]);
    expect(drawReducer(noLines, { type: "armCluster", cluster: "line" })).toBe(noLines);
  });

  it("selection retype walks enabled variants only — converting AWAY from a disabled kind stays possible", () => {
    // A loaded doc carries a diamond on a diamond-less board: it renders and
    // selects; the cluster tool retypes it to the remembered ENABLED variant,
    // and further taps never cycle INTO diamond.
    const diamond: Shape = { id: "d", type: "diamond", stroke: "#000", strokeWidth: 3, x: 0, y: 0, width: 40, height: 40 };
    let s = initialDrawState({ shapes: [diamond], width: 400, height: 300 }, { features: { shapes: ["pen", "rect", "ellipse"] } });
    s = drawReducer(s, { type: "select", ids: ["d"] });
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // unify → rect (remembered)
    expect(s.shapes[0].type).toBe("rect");
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // rect → ellipse
    expect(s.shapes[0].type).toBe("ellipse");
    s = drawReducer(s, { type: "armCluster", cluster: "shape" }); // ellipse → rect, NOT diamond
    expect(s.shapes[0].type).toBe("rect");
  });

  it("init forcing: restored tools/variants/baseTool all land on enabled kinds", () => {
    // Session armed diamond + pen on a board without either.
    const forced = withShapes(["rect", "text"], { tool: "diamond", baseTool: "pen", shapeVariant: "diamond", lineVariant: "darrow" });
    expect(forced.baseTool).toBe("select"); // pen gone → the well is cursor-only
    expect(forced.tool).toBe("select"); // disabled tool falls to baseTool
    expect(forced.shapeVariant).toBe("rect"); // first enabled member
    expect(forced.lineVariant).toBe("darrow"); // whole cluster disabled → memory untouched (harmless — nothing can arm it)
    // The default fresh board (no session) on a pen-less config also opens on select.
    expect(withShapes(["rect"]).tool).toBe("select");
    // With pen enabled nothing is disturbed.
    const easy = withShapes(["pen", "diamond"], { tool: "diamond", shapeVariant: "diamond" });
    expect(easy.tool).toBe("diamond");
    expect(easy.shapeVariant).toBe("diamond");
  });

  it("an explicit empty list is a no-creation board: every shape tool rejected, select/erase alive", () => {
    const s = withShapes([]);
    expect(s.tool).toBe("select");
    for (const t of SHAPE_TOOLS) expect(drawReducer(s, { type: "setTool", tool: t }).tool).toBe("select");
    expect(drawReducer(s, { type: "armCluster", cluster: "shape" })).toBe(s);
    expect(drawReducer(s, { type: "armCluster", cluster: "line" })).toBe(s);
    expect(drawReducer(s, { type: "setTool", tool: "eraser" }).tool).toBe("eraser");
  });
});

describe("cancelGesture", () => {
  it("restores the pre-gesture shapes exactly, with no history entry", () => {
    let s = initialDrawState({ shapes: [box("a", { x: 10, y: 10 })], width: 720, height: 460 });
    s = drawReducer(s, { type: "select", ids: ["a"] });
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["a"], dx: 50, dy: 30 });
    expect(s.shapes[0]).toMatchObject({ x: 60, y: 40 });
    s = drawReducer(s, { type: "cancelGesture" });
    expect(s.shapes[0]).toMatchObject({ x: 10, y: 10 });
    expect(s.gestureBase).toBeNull();
    // The board ends where it started — nothing lands in history to undo.
    expect(canUndo(s)).toBe(false);
    // Selection survives the abort — the shapes still exist, untouched.
    expect(s.selectedIds).toEqual(["a"]);
  });

  it("no-ops without a live gesture", () => {
    const s = initialDrawState({ shapes: [box("a")], width: 720, height: 460 });
    expect(drawReducer(s, { type: "cancelGesture" })).toBe(s);
  });
});

describe("pencil-doodle merge — a pen started on a pen becomes one unit", () => {
  const pen = (id: string, points: number[], over: Partial<FreehandShape> = {}): FreehandShape => ({
    id,
    type: "pen",
    stroke: "#000",
    strokeWidth: 3,
    points,
    ...over,
  });

  /** Draw a pen stroke start→…→end via the REAL begin/extend/end actions (so the
   *  merge runs exactly as it does live). distScale 1 → PEN_MERGE_DIST world px. */
  const drawPen = (s: DrawState, id: string, pts: Array<[number, number]>, explicitAttach?: boolean): DrawState => {
    s = drawReducer(s, { type: "beginDraw", shape: pen(id, [pts[0][0], pts[0][1]]) });
    for (let i = 1; i < pts.length; i++) s = drawReducer(s, { type: "extendFreehand", point: { x: pts[i][0], y: pts[i][1] } });
    return drawReducer(s, { type: "endDraw", minSize: 2, distScale: 1, explicitAttach });
  };
  const shape = (s: DrawState, id: string): Shape => s.shapes.find((x) => x.id === id)!;

  // ── pure geometry ────────────────────────────────────────────────
  it("distToSeg: zero on the segment, perpendicular off it, clamped past the ends", () => {
    expect(distToSeg(5, 0, 0, 0, 10, 0)).toBeCloseTo(0); // on the line
    expect(distToSeg(5, 4, 0, 0, 10, 0)).toBeCloseTo(4); // perpendicular
    expect(distToSeg(-3, 4, 0, 0, 10, 0)).toBeCloseTo(5); // clamped to the (0,0) end → dist to (−3,4)
    expect(distToSeg(0, 0, 4, 4, 4, 4)).toBeCloseTo(Math.hypot(4, 4)); // degenerate segment → point distance
  });

  it("isDoodleGid: only the doodle- prefix, and never undefined", () => {
    expect(isDoodleGid(DOODLE_GID_PREFIX + "x")).toBe(true);
    expect(isDoodleGid("g-manual")).toBe(false);
    expect(isDoodleGid(undefined)).toBe(false);
    expect(isDoodleGid("")).toBe(false);
  });

  // ── penSeedAt ────────────────────────────────────────────────────
  it("penSeedAt: the pen a start lands on, pen-only, nearest wins, excludes the draft", () => {
    const a = pen("a", [0, 0, 100, 0]); // horizontal at y=0
    const b = pen("b", [0, 50, 100, 50]); // horizontal at y=50
    const rect = box("r", { x: 0, y: 90, width: 100, height: 20 });
    const shapes: Shape[] = [a, b, rect];
    expect(penSeedAt({ x: 40, y: 1 }, shapes, "draft")?.id).toBe("a"); // on 'a'
    expect(penSeedAt({ x: 40, y: 49 }, shapes, "draft")?.id).toBe("b"); // nearer 'b'
    expect(penSeedAt({ x: 40, y: 25 }, shapes, "draft")).toBeUndefined(); // between, far from both
    expect(penSeedAt({ x: 40, y: 100 }, shapes, "draft")).toBeUndefined(); // over the RECT → pen-only
    expect(penSeedAt({ x: 40, y: 1 }, shapes, "a")).toBeUndefined(); // excludes the draft itself
  });

  it("penSeedAt: a thicker stroke is reachable from farther (half-width slack)", () => {
    const thin = pen("thin", [0, 0, 100, 0], { strokeWidth: 2 });
    const thick = pen("thick", [0, 0, 100, 0], { strokeWidth: 40 });
    // 15px off: outside thin's tol (12 + 1) but inside thick's (12 + 20)
    expect(penSeedAt({ x: 50, y: 15 }, [thin], "d", PEN_MERGE_DIST)).toBeUndefined();
    expect(penSeedAt({ x: 50, y: 15 }, [thick], "d", PEN_MERGE_DIST)?.id).toBe("thick");
  });

  // ── the merge, via real draw actions ─────────────────────────────
  it("a pencil started ON a loose pen wraps both into a fresh non-ungroupable doodle cluster", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]); // seed
    s = drawPen(s, "b", [[50, 1], [50, 80]]); // starts on 'a' at (50,1)
    const gid = DOODLE_GID_PREFIX + "a";
    expect(shape(s, "a").groupPath).toEqual([gid]);
    expect(shape(s, "b").groupPath).toEqual([gid]);
    expect(rootUnitKeyOf(shape(s, "a"))).toBe(rootUnitKeyOf(shape(s, "b")));
    // select one → the unit expands to both; and the unit offers NO ungroup
    s = drawReducer(s, { type: "select", ids: ["a"] });
    expect(new Set(s.selectedIds)).toEqual(new Set(["a", "b"]));
    expect(groupActionFor(s.shapes, s.selectedIds)).toBeNull();
  });

  it("a pencil started FAR from every stroke stays loose", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[0, 200], [100, 200]]); // nowhere near 'a'
    expect(shape(s, "a").groupPath).toBeUndefined();
    expect(shape(s, "b").groupPath).toBeUndefined();
  });

  it("only the START merges — a stroke that merely ENDS on another stays loose", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 200], [50, 1]]); // starts far, ends on 'a'
    expect(shape(s, "b").groupPath).toBeUndefined();
  });

  it("a pencil started on a non-pen shape does NOT merge (pens cluster with pens)", () => {
    let s = seeded([box("r", { x: 0, y: 0, width: 100, height: 100 })]);
    s = drawPen(s, "b", [[50, 50], [80, 80]]); // starts inside the rect
    expect(shape(s, "b").groupPath).toBeUndefined();
  });

  it("a degenerate tap ON a stroke joins it too", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "dot", [[50, 1]]); // a single-tap dot on 'a'
    expect(shape(s, "dot").groupPath).toEqual([DOODLE_GID_PREFIX + "a"]);
  });

  it("a third stroke started on a doodle cluster JOINS the same gid", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]); // forms doodle-a
    s = drawPen(s, "c", [[50, 40], [90, 40]]); // starts on 'b' (a member)
    const gid = DOODLE_GID_PREFIX + "a";
    for (const id of ["a", "b", "c"]) expect(shape(s, id).groupPath).toEqual([gid]);
  });

  it("a pencil started on a MANUAL group member joins that unit (adopts its root path, stays ungroupable)", () => {
    let s = seeded([pen("a", [0, 0, 100, 0]), pen("x", [0, 40, 100, 40])]);
    s = drawReducer(s, { type: "select", ids: ["a", "x"] });
    s = drawReducer(s, { type: "groupSelection", gid: "g" });
    s = drawPen(s, "b", [[50, 1], [50, 80]]); // starts on 'a' (in group g)
    expect(shape(s, "b").groupPath).toEqual(["g"]);
    s = drawReducer(s, { type: "select", ids: ["a"] });
    expect(groupActionFor(s.shapes, s.selectedIds)).toBe("ungroup"); // a manual group is still ungroupable
  });

  it("features.penMerge = false disables the merge entirely", () => {
    let s = initialDrawState({ shapes: [], width: 400, height: 300 }, { features: { penMerge: false } });
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]);
    expect(shape(s, "a").groupPath).toBeUndefined();
    expect(shape(s, "b").groupPath).toBeUndefined();
  });

  it("the merge is ONE history entry — undo un-merges, redo re-merges", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]);
    expect(shape(s, "a").groupPath).toBeDefined();
    s = drawReducer(s, { type: "undo" });
    expect(s.shapes.map((x) => x.id)).toEqual(["a"]); // 'b' gone
    expect(shape(s, "a").groupPath).toBeUndefined(); // 'a' loose again
    s = drawReducer(s, { type: "redo" });
    expect(shape(s, "a").groupPath).toEqual([DOODLE_GID_PREFIX + "a"]);
    expect(shape(s, "b").groupPath).toEqual([DOODLE_GID_PREFIX + "a"]);
  });

  it("the cluster moves as one — dragging one member carries the other", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]);
    const bStart = (shape(s, "b") as FreehandShape).points.slice(0, 2);
    s = drawReducer(s, { type: "beginGesture" });
    s = drawReducer(s, { type: "translateShapes", ids: ["a"], dx: 10, dy: 20 }); // grab only 'a'
    s = drawReducer(s, { type: "endGesture" });
    expect((shape(s, "a") as FreehandShape).points.slice(0, 2)).toEqual([10, 20]);
    expect((shape(s, "b") as FreehandShape).points.slice(0, 2)).toEqual([bStart[0] + 10, bStart[1] + 20]);
  });

  it("deleting any member deletes the whole doodle unit (it IS one stroke)", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]);
    s = drawReducer(s, { type: "deleteShapes", ids: ["b"] }); // erase just 'b'
    expect(s.shapes).toEqual([]); // 'a' went too
  });

  it("the doodle cluster survives save→reload and stays non-ungroupable", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]);
    const reloaded = initialDrawState(toDoc(s), { features: {} });
    const gid = DOODLE_GID_PREFIX + "a";
    expect(shape(reloaded, "a").groupPath).toEqual([gid]);
    expect(shape(reloaded, "b").groupPath).toEqual([gid]);
    let r = drawReducer(reloaded, { type: "select", ids: ["a"] });
    expect(groupActionFor(r.shapes, r.selectedIds)).toBeNull();
  });

  it("a doodle cluster nests under a manual ⌘G group; ungroup peels only the manual layer", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]); // doodle-a = {a,b}
    s = drawReducer(s, { type: "beginDraw", shape: box("r", { x: 200, y: 200, width: 40, height: 30 }) });
    s = drawReducer(s, { type: "updateDraw", point: { x: 240, y: 230 } });
    s = drawReducer(s, { type: "endDraw" });
    s = drawReducer(s, { type: "select", ids: ["a", "r"] }); // expands to {a,b} + {r} = 2 units
    s = drawReducer(s, { type: "groupSelection", gid: "g" });
    expect(shape(s, "a").groupPath).toEqual(["g", DOODLE_GID_PREFIX + "a"]);
    expect(shape(s, "r").groupPath).toEqual(["g"]);
    // the manual wrapper IS ungroupable
    s = drawReducer(s, { type: "select", ids: ["a"] });
    expect(groupActionFor(s.shapes, s.selectedIds)).toBe("ungroup");
    s = drawReducer(s, { type: "ungroup" });
    // manual layer peeled; the doodle cluster is intact and non-ungroupable again
    expect(shape(s, "a").groupPath).toEqual([DOODLE_GID_PREFIX + "a"]);
    expect(shape(s, "b").groupPath).toEqual([DOODLE_GID_PREFIX + "a"]);
    expect(shape(s, "r").groupPath).toBeUndefined();
    s = drawReducer(s, { type: "select", ids: ["a"] });
    expect(groupActionFor(s.shapes, s.selectedIds)).toBeNull();
  });

  // ── fleet-found regressions (fixed) ──────────────────────────────
  it("penSeedAt ranks by INK-edge — a start on a fat stroke's ink beats a nearer thin centerline", () => {
    const fat = pen("fat", [0, 0, 100, 0], { strokeWidth: 40 }); // ink spans y∈[−20,20]
    const thin = pen("thin", [0, 22, 100, 22], { strokeWidth: 2 });
    // (50,19): 1px INSIDE fat's ink, but only 3px from thin's centerline
    expect(penSeedAt({ x: 50, y: 19 }, [fat, thin], "d")?.id).toBe("fat");
  });

  it("a multi-stroke doodle annotation stays MASSLESS — grabbing its shape drags the whole scribble", () => {
    // 'a' + 'b' ENCIRCLE R (union bbox 140×140 ≫ R's 100×100), 'a' glued to R.
    const R = box("R", { x: 0, y: 0, width: 100, height: 100 });
    const gid = DOODLE_GID_PREFIX + "a";
    const at: Attach = { id: "R", kind: "box", ax: 0.5, ay: 0.5, dx: 0, dy: 0 };
    const a = pen("a", [-20, -20, 120, -20, 120, 120], { groupPath: [gid], attach: at });
    const b = pen("b", [120, 120, -20, 120, -20, -20], { groupPath: [gid] });
    // Grabbing R drags the encircling annotation — a doodle unit is a follower, not
    // an object with mass (a lone scribble already behaves this way).
    expect(new Set(moveClusterIds([R, a, b], ["R"]))).toEqual(new Set(["R", "a", "b"]));
    // But a MANUAL ⌘G group of the same strokes keeps its mass (unchanged design):
    const ga = { ...a, groupPath: ["g"] };
    const gb = { ...b, groupPath: ["g"] };
    expect(new Set(moveClusterIds([R, ga, gb], ["R"]))).toEqual(new Set(["R"]));
  });

  it("a doodle joins the seed's LAYER — a backgrounded seed keeps the cluster in back (coherent unit)", () => {
    let s = seeded([pen("a", [0, 0, 100, 0], { layer: -1 })]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]); // starts on 'a'
    expect(layerOf(shape(s, "a"))).toBe(-1);
    expect(layerOf(shape(s, "b"))).toBe(-1); // adopted the seed's layer, not left at 0
    expect(selectionLayer(s.shapes, ["a", "b"])).toBe(-1); // one coherent band, not null(mixed)
  });

  it("pasting a doodle cluster stays a non-ungroupable doodle unit (prefix survives the re-mint)", () => {
    let s = seeded([]);
    s = drawPen(s, "a", [[0, 0], [100, 0]]);
    s = drawPen(s, "b", [[50, 1], [50, 80]]);
    let n = 0;
    const clones = clonePastedShapes([shape(s, "a"), shape(s, "b")], 20, 20, () => `paste${n++}`);
    expect(clones[0].groupPath).toBeDefined();
    expect(isDoodleGid(clones[0].groupPath![0])).toBe(true); // still a doodle gid
    expect(clones[0].groupPath![0]).toBe(clones[1].groupPath![0]); // one fresh shared gid
    expect(clones[0].groupPath![0]).not.toBe(shape(s, "a").groupPath![0]); // but distinct from the source
  });

  it("joining a MANUAL group severs the draft's outward attach; a doodle cluster keeps it", () => {
    const base: Shape[] = [pen("p", [0, 50, 50, 50]), box("C", { x: 200, y: 0, width: 100, height: 100 })];
    // (a) loose seed → doodle cluster: the draft KEEPS its ⌘-attach to C (a massless
    // annotation follows the shape it's drawn against). This also proves attach fires.
    let s = seeded(base);
    s = drawPen(s, "d", [[25, 50], [199, 60]], true); // starts on 'p', far end edge-touches C, ⌘ held
    expect(shape(s, "d").groupPath?.[0]).toBe(DOODLE_GID_PREFIX + "p");
    expect((shape(s, "d") as { attach?: Attach }).attach?.id).toBe("C");
    // (b) seed in a MANUAL ⌘G group → the draft joins 'g' but its OUTWARD attach severs
    // (a manual group holds no live outward member edges — the groupSelection invariant).
    let s2 = seeded([...base, pen("q", [0, 60, 50, 60])]);
    s2 = drawReducer(s2, { type: "select", ids: ["p", "q"] });
    s2 = drawReducer(s2, { type: "groupSelection", gid: "g" });
    s2 = drawPen(s2, "d", [[25, 50], [199, 60]], true);
    expect(shape(s2, "d").groupPath).toEqual(["g"]);
    expect((shape(s2, "d") as { attach?: Attach }).attach).toBeUndefined();
  });
});
