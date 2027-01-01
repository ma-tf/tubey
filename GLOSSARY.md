# Tubey

Tubey gives a picture the look of a cathode-ray tube screen and saves the result.

## Language

**Source**:
The file the user loaded, before any processing. It is either a **Still** or a **Video**.
_Avoid_: Upload, input, original

**Still**:
A **Source** that is a single picture.
_Avoid_: Image, photo

**Video**:
A **Source** that is a timed sequence of **Frames**, with or without sound. Animated image files are not Videos; they load as a **Still**.
_Avoid_: Clip, movie, animation

**Frame**:
One picture of a **Video**, shown at a fixed moment in its timeline.

**Screen**:
The on-page view of the **Source** with the **Effect** applied.
_Avoid_: Preview, canvas

**Export**:
The saved result of applying the **Effect** to a **Source**: a picture file for a **Still** or for one **Frame** of a **Video**, a video file for a whole **Video**. It has exactly the **Stages** the **Screen** shows.
_Avoid_: Download, output, render

## The Effect

**Effect**:
The whole cathode-ray tube look given to a **Source**, made of **Stages**.
_Avoid_: Filter, pipeline, effects (plural, for its parts)

**Stage**:
One part of the **Effect**. Every Stage except **Triads** can be switched off on its own.
_Avoid_: Layer, pass, step, effect

**Triads**:
The **Stage** that turns the picture into groups of red, green and blue phosphor dots. It is always on.
_Avoid_: RGB split, CRT effect, chromatic aberration

**Grain**:
The **Stage** that mixes a fine texture into the **Source** before **Triads** reads it, so the dots vary in brightness.
_Avoid_: Film texture, noise

**Tone**:
The **Stage** that pushes the dots' colours towards a tube's: brighter highlights, darker shadows and slightly richer colour. Without it the dots take the **Source**'s colours unchanged.
_Avoid_: Contrast, grade, colour correction

**Tilt**:
The **Stage** that shows the dots in slight perspective, as if the tube were turned away from the viewer.
_Avoid_: Tilt-shift, skew, perspective

**Glow**:
The **Stage** that spreads soft light from bright dots onto their surroundings.
_Avoid_: Bloom, blur

**Glass**:
The **Stage** that adds the tube's front glass: its reflections, darkened edges and rounded corners.
_Avoid_: Overlay, vignette, glare
