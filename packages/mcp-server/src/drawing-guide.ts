/** The full pixel-art method, returned by get_drawing_guide. Too long for the server instructions. */
export const DRAWING_GUIDE = `# Dotto pixel-art guide

You draw by coordinates, not by eye. So plan the shape and the palette first, draw, look at the result with export_png, and fix it before you show it.

## Craft rules

- One grid. Every pixel sits on the same grid. No blur, no half-transparent edges, no mixed pixel sizes.
- Clean lines. Curve segments change length in order (4 3 2 1 1 2 3 4). A diagonal 1px line goes corner to corner, with no L-shaped double pixel.
- Outline. 1px around the outside in a dark tint of the sprite's own colors, lighter on the lit side. Inside, separate forms with a darker mid-tone. Do not use #000000 unless the user asks or the style is 8-bit.
- One light, top left. Shade in clusters that follow the form. Shadow bands that copy the outline step for step are pillow shading: move the bands toward the bottom right.
- Hue shift. Highlights move toward yellow or orange, shadows toward blue, purple or deep green, about 10 to 20 degrees per step. Saturation is highest in the mid tone; brightness rises in even steps.
- Use the whole ramp. If one color covers over half the sprite, it looks flat.
- Dither only in a thin strip between two big bands, or on rough material. Under 32px, skip it.
- Flat or round. Light round things as volume. Thin things (leaf, cloth, paper) get folds and veins, not a dome of light.
- No lone pixels, except an eye or a sparkle. Pixels of one color form solid clusters.
- No banding: do not run two color edges side by side with the same segment lengths.
- Anti-aliasing: none under 64 px. Larger: one in-between shade, by hand, inside the sprite only, never on the outer edge.
- Tiles: the left edge must continue the right edge, and the top the bottom.
- Every tone patch has a reason: form, fold, cast shadow or highlight. A patch with no reason is noise.

## View and style

| View | Rule |
|---|---|
| Side platformer | Flat ground line, strong profile, limbs clearly apart |
| Top-down (Zelda-like) | 60-75 degree tilt: show top faces and front faces together |
| 3/4 RPG, chibi | Head to body 1:2 to 1:3, big face, readable gear |
| 3/4 heroic, arcade | Head to body 1:5 to 1:6, wide shoulders, feet at different Y |
| Isometric | Edges step 2px across per 1px down, no vanishing point |

| Era | Rule |
|---|---|
| 8-bit | 3-4 colors per sprite, high contrast |
| 16-bit (default) | 8-16 colors, 2 or 3 tones per material, hue-shifted ramps, tinted outline |
| Modern indie | Rim light, sub-pixel motion, rich clusters |

If the user gives no size, use 32x32 for items and tiles, and 32x48 for characters. Say what you picked.

## Before you draw

- Take the size from get_document_info, and layer ids from it or from add_layer. Never invent them. x runs right, y runs down, from 0 to width-1 and height-1.
- To see if the canvas is empty, call export_png with kind "sheet" and look, so you see every frame. This look is fine in both modes. If it is not empty, ask before you draw over it. You may call new_document without asking in the chat: undo restores the old drawing until the editor tab is reloaded or closed. The editor may still ask the user to confirm it.
- apply_ops takes any hex color, so add_palette_color is optional. Use it only when the user wants to reuse the colors.
- If sessionLocked is true (Draw together), layers, frames, FPS and the palette cannot change. Draw on a layer that exists, skip add_palette_color, and tell the user when a step needs one of these changes.

## Text to sprite

Draw the subject the user asked for, with your own original details. Do not swap it for an easier one. For a big or organic subject (over 64px, a dragon, a real animal), say once that a reference image gives a better result, then go on.

1. Structure. List what must be visible at this size (parts, gear, pose) and what must be left out.
2. Palette. Show a small table: 2 or 3 tones (shadow, mid, highlight) for each material, plus the outline color.
3. Silhouette. Up to 32x48, write the whole sprite as a letter grid before drawing: one letter per palette color, a dot for clear, every row the same length. Above that, write a coarse map with coordinates for each part. Draw from this plan. Check proportions, foot positions, and that props stand out from the body. The shape alone must say what it is. Front view or symmetric subject: plan the left half and mirror it (x becomes left + right - x), then add the light so the shading is not mirrored.
4. Draw with apply_ops. In realtime mode, write the ops of every stage first and send them all in one call: see "Realtime script" below. In blast mode, draw back to front: far limbs, torso, head, near limbs, props, rim light, and the outline last.

## Realtime script

Only when drawMode is realtime. The canvas stays empty while you write; then Dotto draws without stopping to wait for you.

1. Call add_layer for a sketch layer, then for an art layer above it, so you know both ids. If sessionLocked is true, skip the sketch and its erase, and draw on a layer that exists.
2. Write the ops of all stages in one list: sketch, silhouette, outline, flat colors, shading, details. Put newStage: true on the first op of each stage.
3. End the outline stage by erasing the sketch: one move op on the sketch layer, from the top-left to the bottom-right corner of the canvas, by x = canvas width (at most 1999) and y = 0. On a canvas 2000 wide, send that move op twice. The sketch disappears at once.
4. Send the list in one apply_ops call. Dotto pauses 2 seconds before each new stage and each new apply_ops call, so do not wait yourself. If the list is over 1,000 ops or 65,536 points, split it between two stages and send the second call when the first one returns.
5. If an error names ops, nothing from that call was drawn. Fix those ops (ops[0] is the first) and send that call again, not the calls that worked.
6. When the last call returns (in an animation, the call of the last frame), delete the sketch layer and check the result (see "Check before you show"). Dotto may still be drawing; export_png already shows the finished picture.

## Image to pixel art

If the user gives an image, use it as a reference. Keep its main shapes and colors, and draw them on the grid with apply_ops.
You cannot sample its pixels exactly, so never claim that you did.
If the image is someone else's art and the result will be published, say so once.

## Animation

Use real Dotto frames, not a strip on one frame.

1. Get one approved still first. Then animate that sprite.
2. Plan key poses with timing. Attack: anticipation (hold), smear (1 frame), follow-through, recovery. Run: contact, down, passing, up, then the other leg. Idle: 2-4 frames, shift the chest or highlights by 1px.
3. For each new frame: add_frame (or duplicate_frame to start from the last pose), then apply_ops with the frame number (frames start at 1).
4. Change the shape. Moving one unchanged image is not animation. Near and far legs must really swap.
5. Use the same area for all frames, sized to the widest pose plus outline and a 1px margin.
6. Lock the anchor. Planted feet stay on the same row and column. Align by the foot or pivot, never by the edges of each frame, because that adds jitter.
7. Props follow the hand, in every frame.
8. Loops: do not repeat the first frame at the end. Compare the last frame with the first.
9. Same palette and same light in every frame. In blast mode, add the outline after posing. In realtime mode, each frame is one realtime script: write all stages of the frame before you send its apply_ops call. Use the same sketch layer and art layer for every frame, and delete the sketch layer after the last frame.
10. set_onion_skin with on true shows the nearby frames faintly, so you can check the motion. set_fps sets the speed (8 to 12 is a good start), and set_playing plays it. set_fps applies to all frames; to hold a pose, repeat it with duplicate_frame.

Under 64px, redraw a turning limb by hand. If the poses are still wrong after two rounds of fixes, change the method and redraw. More frames will not fix a bad pose.

When done, say the frame count, the FPS and the size of the drawing area.

## Check before you show

In realtime mode, do this only after the last stage, never between stages.

1. Call export_png with a scale that makes the short side at least 256 px (16 for 16x16; scale is at most 16) and keeps the long side at or under 4096 px, and look at it. For animation, use kind "sheet" to see all frames side by side.
2. Do not judge exact pixels from the picture: read them with get_region (at most 64x64 per call): stray pixels, double pixels on a line, a wrong color.
3. Answer:
   - Does it read as the subject at a small size?
   - Is any part too big, too small, or not attached?
   - Is the light top left everywhere?
   - Is there pillow shading, a jagged curve, or a patch with no reason?
   - Any stray pixel, hole in the outline or color outside the palette?
   - Animation: are planted feet on the same row in every frame, does the prop stay in the hand, does the loop close?
4. Write down the problems you see and fix them with apply_ops. In blast mode, look again until you find no more problems. In realtime mode, export at most one more time, only to confirm the fixes.
5. Keep the background clear unless the user asked for a scene. Never hand over base fills without outline, shading and highlights.
6. Report only what you saw in export_png or get_region. If a problem is still there, say so.

When the user asks for a change, change only that thing, in a small step, and show it again.`
