---
name: clip
description: Record a short Android emulator demo for Discord and propose a casual caption. Use when asked for a Discord clip or a short screen recording with accompanying message text.
---

# Clip

Produce a short, upload-ready MP4 in dark theme with app audio and visible touch indicators. Include two ready-to-copy Discord messages (one in Polish and one in English) when captions are requested or no Discord post exists yet; skip them when the user only asked for a clip alongside an existing `/discord` post. Record in light theme, silently, or with hidden touches only when the user explicitly requests it.

## Choose the flow

- Use the user's instructions first, then infer the feature, starting screen, interactions, and caption from the conversation. Ask only when the intended demo remains ambiguous.
- Default to a 5–15 second clip for a single interaction, or 20–60 seconds for a multi-step feature walkthrough. Hold the starting screen for at least 1 second; leave at least 1 second between interactions and after the last interaction. Allow transitions to finish and the result to be readable. Honor longer requested holds.
- For a new screen or multi-step feature, start from the natural entry point (e.g., Telemetry or the board selector) so viewers see where to open it, then walk through the full natural loop (overview → primary edit → secondary controls like search, recent, revert, or export). Never start mid-flow (such as already inside search) unless the user explicitly asks to.
- If a flow still needs more time, shorten its scope or split into clips rather than speeding through interactions. Keep playback at normal speed.
- When drafting captions, write Polish and English versions from supplied wording and relevant context. Keep the same meaning in both and match the user's casual voice, with light humor when it fits. Prefer 1–3 short sentences per version, no greeting or sign-off, and at most a couple of emojis. Mention only supported capabilities; distinguish what the video shows from contextual extras.

## Record

1. Always record an Android emulator, never a physical phone. Use the project's emulator/navigation guidance when available. Run `adb devices -l` and explicitly select the emulator serial for every command. If none is running, start one using the project workflow; if multiple emulators remain plausible, ask which one.
2. Always record in dark theme unless the user explicitly requests light theme: set the emulator to night mode (`adb -s <serial> shell cmd uimode night yes`) and make sure Vescape's Appearance setting is Dark (or System), then confirm dark theme in the pre-record screenshot. For board-connected demos without a physical board, use the Virtual Board (`bun run virtual` / `bun run virtual:cli`, see `docs/agents/virtual-board.md`), and stop the Virtual Board server cleanly once the export is verified. Stage the natural starting screen before recording. Inspect a screenshot and its actual pixel dimensions before choosing tap coordinates; image previews may be scaled. Use accessible elements where practical. For local UI changes, follow the repository's build/Metro verification rules before using the recording as evidence.
3. Enable touch indicators with `adb -s <serial> shell settings put system show_touches 1`. Use the touchscreen events below for recorded taps. Confirm a dot appears before recording the full flow.
4. Use the emulator's recorder, which captures app audio: `adb -s <serial> emu screenrecord start --time-limit <seconds> <absolute-host-path>.webm`. Save to a descriptive, timestamped path on the Desktop or the user's requested directory. The file is written directly on the host, so no pull is needed. Automate timed interactions in one process so tool round trips do not add idle footage. Let the time limit finish or stop with `adb -s <serial> emu screenrecord stop`; wait for finalization before inspecting or converting. Retain the original until the export is verified. `adb shell screenrecord` captures video only; use it only for an explicitly silent clip, stopping gracefully with SIGINT before pulling its MP4.
5. Inspect the recording at the start, each transition, and the end, including frames during taps. Confirm the touch dots are visible, the intended taps worked, the result appears, and the pacing meets the requested holds. For sound demos, leave enough time for each line to finish. Verify an audio stream with `ffprobe` and check the expected sound by listening when available; `ffmpeg -af volumedetect` can confirm non-silent samples but cannot identify the spoken line. If expected audio is missing, check the app's audio output and its stream volume, then re-record. Report a blocker if audio still cannot be captured. Re-record a failed sequence instead of delivering it.

### Visible touches

Ordinary `adb shell input tap` events bypass Android's touch-dot display on the emulator, even with `show_touches=1`. Holding an injected `input swipe` in place does not fix this. Send emulator touchscreen events instead, using coordinates from the verified screenshot:

```sh
adb -s <serial> emu event mouse <x> <y> 0 1
# Hold about 180 ms in the timed interaction script.
adb -s <serial> emu event mouse <x> <y> 0 0
```

Here `0` selects the touchscreen, and `1` / `0` press and release it. Always release in a `finally` block. Keep the brief hold below long-press duration. Check the exported video's tap frames too; an enabled setting alone is not proof that dots were captured.

## Fit Discord

- Fit every delivered clip within **10,000,000 bytes**, the chosen budget for Discord Free. Keep the original resolution and quality when it already fits; compress larger clips automatically, targeting at most 9,500,000 bytes to leave headroom.
- Measure actual file size and duration with filesystem metadata and `ffprobe`. Deliver the original MP4 when compatible. Convert emulator WebM to MP4 using H.264 with `yuv420p`, AAC audio, and `-movflags +faststart`, preserving the recorded audio unless silence was requested. Remux without re-encoding when only container changes are needed.
- Compress when the clip exceeds the budget or the user requests a smaller file. Preserve the original and write a separate export. Start with H.264 CRF 23 and at most 30 fps; increase CRF or reduce resolution while keeping the demonstrated UI legible. Preserve aspect ratio, even dimensions, normal playback speed, and minimum holds.
- Verify the actual export size after encoding and adjust until it fits. Two-pass encoding can use a video bitrate budget of `floor(9_500_000 * 8 * 0.9 / duration_seconds) - audio_bitrate`, with audio bitrate zero for silent clips.
- Check playback, audio, and representative frames again after any conversion. Confirm the export shows the intended flow, preserves the expected sound, and fits the 10,000,000-byte budget; report any blocker plainly.

## Deliver

After verifying the final export, reveal the finished MP4 in Finder with `open -R <absolute-path>` so the user can send it right away. Return a clickable local video link, duration, and file size, plus the two proposed Discord messages labeled `PL` and `EN` when captions were requested or no Discord post exists yet. Keep the response short. Posting to Discord requires an explicit request to send it.

Example invocation: `/clip 1s on telemetry, tap weather, 4s in weather. Caption: idk if you know, weather is also on the watch.`
