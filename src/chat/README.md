# Chat

Deploy the chat API before the frontend. The public launcher is visible except on admin, checkout and digital download routes. The inbox at `/admin/chat` uses the ordinary store admin session. Set the GitHub Actions variable `VITE_CHAT_ENABLED` to `false` and rebuild Pages to hide both surfaces. A running backend remains responsible for protecting and retaining previously sent messages.

## Visitor history and notifications

Opening the widget generates a random 32-byte visitor credential. The first send creates the server conversation. IndexedDB stores the current credential and up to 100 message records with attachment metadata, scoped to this site and browser profile. Anyone sharing that profile can resume the conversation. Where storage is unavailable the chat is temporary. Clearing chat history in settings replaces the local credential and closes the old conversation on this device. This does not erase the admin's copy or revoke any external copies of the previous credential.

The open chat listens for events and catches up using message IDs. If streaming fails, the open conversation polls every three seconds, backing off on errors. Minimized returning visitors check for an unread count every 12 seconds while the document is visible. No notifications are sent outside the site. Sounds are opt-in per tab. Unsent drafts and attachment previews are temporary. Only successful messages persist.

## Media

Both sides can send text with an optional attachment. The picker offers four bundled animated reactions. Visitors and admins can also upload their own GIFs, JPEGs, PNGs or static WebP images. Images have a 5 MiB limit. Voice notes stop at 90 seconds or near 2 MiB. The recorder negotiates WebM, MP4 or Ogg in browsers supporting microphone capture on a secure origin. Playback support depends on the receiving browser's codecs. The server validates audio containers without transcoding. Private attachment bytes are loaded on demand, separate from the history cache.

## Verification

Run `npm test -- src/chat/`, `npm run lint` and `npm run build`. For local full-stack tests point `VITE_DEV_API_PROXY_TARGET` at an isolated backend with a disposable MariaDB database. Use separate browser profiles for two visitors and one admin. Verify that only the correct visitor receives each reply, typing, unread badges and read receipts. Test image, GIF and voice capture in both directions, denied microphone permission, interrupted sends and retry, minimize and reopen, page reload, block, archive, search, reset across tabs and admin sign-out. Do not send test messages to a customer conversation.
