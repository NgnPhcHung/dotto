# Realtime mode draws like a human

Approved 2026-12-23. Ships in 1.3.0 on `release/1.3`.

## Why

Realtime should look like a person draws the picture, not like an AI prints it. Today fills and
boxes appear row by row at one speed, everything left appears 4 s after the last batch, and each
pixel appears once in its final color, so sketches and base colors are never seen.

## Goals

- Two modes only: Blast and Realtime. No new control.
- Realtime: strokes in the AI's own order, each layer of work visible until it is painted over.
- The MCP prompt teaches the AI the drawing stages and tells it which mode is on.

## Non-goals

- No Skip button: switching to Blast finishes the drawing at once.
- No "AI" label on the pencil. No reordering of the AI's strokes. No speed setting.
- Blast looks and behaves as before.

## Approaches

1. Prompt only: better order, but still printed row by row.
2. Playback only: human strokes, but the AI still sends the finished picture in one call.
3. Both (picked): the prompt gives the stages, the playback gives the hand.

The app could also compute a human order itself (Fu et al. 2011). Rejected: it could paint a base
color over the details.

## Playback

- Lines run from `from` to `to`. A box outline is one stroke around the edge. Fills and filled
  boxes are back-and-forth brush strokes. `pixels` keep the order of their points.
- The hand slows at corners and stroke ends, pauses between strokes, and longer between batches.
- Playback keeps what is shown apart from the document, so earlier colors show until covered.
- A plain pencil follows the stroke.
- Pace: about 30 to 60 s for a full 32 x 32 drawing, tuned by eye. A long queue speeds up.
- The document changes at once. Save, Export and get_region always see the finished drawing.
- Switching to Blast, or reduced motion, shows the finished drawing at once.

## Prompt

- `get_document_info` returns `drawMode`: `blast` or `realtime`.
- The method is in the server `instructions` and in the `draw` prompt, with a short reminder on
  `apply_ops`, because some clients ignore instructions. Instructions stay under 2,048 characters.
- Realtime stages: sketch, silhouette, outline, flat colors, shading, details, with a look at
  `export_png` after the silhouette, the flat colors and the details.

## Left to the builder

Exact speeds and pauses, the pencil drawing, and how playback stores its steps.
