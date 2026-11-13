# Focus module — third-party notices

| Component | Use | License |
|---|---|---|
| [Readability.js](https://github.com/mozilla/readability) 0.6.0 | reader view: finds the article in a copy of the page | Apache-2.0 © 2010 Arc90 Inc, Mozilla |

## Readability.js (Apache-2.0)

Copyright (c) 2010 Arc90 Inc

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

   http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

## Original work in this module

- Trees (`tree.js`) are drawn in code (SVG shapes and colours chosen here); no images or art from any app.
  The idea of growing a tree while you focus, which withers if you give up, is the well-known pattern of
  focus-timer apps; no code, names, art or sounds of any of them are used.
- Ambient sounds (`sound.js`) are synthesized at run time with the Web Audio API (filtered noise, slow
  oscillators, random grains); no recordings are shipped.
- Site blocking follows the general LeechBlock-style options (block sets, time windows, a delay before
  "let me in"); written from scratch, no LeechBlock code.
