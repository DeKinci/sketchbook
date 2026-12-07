# markup-board

## 0.3.2

### Patch Changes

- A pen ring or frame rides a piece it encircles only once everything it encircles moves: a frame drawn around a list now stays put when one line is dragged out, while a ring around a single card still follows it. A selected frame carries a ⌘-attached target lying inside it even when that target's follower is selected too. Overlap checks for large stroke groups are faster.

## 0.3.1

### Patch Changes

- Overlap riding judges a pen stroke by its ink, not its bounding box. A long diagonal, an L-bracket or a stroke grazing a corner no longer rides a card that its box merely spans; a stroke crossing a piece, or strokes encircling it (a ring, a multi-stroke doodle), still ride. Starting a drag that carries most of a large board is fast again (it had become quadratic in the number of pieces).

## 0.3.0

### Minor Changes

- Glue no longer sticks pieces together just because they touch. A list of separate text lines, or cards lying edge to edge, now move independently.

  - **Overlap rides.** A lighter piece lying on a heavier one rides it when the heavier one is dragged. "Lying on" means reaching at least `OVERLAP_DEPTH` (12 logical px, newly exported) into it on both axes, or half the narrower piece's size on that axis if that is smaller. This is computed from geometry at drag start and never stored. Equal-size pieces stay independent, and fully contained pieces still always ride.
  - **⌘/Ctrl attaches.** Holding ⌘ (Ctrl on Windows/Linux) while dropping a dragged piece, finishing a draw, or placing a text or image attaches it to a border it touches, inside or outside. The edge glow shows only while the modifier is held. ⌘/Ctrl-click on a group member still deep-selects, because the modifier is read during the drag and at release, never at pointer-down.
  - **An attached piece follows its target whatever their sizes.** Dragging the target brings it along. Dropped back within reach of the same target without the modifier, it stays attached. Dragged out of reach, it detaches.
  - **Model.** `Attach` gains `explicit?: true`, and only explicit edges drag. Unflagged edges (a text fully inside a container, or glue saved by older versions) never drag; older glue is dropped the next time its piece is moved. `attachAt` takes a 4th `explicit` argument: without it, only the text-inside bond is detected. `endDraw`, `reattach` and `addShapes` take `explicitAttach`, and `reattach` also takes `seedIds` (the pieces actually dragged). Double-click captions and migrated labels are explicit.

## 0.2.0

### Minor Changes

- Drag line/arrow endpoints: a lone selected line, arrow or double arrow shows a round handle at each end. Dragging one re-aims that end and rebinds it to the shape it's dropped on (or unbinds it in empty space), as one undo step. New reducer action `moveEndpoint`.
