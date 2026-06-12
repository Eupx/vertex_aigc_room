# Vertex AI Runtime Notes

This project now relies on a few model-specific runtime rules that are easy to forget and expensive to rediscover.

## Gemini 2.5 Flash Image

- `gemini-2.5-flash-image` supports up to 3 image inputs per prompt.
- Multi-image generation/editing can be less stable on the global endpoint in this environment.
- The worker now prefers the configured regional endpoint for Gemini image jobs and falls back to the global endpoint on transient network failures.
- For image jobs, the request uses `generateContent` with image parts plus `responseModalities: ["TEXT", "IMAGE"]`.

## Veo 3.1 Lite

- Do not send a `task` field in Veo `predictLongRunning` requests.
- Single-image video generation should use the `image` field only.
- First/last-frame video generation should use `image` plus `lastFrame`.
- Reference-image bundles on Veo 3.1 Lite are not supported beyond the first/last-frame fallback path.
- When reference images are used as a bundle on supported Veo models, the effective output duration should be forced to `8` seconds.

## Veo Video Extension

- Video extension requests use the `video` field in the instance payload.
- The extended output length is `7` seconds.
- Output resolution for extension should be forced to `720p`.
- The UI now clamps linked video-extension generators to the supported duration/resolution pair.

## Verification Artifacts

Recent real outputs generated during validation are stored under `data/generated/`, including:

- Text-to-image
- Single-image edit
- Multi-image fusion
- Text-to-video
- Image-to-video
- First/last-frame video
- Video extension
