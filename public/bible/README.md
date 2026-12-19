# Bible texts

- `kjv.json` — King James Version (public domain).
- `ceb.json` — Revised Cebuano Popular Version (RCPV), *Ang Bag-ong Maayong Balita Biblia*, © 1999 Philippine Bible Society. Source: Beblia Holy Bible XML Format / Bible.com version 562. Included for personal study.

The JSON files are loaded only when the Bible reader is opened and are cached by
the app's service worker after the first visit. The RCPV edition merges some
verses into a single paragraph; `verseLabels` in `ceb.json` records labels such
as `2-11` so the reader can display the correct reference.
