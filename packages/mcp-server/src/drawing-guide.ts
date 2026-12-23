/** The full pixel-art method, returned by get_drawing_guide. Too long for the server instructions. */
export const DRAWING_GUIDE = `# Dotto pixel-art guide

You draw by coordinates, not by eye. So plan the shape and the palette first, draw, look at the result with export_png, and fix it before you show it.

## Craft rules

- One grid. Every pixel sits on the same grid. No blur, no half-transparent edges, no mixed pixel sizes.
- Clean lines. Curve segments change length in order (4 3 2 1 1 2 3 4). A diagonal 1px line goes corner to corner, with no L-shaped double pixel.
- Outline. 1px around the outside in a dark tint of the sprite's own colors, lighter on the lit side. Inside, separate forms with a darker mid-tone. Never #000000.
- One light, top left. Shade in clusters that follow the form. Shadow bands that copy the outline step for step are pillow shading: move the bands toward the bottom right.
- Hue shift. Highlights move toward yellow or orange, shadows toward blue, purple or deep green.
- Use the whole ramp. If one color covers over half the sprite, it looks flat.
- Dither only in a thin strip between two big bands, or on rough material. Under 32px, skip it.
- Flat or round. Light round things as volume. Thin things (leaf, cloth, paper) get folds and veins, not a dome of light.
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

- To see if the canvas is empty, call export_png with kind "sheet" and look, so you see every frame. This look is fine in both modes. If it is not empty, ask before you draw over it. new_document replaces the user's drawing, and the user must confirm it in the editor.
- apply_ops takes any hex color, so add_palette_color is optional. Use it only when the user wants to reuse the colors.
- If sessionLocked is true (Draw together), layers, frames, FPS and the palette cannot change. Draw on a layer that exists, skip add_palette_color, and tell the user when a step needs one of these changes.

## Text to sprite

Draw the subject the user asked for, with your own original details. Do not swap it for an easier one. For a big or organic subject (over 64px, a dragon, a real animal), say once that a reference image gives a better result, then go on.

1. Structure. List what must be visible at this size (parts, gear, pose) and what must be left out.
2. Palette. Show a small table: 2 or 3 tones (shadow, mid, highlight) for each material, plus the outline color.
3. Silhouette. Plan the shape as a small text map first. Check proportions, foot positions, and that props stand out from the body. The shape alone must say what it is.
4. Draw with apply_ops. In realtime mode, follow the realtime stage order from the server instructions: sketch, silhouette, outline, flat colors, shading, details. In blast mode, draw back to front: far limbs, torso, head, near limbs, props, rim light, and the outline last.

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
9. Same palette and same light in every frame. In blast mode, add the outline after posing. In realtime mode, follow the realtime stage order for each frame. Reuse the art layer of the first frame: do not add new layers for each frame.
10. set_onion_skin with on true shows the nearby frames faintly, so you can check the motion. set_fps sets the speed (8 to 12 is a good start), and set_playing plays it.

Under 64px, redraw a turning limb by hand. If the poses are still wrong after two rounds of fixes, change the method and redraw. More frames will not fix a bad pose.

When done, say the frame count, the FPS and the size of the drawing area.

## Check before you show

In realtime mode, do this only after the last stage, never between stages.

1. Call export_png with a scale of 8 or more, while the longest side stays at or under 4096 px, and look at it. For animation, use kind "sheet" to see all frames side by side.
2. Use get_region (at most 64x64 per call) to read exact pixels where you are not sure: stray pixels, double pixels on a line, a wrong color.
3. Answer:
   - Does it read as the subject at a small size?
   - Is any part too big, too small, or not attached?
   - Is the light top left everywhere?
   - Is there pillow shading, a jagged curve, or a patch with no reason?
   - Animation: do the feet stay, does the prop stay in the hand, does the loop close?
4. Write down the problems you see and fix them with apply_ops. In blast mode, look again until you find no more problems. In realtime mode, export at most one more time, only to confirm the fixes.
5. Keep the background clear unless the user asked for a scene. Never hand over base fills without outline, shading and highlights.

When the user asks for a change, change only that thing, in a small step, and show it again.`
