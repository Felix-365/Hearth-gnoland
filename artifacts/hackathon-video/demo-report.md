# Hearth Hackathon Video Production Report

Date: 2026-12-11

## Deliverables

- Reviewed presentation: `hearth-demo-final-reviewed.mp4` — 135.091 seconds
  (2:15), 1920 × 1080, 30 fps, H.264 video, AAC stereo audio at 48 kHz.
- Narration script: `narration.txt`.
- Word-for-word English subtitles: `subtitles.srt` — 28 timed sentence cues.
- Locally generated female voice: `voiceover-final-v2.wav` (Microsoft Zira
  Desktop, Windows SAPI).
- Final voice and ambient-bed mix: `voiceover-final-mix.wav`.
- Final review frames and contact sheet:
  `screenshots/final-output-review/`.
- The source recording remains untouched at
  `C:\Users\USER\Desktop\Hackathon\Hearth\11.12.2026_11.44.45_REC.mp4`.

## What the video shows

The supplied recording is the only application footage. It shows the local
demo dashboard, sample vault creation, a simulated 1.25 GNOT deposit, two
sample guardians with a 2-of-2 threshold, a sample recovery request and
approvals, manual advancement of the simulated 100-block delay, local
completion, and the Settings page.

The original recording is 54.216 seconds, 1280 × 568, with an average frame
rate of about 24.77 fps. It is preserved uncropped on a 16:9 canvas with
letterboxing and is very slightly sped up to align its full walkthrough with
the narration. The source audio track was not used.

Factual title and architecture cards are visually separate from the captured
interface. They identify the Gno.land Onyx-1 realm and the React, TypeScript,
and Vite frontend. The recording does not show a live RPC lookup, a successful
Adena connection, a signature, a broadcast, or an on-chain recovery. The demo
steps, identities, balances, approvals, and completion are explicitly
identified as simulated/local-only.

## Narration, subtitles, and sound

The voice was generated locally with the Windows SAPI Microsoft Zira Desktop
female English voice. The SRT was timed from the generated speech segments;
the 28 subtitle cues were checked against the narration text and match it
word-for-word. Captions are also burned into the MP4 and placed in the lower
letterboxed area so they do not cover the application controls.

The background bed is a quiet, procedurally synthesized ambient pad. It is
not a licensed commercial track or a professionally composed score. The
final audio mix was measured at approximately -23.1 dBFS mean and -4.0 dBFS
peak.

## Production and validation

- FFmpeg/ffprobe 9.1 was downloaded and checksum-verified, then extracted as
  a portable local tool; it was not installed system-wide.
- The final MP4 was probed for duration, resolution, frame rate, and audio
  format. The final timeline was reviewed through 14 extracted frames and
  full-resolution UI and closing frames.
- Subtitle wording was programmatically checked against `narration.txt`.
- No transaction was signed or broadcast; no wallet secret was accessed.
- No application source, contract, deployed realm, or deployment setting was
  changed for this video task.

## Filename limitation

An earlier render created an incomplete file at the requested
`hearth-demo.mp4` path. The current tool identity receives “Access denied”
when deleting or replacing that file. The completed, reviewed video is
therefore saved as `hearth-demo-final-reviewed.mp4`; do not use the incomplete
`hearth-demo.mp4` or the superseded `hearth-demo-final.mp4` draft.

To obtain the requested canonical filename, manually delete the incomplete
`hearth-demo.mp4` and rename `hearth-demo-final-reviewed.mp4` to
`hearth-demo.mp4`.

## Remaining manual checks

1. Perform the delete-and-rename step above if the exact `hearth-demo.mp4`
   filename is required.
2. Play the reviewed MP4 once on the target presentation device to confirm
   the local TTS voice and subtle synthesized audio bed sound appropriate
   there.
3. If submission materials require current deployment evidence, separately
   perform a fresh read-only Onyx RPC lookup. No live lookup is claimed by this
   video.
