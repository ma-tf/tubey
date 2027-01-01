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
The on-page view of the **Source** with the effect applied.
_Avoid_: Preview, canvas

**Export**:
The saved result of applying the effect to a **Source**: a picture file for a **Still** or for one **Frame** of a **Video**, a video file for a whole **Video**.
_Avoid_: Download, output, render
